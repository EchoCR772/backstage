// Joining clips in Trim: the strip of clips above the timeline. The open clip is one of them and is trimmed as always
// (each clip keeps its own saved trim, sound and effects); Copy and Export then make one video of them all (main's
// qt-join). The strip only counts while the open clip is in it and Trim is showing: another clip is just that clip.
// Uses the page's shared helpers from app.js / library.js, like quicktrim.mjs.
import { GpuPlayer } from './gpuplayer.mjs';

const MOVE = 5; // pixels before a press on a tile becomes a drag
const AHEAD = 4; // seconds before a clip ends that the next one is made ready

export function createJoin(ctx) {
  const { Q, goClip, play, pause } = ctx;
  const J = { items: [], all: false, adding: false, made: false, pre: null, was: null, going: false, kept: new Map(), els: [], line: '' };
  const box = $('qtjoin');
  const tiles = h('div', 'qj-tiles'), sum = h('div', 'qj-sum'), add = h('button', 'qj-add'), playAll = h('button', 'qj-link');
  const total = h('b'), clear = h('button', 'qj-link', 'Clear'), playText = h('span', '', 'Play all');
  playAll.append(icoSpan('play'), playText);
  const links = h('div');
  links.append(playAll, clear);
  sum.append(total, links);
  box.append(tiles, add, sum);
  clear.title = 'Stop joining (nothing is deleted)';

  const at = p => J.items.findIndex(c => samePathR(c.path, p));
  const has = p => at(p) >= 0;
  const shown = () => J.items.length > 1 && Q.level !== 'edit';
  const on = () => shown() && !!Q.clip && has(Q.clip.path);
  // the library's own copy of a clip knows its latest trim
  const fresh = c => (L.data && L.data.clips.find(x => samePathR(x.path, c.path))) || c;
  const isOpen = c => !!Q.clip && !!Q.info && samePathR(Q.clip.path, c.path);
  function lenOf(c) {
    if (isOpen(c)) return ctx.outLen();
    c = fresh(c);
    const t = trimOf(c);
    return t ? t.len : c.duration || (c.edit && c.edit.dur) || 0;
  }
  function sizeOf(c) {
    const len = lenOf(c), f = fresh(c), dur = isOpen(c) ? Q.dur : f.duration || (f.edit && f.edit.dur) || 0;
    return estSize(f.size || 0, len, dur);
  }

  // ---------- the strip ----------
  function start(clips) {
    drop();
    J.items = clips.slice(); J.was = null; J.all = J.adding = J.made = false; J.kept.clear();
    render();
  }
  function changed() { J.made = false; drop(); render(); }
  function end() {
    drop();
    J.items = []; J.was = null; J.all = J.adding = false; J.kept.clear();
    render();
  }
  function put(c) {
    if (has(c.path) || J.items.length >= JOIN_MAX) return;
    J.items.push(c);
    changed();
    tiles.scrollLeft = tiles.scrollWidth;
  }
  async function take(c) {
    const i = at(c.path);
    if (i < 0) return;
    if (J.items.length <= 2) { // one clip is no join: the strip goes, the other clip stays open
      const other = J.items[1 - i];
      if (isOpen(c)) { if (await goClip(other) === false) return; }
      end();
      return;
    }
    if (isOpen(c) && await goClip(J.items[i + 1] || J.items[i - 1]) === false) return;
    J.items.splice(at(c.path), 1);
    changed();
  }
  function move(c, d) {
    const i = at(c.path), j = i + d;
    if (i < 0 || j < 0 || j >= J.items.length) return;
    J.items.splice(j, 0, J.items.splice(i, 1)[0]);
    changed();
  }
  function open(c) { J.all = false; if (!isOpen(c)) goClip(c); }

  function tile(c, i) {
    const el = h('div', 'qj-tile'), n = h('b', '', String(i + 1)), name = h('span', 'qj-name', c.title || c.gameName || clipTitle(c)), len = h('span', 'qj-len');
    const x = h('button', 'qj-x');
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el._clip = c; el._len = len;
    el.title = clipTitle(c);
    x.title = 'Take out';
    x.append(icoSpan('x'));
    x.onclick = e => { e.stopPropagation(); take(c); };
    x.addEventListener('pointerdown', e => e.stopPropagation());
    el.append(n, name, len, x, h('i', 'qj-at'));
    const pic = knownThumb(c), show = r => { if (r && r.url) { const i = new Image(); i.alt = ''; i.draggable = false; i.src = r.url; el.prepend(i); } };
    if (pic) show(pic); else T.libThumb(c.path).then(r => { keepThumb(c, r); show(r); });
    el.addEventListener('pointerdown', e => grab(e, el));
    el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === el) { e.stopPropagation(); open(c); } });
    el.addEventListener('contextmenu', e => {
      e.preventDefault(); e.stopPropagation();
      const k = at(c.path);
      openMenu(e.clientX, e.clientY, [
        { icon: 'back', text: 'Move Left', run: () => move(c, -1), disabled: k < 1 },
        { icon: 'fwd', text: 'Move Right', run: () => move(c, 1), disabled: k > J.items.length - 2 },
        '-',
        { icon: 'x', text: 'Take Out', run: () => take(c) },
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
      if (!dragging) { if (ev.type === 'pointerup') open(el._clip); return; }
      J.items = [...tiles.children].map(t => t._clip);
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
  clear.onclick = () => end();
  playAll.onclick = () => {
    if (J.all && Q.playing) { pause(); return; }
    J.all = true;
    const last = J.items[J.items.length - 1];
    if (isOpen(last) && Q.t >= Q.tout - 0.05) advance(J.items[0]); else if (!on()) advance(J.items[0]); else play();
  };

  function render() {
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
  }
  let shownFor = null;
  function showOpen(scroll) {
    for (const el of J.els) {
      const o = !!Q.clip && samePathR(el._clip.path, Q.clip.path);
      el.classList.toggle('on', o);
      if (o && scroll && shownFor !== Q.clip.path) {
        const a = el.offsetLeft - 12, b = el.offsetLeft + el.offsetWidth + 12;
        if (a < tiles.scrollLeft) tiles.scrollLeft = a; else if (b > tiles.scrollLeft + tiles.clientWidth) tiles.scrollLeft = b - tiles.clientWidth;
      }
    }
    shownFor = Q.clip && Q.clip.path;
  }
  // lengths, the size and the little line under the open tile; called with every picture the editor draws
  function frame() {
    const act = on();
    $('qtjoinfoot').hidden = !act;
    if (box.hidden) return;
    let sec = 0, size = 0;
    for (const el of J.els) {
      const s = lenOf(el._clip), t = s ? fmtLen(s) : '';
      sec += s; size += sizeOf(el._clip);
      if (el._len.textContent !== t) el._len.textContent = t;
      const o = act && isOpen(el._clip) && Q.tout > Q.tin;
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
  const nextOf = () => { const i = Q.clip ? at(Q.clip.path) : -1; return i < 0 ? null : J.items[i + 1] || (Q.loop ? J.items[0] : null); };
  async function ready(c) {
    const pre = J.pre = { path: c.path, canvas: document.createElement('canvas'), r: null, player: null, session: null, gone: false };
    pre.done = (async () => {
      const r = await T.qtOpen(c.path);
      if (!r.ok || r.saving || pre.gone) return;
      const e = r.edit;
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
    if (n && left < AHEAD && !J.pre) ready(n);
    if (left > 0.005) return false;
    if (!n) { J.all = false; return false; }
    advance(n);
    return true;
  }
  async function advance(c) {
    if (J.going) return;
    J.going = true;
    try {
      pause();
      if (J.pre && samePathR(J.pre.path, c.path)) await Promise.race([J.pre.done, new Promise(r => setTimeout(r, 1500))]);
      if (!J.all) return;
      if (isOpen(c)) { play(Q.tin); return; }
      if (await goClip(c, true) === false || !J.all) return;
      if (!isOpen(c)) { J.all = false; return; } // it can't be opened: the message is in the picture's place
      play(Q.tin);
    } finally { J.going = false; }
  }

  return {
    start, end, has, on, frame, render, tick, taken, put, take,
    count: () => J.items.length, items: () => J.items.map(c => c.path), adding: () => J.adding, shown,
    // the list beside the editor: clips in the strip show their place in it
    mark: el => { const i = shown() ? at(el._clip.path) : -1; if (i >= 0) el.dataset.join = i + 1; else delete el.dataset.join; },
    // a click on a card there while adding
    pick: c => { if (has(c.path)) { if (J.items.length > 2) take(c); } else put(c); },
    stopAdding: () => { if (!J.adding) return false; J.adding = false; render(); return true; },
    solo: () => { if (J.all || J.pre) { J.all = false; drop(); } },
    opened: () => { if (J.items.length) render(); },
    // pictures and sound of the timeline, kept while the strip is there
    keep: tab => { if (tab && tab.clip && has(tab.clip.path)) J.kept.set(tab.clip.path, { peaks: tab.peaks, strip: tab.strip, stripW: tab.stripW }); },
    keptFor: p => J.kept.get(p) || {},
    made: () => { J.made = true; },
    // leaving the editor ends the join. Not copied or exported yet: the clips stay ticked on Home, in this order
    leave: () => { const back = J.items.length > 1 && !J.made ? J.items.map(c => c.path) : []; end(); return back; },
    moved: move => { for (const c of J.items) move(c); if (J.items.length) render(); },
    gone: under => {
      const was = J.items;
      J.items = was.filter(c => !under(c.path));
      if (J.items.length === was.length) return;
      if (J.items.length < 2) end(); else changed();
      J.was = was;
    },
    // a deleted clip came back (Undo): in its old place, if the strip wasn't changed since
    back: c => {
      const was = J.was, i = was ? was.findIndex(x => samePathR(x.path, c.path)) : -1, rest = i < 0 ? [] : was.filter((_, n) => n !== i);
      if (i < 0 || (rest.length > 1 ? rest.length !== J.items.length || rest.some((x, n) => x !== J.items[n]) : J.items.length)) return;
      J.items = was.slice(); J.was = null;
      changed();
    },
    beside: () => { const i = on() ? at(Q.clip.path) : -1; return i < 0 ? null : J.items[i + 1] || J.items[i - 1]; },
  };
}
