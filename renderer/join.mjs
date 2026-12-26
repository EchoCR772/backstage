// Joining clips in Trim: the strip of clips above the timeline. The open clip is one of them and is trimmed as always;
// Copy and Export then make one video of them all (main's qt-join). A clip goes in as it's saved (trim, sound, speed,
// effects); what's changed on it from then on is the strip's own and never saved with the clip, so a clip can also be in
// it twice with different parts. The strip only counts while the open clip is in it and Trim is showing: another clip is
// just that clip.
// Uses the page's shared helpers from app.js / library.js, like quicktrim.mjs.
import { GpuPlayer } from './gpuplayer.mjs';

const MOVE = 5; // pixels before a press on a tile becomes a drag
const AHEAD = 4; // seconds before a clip ends that the next one is made ready

export function createJoin(ctx) {
  const { Q, goClip, play, pause } = ctx;
  // items: [{ clip, edit (undefined: as saved with the clip, null: the whole clip), base (how the clip was saved then) }]
  // cur: the one that's open; next: the one being opened; left: the strip from before the editor was closed
  const J = { items: [], cur: null, next: null, left: null, all: false, adding: false, made: false, pre: null, was: null, going: false, kept: new Map(), els: [], line: '' };
  const box = $('qtjoin');
  const tiles = h('div', 'qj-tiles'), sum = h('div', 'qj-sum'), add = h('button', 'qj-add'), playAll = h('button', 'qj-link');
  const total = h('b'), clear = h('button', 'qj-link', 'Clear'), playText = h('span', '', 'Play all');
  playAll.append(icoSpan('play'), playText);
  const links = h('div');
  links.append(playAll, clear);
  sum.append(total, links);
  box.append(tiles, add, sum);
  clear.title = 'Stop joining (nothing is deleted)';

  const at = p => J.items.findIndex(x => samePathR(x.clip.path, p));
  const has = p => at(p) >= 0;
  const shown = () => J.items.length > 1 && Q.level !== 'edit';
  const on = () => shown() && !!Q.clip && has(Q.clip.path);
  // the library's own copy of a clip knows its latest trim
  const fresh = c => (L.data && L.data.clips.find(x => samePathR(x.path, c.path))) || c;
  // the open clip's place in the strip: what's changed goes there. Null when the open clip is only itself
  const cur = () => (J.cur && Q.clip && samePathR(J.cur.clip.path, Q.clip.path) ? J.cur : null);
  const isOpen = x => !!Q.info && cur() === x;
  const editOf = x => (x.edit !== undefined ? x.edit : fresh(x.clip).edit || null);
  // two saved edits, compared (what main adds to one, and the effects' pictures, don't count)
  const sig = e => { if (!e) return ''; const { at, clip, twins, ...x } = e; return JSON.stringify(x, (k, v) => (k === 'png' || k === 'sig' ? undefined : v)); };
  function keepEdit(x, e) {
    if (x.edit === undefined) { const b = sig(fresh(x.clip).edit); if (sig(e) === b) return; x.base = b; }
    x.edit = e;
    J.made = false;
  }
  function lenOf(x) {
    if (isOpen(x)) return ctx.outLen();
    const c = { ...fresh(x.clip), edit: editOf(x) }, t = trimOf(c);
    return t ? t.len : c.duration || (c.edit && c.edit.dur) || 0;
  }
  function sizeOf(x) {
    const len = lenOf(x), f = fresh(x.clip), dur = isOpen(x) ? Q.dur : f.duration || (f.edit && f.edit.dur) || 0;
    return estSize(f.size || 0, len, dur);
  }

  // ---------- the strip ----------
  const paths = () => [...new Set(J.items.map(x => x.clip.path))];
  // new strip, or one that's back: the open clip takes its place in it
  function fill(items, open) {
    drop();
    ctx.save(); // (the open clip's last change is still its own)
    J.items = items; J.was = null; J.all = J.adding = J.made = false; J.kept.clear();
    J.cur = Q.clip ? open || items[at(Q.clip.path)] || null : null;
    if (Q.info && cur() && J.cur.edit !== undefined) ctx.show(J.cur.edit);
    render();
  }
  // Joining the same clips again after leaving the editor: their trims from before are still there, unless the clip
  // itself was changed since
  function start(clips) {
    const left = J.left || [], still = x => { if (x.edit !== undefined && sig(fresh(x.clip).edit) !== x.base) x.edit = undefined; return x; };
    const mine = left.length && left.every(x => clips.some(c => samePathR(c.path, x.clip.path)));
    const seen = mine ? left.filter((x, i) => left.findIndex(y => y.clip.path === x.clip.path) === i) : [];
    J.left = null;
    if (mine && seen.length === clips.length && seen.every((x, i) => samePathR(x.clip.path, clips[i].path))) { fill(left.map(still)); return; }
    fill(clips.map(clip => { const x = seen.find(y => samePathR(y.clip.path, clip.path)); return { clip, edit: x ? still(x).edit : undefined, base: x && x.base }; }));
  }
  function changed() { J.made = false; drop(); render(); }
  // the strip goes; the clip that stays open is itself again, as it's saved
  function end() {
    drop();
    const x = cur();
    if (x) ctx.save(); // (the last change was still the strip's)
    J.items = []; J.cur = J.next = J.was = null; J.all = J.adding = false; J.kept.clear();
    if (x && x.edit !== undefined && Q.info) ctx.show(fresh(x.clip).edit || null);
    render();
  }
  function put(c) {
    if (has(c.path) || J.items.length >= JOIN_MAX) return;
    ctx.save();
    const x = { clip: c, edit: undefined };
    J.items.push(x);
    if (Q.clip && samePathR(Q.clip.path, c.path)) J.cur = x;
    changed();
    tiles.scrollLeft = tiles.scrollWidth;
  }
  // the same clip once more, right after this one, as it's trimmed now
  function twice(x) {
    if (J.items.length >= JOIN_MAX) return;
    if (isOpen(x)) ctx.save();
    J.items.splice(J.items.indexOf(x) + 1, 0, { clip: x.clip, edit: x.edit && structuredClone(x.edit), base: x.base });
    changed();
  }
  async function take(x) {
    const i = J.items.indexOf(x);
    if (i < 0) return;
    if (J.items.length <= 2) { // one clip is no join: the strip goes, the other clip stays open
      if (isOpen(x) && await go(J.items[1 - i]) === false) return;
      end();
      return;
    }
    if (isOpen(x) && await go(J.items[i + 1] || J.items[i - 1]) === false) return;
    J.items = J.items.filter(y => y !== x);
    changed();
  }
  function move(x, d) {
    const i = J.items.indexOf(x), j = i + d;
    if (i < 0 || j < 0 || j >= J.items.length) return;
    J.items.splice(j, 0, J.items.splice(i, 1)[0]);
    changed();
  }
  // opens one of them; false when the editor stays where it is
  async function go(x, playing) {
    if (isOpen(x)) return;
    if (cur() && Q.info && samePathR(Q.clip.path, x.clip.path)) { // another part of the same clip: nothing to load
      if (Q.exporting) return false;
      if (!playing) drop();
      ctx.save();
      J.cur = x;
      ctx.show(editOf(x));
      render();
      return;
    }
    J.next = x;
    try { return await goClip(x.clip, playing); } finally { if (J.next === x) J.next = null; }
  }
  function open(x) { J.all = false; go(x); }

  function tile(x, i) {
    const c = x.clip, el = h('div', 'qj-tile'), n = h('b', '', String(i + 1)), name = h('span', 'qj-name', c.title || c.gameName || clipTitle(c)), len = h('span', 'qj-len');
    const out = h('button', 'qj-x');
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el._x = x; el._len = len;
    el.title = clipTitle(c);
    out.title = 'Take out';
    out.append(icoSpan('x'));
    out.onclick = e => { e.stopPropagation(); take(x); };
    out.addEventListener('pointerdown', e => e.stopPropagation());
    el.append(n, name, len, out, h('i', 'qj-at'));
    const pic = knownThumb(c), show = r => { if (r && r.url) { const i = new Image(); i.alt = ''; i.draggable = false; i.src = r.url; el.prepend(i); } };
    if (pic) show(pic); else T.libThumb(c.path).then(r => { keepThumb(c, r); show(r); });
    el.addEventListener('pointerdown', e => grab(e, el));
    el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === el) { e.stopPropagation(); open(x); } });
    el.addEventListener('contextmenu', e => {
      e.preventDefault(); e.stopPropagation();
      const k = J.items.indexOf(x);
      openMenu(e.clientX, e.clientY, [
        { icon: 'back', text: 'Move Left', run: () => move(x, -1), disabled: k < 1 },
        { icon: 'fwd', text: 'Move Right', run: () => move(x, 1), disabled: k > J.items.length - 2 },
        '-',
        { icon: 'copy', text: 'Add Again', run: () => twice(x), disabled: J.items.length >= JOIN_MAX },
        { icon: 'x', text: 'Take Out', run: () => take(x) },
      ]);
    });
    return el;
  }

  // dragging a tile: it follows the mouse and the others make room; let go and that's the order
  function grab(e, el) {
    if (e.button !== 0 || Q.exporting) return;
    let x0 = e.clientX, dragging = false;
    const step = ev => {
      if (!dragging) {
        if (Math.abs(ev.clientX - x0) < MOVE) return;
        dragging = true;
        el.setPointerCapture(ev.pointerId);
        el.classList.add('drag'); box.classList.add('sorting');
      }
      const r = tiles.getBoundingClientRect(); // near an end of a long strip it scrolls along
      const by = ev.clientX > r.right - 24 ? 12 : ev.clientX < r.left + 24 ? -12 : 0;
      if (by) { const was = tiles.scrollLeft; tiles.scrollLeft += by; x0 -= tiles.scrollLeft - was; }
      const dx = ev.clientX - x0, mid = el.offsetLeft + el.offsetWidth / 2 + dx;
      const next = el.nextElementSibling, prev = el.previousElementSibling, was = el.offsetLeft;
      if (next && mid > next.offsetLeft + next.offsetWidth / 2) next.after(el);
      else if (prev && mid < prev.offsetLeft + prev.offsetWidth / 2) prev.before(el);
      x0 += el.offsetLeft - was;
      el.style.transform = `translateX(${ev.clientX - x0}px)`;
    };
    const stop = ev => {
      window.removeEventListener('pointermove', step); window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop);
      if (!dragging) { if (ev.type === 'pointerup') open(el._x); return; }
      J.items = [...tiles.children].map(t => t._x);
      box.classList.remove('sorting');
      changed();
    };
    window.addEventListener('pointermove', step); window.addEventListener('pointerup', stop); window.addEventListener('pointercancel', stop);
  }
  tiles.addEventListener('wheel', e => { if (tiles.scrollWidth > tiles.clientWidth && !e.shiftKey && e.deltaY) { e.preventDefault(); tiles.scrollLeft += e.deltaY; } }, { passive: false });

  add.onclick = () => {
    if (Q.clip && !has(Q.clip.path)) { put(Q.clip); return; }
    J.adding = !J.adding;
    render();
  };
  clear.onclick = () => {
    const x = cur(), all = J.items;
    end();
    if (all.some(y => y.edit !== undefined)) libToast('Join cleared.', '', { text: 'Undo', run: () => { if (!J.items.length && Q.clip) fill(all, x && samePathR(x.clip.path, Q.clip.path) ? x : null); } });
  };
  playAll.onclick = () => {
    if (J.all && Q.playing) { pause(); return; }
    J.all = true;
    const last = J.items[J.items.length - 1];
    if (isOpen(last) && Q.t >= Q.tout - 0.05) advance(J.items[0]); else if (!on()) advance(J.items[0]); else play();
  };

  function render() {
    const held = over; // (a clip is being held over the strip)
    unhover();
    if (J.items.length === 1 && Q.level !== 'edit') { end(); return; } // (the others were deleted while Edit was open)
    const show = shown(), was = !box.hidden;
    box.hidden = !show;
    if (!show) J.adding = false;
    document.body.classList.toggle('joinadd', J.adding);
    if (show) {
      J.els = J.items.map(tile);
      tiles.style.setProperty('--n', J.els.length);
      const other = Q.clip && !has(Q.clip.path), full = J.items.length >= JOIN_MAX;
      add.replaceChildren(...(J.adding ? [document.createTextNode('Done')] : [icoSpan('plus'), document.createTextNode(other ? 'Add this' : 'Add')]));
      add.classList.toggle('on', J.adding);
      add.title = full ? `Up to ${JOIN_MAX} clips` : J.adding ? 'Stop adding' : other ? 'Add the open clip' : 'Add clips from the list';
      add.disabled = full && !J.adding;
      const x = tiles.scrollLeft;
      tiles.replaceChildren(...J.els);
      tiles.scrollLeft = x;
    } else { tiles.replaceChildren(); J.els = []; }
    J.line = '';
    ctx.marks();
    showOpen(show && !J.adding);
    frame();
    if (was !== show) ctx.resized();
    if (held) hover(...held);
  }

  // ---------- a clip dragged in from the list beside the editor ----------
  // Over the picture or the timeline a gap opens where it will go. With no strip yet, one lies over the top of the
  // timeline, with the open clip in it. (library.js: a card's drag, its own or the system's one that can also go to
  // other programs.)
  const slot = h('div', 'qj-slot', 'Drop to join');
  const main = document.querySelector('.qt-main');
  let over = null; // where the mouse is while the gap is showing
  const canDrop = () => Q.level !== 'edit' && !!Q.info && !Q.exporting && J.items.length < JOIN_MAX && !document.body.classList.contains('qtfull');
  function hover(x, y) {
    const r = main.getBoundingClientRect();
    if (!canDrop() || x < r.left || x >= r.right || y < r.top || y >= r.bottom) { unhover(); return false; }
    const first = !over;
    over = [x, y];
    if (first) {
      if (!shown()) { // only while it's over the editor
        box.classList.add('peek'); box.hidden = false;
        tiles.replaceChildren(tile({ clip: Q.clip, edit: undefined }, 0));
        tiles.firstChild._len.textContent = fmtLen(ctx.outLen());
        tiles.firstChild.classList.add('on');
      }
      tiles.style.setProperty('--n', tiles.children.length + 1);
      tiles.append(slot);
    }
    const t = tiles.getBoundingClientRect(), all = [...tiles.children].filter(el => el !== slot);
    let i = all.length;
    if (y >= t.top - 8 && y <= t.bottom + 8) {
      if (x > t.right - 24) tiles.scrollLeft += 12; else if (x < t.left + 24) tiles.scrollLeft -= 12; // near an end of a long strip it scrolls along
      // (where the tiles would be without the gap, so that it doesn't jump back and forth)
      const at = x - t.left + tiles.scrollLeft, gone = slot.offsetWidth + 7, k = [...tiles.children].indexOf(slot);
      i = all.findIndex((el, n) => at < el.offsetLeft - (n >= k ? gone : 0) + el.offsetWidth / 2);
      if (i < 0) i = all.length;
    }
    if (all[i] ? slot.nextElementSibling !== all[i] : tiles.lastElementChild !== slot) { if (all[i]) all[i].before(slot); else tiles.append(slot); }
    if (i === all.length) tiles.scrollLeft = tiles.scrollWidth; // (the end is in view)
    return true;
  }
  function unhover() {
    if (!over) return;
    over = null;
    slot.remove();
    if (box.classList.contains('peek')) { box.classList.remove('peek'); box.hidden = true; tiles.replaceChildren(); }
    else tiles.style.setProperty('--n', J.els.length);
  }
  // let go there: true when it went in. The clip can be in the strip already: then it's another part of it
  function dropIn(c, x, y) {
    if (!hover(x, y)) return false;
    const i = [...tiles.children].indexOf(slot), left = tiles.scrollLeft;
    unhover();
    c = fresh(c);
    if (!shown()) {
      const same = samePathR(c.path, Q.clip.path), pair = i ? [Q.clip, c] : [c, Q.clip];
      if (same) { ctx.save(); const items = pair.map(clip => ({ clip, edit: undefined })); fill(items, items[i ? 0 : 1]); } else start(pair);
      return true;
    }
    ctx.save();
    const n = { clip: c, edit: undefined };
    J.items.splice(i, 0, n);
    changed();
    tiles.scrollLeft = left;
    const el = J.els[i];
    if (el.offsetLeft + el.offsetWidth > tiles.scrollLeft + tiles.clientWidth) tiles.scrollLeft = el.offsetLeft + el.offsetWidth + 12 - tiles.clientWidth;
    return true;
  }
  // the system's drag
  main.addEventListener('dragover', e => {
    if (!draggedClip()) return;
    if (hover(e.clientX, e.clientY)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
  });
  main.addEventListener('dragleave', e => { if (!main.contains(e.relatedTarget)) unhover(); });
  main.addEventListener('drop', e => { const c = draggedClip(); if (c) { e.preventDefault(); dropIn(c, e.clientX, e.clientY); } });

  let shownFor = null;
  function showOpen(scroll) {
    const now = !Q.clip ? null : cur() || (J.next && samePathR(J.next.clip.path, Q.clip.path) ? J.next : J.items[at(Q.clip.path)]);
    for (const el of J.els) {
      const o = el._x === now;
      el.classList.toggle('on', o);
      if (o && scroll && shownFor !== now) {
        const a = el.offsetLeft - 12, b = el.offsetLeft + el.offsetWidth + 12;
        if (a < tiles.scrollLeft) tiles.scrollLeft = a; else if (b > tiles.scrollLeft + tiles.clientWidth) tiles.scrollLeft = b - tiles.clientWidth;
      }
    }
    shownFor = now;
  }
  // lengths, the size and the little line under the open tile; called with every picture the editor draws
  function frame() {
    const act = on(), edit = Q.level === 'edit' && !!cur();
    $('qtjoinfoot').hidden = !act && !edit;
    $('qtjoinnote').hidden = !cur() || edit; // in Edit the line above the buttons says it
    if (edit && J.line !== 'edit') { J.line = 'edit'; $('qtjointext').textContent = ''; $('qtjoinsize').textContent = 'Changes are only for the joined video'; $('qtjoinsize').classList.remove('over'); }
    if (box.hidden) return;
    let sec = 0, size = 0;
    for (const el of J.els) {
      const s = lenOf(el._x), t = s ? fmtLen(s) : '';
      sec += s; size += sizeOf(el._x);
      if (el._len.textContent !== t) el._len.textContent = t;
      const o = act && isOpen(el._x) && Q.tout > Q.tin;
      el.lastChild.style.width = o ? ctx.part() * 100 + '%' : '0';
    }
    const line = J.adding ? 'Pick from the list' : `${J.items.length} clips  ·  ${fmtLen(sec)}`;
    if (total.textContent !== line) total.textContent = line;
    const playing = J.all && Q.playing;
    if (playAll._on !== playing) { playAll._on = playing; setIco(playAll.firstElementChild, playing ? 'pause' : 'play'); playText.textContent = playing ? 'Pause' : 'Play all'; playAll.title = playing ? '' : 'Play on through the clips from here'; }
    if (act) {
      const l = `${J.items.length} clips joined  ·  ${fmtLen(sec)}|≈ ${fmtSize(size)}|${size > discordBytes()}`;
      if (l !== J.line) {
        J.line = l;
        const [a, b, over] = l.split('|');
        $('qtjointext').textContent = a; $('qtjoinsize').textContent = b;
        $('qtjoinsize').classList.toggle('over', over === 'true');
      }
    }
  }

  // ---------- playing on into the next clip ----------
  // The next clip is opened a few seconds early, off the page, so that the picture and the sound change over at once.
  const nextOf = () => { const i = J.items.indexOf(cur()); return i < 0 ? null : J.items[i + 1] || (Q.loop ? J.items[0] : null); };
  async function ready(x) {
    const c = x.clip, pre = J.pre = { path: c.path, canvas: document.createElement('canvas'), r: null, player: null, session: null, gone: false };
    pre.done = (async () => {
      const r = await T.qtOpen(c.path);
      if (!r.ok || r.saving || pre.gone) return;
      const e = x.edit !== undefined ? x.edit : r.edit;
      pre.player = await GpuPlayer.open(c.path, pre.canvas);
      if (pre.gone) return;
      await pre.player.show(e && e.in ? +e.in : 0);
      if (pre.gone) return;
      const specs = (r.info.groups || []).flatMap(g => g.idx.map(i => ({ key: 't' + i, path: c.path, index: i })));
      if (specs.length) pre.session = await window.ClipAudio.Session.open(specs, ctx.reader);
      pre.r = r;
    })().catch(() => { /* it's opened the usual way then */ }).then(() => { if (pre.gone) shut(pre); });
  }
  function shut(pre) {
    pre.gone = true;
    if (pre.player) { pre.player.close(); pre.player = null; }
    if (pre.session) { pre.session.close(); pre.session = null; }
    if (!Q.clip || !samePathR(Q.clip.path, pre.path)) T.qtClose(pre.path);
  }
  function drop() { const p = J.pre; J.pre = null; if (p) { p.gone = true; p.done.then(() => shut(p)); } }
  // the clip made ready, for the editor's load(); null when there's none (or not finished)
  function taken(path) {
    const p = J.pre;
    if (!p || !samePathR(p.path, path) || !p.r) { drop(); return null; }
    J.pre = null;
    delete p.r.title; // (it may have been renamed since)
    return p;
  }
  // called while playing: true when this took care of the end of the clip
  function tick(left) {
    if (!J.all || !on()) return false;
    const n = nextOf();
    if (n && left < AHEAD && !J.pre && !samePathR(n.clip.path, Q.clip.path)) ready(n);
    if (left > 0.005) return false;
    if (!n) { J.all = false; return false; }
    advance(n);
    return true;
  }
  async function advance(x) {
    if (J.going) return;
    J.going = true;
    try {
      pause();
      if (J.pre && samePathR(J.pre.path, x.clip.path)) await Promise.race([J.pre.done, new Promise(r => setTimeout(r, 1500))]);
      if (!J.all) return;
      if (isOpen(x)) { play(Q.tin); return; }
      if (await go(x, true) === false || !J.all) return;
      if (!isOpen(x)) { J.all = false; return; } // it can't be opened: the message is in the picture's place
      play(Q.tin);
    } finally { J.going = false; }
  }

  return {
    start, end, has, on, cur, hover, unhover, dropIn, keepEdit, frame, render, tick, taken, put,
    take: c => take(cur() && samePathR(Q.clip.path, c.path) ? cur() : J.items[at(c.path)]),
    count: () => J.items.length, items: () => J.items.map(x => x.clip.path), adding: () => J.adding, shown,
    // for main's qt-join: undefined is the clip as it's saved
    edits: () => J.items.map(x => x.edit),
    // the editor loads a clip: its place in the strip, if it has one
    opening: p => (J.cur = J.next && samePathR(J.next.clip.path, p) ? J.next : J.items[at(p)] || null),
    // the list beside the editor: clips in the strip show their place in it
    mark: el => {
      const n = shown() ? J.items.flatMap((x, i) => (samePathR(x.clip.path, el._clip.path) ? [i + 1] : [])) : [];
      if (n.length) el.dataset.join = n.slice(0, 2).join(', ') + (n.length > 2 ? '…' : ''); else delete el.dataset.join;
    },
    // a click on a card there while adding
    pick: c => { if (has(c.path)) { if (J.items.length > 2) take(J.items[at(c.path)]); } else put(c); },
    stopAdding: () => { if (!J.adding) return false; J.adding = false; render(); return true; },
    solo: () => { if (J.all || J.pre) { J.all = false; drop(); } },
    opened: () => { if (J.items.length) render(); },
    // pictures and sound of the timeline, kept while the strip is there
    keep: tab => { if (tab && tab.clip && has(tab.clip.path)) J.kept.set(tab.clip.path, { peaks: tab.peaks, strip: tab.strip, stripW: tab.stripW }); },
    keptFor: p => J.kept.get(p) || {},
    made: () => { J.made = true; },
    // Leaving the editor ends the join. Not copied or exported yet: the clips stay ticked on Home, in this order.
    // Joining them again brings back their trims (start), until the app is closed.
    leave: () => {
      const items = J.items, back = items.length > 1 && !J.made ? paths() : [];
      end();
      if (items.length > 1) J.left = items;
      return back;
    },
    moved: move => { for (const x of new Set([...J.items, ...J.left || [], ...J.was || []])) move(x.clip); if (J.items.length) render(); },
    gone: under => {
      const was = J.items;
      J.items = was.filter(x => !under(x.clip.path));
      if (J.items.length === was.length) return;
      if (!J.items.length) end(); else changed(); // (one left: see render)
      J.was = was;
    },
    // a deleted clip came back (Undo): in its old place, if the strip wasn't changed since
    back: c => {
      const was = J.was, rest = was ? was.filter(x => !samePathR(x.clip.path, c.path)) : [];
      if (!was || rest.length === was.length || (J.items.length ? rest.length !== J.items.length || rest.some((x, n) => x !== J.items[n]) : rest.length > 1)) return;
      fill(was, cur());
    },
    // the clip to open when the open one is deleted
    beside: () => {
      if (!on()) return null;
      const i = Math.max(0, J.items.indexOf(cur())), other = x => !samePathR(x.clip.path, Q.clip.path), x = J.items.slice(i).find(other) || J.items.slice(0, i).reverse().find(other);
      return x ? x.clip : null;
    },
  };
}
