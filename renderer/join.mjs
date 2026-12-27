// Joining clips: in Trim a strip of clips above the timeline, in Edit one after another on V1 (fx.mjs draws them from
// layout()). The open clip is one of them and is trimmed and edited as always; Copy and Export then make one video of
// them all (main's qt-join). A clip goes in as it's saved (trim, sound, speed, effects); what's changed on it from then
// on is the join's own and never saved with the clip, so a clip can also be in it twice with different parts. The join
// only counts while the open clip is in it: another clip is just that clip.
//
// What's added on top of a clip (text, music...) belongs to that clip and moves with it. With `on` it runs on past the
// clip's end, over the ones after it (carried). A sound that does stays where it is when the clips under it change
// places (mutate).
// From two clips on it saves itself as a draft (drafts.js) with every change, until it's exported.
// Uses the page's shared helpers from app.js / library.js, like quicktrim.mjs.
import { GpuPlayer } from './gpuplayer.mjs';
import { cutPts, emptyFx, keptTracks } from './fx.mjs';

const MOVE = 5; // pixels before a press on a tile becomes a drag
const STEPS = 100; // undo steps
const AHEAD = 4; // seconds before a clip ends that the next one is made ready

export function createJoin(ctx) {
  const { Q, goClip, play, pause } = ctx;
  // items: [{ clip, edit (undefined: as saved with the clip, null: the whole clip) }]
  // cur: the one that's open; next: the one being opened
  // run: counts the strips, so that a message's Undo knows whether its own is still there
  // rec: what it's saved as: { id, name, done (exported), body (what was saved last), lost (clips that are missing now) }
  const J = { items: [], cur: null, next: null, rec: null, wasRec: null, saving: 0, all: false, adding: false, pre: null, was: null, going: false, kept: new Map(), els: [], line: '',
    hist: [], future: [], snap: null, quiet: false, at: null, run: 0 };
  const entry = (clip, edit) => ({ clip, edit });
  const box = $('qtjoin');
  const tiles = h('div', 'qj-tiles'), sum = h('div', 'qj-sum'), add = h('button', 'qj-add'), playAll = h('button', 'qj-link');
  const total = h('b'), clear = h('button', 'qj-link', 'Clear'), playText = h('span', '', 'Play all');
  playAll.append(icoSpan('play'), playText);
  const links = h('div');
  links.append(playAll, clear);
  sum.append(total, links);
  box.append(tiles, add, sum);
  $('etlclips').onclick = () => { const x = J.items.includes(J.last) ? J.last : J.items[0]; if (x) go(x); };
  clear.title = 'Stop combining (the clips stay)';

  const at = p => J.items.findIndex(x => samePathR(x.clip.path, p));
  const has = p => at(p) >= 0;
  const joined = () => J.items.length > 1;
  const shown = () => joined() && Q.level !== 'edit'; // the strip
  const on = () => joined() && !!Q.clip && has(Q.clip.path);
  // the library's own copy of a clip knows its latest trim
  const fresh = c => (L.data && L.data.clips.find(x => samePathR(x.path, c.path))) || c;
  // the open clip's place in the strip: what's changed goes there. Null when the open clip is only itself
  const cur = () => (J.cur && Q.clip && samePathR(J.cur.clip.path, Q.clip.path) ? J.cur : null);
  const isOpen = x => !!Q.info && cur() === x;
  const editOf = x => (x.edit !== undefined ? x.edit : fresh(x.clip).edit || null);
  // two saved edits, compared (what main adds to one, and the effects' pictures, don't count)
  const sig = e => { if (!e) return ''; const { at, clip, twins, ...x } = e; return JSON.stringify(x, (k, v) => (k === 'png' || k === 'sig' ? undefined : (k === 'vtracks' || k === 'atracks') && Array.isArray(v) ? keptTracks(v) : v)); };
  function keepEdit(x, e) {
    if (x.edit === undefined && sig(e) === sig(fresh(x.clip).edit)) return;
    x.edit = e;
  }
  function lenOf(x) {
    if (isOpen(x)) return ctx.outLen();
    const m = metas.get(keyOf(x.clip.path)), f = fresh(x.clip), c = { ...f, duration: f.duration || (m && m.dur), edit: editOf(x) }, t = trimOf(c);
    return t ? t.len : c.duration || (c.edit && c.edit.dur) || 0;
  }
  function sizeOf(x) {
    const len = lenOf(x), f = fresh(x.clip), dur = isOpen(x) ? Q.dur : f.duration || (f.edit && f.edit.dur) || 0;
    return estSize(f.size || 0, len, dur);
  }

  // ---------- one after another: where each clip is ----------
  // Edit shows every clip, so main keeps their files open meanwhile (for pictures and waveforms), and what's known about
  // a file (its length, size and sounds) is kept here.
  const keyOf = p => String(p).toLowerCase();
  const id = () => Math.random().toString(36).slice(2, 9);
  const metas = new Map(), held = new Set();
  let freed = [], learning = null;
  const holds = p => held.has(keyOf(p)) || (joined() && Q.level === 'edit' && has(p));
  function hold() {
    freed = [];
    const want = joined() && Q.level === 'edit';
    for (const p of [...held]) if (!want || !has(p)) { held.delete(p); metas.delete(p); if (!Q.clip || !samePathR(Q.clip.path, p)) freed.push(T.qtClose(p)); }
    if (want && !learning && J.items.some(x => !held.has(keyOf(x.clip.path)))) learning = learn().finally(() => { learning = null; });
  }
  async function know(p) {
    const r = await T.qtOpen(p);
    if (!r.ok || r.saving) { metas.set(keyOf(p), { bad: true, groups: [] }); return; }
    const i = r.info, mute = new Set(r.silent || []);
    metas.set(keyOf(p), { dur: i.duration || 0, width: i.width, height: i.height, info: i, groups: (i.groups || []).map(g => ({ ...g, silent: g.idx.length > 0 && g.idx.every(n => mute.has(n)) })) });
  }
  async function learn() {
    for (;;) {
      const x = joined() && Q.level === 'edit' && J.items.find(y => !held.has(keyOf(y.clip.path)));
      if (!x) return;
      const p = x.clip.path;
      held.add(keyOf(p));
      await know(p);
      if (!holds(p) || !joined()) { held.delete(keyOf(p)); metas.delete(keyOf(p)); if (!Q.clip || !samePathR(Q.clip.path, p)) T.qtClose(p); } else ctx.redraw();
    }
  }
  const shape = f => ({ ...emptyFx(), ...f });
  // One clip as the timeline needs it: its part (in, out: clip time; a, b: its own timeline's time, with its map m),
  // effects and sounds. saved: as it's kept in the join, also when it's the open one.
  function view(x, saved) {
    const p = x.clip.path;
    if (!saved && isOpen(x)) return { x, path: p, open: true, ...ctx.view() };
    const e = editOf(x), mt = metas.get(keyOf(p)), f = fresh(x.clip), dur = (isOpen(x) && Q.dur) || (mt && mt.dur) || f.duration || (e && e.dur) || 0;
    let v = x.view;
    if (!v || v.e !== e || v.dur !== dur || v.mt !== mt) {
      const lo = e && e.in != null ? +e.in : 0, hi = Math.min(dur, e && e.out != null ? +e.out : dur), m = TimeMap.build(e && e.fx && e.fx.layers, (e && e.speed) || 1, dur);
      v = x.view = { e, dur, mt, m, in: lo, out: hi, a: m.toOut(lo), b: m.toOut(hi), fx: shape(e && e.fx),
        groups: mt ? mt.groups.map(g => { const a = e && e.audio && e.audio[g.key]; return { ...g, vol: a && a.vol != null ? +a.vol : 1, mute: !!(a && a.mute) }; }) : [] };
    }
    return { ...v, x, path: p };
  }
  // all of them (or in another order, while one is dragged): each starts where the one before ends
  function layout(order, saved) {
    return !joined() || (!saved && !J.items.includes(cur())) ? null : place(order || J.items, saved);
  }
  function place(items, saved) {
    const list = items.map(x => view(x, saved));
    let total = 0;
    for (const v of list) { v.at = total; v.len = Math.max(0, v.b - v.a); total += v.len; }
    return { list, i: list.findIndex(v => v.x === cur()), total };
  }
  const hiddenIn = (v, l) => l.hidden || (v.fx.vtracks[l.track | 0] || {}).hidden;
  const mutedIn = (v, s) => s.mute || (v.fx.atracks[s.track | 0] || {}).mute;
  const added = l => l.type !== 'zoom' && !TimeMap.TYPES.includes(l.type);
  // a sound that starts before the clip's own start plays from there
  function fromStart(s, a) {
    if (s.at >= a) return s;
    const d = a - s.at;
    return { ...s, at: a, from: s.from + d, pts: s.pts && s.pts.length ? cutPts(s.pts, d, s.to - s.from) : [] };
  }
  // what the clips before number i run on with over it, in its own time
  function carried(lay, i) {
    const out = { layers: [], sounds: [] }, t = lay.list[i];
    for (const v of lay.list.slice(0, i)) {
      const d = v.at - v.a - (t.at - t.a);
      for (const l of v.fx.layers) if (l.on && added(l) && !hiddenIn(v, l) && l.end + d > t.a + 0.001) out.layers.push({ ...l, start: Math.max(l.start, v.a) + d, end: l.end + d });
      for (const o of v.fx.sounds) if (o.on && !mutedIn(v, o)) { const s = fromStart(o, v.a); if (s.at + d + s.to - s.from > t.a + 0.001) out.sounds.push({ ...s, at: s.at + d }); }
    }
    return out;
  }
  // changes one clip's edit in the join (a copy: undo keeps the old one)
  function give(x, fn) {
    const v = view(x, true), e = editOf(x) ? structuredClone(editOf(x)) : { in: 0, out: v.dur, dur: v.dur, audio: {} };
    e.audio = e.audio || {};
    e.fx = shape(e.fx);
    fn(e, v);
    keepEdit(x, e);
  }
  const others = fn => { for (const x of J.items) if (x !== cur()) give(x, fn); };
  // [[clip, sound row]]: muted or not, in the clips that aren't open
  function muteRows(rows, mute) { for (const [x, key] of rows) give(x, e => { e.audio[key] = { vol: 1, ...e.audio[key], mute }; }); }

  // Changes to the clips themselves (order, one more, one less, cut in two). A sound that runs on stays where it is in
  // the video: it moves over to whichever clip is there now.
  function mutate(fn) {
    ctx.save();
    const c = cur(), was = c && c.edit, lay = layout(null, true), songs = [];
    if (lay) for (const v of lay.list) for (const o of v.fx.sounds) if (o.on) { const s = fromStart(o, v.a); songs.push({ x: v.x, s, g: v.at + s.at - v.a }); }
    fn();
    for (const { x, s, g } of songs) {
      const now = layout(null, true);
      if (!now) break;
      const home = now.list.find(v => v.x === x), to = now.list.find(v => g >= v.at - 1e-6 && g < v.at + v.len - 1e-6);
      if (!to || (home === to && Math.abs(home.at + s.at - home.a - g) < 0.0005)) continue;
      if (home) give(x, e => { e.fx.sounds = e.fx.sounds.filter(y => y.id !== s.id); });
      give(to.x, e => e.fx.sounds.push({ ...s, at: g - to.at + to.a }));
    }
    settle();
    if (c && J.items.includes(c) && c.edit !== was) ctx.restore(editOf(c));
    changed();
  }
  // two things on one track in the same place now: the one that runs on goes to a free track
  function settle() {
    const lay = layout(null, true);
    if (!lay) return;
    for (const [k, start, end] of [['layers', l => l.start, l => l.end], ['sounds', s => s.at, s => s.at + s.to - s.from]]) {
      const all = lay.list.flatMap(v => v.fx[k].filter(l => k === 'sounds' || added(l)).map(l => {
        const d = v.at - v.a, s = Math.max(start(l), v.a) + d, e = (l.on ? end(l) : Math.min(end(l), v.b)) + d;
        return { v, l, s, e, track: l.track | 0 };
      })).filter(o => o.e > o.s + 1e-6);
      const placed = all.filter(o => !o.l.on), clash = (o, t) => placed.some(p => p.track === t && p.s < o.e - 1e-6 && p.e > o.s + 1e-6);
      for (const o of all.filter(p => p.l.on)) {
        let t = o.track;
        if (clash(o, t)) { t = 0; while (clash(o, t)) t++; give(o.v.x, e => { e.fx[k].find(y => y.id === o.l.id).track = t; }); }
        placed.push({ ...o, track: t });
      }
    }
  }
  // Cut in two at t (clip time): the same clip twice, the first up to there and the second from there. What was added
  // stays with the half it starts in, and runs on from the first one over the second.
  function split(x, t) {
    const v = view(x, true);
    // (what's left of each half, without what's cut out: right after a cut out part there can be nothing before it)
    const left = (a, b) => v.m.between(a, b).reduce((n, g) => n + g.c1 - g.c0, 0);
    if (J.items.length >= JOIN_MAX || !(left(v.in, t) > 0.1 && left(t, v.out) > 0.1)) return false;
    ctx.save();
    const o = v.m.toOut(t), start = l => (l.path !== undefined ? l.at : l.start), end = l => (l.path !== undefined ? l.at + l.to - l.from : l.end);
    mutate(() => {
      const e = editOf(x) ? structuredClone(editOf(x)) : { in: v.in, out: v.out, dur: v.dur, audio: {} };
      const f = shape(e.fx), one = { ...e, out: t }, two = structuredClone({ ...e, in: t });
      const mine = (l, first) => !added(l) || (start(l) < o) === first;
      const cut = first => ({ ...structuredClone(f), layers: structuredClone(f.layers.filter(l => mine(l, first))), sounds: structuredClone(f.sounds.filter(l => mine(l, first))) });
      one.fx = cut(true); two.fx = cut(false);
      for (const l of [...one.fx.layers.filter(added), ...one.fx.sounds]) if (!l.on && end(l) > o + 0.01) {
        if (l.path !== undefined) l.to = Math.min(l.to, l.from + v.b - l.at); else l.end = Math.min(l.end, v.b);
        l.on = true;
      }
      for (const l of two.fx.layers) if (!added(l)) l.id = id();
      const fd = f.fades || {}, keep = (...ks) => Object.fromEntries(ks.filter(k => fd[k]).map(k => [k, fd[k]]));
      one.fx.fades = keep('vin', 'ain'); two.fx.fades = keep('vout', 'aout');
      const n = entry(x.clip);
      keepEdit(x, one); keepEdit(n, two);
      J.items.splice(J.items.indexOf(x) + 1, 0, n);
    });
    return true;
  }
  // For main's qt-join: each clip's edit. What runs on is added to the clips it runs over, with its picture drawn at
  // that clip's size.
  async function forExport(items = J.items) {
    const out = [];
    // (looked up again when the file isn't kept open: it can have been replaced by a shorter one since)
    const asked = [...new Set(items.map(x => x.clip.path))].filter(p => !metas.get(keyOf(p)) || !held.has(keyOf(p)));
    for (const p of asked) { await know(p); if (!holds(p) && !(Q.clip && samePathR(Q.clip.path, p))) T.qtClose(p); }
    const lay = place(items, true);
    for (const [i, x] of items.entries()) {
      const v = lay.list[i], on = carried(lay, i), mt = metas.get(keyOf(x.clip.path));
      const bare = v.fx.layers.some(l => ctx.needsPic(l) && !l.png);
      if (!on.layers.length && !on.sounds.length && !bare) { out.push(x.edit); continue; }
      const e = editOf(x) ? structuredClone(editOf(x)) : { in: v.in, out: v.out, dur: v.dur, audio: {} };
      e.fx = shape(e.fx);
      e.fx.layers = [...e.fx.layers.filter(l => !added(l) || !hiddenIn(v, l)), ...on.layers.map(l => ({ ...structuredClone(l), start: Math.max(l.start, v.a) }))];
      e.fx.sounds = [...e.fx.sounds.filter(s => !mutedIn(v, s)), ...on.sounds.map(s => ({ ...structuredClone(fromStart(s, v.a)), on: true }))];
      e.fx.vtracks = []; e.fx.atracks = [];
      await ctx.draw(e.fx.layers, mt.width ? mt : Q.info || { width: 1920, height: 1080 }, e.fx.crop);
      out.push(e);
    }
    return out;
  }

  // ---------- undo ----------
  // One history for all of it, in Trim and Edit alike: which clips, in which order, and each one's edit.
  const shot = () => ({ items: J.items.map(x => ({ x, edit: x.edit })), cur: cur() });
  const sameEdit = (a, b) => a === b || (a !== undefined && b !== undefined && sig(a) === sig(b));
  function note() {
    if (!joined() || J.quiet) return;
    const s = shot(), w = J.snap;
    if (w && (w.items.length !== s.items.length || s.items.some((p, i) => p.x !== w.items[i].x || !sameEdit(p.edit, w.items[i].edit)))) {
      J.hist.push(w);
      if (J.hist.length > STEPS) J.hist.shift();
      J.future = [];
    }
    J.snap = s;
    ctx.tools();
    storeSoon();
  }
  async function back(from, to) {
    if (J.quiet || J.going || Q.goal || Q.exporting) return;
    ctx.save(); note();
    if (!from.length) return;
    const s = from.pop();
    J.quiet = true;
    try {
      drop();
      if (s.before) { // it was one clip
        const b = s.before, x = J.items.find(y => samePathR(y.clip.path, b.path));
        if (x && !isOpen(x) && await go(x, true) === false) return;
        J.items = []; J.cur = J.next = J.was = null; J.hist = []; J.future = []; J.snap = null;
        forget();
        ctx.holding();
        ctx.goBack(b);
        render();
        return;
      }
      to.push(J.snap);
      const c = cur(), had = new Map(J.items.map(x => [x, x.edit]));
      for (const p of s.items) p.x.edit = p.edit;
      J.items = s.items.map(p => p.x);
      const diff = J.items.filter(x => had.has(x) && !sameEdit(had.get(x), x.edit)), stays = c && J.items.includes(c);
      if (stays && diff.includes(c)) ctx.restore(editOf(c));
      // the clip the change was on is shown
      const next = stays ? (diff.length && !diff.includes(c) ? diff[0] : null) : diff[0] || (J.items.includes(s.cur) ? s.cur : J.items[0]);
      if (next) await go(next, true);
      J.snap = s;
      render();
      ctx.tools();
      storeSoon();
    } finally { J.quiet = false; }
  }
  const undo = () => back(J.hist, J.future), redo = () => back(J.future, J.hist);

  // ---------- saved as a draft ----------
  const plain = e => (e ? JSON.parse(sig(e)) : null); // (its pictures are drawn again when it's made)
  function parts() {
    const mine = J.items.map(x => { const m = metas.get(keyOf(x.clip.path)); return { path: x.clip.path, edit: plain(editOf(x)), dur: (isOpen(x) && Q.dur) || fresh(x.clip).duration || (m && m.dur) || 0 }; }), all = mine.slice();
    for (const l of J.rec.lost) all.splice(Math.min(l.i, all.length), 0, l.part); // (missing clips keep their place)
    return { all, at: Math.max(0, all.indexOf(mine[J.items.indexOf(cur() || J.last)])) };
  }
  const bodyOf = (list = parts().all) => JSON.stringify(list.map(x => [x.path, x.edit]));
  function storeSoon() { clearTimeout(J.saving); J.saving = setTimeout(store, 300); }
  // place: also when only the place in it changed (which clip is open, and where)
  function store(place, now) {
    clearTimeout(J.saving); J.saving = 0;
    if (!joined()) return;
    if (!J.rec) J.rec = { id: newDraftId(), name: null, done: false, body: '', lost: [] };
    const { all, at } = parts(), body = bodyOf(all), same = body === J.rec.body;
    if (same && (J.rec.done || !place)) return;
    if (J.rec.done) J.rec = { ...J.rec, id: newDraftId(), done: false }; // changed after the export: that's a new one
    J.rec.body = body;
    saveDraft({ id: J.rec.id, name: J.rec.name, done: false, level: Q.level, at, t: cur() && Q.info ? Q.t : 0, items: all }, now);
  }
  // it isn't one any more: cleared, or back to one clip (an exported one stays known)
  function forget() {
    clearTimeout(J.saving); J.saving = 0;
    const r = J.rec;
    J.rec = null;
    if (r && !r.done) dropDraft(r.id);
    return r;
  }
  // A saved one, as it was left. A clip that's missing keeps its place in it, for when it's back.
  function resume(r) {
    const items = [], lost = [], other = [];
    let open = null;
    r.items.forEach((x, i) => {
      const clip = draftClip(x.path);
      if (!clip) { lost.push({ i, part: x }); return; }
      const e = draftEdit(x, clip);
      if (e === undefined) other.push(clipTitle(clip));
      items.push(entry(clip, e === undefined || sig(e) === sig(clip.edit) ? undefined : e));
      if (i === r.at) open = items[items.length - 1];
    });
    if (items.length < 2) return null;
    fill(items, null, false, { id: r.id, name: r.name, done: r.done, body: '', lost });
    J.rec.body = bodyOf();
    clearTimeout(J.saving); J.saving = 0;
    J.last = J.next = open || items[0];
    if (other.length) libToast(`${other.length === 1 ? `${other[0]} is` : `${other.length} clips are`} a different file now, so ${other.length === 1 ? 'its trim starts' : 'their trims start'} over.`, '', { ms: 8000 });
    J.at = open ? r.t : null;
    return J.next.clip;
  }

  // opens one of them at a moment of it (clip time); the picture that's there stays until the new one is ready
  async function goItem(x, t) {
    if (isOpen(x)) { ctx.seek(t); return true; }
    if (!Q.clip || !samePathR(Q.clip.path, x.clip.path)) {
      if (!J.pre || !samePathR(J.pre.path, x.clip.path)) { drop(); ready(x, t); }
      const p = J.pre;
      await Promise.race([p.done, new Promise(r => setTimeout(r, 1500))]);
      if (p.player) await p.player.show(t);
    }
    J.at = t;
    try { return await go(x, true) !== false && isOpen(x); } finally { J.at = null; }
  }

  // ---------- the strip ----------
  // new strip, or one that's back: the open clip takes its place in it
  // begun: made from the clip that's open: undo can go back to only that clip
  function fill(items, open, begun, rec) {
    drop();
    if (J.saving) store(); // (the one that was here)
    ctx.save(); // (the open clip's last change is still its own)
    const before = begun ? ctx.before() : null;
    J.items = items; J.rec = rec || null; J.was = null; J.all = J.adding = false; J.kept.clear(); J.run++;
    J.cur = Q.clip ? open || items[at(Q.clip.path)] || null : null;
    J.hist = before ? [{ before }] : []; J.future = []; J.snap = null;
    // changes from Edit that aren't saved yet come along, and stay unsaved with the clip itself
    if (before && before.held && cur()) keepEdit(J.cur, before.held);
    else if (Q.info && cur() && J.cur.edit !== undefined) ctx.show(J.cur.edit);
    ctx.holding();
    render();
    note();
  }
  // the same clips in the same order as a draft: that one goes on
  function start(clips) {
    const once = r => r.items.filter((x, i) => r.items.findIndex(y => samePathR(y.path, x.path)) === i); // (one can be in it twice)
    const is = r => once(r).length === clips.length && once(r).every((x, i) => samePathR(x.path, clips[i].path));
    const r = drafts().filter(is).sort((a, b) => b.changed - a.changed)[0], open = r && resume(r);
    if (open) { libToast('Picked up from Drafts.', '', { text: 'Start Over', run: () => { if (J.rec && J.rec.id === r.id && joined() && !Q.exporting) startOver(clips); } }); return open; }
    fill(clips.map(c => entry(c)));
    return clips[0];
  }
  // the draft goes and its clips start afresh; Undo brings it back as it was
  async function startOver(clips) {
    ctx.save(); // (the last change is still the old one's)
    const old = letGo();
    await again(clips);
    const run = J.run, n = J.hist.length;
    libToast('Started over.', '', { text: 'Undo', run: async () => {
      if (Q.exporting) { saveDraft(old); return; }
      if (J.run !== run || !Q.clip) { saveDraft(old); renderGrid(false, true); libToast('The draft is back.'); return; }
      ctx.save();
      if (J.hist.length === n) forget(); else store(); // (changed since: then it's a draft of its own)
      end();
      saveDraft(old);
      if (!resume(old)) return;
      const x = J.next;
      J.next = null;
      await goItem(x, old.t || 0);
    } });
  }
  // the draft as it is now, which isn't one any more
  function letGo() {
    store(true);
    const id = J.rec && !J.rec.done && J.rec.id, r = id && D.list.find(x => x.id === id);
    forget();
    return r || null;
  }
  // from the start: each clip as it's saved
  async function again(clips) {
    const items = clips.map(c => entry(fresh(c))), here = Q.clip && items.find(x => samePathR(x.clip.path, Q.clip.path));
    J.cur = null; // (its last change was the old one's)
    fill(items, here || null);
    if (here && Q.info) ctx.show(fresh(here.clip).edit || null);
    if (items[0] !== here) await go(items[0], true);
  }
  function changed() { drop(); render(); note(); }
  // the strip goes; the clip that stays open is itself again, as it's saved
  function end() {
    drop();
    const x = cur();
    if (x) ctx.save(); // (the last change was still the strip's)
    if (J.saving) store();
    J.items = []; J.rec = null; J.cur = J.next = J.was = null; J.all = J.adding = false; J.kept.clear(); J.run++;
    J.hist = []; J.future = []; J.snap = null;
    if (x && x.edit !== undefined && Q.info) ctx.show(fresh(x.clip).edit || null);
    ctx.holding();
    render();
  }
  // the same with a way back
  function endUndo(text) {
    ctx.save();
    const x = cur(), all = J.items, rec = J.rec, old = letGo();
    end();
    const run = J.run;
    libToast(text, '', { text: 'Undo', run: () => {
      if (J.run === run && Q.clip) fill(all, x && samePathR(x.clip.path, Q.clip.path) ? x : null, false, rec && (rec.done ? rec : { ...rec, body: '' }));
      else if (old) { saveDraft(old); renderGrid(false, true); libToast('The draft is back.'); } // (something else is open now)
    } });
  }
  function put(c) {
    if (has(c.path) || J.items.length >= JOIN_MAX) return;
    ctx.save();
    const x = entry(c);
    J.items.push(x);
    if (Q.clip && samePathR(Q.clip.path, c.path)) J.cur = x;
    changed();
    tiles.scrollLeft = tiles.scrollWidth;
  }
  // the same clip once more, right after this one, as it's trimmed now
  function twice(x) {
    if (J.items.length >= JOIN_MAX) return;
    mutate(() => {
      const e = x.edit && structuredClone(x.edit), f = e && e.fx;
      // (what runs on isn't doubled: it's over this one already)
      if (f) for (const k of ['layers', 'sounds']) { f[k] = f[k].filter(l => !l.on); for (const l of f[k]) l.id = id(); }
      J.items.splice(J.items.indexOf(x) + 1, 0, entry(x.clip, e));
    });
  }
  async function take(x) {
    const i = J.items.indexOf(x);
    if (i < 0) return;
    if (J.items.length <= 2) { // one clip is no join: the strip goes, the other clip stays open
      if (isOpen(x) && await go(J.items[1 - i], Q.level === 'edit') === false) return;
      endUndo('Only one clip left.');
      return;
    }
    if (isOpen(x) && await go(J.items[i + 1] || J.items[i - 1], Q.level === 'edit') === false) return;
    mutate(() => { J.items = J.items.filter(y => y !== x); });
  }
  function move(x, d) {
    const i = J.items.indexOf(x), j = i + d;
    if (i < 0 || j < 0 || j >= J.items.length) return;
    mutate(() => J.items.splice(j, 0, J.items.splice(i, 1)[0]));
  }
  // opens one of them; false when the editor stays where it is
  async function go(x, playing) {
    if (isOpen(x)) return;
    if (cur() && Q.info && samePathR(Q.clip.path, x.clip.path)) { // another part of the same clip: nothing to load
      if (Q.exporting) return false;
      if (!playing) drop();
      ctx.save();
      J.cur = x;
      ctx.show(editOf(x), J.at);
      render();
      return;
    }
    J.next = x;
    try { return await goClip(x.clip, playing); } finally { if (J.next === x) J.next = null; }
  }
  function open(x) { J.all = false; go(x); }

  function tile(x, i) {
    const c = fresh(x.clip), el = h('div', 'qj-tile'), n = h('b', '', String(i + 1)), name = h('span', 'qj-name', c.title || c.gameName || clipTitle(c)), len = h('span', 'qj-len');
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
      openMenu(e.clientX, e.clientY, menu(x));
    });
    return el;
  }
  // one of the clips' menu: on its tile, and on V1 in Edit
  function menu(x) {
    const k = J.items.indexOf(x);
    return [
      { icon: 'back', text: 'Move Left', run: () => move(x, -1), disabled: k < 1 },
      { icon: 'fwd', text: 'Move Right', run: () => move(x, 1), disabled: k > J.items.length - 2 },
      '-',
      { icon: 'copy', text: 'Add Again', run: () => twice(x), disabled: J.items.length >= JOIN_MAX },
      { icon: 'x', text: 'Take Out', run: () => take(x) },
    ];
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
      const order = [...tiles.children].map(t => t._x);
      box.classList.remove('sorting');
      mutate(() => { J.items = order; });
    };
    window.addEventListener('pointermove', step); window.addEventListener('pointerup', stop); window.addEventListener('pointercancel', stop);
  }
  tiles.addEventListener('wheel', e => { if (tiles.scrollWidth > tiles.clientWidth && !e.shiftKey && e.deltaY) { e.preventDefault(); tiles.scrollLeft += e.deltaY; } }, { passive: false });

  add.onclick = () => {
    if (Q.clip && !has(Q.clip.path)) { put(Q.clip); return; }
    J.adding = !J.adding;
    render();
  };
  clear.onclick = () => endUndo('Combined video cleared.');
  playAll.onclick = () => {
    if (J.all && Q.playing) { pause(); return; }
    J.all = true;
    const last = J.items[J.items.length - 1];
    if (isOpen(last) && ctx.atEnd(0.05)) advance(J.items[0]); else if (!on()) advance(J.items[0]); else play();
  };

  function render() {
    const held = over; // (a clip is being held over the strip)
    unhover();
    if (J.items.length === 1) { end(); return; } // (the others were deleted)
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
    hold();
    ctx.redraw();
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
  const slot = h('div', 'qj-slot', 'Drop to combine');
  const main = document.querySelector('.qt-main');
  let over = null; // where the mouse is while the gap is showing
  const canDrop = () => !!Q.info && !Q.exporting && J.items.length < JOIN_MAX && !document.body.classList.contains('qtfull');
  function hover(x, y) {
    const inside = el => { const r = el.getBoundingClientRect(); return x >= r.left && x < r.right && y >= r.top && y < r.bottom; };
    const edit = Q.level === 'edit', tl = edit && inside($('qtetl'));
    if (!canDrop() || !(tl || inside(main))) { unhover(); return false; }
    // in Edit the place is marked on V1: where two clips meet, or the end (also when it's over the picture)
    if (edit) { over = [x, y]; J.gap = ctx.mark(tl ? x : null); return true; }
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
    if (J.gap != null) { J.gap = null; ctx.mark(); return; }
    slot.remove();
    if (box.classList.contains('peek')) { box.classList.remove('peek'); box.hidden = true; tiles.replaceChildren(); }
    else tiles.style.setProperty('--n', J.els.length);
  }
  // let go there: true when it went in. The clip can be in the strip already: then it's another part of it
  function dropIn(c, x, y) {
    if (!hover(x, y)) return false;
    const edit = Q.level === 'edit', i = edit ? J.gap : [...tiles.children].indexOf(slot), left = tiles.scrollLeft;
    unhover();
    c = fresh(c);
    if (edit ? !on() : !shown()) {
      const old = J.items, rec = J.rec, me = entry(Q.clip), items = i ? [me, entry(c)] : [entry(c), me];
      if (old.length > 1) store();
      fill(items, me, true);
      const run = J.run;
      if (old.length > 1) libToast('Started a new one with this clip. The other one is in Drafts.', '', { text: 'Undo', run: () => {
        if (J.run !== run || !Q.clip) return; // (something else is open now, and that one is in Drafts)
        ctx.save();
        if (J.hist.length === 1) forget(); else store(); // (changed since: then it's a draft of its own)
        end();
        fill(old, null, false, rec);
      } });
      return true;
    }
    mutate(() => J.items.splice(i, 0, entry(c)));
    if (edit) return true;
    tiles.scrollLeft = left;
    const el = J.els[i];
    if (el.offsetLeft + el.offsetWidth > tiles.scrollLeft + tiles.clientWidth) tiles.scrollLeft = el.offsetLeft + el.offsetWidth + 12 - tiles.clientWidth;
    return true;
  }
  // the system's drag
  for (const el of [main, $('qtetl')]) {
    el.addEventListener('dragover', e => {
      if (!draggedClip()) return;
      if (hover(e.clientX, e.clientY)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
    });
    el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) unhover(); });
    el.addEventListener('drop', e => { const c = draggedClip(); if (c) { e.preventDefault(); dropIn(c, e.clientX, e.clientY); } });
  }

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
    const act = on();
    $('qtjoinfoot').hidden = !act;
    $('qtjoinnote').hidden = !cur();
    $('etlclips').hidden = act || !joined();
    if (box.hidden && !act) return;
    let sec = 0, size = 0;
    if (box.hidden) for (const x of J.items) { sec += lenOf(x); size += sizeOf(x); }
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
      const l = `${J.items.length} clips combined  ·  ${fmtLen(sec)}|≈ ${fmtSize(size)}|${size > discordBytes()}`;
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
  async function ready(x, t) {
    const c = x.clip, pre = J.pre = { path: c.path, canvas: document.createElement('canvas'), r: null, player: null, session: null, gone: false };
    pre.done = (async () => {
      const r = await T.qtOpen(c.path);
      if (!r.ok || r.saving || pre.gone) return;
      const e = x.edit !== undefined ? x.edit : r.edit;
      pre.player = await GpuPlayer.open(c.path, pre.canvas);
      if (pre.gone) return;
      await pre.player.show(t != null ? t : e && e.in ? +e.in : 0);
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
    if (!holds(pre.path) && (!Q.clip || !samePathR(Q.clip.path, pre.path))) T.qtClose(pre.path);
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
    if (!on()) return false;
    if (Q.level === 'edit') J.all = true; // the timeline is all of them
    if (!J.all) return false;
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
      J.at = null;
      if (await go(x, true) === false || !J.all) return;
      if (!isOpen(x)) { J.all = false; return; } // it can't be opened: the message is in the picture's place
      play(Q.tin);
    } finally { J.going = false; }
  }

  return {
    start, end, has, on, cur, hover, unhover, dropIn, keepEdit, frame, render, tick, taken, put,
    list: () => J.items, layout, carried, forExport, goItem, takeOut: take, reorder: list => mutate(() => { J.items = list; }), split, give, others, muteRows, menu, holds, note, undo, redo, meta: p => metas.get(keyOf(p)),
    canUndo: () => J.hist.length > 0, canRedo: () => J.future.length > 0, startAt: () => J.at, inEdit: () => joined() && Q.level === 'edit',
    take: c => take(cur() && samePathR(Q.clip.path, c.path) ? cur() : J.items[at(c.path)]),
    // the open clip with another one after it
    beside: c => { const me = entry(Q.clip); fill([me, entry(fresh(c))], me, true); },
    // how many of its clips aren't there now (they're left out of what's made)
    missing: () => (joined() && J.rec ? J.rec.lost.length : 0),
    count: () => J.items.length, items: () => J.items.map(x => x.clip.path), adding: () => J.adding, shown,
    // a draft (or an exported one) opens: the clip to open first, null when too many of its clips are missing
    resume, placed: () => { J.at = J.next = null; },
    // to be made: which one it is (its file is marked with that) and its name
    rec: () => { store(); return J.rec ? { id: J.rec.id, name: J.rec.name } : {}; },
    id: () => (joined() && J.rec ? J.rec.id : null),
    // the saved one is as it is here now, when it's the one that's open
    sync: id => { if (J.rec && J.rec.id === id) store(); },
    // the open clip is about to be put away, or (now) the window is closing: also where it was left
    keepPlace: now => { if (!joined()) return; ctx.save(); store(true, now); },
    // a draft made from its card
    exportOf: async r => {
      const items = r.items.flatMap(x => { const c = draftClip(x.path); return c ? [entry(c, draftEdit(x, c))] : []; });
      return { id: r.id, name: r.name, paths: items.map(x => x.clip.path), edits: await forExport(items) };
    },
    // it was exported meanwhile
    doneElsewhere: id => { if (J.rec && J.rec.id === id) J.rec.done = true; },
    // for main's qt-join: undefined is the clip as it's saved
    edits: () => J.items.map(x => x.edit),
    // the editor loads a clip: its place in the strip, if it has one
    opening: p => { J.cur = J.next && samePathR(J.next.clip.path, p) ? J.next : J.items[at(p)] || null; if (J.cur) J.last = J.cur; return J.cur; },
    // the list beside the editor: clips in the strip show their place in it
    mark: el => {
      const n = joined() ? J.items.flatMap((x, i) => (samePathR(x.clip.path, el._clip.path) ? [i + 1] : [])) : [];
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
    // Leaving the editor ends it; what it is stays in Drafts. True when there's something there to go on with.
    leave: () => {
      if (joined()) store();
      const left = joined() && !!J.rec && !J.rec.done;
      end();
      return left;
    },
    moved: (move, from, to) => {
      for (const x of new Set([...J.items, ...J.was || []])) move(x.clip);
      if (J.rec) for (const l of J.rec.lost) move(l.part);
      // (a new path is no change to what was saved)
      if (J.rec && J.rec.body && joined()) {
        const was = JSON.stringify(JSON.parse(J.rec.body).map(([p, e]) => [samePathR(p, from) ? to : p, e]));
        if (was === bodyOf()) J.rec.body = was;
      }
      if (J.items.length) render();
    },
    gone: under => {
      if (!J.items.some(x => under(x.clip.path))) return;
      if (joined()) { ctx.save(); store(); } // (a change from a moment ago)
      const was = J.items, rec = J.rec;
      J.items = was.filter(x => !under(x.clip.path));
      if (rec) { // (still shown in the draft, as missing: each one's place counts all of them, those that were missing already too)
        const all = was.map(x => ({ x, part: { path: x.clip.path, edit: plain(editOf(x)), dur: fresh(x.clip).duration || 0 } }));
        for (const l of rec.lost) all.splice(Math.min(l.i, all.length), 0, { part: l.part });
        rec.lost = all.flatMap((o, i) => (!o.x || under(o.part.path) ? [{ i, part: o.part }] : []));
      }
      J.hist = []; J.future = []; J.snap = null; // (undo can't bring a deleted clip back in)
      if (!J.items.length) end(); else changed(); // (one left: see render)
      J.was = was; J.wasRec = rec;
      return Promise.all([...freed]); // main lets go of the files first
    },
    // a deleted clip came back (Undo): in its old place, if the strip wasn't changed since
    back: c => {
      const was = J.was, rest = was ? was.filter(x => !samePathR(x.clip.path, c.path)) : [];
      if (!was || rest.length === was.length || (J.items.length ? rest.length !== J.items.length || rest.some((x, n) => x !== J.items[n]) : rest.length > 1)) return;
      const rec = J.rec || J.wasRec;
      if (rec) rec.lost = rec.lost.filter(l => !samePathR(l.part.path, c.path));
      fill(was, cur(), false, rec);
    },
    // the clip to open when the open one is deleted
    next: () => {
      if (!on()) return null;
      const i = Math.max(0, J.items.indexOf(cur())), other = x => !samePathR(x.clip.path, Q.clip.path), x = J.items.slice(i).find(other) || J.items.slice(0, i).reverse().find(other);
      return x ? x.clip : null;
    },
  };
}
