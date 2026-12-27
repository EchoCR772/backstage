// The clip editor: a page beside the sidebar for one clip at a time, in two levels. Trim is the
// quick one (the clip list, the video, one timeline, Copy Video); Edit adds the asset panel, the
// picture tools and a full timeline (fx.mjs). Trims, audio settings, effects and names are saved
// per clip (the file is never changed unless you choose Replace original); Copy/Export make a new
// file from them.
// The picture comes from the GPU player (gpuplayer.mjs), the sound from the audio engine
// (engine.mjs), which also drives the clock the picture follows.
// Uses the page's shared helpers from app.js / library.js ($, h, T, icoSpan, setIco, fmt, ...).
import { GpuPlayer, ElementPlayer } from './gpuplayer.mjs';
import { createFx, curveAt, outSize } from './fx.mjs';
import { createJoin } from './join.mjs';

const Q = {
  tabs: [], tab: null,      // open clips; the one shown in the editor (null: the library is showing)
  loaded: null,             // the tab whose clip is loaded into the player
  visible: false,
  clip: null, info: null, player: null, session: null,
  dur: 0, fps: 30, tin: 0, tout: 0, t: 0, playing: false, base: { t: 0, p: 0 },
  groups: [], drag: null, wasPlaying: false, exporting: false, saveTimer: null, peaks: null, gen: 0,
  loop: true,
};
try { Q.loop = localStorage.getItem('qtLoop') !== 'off'; } catch (e) { /* ignore */ }
const qclamp = (x, a, b) => Math.min(b, Math.max(a, x));
Q.hist = []; Q.future = []; Q.snap = null;
// effects (crop, zoom, layers, added audio...): fx.mjs
const FX = createFx({
  Q, seekTo: t => seekTo(t), pause: () => pause(), play: () => play(), toggle: () => stageToggle(), changed: () => scheduleSave(), changedNow: () => flushSave(),
  status: (...a) => status(...a), audioChanged: () => syncSounds(), canvas: () => $('qtcanvas'), compositor: () => (Q.player && Q.player.compositor) || null, info: () => Q.info,
  gainsChanged: () => applyGains(), canUndo: () => (JN.cur() ? JN.canUndo() : Q.hist.length > 0), canRedo: () => (JN.cur() ? JN.canRedo() : Q.future.length > 0),
  toggleRow: key => { const g = Q.groups.find(x => x.key === key); if (g) { g.mute = !g.mute; applyGains(); buildAudioRows(); FX.renderAll(); scheduleSave(); } },
  // a sound row's volume from Edit's Properties (the side panel's slider shows the same)
  rowVolume: (key, v) => { const g = Q.groups.find(x => x.key === key); if (g) { g.vol = v; if (v > 0) g.mute = false; applyGains(); buildAudioRows(); scheduleSave(); } },
  title: () => (Q.clip ? clipTitle(Q.clip) : ''), copyVideo: () => exportAs('video', 'clipboard'),
  // V1's edges move the trim: the picture follows the edge while it's dragged
  trimMove: t => { Q.t = t; if (Q.player) Q.player.show(t); },
  trimDone: which => { Q.t = which === 'in' ? Q.tin : Math.max(Q.tin, Q.tout - 1 / Q.fps); seekTo(Q.t); drawWave(); scheduleSave(); },
  trimmed: () => drawWave(), // a part cut out at an end
  listenVolume: () => (listenMute ? 0 : listenVol),
  panelChanged: () => window.qtSideChanged(), // a sidebar tab folded the panel away or opened it
  silentOpen: () => !!Q.silentOpen, // the side panel's silent tracks are unfolded
  // the timeline's time changed (a speed part, the trim's speed): the sound follows it
  mapChanged: m => {
    if (Q.session) Q.session.setMap(m);
    if (Q.playing && !Q.starting && Q.player && String(m.gaps.map(g => [g.c0, g.c1])) !== Q.gaps) playPicture(clock()); // (it reads ahead: something else is left out now)
  },
  clips: () => JN,
});
// several clips joined into one video: the strip above Trim's timeline (join.mjs)
const JN = createJoin({
  Q, goClip: (c, on) => goClip(c, on), play: t => play(t), pause: () => pause(), reader,
  outLen: () => { const m = FX.map(); return m.toOut(Q.tout) - m.toOut(Q.tin); },
  atEnd: by => atEnd(Q.t, by),
  part: () => { const m = FX.map(), a = m.toOut(Q.tin), b = m.toOut(Q.tout); return b > a ? qclamp((m.toOut(Q.t) - a) / (b - a), 0, 1) : 0; },
  marks: () => { for (const el of VL.els.values()) JN.mark(el); },
  resized: () => fitPicture(), save: () => { if (!Q.hold) flushSave(); }, show: (e, t) => showEdit(e, t),
  // Edit's timeline shows all of them (fx.mjs)
  view: () => { const m = FX.map(); return { m, dur: Q.dur, in: Q.tin, out: Q.tout, a: m.toOut(Q.tin), b: m.toOut(Q.tout), fx: FX.live(), groups: Q.groups }; },
  redraw: () => FX.redraw(), mark: x => FX.mark(x), tools: () => FX.renderTools(), seek: t => seekTo(t),
  needsPic: l => FX.needsPic(l), draw: async (layers, info, crop) => { const pics = await FX.rasterize(layers, outSize(info, crop)); for (const l of layers) if (pics.has(l.id)) Object.assign(l, pics.get(l.id)); },
  // the open clip with another edit, as undo does it: the playhead and the tool in use stay. Nothing is saved.
  restore: e => { putBack({ tin: e && e.in != null ? +e.in : 0, tout: e && e.out != null ? +e.out : Q.dur, audio: (e && e.audio) || {}, fx: e && e.fx, speed: e && e.speed }); clearTimeout(Q.saveTimer); Q.saveTimer = null; },
  // the open clip on its own, from before others were combined with it, and back to that
  before: () => ({ path: Q.clip.path, snap: snapNow(), hist: Q.hist, future: Q.future, base: Q.editBase, held: Q.hold && dirty() ? editState() : null }),
  goBack: b => { if (b.held && Q.level !== 'edit') setLevel('edit'); const hold = Q.hold; applySnap(b.snap); if (hold) { Q.hold = true; Q.editBase = b.base; } Q.hist = b.hist; Q.future = b.future; FX.renderTools(); showSaveState(); },
  // combined clips save nothing with the clips, so Edit has nothing to hold back or cancel
  holding: () => { const edit = Q.level === 'edit'; Q.hold = edit && manualSave() && !JN.cur(); Q.editBase = edit && Q.info ? snapNow() : null; qbox.classList.toggle('manual', manualSave() && !JN.cur()); showSaveState(); },
});
window.qtJoin = JN; // Home's Join, the card menu and the tests
window.startJoin = async clips => { if (!Q.visible) Q.level = 'trim'; const lv = Q.level, c = JN.start(clips); Q.level = lv; await opening(c); };
// a draft goes on where it was left, and an exported one can be changed again
window.openCombined = async r => {
  if (Q.visible && !(await qtHide())) return; // kept editing
  Q.level = r.level;
  const c = JN.resume(r);
  if (c) await opening(c);
};
async function opening(c) { try { await openQuickTrim(c); } finally { JN.placed(); } }
const qpct = t => (Q.dur ? t / Q.dur * 100 : 0);
let tabSeq = 0;

// ---------- audio rows ----------
// The rows come from main (one per person in Discord clips); each keeps its mute and volume.
function savedFor(g, audio) {
  const s = (audio || {})[g.key] || (g.key.startsWith('v:') ? (audio || {}).voice : null);
  return { mute: !!(s && s.mute), vol: s ? qclamp(+s.vol || 0, 0, 2) : 1 };
}
const groupsFrom = (info, audio) => (info.groups || []).map(g => ({ ...g, ...savedFor(g, audio), open: false }));
function audioState() {
  const audio = {};
  for (const g of Q.groups) if (g.mute || Math.abs(g.vol - 1) > 0.001) audio[g.key] = { mute: g.mute, vol: Math.round(g.vol * 100) / 100 };
  return audio;
}

// ---------- the open clip ----------
// One clip at a time (Q.tab holds it and its state).
function findTab(path) { return Q.tabs.find(t => samePathR(t.clip.path, path)); }
async function openQuickTrim(c, el) {
  if (Q.tab && !samePathR(Q.tab.clip.path, c.path) && !(await canLeave())) return;
  let tab = findTab(c.path);
  if (!tab) {
    for (const t of Q.tabs.slice()) await closeTab(t, true);
    tab = { id: ++tabSeq, clip: c, st: null, peaks: null, strip: null };
    Q.tabs.push(tab);
  } else tab.clip = c;
  await activate(tab, el);
}
window.openQuickTrim = openQuickTrim;

async function activate(tab, el) {
  hideMenu(); stopPreview(); closeSettings();
  Q.tab = tab;
  showEditor(true);
  startFrames();
  // a clip that didn't load (still saving, or an error) loads again when it's clicked again
  if (Q.loaded !== tab || !Q.info) {
    if (Q.loaded) unload();
    await load(tab, el);
  }
  navCommit();
}
// going to the library closes the editor (after asking, when Edit has unsaved changes); false when
// the user kept editing
async function qtHide() {
  if (!Q.tab) return true;
  if (!(await canLeave())) return false;
  if (Q.tab) closeTab(Q.tab);
  return true;
}
window.qtHide = qtHide;
window.qtIsOpen = () => Q.visible;
window.qtActivePath = () => (Q.visible && Q.tab ? Q.tab.clip.path : null);
window.qtActiveClip = () => Q.tab && Q.tab.clip;
window.qtHasTab = p => !!findTab(p);
window.qtActivatePath = p => { const t = findTab(p); if (t) activate(t); return !!t; };
window.closeActiveTab = () => qtHide();
// what the app menu's Playback items do
window.qtShown = () => (Q.player && Q.player.lastShown != null ? Q.player.lastShown : null); // tests: the frame that's showing
window.qtApi = {
  toggle: () => toggle(), step: d => step(d), seek: d => seekTo(now() + d), loop: () => $('qtloop').click(), watch: d => watchStep(d),
  isLoop: () => Q.loop, hasPrev: () => !!neighbor(-1), hasNext: () => !!neighbor(1),
  copy: () => exportAs('video', 'clipboard'), rename: () => editTitle(),
  t: () => Q.t, seekTo: t => seekTo(t), // tests: the playhead in clip time
};

function showEditor(on) {
  Q.visible = on;
  const box = $('qt');
  if (on) {
    box.hidden = false;
    requestAnimationFrame(() => box.classList.add('on'));
    $('library').classList.add('away');
    window.addEventListener('keydown', onKey, true);
  } else {
    box.classList.remove('on');
    setTimeout(() => { if (!Q.visible) box.hidden = true; }, 160);
    $('library').classList.remove('away');
    window.removeEventListener('keydown', onKey, true);
    $('qthelpbox') && $('qthelpbox').remove();
    setFull(false);
    if (L.dirty) loadLibrary();
  }
  $('libtab').classList.toggle('active', !on);
  if (!on) L.wide = false;
  squeeze();
  sideMode();
  showExports();
}

async function closeTab(tab, quiet) {
  if (Q.exporting && tab === Q.loaded) await stopExport(); // (a copy: its clip is being deleted, and leaving has asked before)
  const i = Q.tabs.indexOf(tab);
  if (i < 0) return;
  if (!quiet && tab === Q.tab) JN.keepPlace();
  const away = tab === Q.loaded ? unload() : null;
  Q.tabs.splice(i, 1);
  if (tab === Q.tab) {
    Q.tab = null;
    if (!quiet) {
      const draft = JN.leave();
      FX.unload(); FX.forget();
      showEditor(false); navCommit();
      if (L.data) renderGrid(false, true); // (Drafts, and its button)
      if (draft && !D.on) libToast('Saved in Drafts.', '', { text: 'Show', run: async () => { await showLibrary(); if (Q.visible) return; L.game = 'all'; renderSide(); showDrafts(); }, ms: 6000 });
    }
  }
  if (!quiet) await away; // saved and let go of (a new name is on the file by now)
}
// clips about to be deleted: close their tabs first so the files aren't in use
window.qtCloseTabsFor = async (paths, dirs) => {
  const under = p => paths.some(x => samePathR(x, p)) || dirs.some(d => String(p).toLowerCase().startsWith(String(d).toLowerCase().replace(/[\\/]+$/, '') + (d.includes('\\') ? '\\' : '/')));
  for (const p of H.outside.keys()) if (under(p)) H.outside.delete(p);
  const made = exportsUsing(under);
  if (made.length) await stopExports(made); // (asked before: mayStopExports)
  await JN.gone(under);
  for (const t of Q.tabs.slice()) if (under(t.clip.path)) await closeTab(t);
};

// ---------- loading a clip into the editor ----------
async function load(tab, el) {
  const c = tab.clip;
  const gen = ++Q.gen;
  Q.loaded = tab;
  Q.clip = c; Q.exporting = false; Q.playing = false; Q.peaks = tab.peaks; Q.info = null; Q.silentOpen = false;
  el && el.classList.add('opening');
  showHead();
  renderClipList();
  status('');
  showExports(); // (its own export, or the last clip's)
  $('qtmsg').textContent = '';
  $('qtaudio').replaceChildren();
  clearCanvas($('qtstrip'));

  // (the last clip is put away first when it's still being saved: it may be this one, opened again)
  if (Q.unsaved) { await Q.away; if (gen !== Q.gen) { el && el.classList.remove('opening'); return; } }
  const pre = JN.taken(c.path); // playing on through joined clips: this one was made ready before the last one ended
  let r = pre ? pre.r : await T.qtOpen(c.path);
  el && el.classList.remove('opening');
  if (gen !== Q.gen) return;
  // a clip the recorder is still saving: say so and open it the moment it's done (the message waits a
  // moment, so a program that only glances at the file doesn't make it flash)
  if (r.ok && r.saving) {
    const since = Date.now();
    while (r.ok && r.saving) {
      if (Date.now() - since > 300 && !$('qtmsg').textContent) emptyEditor();
      if (Date.now() - since > 300) $('qtmsg').textContent = "Still saving... It opens by itself when it's done.";
      await new Promise(res => setTimeout(res, 250));
      if (gen !== Q.gen) return;
      r = await T.qtOpen(c.path);
      if (gen !== Q.gen) return;
    }
    $('qtmsg').textContent = '';
  }
  if (!r.ok) { emptyEditor(); $('qtmsg').textContent = "This clip can't be opened."; status(r.error, 'err'); return; }
  const info = Q.info = r.info;
  if (r.title !== undefined && r.title !== c.title) { c.title = r.title; showHead(); }
  Q.dur = info.duration || c.duration || 0;
  Q.fps = info.fps || 30;
  const own = JN.opening(c.path); // a joined clip: as it is in the strip
  const e = own && own.edit !== undefined ? own.edit : r.edit || c.edit || null;
  const st = tab.st;
  Q.tin = qclamp(st ? st.tin : e && e.in != null ? +e.in : 0, 0, Q.dur);
  Q.tout = qclamp(st ? st.tout : e && e.out != null ? +e.out : Q.dur, Q.tin + 0.05, Q.dur);
  if (Q.tout - Q.tin < 0.05) { Q.tin = 0; Q.tout = Q.dur; }
  Q.t = qclamp(own && JN.startAt() != null ? JN.startAt() : st ? st.t : Q.tin, Q.tin, Q.tout);
  Q.groups = groupsFrom(info, st ? st.audio : e && e.audio);
  Q.speed = cleanSpeed(st ? st.speed : e && e.speed);
  if (!own) setWatch(1, true);
  renderSpeed();
  // silent tracks come with the clip (main proves them while it opens), so the rows are built folded;
  // tracks it couldn't settle are decoded in the background and fold later if they turn out silent
  markSilent(r.silent || []);
  if (info.encore && Q.groups.length > 1 && (!r.silent || (r.unsure && r.unsure.length))) findSilent(gen, c.path);
  FX.load(st ? st.fx : e && e.fx);
  // a clip that already has effects opens straight in Edit
  setLevel(JN.has(c.path) ? Q.level : st && st.level ? st.level : FX.hasContent() ? 'edit' : 'trim', true);
  JN.opened();
  // added sounds: the editor may read them again if they're still there
  await allowSounds();
  if (gen !== Q.gen) return;
  $('qttot').textContent = fmt(Q.dur);
  buildAudioRows();
  layoutLane();

  // picture
  const canvas = freshCanvas(pre && pre.canvas);
  try {
    Q.player = pre ? pre.player : await GpuPlayer.open(c.path, canvas);
  } catch (err) {
    canvas.hidden = true;
    const v = $('qtvideo'); v.hidden = false;
    try { Q.player = await ElementPlayer.open(c.url, v); } catch (err2) { $('qtmsg').textContent = "This video can't be previewed."; }
  }
  if (gen !== Q.gen) { if (Q.player) Q.player.close(); return; }
  if (Q.player) { Q.player.show(Q.t); $('qtstage').dataset.renderer = Q.player.renderer; fitPicture(); }
  // sound
  try {
    await audioReady;
    const specs = Q.groups.flatMap(g => g.idx.map(i => ({ key: 't' + i, path: c.path, index: i })))
      .concat(FX.sounds().filter(x => !x.missing).map(soundSpec), carriedSpecs(), pieceSpecs(c.path));
    if (pre && pre.session) { Q.session = pre.session; for (const x of specs) if (!Q.session.has(x.key)) await Q.session.add(x).catch(() => { /* said below */ }); }
    else if (specs.length) Q.session = await window.ClipAudio.Session.open(specs, reader);
    if (Q.session) { Q.session.setMap(FX.map()); Q.session.setRate(Q.watch); if (Q.session.bad.size) noPreview(FX.sounds().find(x => Q.session.bad.has(x.path))); }
  } catch (err) { Q.session = null; status("The sound can't be previewed for this clip (the export still has it).", 'err', 8000); }
  if (gen !== Q.gen) { closeMedia(); return; }
  applyGains();
  if (Q.session) Q.session.seek(Q.t);
  // timeline pictures and waveform, in the background (kept with the tab)
  if (Q.peaks) drawWave(); else loadWave(gen, tab);
  if (tab.strip && tab.stripW === $('qtstrip').clientWidth) drawSavedStrip(tab); else loadStrip(gen, tab);
  schedulePrepare(400);
  Q.hist = []; Q.future = []; Q.snap = snapNow(); JN.note(); FX.renderTools();
  startFrames();
  // the clips before and after this one in the list are checked next, for stepping through them
  for (const d of [1, -1]) { const n = neighbor(d); if (n && n.origin === 'encore' && !isExport(n) && n.size > 0) T.silenceFirst(n.path); }
}
async function allowSounds() {
  const snd = [...FX.sounds(), ...FX.carriedSounds()];
  Q.gone = new Set(); // added sounds whose files aren't there (undo and redo bring back sounds, not this)
  if (snd.length) { const a = await T.fxAllow(snd.map(x => x.path)); snd.forEach((x, i) => { x.missing = !(a.ok && a.found[i]); if (x.missing) Q.gone.add(x.path); }); }
}
// The open clip with another saved edit, without opening it again: another part of it in a join, or a join that ends.
// Nothing is saved by this.
async function showEdit(e, t) {
  const gen = Q.gen;
  clearTimeout(Q.saveTimer); Q.saveTimer = null;
  pause();
  Q.tin = qclamp(e && e.in != null ? +e.in : 0, 0, Q.dur);
  Q.tout = qclamp(e && e.out != null ? +e.out : Q.dur, Q.tin + 0.05, Q.dur);
  if (Q.tout - Q.tin < 0.05) { Q.tin = 0; Q.tout = Q.dur; }
  Q.speed = cleanSpeed(e && e.speed); renderSpeed();
  for (const g of Q.groups) Object.assign(g, savedFor(g, e && e.audio));
  FX.load(e && e.fx);
  if (Q.session) Q.session.setMap(FX.map());
  Q.hist = []; Q.future = []; Q.snap = snapNow(); FX.renderTools();
  seekTo(t != null ? qclamp(t, Q.tin, Q.tout) : Q.tin);
  drawWave();
  await allowSounds();
  if (gen === Q.gen) syncSounds();
}
// no clip to show (it can't be opened, or is still being saved): nothing of the last one stays on screen
function emptyEditor() {
  freshCanvas().hidden = true;
  Q.dur = Q.tin = Q.tout = Q.t = 0; Q.groups = []; Q.speed = 1; Q.peaks = null;
  FX.load(null);
  setLevel('trim', true);
  renderSpeed(); layoutLane();
  $('qttot').textContent = fmt(0);
}
// Encore clips: rows whose tracks have no sound at all (main checks every sample; a single non-zero one
// keeps the row) fold away under one line in the side panel and on Edit's timeline
function markSilent(list) {
  const s = new Set(list);
  let changed = false;
  for (const g of Q.groups) {
    const v = g.idx.length > 0 && g.idx.every(i => s.has(i));
    if (!!g.silent !== v) changed = true;
    g.silent = v;
  }
  return changed;
}
async function findSilent(gen, path) {
  const r = await T.qtSilent(path, Q.groups.flatMap(g => g.idx));
  if (gen !== Q.gen || !r.ok) return;
  if (markSilent(r.silent)) { buildAudioRows(); FX.redraw(); }
}
window.qtFx = FX; // tests reach the effects through this
// added sounds sit on the timeline (out): they play at their own speed wherever the clip is sped up
// what an earlier combined clip's music plays on with over this one ('c')
const carriedSpecs = () => FX.carriedSounds().filter(x => !(Q.gone && Q.gone.has(x.path))).map(x => ({ ...soundSpec(x), key: 'c' + x.id }));
const soundSpec = x => ({ key: 's' + x.id, path: x.path, index: 0, offset: x.from - x.at, from: x.from, to: x.to, out: true });
// pieces of the clip's own sound rows (after a razor cut): each plays its part of every track in its row
function pieceSpecs(path) {
  const out = [];
  for (const [k, c] of Object.entries(FX.cuts())) {
    const g = Q.groups.find(x => x.key === k);
    if (g) for (const p of c.pieces) for (const i of g.idx) out.push({ key: `p${p.id}:${i}`, path, index: i, offset: p.from - p.at, from: p.from, to: p.to, row: k, piece: p });
  }
  return out;
}
// a sound the browser can't play (WMA, for one): ffmpeg can, so it's in the copy and the export all the same
function noPreview(x) { if (x) status(`"${x.name}" can't be played here, but it will be in the export.`, null, 8000); }
// the added sounds or the pieces changed: the audio engine plays exactly those, where they are now
async function syncSounds() {
  const specs = FX.sounds().filter(x => !x.missing).map(soundSpec).concat(carriedSpecs(), Q.clip ? pieceSpecs(Q.clip.path) : []);
  if (!Q.session && specs.length) {
    try { await audioReady; Q.session = await window.ClipAudio.Session.open([], reader); Q.session.setMap(FX.map()); } catch (e) { return; }
  }
  if (Q.session) {
    for (const key of [...Q.session.tracks.keys()]) if ('spc'.includes(key[0]) && !specs.some(x => x.key === key)) Q.session.remove(key);
    for (const sp of specs) {
      const t = Q.session.tracks.get(sp.key);
      if (!t) { try { await Q.session.add(sp); } catch (e) { if (!Q.session) return; noPreview(FX.sounds().find(x => x.path === sp.path)); } }
      else if (t.offset !== sp.offset || t.from !== sp.from || t.to !== sp.to) Q.session.setWindow(sp.key, { offset: sp.offset, from: sp.from, to: sp.to });
    }
  }
  applyGains();
  buildAudioRows();
}
// put the current clip away (switching tabs, closing): its state stays with the tab. Main lets go of the
// file once the edit is saved, because the file may get its new name then.
const tabState = () => ({ tin: Q.tin, tout: Q.tout, t: Q.t, audio: audioState(), fx: FX.state(), level: Q.level, speed: Q.speed });
function unload() {
  const tab = Q.loaded, clip = Q.clip;
  Q.gen++;
  pause();
  flushSave();
  if (tab && Q.info) tab.st = tabState();
  FX.unload(JN.inEdit());
  if (tab) tab.peaks = Q.peaks;
  closeMedia();
  const letGo = () => (JN.holds(clip.path) ? null : T.qtClose(clip.path));
  if (clip) Q.away = Q.unsaved ? Q.saving.then(letGo) : letGo();
  Q.loaded = null; Q.clip = null; Q.info = null;
  return Q.away;
}

function showHead() {
  const c = Q.clip;
  $('qttitletext').textContent = clipTitle(c);
  $('qttitle').classList.toggle('named', !!c.title);
  $('qtsub').replaceChildren(...subParts(c));
  if (FS.on) $('fstitle').textContent = clipTitle(c);
  document.title = clipTitle(c) + ' - ' + (window.APP_TITLE || T.appName);
}
function subParts(c) {
  const f = L.data && c.root && L.data.folders.find(x => samePathR(x.path, c.root));
  const parts = [c.gameName];
  if (f) parts.push(srcLabel(f));
  parts.push(new Date(c.date).toLocaleString());
  const out = [];
  parts.filter(Boolean).forEach((p, i) => { if (i) out.push(h('span', 'dot', '·')); out.push(h('span', '', p)); });
  out.push(h('span', 'dot', '·'));
  const file = h('span', 'qt-file', c.name);
  file.title = c.path;
  out.push(file);
  return out;
}
// a clip's file was renamed (Settings > File names): its tabs follow (the open clip is never renamed under the editor)
window.qtClipMoved = (from, to, move) => {
  for (const t of Q.tabs) move(t.clip);
  JN.moved(move, from, to);
  if (Q.clip) move(Q.clip);
  if (Q.visible) { renderClipList(true, true); if (Q.clip && samePathR(Q.clip.path, to)) showHead(); }
};
// Change Game: the open clips take their game from the library again
window.qtGamesChanged = () => {
  for (const c of [Q.clip, ...Q.tabs.map(t => t.clip)]) {
    const now = c && L.data && L.data.clips.find(x => samePathR(x.path, c.path));
    if (now) Object.assign(c, { game: now.game, gameName: now.gameName, picked: now.picked });
  }
  if (Q.clip) showHead();
  JN.opened(); // (the tiles without a name show the game)
};
window.qtTitleChanged = (p, title) => {
  const t = findTab(p);
  if (t) t.clip.title = title;
  if (Q.clip && samePathR(Q.clip.path, p)) { Q.clip.title = title; showHead(); refreshListCard(Q.clip); FX.renderTracks(); }
  JN.opened(); // (its tile shows the name)
};

// the picture is as big as fits in the stage at its own shape, so its outline sits on the video
// (fx.mjs lays it out: the frame is the crop's shape, and the picture moves inside it for zooms)
function fitPicture() { FX.layout(Q.t); }
new ResizeObserver(fitPicture).observe($('qtstage'));

function freshCanvas(ready) {
  // a canvas can only ever have one kind of drawing context, so each clip gets a new one
  const old = $('qtcanvas'), c = ready || document.createElement('canvas');
  c.id = 'qtcanvas';
  old.replaceWith(c);
  $('qtvideo').hidden = true;
  return c;
}
function clearCanvas(c) { const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height); }

function closeMedia() {
  if (Q.player) { Q.player.close(); Q.player = null; }
  if (Q.session) { Q.session.close(); Q.session = null; }
}

$('qtclose').onclick = () => qtHide();
// clicking outside the editor closes it (right-clicks do nothing)
$('qt').addEventListener('pointerdown', e => { if (e.target === $('qt') && e.button === 0) qtHide(); });

// ---------- previous / next clip (in the library's current list) ----------
// Q.goal: the clip on its way in. Steps count from it (quick presses each move one clip), and keys that
// trim or copy wait for it (Q.next), so they never land on the clip that's leaving.
Q.goal = null; Q.next = [];
function neighbor(d) {
  const from = Q.goal || Q.clip;
  if (!from || !L.list.length) return null;
  const i = L.list.findIndex(c => samePathR(c.path, from.path));
  return i < 0 ? null : L.list[i + d] || null;
}
async function step(d) { const c = neighbor(d); if (c) await goClip(c); }
// the editor moves on to another clip (its edits are saved first)
// false when it stays where it is. playing: joined clips playing one after another (no step for Back)
async function goClip(c, playing) {
  if (!c || !Q.tab || (Q.goal && Q.exporting)) return false; // (asking about the export already: one question at a time)
  if (!Q.goal && Q.clip && samePathR(c.path, Q.clip.path)) return;
  if (!playing) JN.solo();
  Q.goal = c; Q.next = [];
  try { return await openNext(c, playing); } finally {
    if (Q.goal === c) {
      const next = Q.next;
      Q.goal = null; Q.next = [];
      if (Q.info && Q.clip === c) for (const f of next) f();
    }
  }
}
const soon = f => { if (Q.goal) Q.next.push(f); else if (Q.info) f(); };
async function openNext(c, playing) {
  if (!(await canLeave()) || Q.goal !== c || !Q.tab) return false;
  const open = findTab(c.path);
  if (open) { activate(open); return; }
  const tab = Q.tab;
  await flushSave();
  if (Q.goal !== c || Q.tab !== tab) return false; // another step came after this one, or the editor closed
  unload();
  JN.keep(tab);
  Object.assign(tab, { clip: c, st: null, peaks: null, strip: null }, JN.keptFor(c.path));
  if (L.opened && !L.opened.has(c.path)) { L.opened.add(c.path); updateCardEdit(c); }
  await load(tab);
  if (!playing) navCommit();
}

// Del in Trim: the clip goes and the next one opens (the one before it at the end of the list)
let deleting = false;
async function deleteOpen() {
  if (deleting || !Q.clip) return;
  deleting = true;
  const next = JN.next() || neighbor(1) || neighbor(-1); // (joined clips: the next one in the strip)
  try { await trashClips([Q.clip], async () => { if (next) { await goClip(next); await Q.away; } }); } finally { deleting = false; }
}

// ---------- Trim / Edit ----------
// Trim always saves as you go. Edit does too with Settings > Saving edits on "Save automatically";
// otherwise (the default) its changes are held (Q.hold) until Save Changes, Cancel puts back how the
// clip was when Edit opened (Q.editBase), and leaving with unsaved changes asks first. Copy and Export
// always use what's on screen.
Q.level = 'trim'; Q.hold = false; Q.editBase = null;
const manualSave = () => L.editSave !== 'auto';
function setLevel(level, quiet) {
  Q.level = level === 'edit' ? 'edit' : 'trim';
  const edit = Q.level === 'edit';
  if (Q.saveTimer && Q.saveTimer !== -1) flushSave(); // a change made in Trim saves before Edit starts holding
  Q.hold = edit && manualSave() && !JN.cur();
  Q.editBase = edit ? snapNow() : null;
  qbox.classList.toggle('edit', edit); qbox.classList.toggle('trim', !edit);
  qbox.classList.toggle('manual', manualSave() && !JN.cur());
  applyUi();
  sideMode();
  if (!edit) $('qt').classList.remove('fxsel');
  FX.setOn(edit);
  if (!quiet) { JN.solo(); JN.render(); }
  if (!quiet) { renderClipList(); fitPicture(); if (!edit) requestAnimationFrame(() => { layoutLane(); }); }
  showEditBtn(); showSaveState();
}
// in Edit the sidebar holds Edit's tabs instead of the games
function sideMode() { document.body.classList.toggle('editlevel', Q.visible && Q.level === 'edit'); }
// Trim's Edit button shows when the clip has effects (they're in the copy either way)
function showEditBtn() { $('qtedit-btn').classList.toggle('has', FX.hasContent()); }
const dirty = () => !!(Q.hold && Q.editBase && Q.info && snapNow() !== Q.editBase);

function showSaveState() { $('qtsave-btn').classList.toggle('dirty', dirty()); }
async function saveChanges() {
  Q.hold = false;
  if (!Q.saveTimer) Q.saveTimer = -1;
  await flushSave();
  Q.editBase = snapNow();
}
async function discardChanges() {
  if (!Q.editBase) return;
  const base = Q.editBase;
  Q.hold = false;
  clearTimeout(Q.saveTimer); Q.saveTimer = null;
  applySnap(base); // puts the clip back and saves that (it's what was saved)
  await flushSave();
}
async function backToTrim() {
  if (Q.level !== 'edit') return;
  if (dirty()) {
    const ok = await confirmBox({ title: 'Discard changes?', body: 'The changes you made in Edit will be discarded.', ok: 'Discard' });
    if (!ok) return;
    await discardChanges();
  }
  setLevel('trim');
}
// Leaving would stop a copy that's being made, so it asks first. A quick one is given a moment to finish. An export goes
// on by itself (exports.js): only the moment it takes to save the clip and hand it over is waited for.
const EXPORT_STOPS = {
  copy: ['Stop copying?', "The clip isn't copied yet. Leaving now stops it.", 'Keep Copying'],
  replace: ['Stop replacing the original?', 'The trimmed clip is still being made. Leaving now stops it, and the original stays as it is.', 'Keep Going'],
};
const exportOver = async ms => { const t = Date.now(); while (Q.exporting && Date.now() - t < ms) await new Promise(r => setTimeout(r, 30)); return !Q.exporting; };
async function stopExport() { T.cancel(); await exportOver(5000); }
let asking = null; // one question at a time (Back pressed twice)
async function mayStop(deleting) {
  if (await exportOver(Q.exporting === 'export' ? 10000 : 400)) return true;
  if (asking) return false;
  const [title, body, keep] = EXPORT_STOPS[Q.exporting] || EXPORT_STOPS.copy;
  asking = choiceBox({ title, body: deleting ? body.replace(/Leaving now.*/, 'Deleting it now stops that.') : body, focus: 0,
    buttons: [{ text: keep, value: null }, { text: deleting ? 'Stop and Delete' : 'Stop and Leave', value: 'stop', cls: 'danger' }] });
  const v = await asking;
  asking = null;
  if (v && Q.exporting) await stopExport();
  return !!v;
}
// clips about to be deleted: asks when one of them is being copied (the open clip, or one joined to it)
window.qtMayDelete = async paths => !Q.exporting || !Q.clip || !paths.some(p => samePathR(p, Q.clip.path) || (JN.on() && JN.has(p))) || mayStop(true);
// before switching clips or leaving the editor: true when it's fine to go
async function canLeave() {
  if (Q.exporting && !(await mayStop())) return false;
  if (!dirty()) return true;
  pause();
  const v = await choiceBox({ title: 'Unsaved changes', body: 'You have changes in Edit that aren\'t saved yet.',
    buttons: [{ text: 'Keep Editing', value: null }, { text: 'Discard', value: 'discard', cls: 'danger' }, { text: 'Save Changes', value: 'save', cls: 'primary' }] });
  if (v === 'save') await saveChanges();
  else if (v === 'discard') await discardChanges();
  return !!v;
}
window.qtCanLeave = canLeave;
// closing the app also stops what the cards started, which leaving the editor doesn't
window.qtCanClose = async () => { if (!(await canLeave()) || !(await mayStopMaking())) return false; await deleteNow(); return true; };
window.qtDirty = () => dirty() || !!Q.exporting || !!making() || goingAway.size > 0; // something to ask about, or to finish, before closing
// closing the window with unsaved changes asks too
let closeOk = false;
window.addEventListener('beforeunload', e => {
  // a change from the last moment (its save is still waiting, or drawing its pictures)
  if (!Q.hold && Q.saveTimer && Q.clip && Q.info && !JN.cur()) T.qtEditNow(Q.clip.path, editState());
  else if (Q.unsaved && Q.lastSave) T.qtEditNow(Q.lastSave.clip.path, Q.lastSave.e);
  JN.keepPlace(true);
  if (closeOk || !window.qtDirty()) return; // (through window so the tests can close the app)
  e.preventDefault(); e.returnValue = '';
  window.qtCanClose().then(ok => { if (ok) { closeOk = true; window.close(); } });
});
// Settings > Saving edits changed while in Edit
window.qtSaveModeChanged = async () => {
  qbox.classList.toggle('manual', manualSave());
  if (Q.level !== 'edit') return;
  if (!manualSave() && Q.hold) await saveChanges();
  Q.hold = manualSave(); Q.editBase = snapNow(); showSaveState();
};
$('qtedit-btn').onclick = () => setLevel('edit');
$('qttrim-btn').onclick = () => setLevel('trim');
$('qtcancel-btn').onclick = () => backToTrim();
$('qtsave-btn').onclick = async () => { await saveChanges(); setLevel('trim'); };

// ---------- the clip list beside the editor: the library's current list, as its cards ----------
// It belongs to the sidebar: with the sidebar collapsed it narrows to just the pictures.
const qls = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } };
const qlsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } };
const UI = { clipsW: qls('qtClipsW', 250), sideW: qls('qtSideW', 330), tlH: qls('qtTlH', 330) };
const qbox = $('qt').querySelector('.qt-box');
// In a short window Edit's timeline leaves room above it for the tabs, the picture and Properties
const TOP_MIN = 338;
const tlShown = () => Math.min(UI.tlH, Math.max(200, innerHeight - 40 - TOP_MIN));
// In a narrow one the sidebar (and Trim's clip list with it) goes down to pictures while the editor is
// open, when less than MID_MIN would be left for the video: that includes a 1080p screen at 150% scaling (1280
// wide), not a 1366 wide laptop. Your own choice for the sidebar isn't changed.
const MID_MIN = 480;
function squeeze() {
  const on = Q.visible && !L.side.collapsed && !L.wide && innerWidth - L.side.w - UI.clipsW - UI.sideW < MID_MIN;
  if (on === !!L.squeezed) return;
  L.squeezed = on;
  applySide(); // (comes back through qtSideChanged)
}
let winW = innerWidth;
window.addEventListener('resize', () => {
  if (innerWidth !== winW) { winW = innerWidth; L.wide = false; }
  squeeze();
  applyUi();
});
function applyUi() {
  qbox.classList.toggle('mini', sideShut() && Q.level !== 'edit');
  qbox.style.setProperty('--qtclipsw', UI.clipsW + 'px');
  qbox.style.setProperty('--qtside', UI.sideW + 'px');
  qbox.style.setProperty('--qttl', tlShown() + 'px');
  document.documentElement.style.setProperty('--qttlh', tlShown() + 'px'); // in Edit the sidebar stops above the timeline
}
applyUi();
const saveUi = () => { qlsSet('qtClipsW', UI.clipsW); qlsSet('qtSideW', UI.sideW); qlsSet('qtTlH', UI.tlH); };
// the sidebar opened or collapsed
window.qtSideChanged = () => { applyUi(); if (Q.visible) { fitPicture(); requestAnimationFrame(() => { layoutLane(); FX.renderTracks(); renderClipList(); }); } };
// Virtual scrolling: every card is the same height, so the cards on screen are worked out from the
// scroll position; only those (plus OVERSCAN above and below) exist, the rest is empty space that
// keeps the scrollbar right. Spacing comes from CSS variables on the list (--qc-padx/--qc-gap/--qc-top).
const OVERSCAN = 6;
const listBox = $('qtcliplist');
const VL = { list: [], n: -1, els: new Map(), on: -1, w: 0, cardH: 0, rowH: 0, padx: 0, top: 0, queued: false };
const listSpace = h('div', 'qc-space');
listBox.append(listSpace);
function listMetrics() {
  const st = getComputedStyle(listBox), num = (k, d) => parseFloat(st.getPropertyValue(k)) || d;
  const padx = num('--qc-padx', 10), gap = num('--qc-gap', 10), top = num('--qc-top', 2);
  const w = listBox.clientWidth - padx * 2, cardH = Math.round(w * 3 / 4);
  return { padx, top, w, cardH, rowH: cardH + gap };
}
function placeCard(el, i) {
  el.style.top = (VL.top + i * VL.rowH) + 'px'; el.style.left = VL.padx + 'px';
  el.style.width = VL.w + 'px'; el.style.height = VL.cardH + 'px';
}
function layoutList() {
  VL.queued = false;
  const m = listMetrics();
  if (m.w <= 0) return;
  if (m.w !== VL.w || m.rowH !== VL.rowH || m.padx !== VL.padx || m.top !== VL.top) {
    Object.assign(VL, m);
    for (const [i, el] of VL.els) placeCard(el, i);
  }
  const n = VL.list.length;
  listSpace.style.height = (VL.top * 2 + n * VL.rowH) + 'px';
  const y = listBox.scrollTop;
  const first = Math.max(0, Math.floor((y - VL.top) / VL.rowH) - OVERSCAN);
  const last = Math.min(n - 1, Math.ceil((y + listBox.clientHeight - VL.top) / VL.rowH) + OVERSCAN);
  for (const [i, el] of VL.els) {
    if (i >= first && i <= last) continue;
    if (preview.el === el) stopPreview();
    el.remove(); VL.els.delete(i);
  }
  for (let i = first; i <= last; i++) {
    if (VL.els.has(i)) continue;
    const el = listCard(VL.list[i]);
    placeCard(el, i);
    el.classList.toggle('on', i === VL.on);
    listBox.append(el);
    VL.els.set(i, el);
    JN.mark(el);
    loadThumb(el); // from the cache once the picture has been made
  }
}
const queueList = () => { if (!VL.queued) { VL.queued = true; requestAnimationFrame(layoutList); } };
listBox.addEventListener('scroll', queueList, { passive: true });
new ResizeObserver(queueList).observe(listBox);
// the library's own card, without the hover seek bar; opening it here moves the editor on to it
function listCard(c) {
  const el = card(c);
  thumbObs.unobserve(el);
  el.classList.add('lc');
  el.title = clipTitle(c);
  const go = e => { if (e) e.stopPropagation(); if (JN.adding()) JN.pick(el._clip); else goClip(el._clip); };
  el.onclick = e => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; go(e); };
  el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.stopImmediatePropagation(); go(e); } }, true);
  return el;
}
// the list is the library's current list (the game picked in the sidebar)
function renderClipList(rebuild, keepScroll) {
  if (!Q.clip) return;
  const list = L.list && L.list.length ? L.list : [Q.clip];
  $('qtclipstitle').textContent = $('libname').textContent || 'Clips';
  window.fillGamePick($('qtgamepick'));
  if (rebuild || list !== VL.list || list.length !== VL.n) {
    for (const el of VL.els.values()) el.remove();
    VL.els.clear(); VL.list = list; VL.n = list.length;
  }
  VL.on = list.findIndex(c => samePathR(c.path, Q.clip.path));
  for (const [i, el] of VL.els) if ((i === VL.on) !== el.classList.contains('on')) el.classList.toggle('on', i === VL.on);
  layoutList();
  // the open clip in view (not when the library refreshed under it)
  if (VL.on >= 0 && VL.rowH && !keepScroll) {
    const y = VL.top + VL.on * VL.rowH;
    if (y < listBox.scrollTop || y + VL.cardH > listBox.scrollTop + listBox.clientHeight) { listBox.scrollTop = Math.max(0, y - (listBox.clientHeight - VL.cardH) / 2); layoutList(); }
  }
}
window.qtListChanged = keepScroll => { if (Q.visible) renderClipList(true, keepScroll); };
// Edit's Clips tab: the game filter is a picker above the list (with search and sort)
$('qtgamepick').onclick = () => window.openGamePicker($('qtgamepick'));
// the open clip's card follows its trim and name
function refreshListCard(c) {
  for (const el of VL.els.values()) if (samePathR(el._clip.path, c.path)) { el._clip = c; refreshCard(el, c); }
}
backToTop($('qtcliplist'));
// dragging the dividers: the clip list, the side panel, Edit's timeline (remembered)
function dragGrip(el, onMove, onReset) {
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing');
    const move = ev => { onMove(ev); applyUi(); fitPicture(); };
    const up = () => { el.removeEventListener('pointermove', move); document.body.classList.remove('resizing'); saveUi(); fitPicture(); FX.renderTracks(); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up, { once: true });
    el.addEventListener('pointercancel', up, { once: true });
  });
  el.addEventListener('dblclick', () => { onReset(); applyUi(); saveUi(); fitPicture(); FX.renderTracks(); });
}
dragGrip($('qtclipsgrip'), e => { UI.clipsW = Math.round(qclamp(e.clientX - $('qtclips').getBoundingClientRect().left, 190, 420)); }, () => { UI.clipsW = 250; });
dragGrip($('qtsidegrip'), e => { UI.sideW = Math.round(qclamp(qbox.getBoundingClientRect().right - e.clientX, 280, 560)); }, () => { UI.sideW = 330; });
dragGrip($('qttlgrip'), e => {
  const r = qbox.getBoundingClientRect();
  UI.tlH = Math.round(qclamp(r.bottom - e.clientY, 200, Math.max(220, r.height - 260)));
}, () => { UI.tlH = 330; });

// ---------- renaming (click the title) ----------
function editTitle() {
  if (!Q.clip) return;
  const inp = $('qttitlein');
  inp.value = nameToEdit(Q.clip);
  inp.placeholder = clipTitle({ ...Q.clip, title: null });
  $('qttitle').hidden = true;
  inp.hidden = false;
  inp.focus(); inp.select();
}
function endTitle(save) {
  const inp = $('qttitlein');
  if (inp.hidden) return;
  inp.hidden = true;
  $('qttitle').hidden = false;
  if (save && Q.clip && inp.value.trim() !== nameToEdit(Q.clip)) setClipTitle(Q.clip, inp.value);
}
$('qttitle').onclick = editTitle;
$('qttitlein').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); endTitle(true); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endTitle(false); }
});
$('qttitlein').addEventListener('blur', () => endTitle(true));

// ---------- speed (Trim's Speed row): the whole trim plays and exports at this speed, sound at its own pitch ----------
const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4];
const cleanSpeed = v => (SPEEDS.includes(+v) ? +v : 1);
function renderSpeed() {
  const box = $('qtspeed');
  box.replaceChildren(...SPEEDS.map(v => {
    const b = h('button', 'chip' + (v === Q.speed ? ' on' : ''), `${v}×`);
    b.onclick = () => setSpeed(v);
    return b;
  }));
}
function setSpeed(v) {
  if (!Q.info || v === Q.speed) return;
  const at = now();
  Q.speed = v;
  renderSpeed();
  FX.syncMap(); // the sound follows, and what's added on the timeline keeps its place on the clip
  if (Q.playing && !hears()) Q.base = { t: at, p: performance.now() }; // no sound: the clock goes on from here
  scheduleSave();
}

// ---------- watching slower or faster: only here, nothing that's made changes, and the next clip plays normally again ----------
const WATCH = [0.25, 0.5, 0.75, 1, 1.5, 2];
Q.watch = 1;
const WATCH_BTNS = ['qtwatch', 'etlwatch', 'fswatch'];
function setWatch(v, quiet) {
  if (!quiet) flash(h('span', 'qt-flashn', `${v}×`));
  if (v === Q.watch) return;
  const at = now();
  Q.watch = v;
  if (window.ClipAudio) window.ClipAudio.setWatch(v);
  if (Q.session) Q.session.setRate(v);
  if (Q.playing && !hears()) Q.base = { t: at, p: performance.now() };
  if (Q.player) Q.player.pace = v;
  for (const id of WATCH_BTNS) {
    const b = $(id);
    b.classList.toggle('on', v !== 1);
    b.replaceChildren(v === 1 ? icoSpan('speed') : h('span', 'qt-watchn', `${v}×`));
    b.dataset.tip = v === 1 ? 'Watch slower or faster (Shift+, or .)' : `Watching at ${v}×. The clip stays as it is.`;
  }
}
const watchStep = d => setWatch(WATCH[qclamp(WATCH.indexOf(Q.watch) + d, 0, WATCH.length - 1)]);
for (const id of WATCH_BTNS) $(id).onclick = e => {
  e.stopPropagation();
  if (menuOpenFor(id)) return;
  menuAbove(id, [{ text: 'Only while you watch', run: () => {}, disabled: true }, '-',
    ...[...WATCH].reverse().map(v => ({ text: v === 1 ? 'Normal' : `${v}×`, check: v === Q.watch, run: () => setWatch(v) }))]);
};

// ---------- playback ----------
const hears = () => !!(Q.session && Q.session.playing);
// with no sound playing, the picture keeps the timeline's time (speed parts included)
const clock = () => {
  if (Q.starting) return Q.base.t;
  if (hears()) return Q.session.audible;
  const m = FX.map();
  return m.toClip(m.toOut(Q.base.t) + (performance.now() - Q.base.p) / 1000 * Q.watch);
};
function playPicture(from) {
  const m = FX.map();
  Q.gaps = String(m.gaps.map(g => [g.c0, g.c1]));
  Q.player.play(clock, from, m.gaps, t => FX.map().holdAt(t));
}
// at the trim's end, or so close that playing on makes no sense. On a freeze there's still that to see
const atEnd = (t, by) => t >= Q.tout - by && !FX.map().between(t, Q.tout).some(g => g.hold && (g.c1 - g.c0) / g.rate > by);
async function play(from = Q.t) {
  if (!Q.player || !Q.dur) return;
  if (from < Q.tin - 0.01 || atEnd(from, 0.03)) from = Q.tin;
  Q.playing = true;
  Q.starting = true; // until the sound is scheduled, the clock holds at `from`
  for (const b of [$('qtplay'), $('etlplay'), $('fsplay')]) setIco(b.firstElementChild, 'pause');
  Q.base = { t: from, p: performance.now() };
  fsWake();
  Q.player.pace = Q.watch;
  playPicture(from);
  if (Q.session) await Q.session.play(from);
  Q.base = { t: from, p: performance.now() };
  Q.starting = false;
}
function pause() {
  if (!Q.playing) return;
  Q.t = qclamp(clock(), Q.tin, Q.tout);
  Q.playing = false;
  Q.starting = false;
  for (const b of [$('qtplay'), $('etlplay'), $('fsplay')]) setIco(b.firstElementChild, 'play');
  fsWake();
  if (Q.session) Q.session.pause();
  if (Q.player) Q.player.stop();
}
// the sound device is gone while it plays: the picture goes on without it, and the sound joins in when it's back
window.addEventListener('clipaudio-lost', e => {
  if (e.detail.session !== Q.session || !Q.playing) return;
  Q.base = { t: e.detail.t, p: performance.now() };
  status('No sound: your sound device stopped.', 'err', 5000);
});
window.addEventListener('clipaudio-back', e => { if (e.detail.session === Q.session && Q.playing && !Q.starting) Q.session.play(clock()); });
const toggle = () => (Q.playing ? pause() : play());
$('qtplay').onclick = toggle;
$('etlplay').onclick = toggle;
$('fsplay').onclick = toggle;
// paused, the playhead can leave the trim (I and O then make it longer); playing stays inside it, and so does
// full screen, which only shows the trim
// (nor does Edit's playhead with several clips: the next one starts there)
const roam = () => !Q.playing && !Q.wasPlaying && !FS.on && !(Q.level === 'edit' && FX.stitch());
const inReach = t => (roam() ? qclamp(t, 0, Q.dur) : qclamp(t, Q.tin, Q.tout));
// Edit's timeline doesn't have what's cut out: a step into it lands on its other side (in Trim it can be looked at)
function pastCut(t) {
  const g = Q.level === 'edit' && FX.map().gaps.find(x => t >= x.c0 && t < x.c1 - 1e-6);
  return !g ? t : Q.t > g.c0 && t < Q.t ? Math.max(Q.tin, g.c0 - 0.5 / Q.fps) : g.c1;
}
function seekTo(t) {
  Q.t = pastCut(inReach(t));
  if (Q.playing) { play(Q.t); return; }
  if (Q.player) Q.player.show(Q.t);
  if (Q.session) Q.session.seek(Q.t);
}
const now = () => (Q.playing ? clock() : Q.t);
// Trim's and Edit's transport bars have the same buttons
// Edit's timeline with several clips: every step counts over all of them
const stepBy = (clip, video = clip) => { if (!FX.nudge(video)) seekTo(now() + clip); };
const toStart = () => { if (!FX.ends(false)) seekTo(Q.tin); }, toEnd = () => { pause(); if (!FX.ends(true)) seekTo(Q.tout - 1 / Q.fps); };
$('qttostart').onclick = $('etltostart').onclick = () => toStart();
$('qtmarkin').onclick = $('etlmarkin').onclick = () => markIn(now());
$('qtmarkout').onclick = $('etlmarkout').onclick = () => markOut(now());
$('qtfback').onclick = $('etlfback').onclick = () => { pause(); stepBy(-1 / Q.fps); };
$('qtffwd').onclick = $('etlffwd').onclick = () => { pause(); stepBy(1 / Q.fps); };
window.qtDropFile = (p, x, y) => (Q.info && !Q.exporting ? FX.dropFile(p, x, y) : null);
$('qttoend').onclick = $('etltoend').onclick = () => toEnd();
$('qtback').onclick = $('etlback').onclick = $('fsback').onclick = () => stepBy(-skipSecs());
$('qtfwd').onclick = $('etlfwd').onclick = $('fsfwd').onclick = () => stepBy(skipSecs());
// Settings > Skip length: the buttons show and say how far they go
window.qtSkipChanged = () => {
  const n = skipSecs();
  for (const id of ['qtback', 'etlback', 'fsback', 'qtfwd', 'etlfwd', 'fsfwd']) {
    const b = $(id), back = id.endsWith('back');
    setIco(b.querySelector('.ico'), (back ? 'back' : 'fwd') + n);
    b.title = back ? `Back ${n} seconds (J)` : `Forward ${n} seconds (L)`;
  }
};
window.qtSkipChanged();
function showLoop() { for (const b of [$('qtloop'), $('etlloop'), $('fsloop')]) { b.classList.toggle('on', Q.loop); b.dataset.tip = 'Loop the trim'; } }
$('qtloop').onclick = $('etlloop').onclick = $('fsloop').onclick = () => { Q.loop = !Q.loop; showLoop(); try { localStorage.setItem('qtLoop', Q.loop ? 'on' : 'off'); } catch (e) { /* ignore */ } };
showLoop();
// click the picture to play / pause, with a quick icon like most players
// (the path, not target.closest: the play button swaps its icon during the click, detaching the target)
$('qtstage').addEventListener('click', e => { if (!e.composedPath().some(n => n.id === 'qtedit' || n.id === 'qtfsbar')) stageToggle(); });
function stageToggle() {
  if (!Q.player || Q.exporting) return;
  toggle();
  flash(icoSpan(Q.playing ? 'play' : 'pause'));
}
function flash(what) {
  const f = $('qtflash');
  f.replaceChildren(what);
  f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
}

// ---------- full screen ----------
// The picture fills the screen (the window goes full screen too) with a small play bar over it, as in
// a video player: the bar and the pointer hide while it plays and the mouse is still. F or the button
// toggles it, Esc leaves. It plays the trim as it will come out (speed parts and effects included);
// the bar's seek line spans the trim in the timeline's time.
const FS = { on: false, was: false, idle: null, drag: false, wasPlaying: false };
async function setFull(on) {
  on = !!on && Q.visible && !!Q.info;
  if (on === FS.on) return;
  FS.on = on;
  hideMenu();
  closeHelp();
  if (on) {
    // a picture tool (crop, draw...) ends and the selection goes, so only the picture shows
    for (let n = 0; n < 3 && FX.onKey({ key: 'Escape' }, 'escape'); n++) { /* again */ }
    $('fstitle').textContent = Q.clip ? clipTitle(Q.clip) : '';
    if (!Q.playing) seekTo(Q.t); // inside the trim
  }
  document.body.classList.toggle('qtfull', on);
  fsWake();
  if (on) { const r = await T.win('full-on'); FS.was = !!(r && r.was); }
  else if (!FS.was) T.win('full-off');
}
window.qtFull = () => FS.on; // tests
$('qtfull').onclick = $('etlfull').onclick = () => setFull(true);
$('fsexit').onclick = () => setFull(false);
// the bar and the pointer show on any mouse move; while playing they hide again after 2.5 s
function fsWake() {
  clearTimeout(FS.idle);
  $('qtstage').classList.remove('fsidle');
  if (FS.on && Q.playing && !FS.drag) FS.idle = setTimeout(() => { if (FS.on && Q.playing && !FS.drag && $('ctxmenu').hidden && !$('qtfsbar').matches(':hover')) $('qtstage').classList.add('fsidle'); }, 2500);
}
$('qtstage').addEventListener('pointermove', () => { if (FS.on) fsWake(); });
// the mouse leaving the player (another screen, another window) hides the bar at once while playing
function fsSleep() {
  if (!FS.on || !Q.playing || FS.drag) return;
  clearTimeout(FS.idle);
  $('qtstage').classList.add('fsidle');
}
$('qtstage').addEventListener('pointerleave', fsSleep);
window.addEventListener('blur', fsSleep);
// seek line: timeline time across the trim
function fsTimeAt(e) {
  const r = $('fsseek').getBoundingClientRect(), m = FX.map(), oa = m.toOut(Q.tin), oz = m.toOut(Q.tout);
  return qclamp(m.toClip(oa + qclamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1) * (oz - oa)), Q.tin, Q.tout);
}
$('fsseek').addEventListener('pointerdown', e => {
  if (e.button !== 0 || !Q.player || Q.exporting) return;
  $('fsseek').setPointerCapture(e.pointerId);
  FS.drag = true; FS.wasPlaying = Q.playing;
  pause();
  Q.t = fsTimeAt(e); Q.player.show(Q.t);
  fsWake();
});
$('fsseek').addEventListener('pointermove', e => { if (FS.drag) { Q.t = fsTimeAt(e); Q.player.show(Q.t); } });
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) $('fsseek').addEventListener(ev, () => {
  if (!FS.drag) return;
  FS.drag = false;
  if (FS.wasPlaying && !atEnd(Q.t, 0.05)) play(Q.t); else seekTo(Q.t);
  fsWake();
});
$('fsvol').addEventListener('input', () => { listenVol = Number($('fsvol').value) / 100; listenMute = false; applyListen(); showListen(); });
$('fsmute').onclick = () => { listenMute = !listenMute; applyListen(); showListen(); };
function fsFrame() {
  const m = FX.map(), oa = m.toOut(Q.tin), oz = m.toOut(Q.tout), p = oz > oa ? qclamp((m.toOut(Q.t) - oa) / (oz - oa), 0, 1) : 0;
  $('fsfill').style.width = p * 100 + '%';
  $('fsknob').style.left = p * 100 + '%';
  $('fscur').textContent = fmt(m.toOut(Q.t) - oa);
  $('fslen').textContent = fmt(oz - oa);
}

// one drawing loop, running while the editor is showing
function startFrames() { if (!Q.frameOn) { Q.frameOn = true; requestAnimationFrame(frame); } }
function frame() {
  if (!Q.visible && !Q.playing) { Q.frameOn = false; return; }
  if (Q.playing && !Q.starting) {
    const t = clock();
    const left = Q.tout > t ? FX.map().toOut(Q.tout) - FX.map().toOut(t) : 0;
    if (JN.tick(left)) Q.t = Q.tout;
    else if (t >= Q.tout - 0.005 && left <= 0.005) { if (Q.loop) play(Q.tin); else { pause(); Q.t = Q.tout; } }
    else Q.t = Math.max(Q.tin, t);
  }
  FX.frame(Q.t);
  JN.frame();
  if (Q.level === 'trim') drawCuts();
  if (Q.playing) applyGains();
  // fades in the preview: the picture over black
  const fd = FX.fades(), m = FX.map(), oa = m.toOut(Q.tin), oz = m.toOut(Q.tout), ot = m.toOut(Q.t);
  let vk = 1;
  const cut = Q.t < Q.tin - 0.001 || Q.t > Q.tout + 0.001; // outside the trim nothing fades
  if (fd.vin && !cut) vk = Math.min(vk, qclamp((ot - oa) / fd.vin, 0, 1));
  if (fd.vout && !cut) vk = Math.min(vk, qclamp((oz - ot) / fd.vout, 0, 1));
  $('qtview').style.opacity = vk;
  $('qtframe').textContent = `frame ${Math.round(Q.t * Q.fps)}`;
  if (FS.on) fsFrame();
  $('qtph').style.left = qpct(Q.t) + '%';
  $('qtsel').style.left = `calc(${qpct(Q.tin)}% - 4px)`;
  $('qtsel').style.width = `calc(${qpct(Q.tout) - qpct(Q.tin)}% + 8px)`;
  $('qtshadeL').style.width = qpct(Q.tin) + '%';
  $('qtshadeR').style.width = (100 - qpct(Q.tout)) + '%';
  // Edit shows the timeline's time; Trim the clip's
  $('qtcur').textContent = fmt(Q.t);
  const all = Q.level === 'edit' && FX.stitch(); // (with several clips: of the whole video)
  if (!FX.moving()) $('etlcur').textContent = fmt(all ? Math.max(0, ot + all.off) : ot);
  // with another speed, the length and size are those of the file it makes
  const outLen = oz - oa;
  $('etllen').textContent = fmt(all ? all.total : outLen);
  $('qtlen').textContent = fmt(outLen);
  $('qtof').textContent = ` of ${fmt(Q.dur)}`;
  const whole = Q.tin <= 0.01 && Q.tout >= Q.dur - 0.01 && m.identity, sz = Q.info && Q.info.size;
  const outSz = sz ? (whole ? sz : estSize(sz, outLen, Q.dur)) : 0;
  $('qtsize').textContent = sz ? (whole ? `Size ${fmtSize(sz)}` : `Size ≈ ${fmtSize(outSz)} (from ${fmtSize(sz)})`) : '';
  // over Discord's limit (Settings > Discord uploads): the size turns amber
  $('qtsize').classList.toggle('over', outSz > discordBytes());
  if (document.activeElement !== $('qtin')) $('qtin').value = fmt(Q.tin);
  if (document.activeElement !== $('qtout')) $('qtout').value = fmt(Q.tout);
  showLast();
  $('qtreset').disabled = !(Q.tin > 0.01 || Q.tout < Q.dur - 0.01 || m.gaps.length);
  requestAnimationFrame(frame);
}

// ---------- timeline ----------
const lane = $('qtlane');
const xToT = e => { const r = lane.getBoundingClientRect(); return qclamp((e.clientX - r.left) / r.width * Q.dur, 0, Q.dur); };
function dragTo(e) {
  const t = xToT(e);
  if (Q.drag === 'in') { Q.tin = qclamp(t, 0, Q.tout - 0.1); Q.t = Q.tin; if (Q.player) Q.player.show(Q.tin); drawWave(); }
  else if (Q.drag === 'out') { Q.tout = qclamp(t, Q.tin + 0.1, Q.dur); Q.t = Q.tout; if (Q.player) Q.player.show(Q.tout); drawWave(); }
  else if (Q.drag.cut) cutMove(Q.drag, t);
  else { Q.t = inReach(t); if (Q.player) Q.player.show(Q.t); }
}
lane.addEventListener('pointerdown', e => {
  if (!Q.dur || e.button !== 0 || Q.exporting) return;
  flushSave(); // (a change from just before is its own undo step)
  lane.setPointerCapture(e.pointerId);
  Q.wasPlaying = Q.playing;
  pause();
  const band = e.target.closest('.qt-cut');
  if (e.target.closest('.qt-cutx')) { FX.putBack(band.dataset.id); if (Q.wasPlaying) play(); Q.wasPlaying = false; return; }
  pickCut(band && band.dataset.id);
  Q.drag = e.target.id === 'qtgin' ? 'in' : e.target.id === 'qtgout' ? 'out' : e.target.dataset.cg ? { cut: band.dataset.id, g: e.target.dataset.cg } : 'seek';
  if (Q.drag !== 'seek') JN.solo(); // trimming a joined clip: it's this one being looked at now
  dragTo(e);
});
lane.addEventListener('pointermove', e => { if (Q.drag) dragTo(e); });
function endDrag() {
  if (!Q.drag) return;
  const d = Q.drag;
  Q.drag = null;
  if (d.cut) { cutDone(d); return; }
  if (d === 'in' || d === 'out') { Q.t = d === 'in' ? Q.tin : Q.t; scheduleSave(); }
  if (Q.session && !Q.wasPlaying) Q.session.seek(Q.t);
  if (Q.wasPlaying) play(d === 'out' ? Math.max(Q.tin, Q.tout - 2) : d === 'in' ? Q.tin : Q.t);
  Q.wasPlaying = false;
}
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) lane.addEventListener(ev, endDrag);

// ---------- parts that are cut out (the scissors, X) ----------
// A striped part of the timeline that isn't in the video: its ends drag, its x (or Del, or a right-click) puts it back.
const cutsEl = $('qtcuts');
let cutSel = null; // the one Del puts back
const cutBands = new Map();
function pickCut(id) { cutSel = id || null; for (const [k, el] of cutBands) el.classList.toggle('sel', k === cutSel); }
function drawCuts() {
  const list = FX.cutList().filter(l => l.end > l.start + 0.01);
  for (const [id, el] of cutBands) if (!list.some(l => l.id === id)) { el.remove(); cutBands.delete(id); if (cutSel === id) cutSel = null; }
  for (const l of list) {
    let el = cutBands.get(l.id);
    if (!el) {
      el = h('div', 'qt-cut' + (l.id === cutSel ? ' sel' : ''));
      el.dataset.id = l.id;
      const a = h('div', 'qt-cutg s'), z = h('div', 'qt-cutg e'), x = h('button', 'qt-cutx');
      a.dataset.cg = 's'; z.dataset.cg = 'e';
      x.title = 'Put back'; x.append(icoSpan('x'));
      el.append(a, h('span', 'qt-cutl'), x, z);
      cutBands.set(l.id, el); cutsEl.append(el);
    }
    const w = (l.end - l.start) / Q.dur * cutsEl.clientWidth, key = l.start + ':' + l.end + ':' + w;
    if (el._key === key) continue;
    el._key = key;
    el.style.left = qpct(l.start) + '%'; el.style.width = qpct(l.end - l.start) + '%';
    el.classList.toggle('slim', w < 46);
    el.querySelector('.qt-cutl').textContent = w > 86 ? `-${l.end - l.start < 60 ? (l.end - l.start).toFixed(1) + ' s' : fmtLen(l.end - l.start)}` : '';
  }
}
function cutPart() {
  if (!Q.info || Q.exporting || Q.level !== 'trim') return;
  const len = Q.tout - Q.tin;
  if (len < 0.5) { status('The trim is too short to cut something out of it.', null, 4000); return; }
  const at = now(), L0 = Math.max(0.2, Math.min(len / 5, 10));
  pause();
  JN.solo();
  // from the playhead on; with it at an end (as when the clip has just opened) in the middle
  let a = at > Q.tin + 0.1 && at < Q.tout - 0.2 ? at : Q.tin + (len - L0) / 2, b = Math.min(a + L0, Q.tout - 0.1);
  const taken = FX.cutList().filter(l => l.end > l.start + 0.01), on = taken.find(l => a >= l.start - 0.05 && a < l.end + 0.05);
  if (on) { a = on.end + 0.1; b = Math.min(a + L0, Q.tout - 0.1); }
  for (const l of taken) if (l.start > a) b = Math.min(b, l.start - 0.1);
  if (b - a < 0.1) { status("There's no room for another one there.", null, 4000); return; }
  const l = FX.cutOut(a, b);
  if (!l) return;
  cutSel = l.id;
  seekTo(l.start);
  drawWave();
}
function cutMove(d, t) {
  const l = FX.cutList().find(x => x.id === d.cut);
  if (!l) return;
  // up to its neighbours and the trim's ends
  const rest = FX.cutList().filter(x => x !== l && x.end > x.start + 0.01);
  if (d.g === 's') t = qclamp(t, Math.max(Q.tin, ...rest.filter(x => x.end <= l.start).map(x => x.end)), l.end - 0.05);
  else t = qclamp(t, l.start + 0.05, Math.min(Q.tout, ...rest.filter(x => x.start >= l.end).map(x => x.start)));
  if (d.g === 's') FX.setCut(l.id, t, l.end); else FX.setCut(l.id, l.start, t);
  Q.t = t;
  if (Q.player) Q.player.show(t);
  drawWave();
}
function cutDone(d) {
  const l = FX.cutList().find(x => x.id === d.cut);
  if (!l) return;
  const on = Q.wasPlaying;
  Q.wasPlaying = false;
  const now = FX.cutOut(l.start, l.end); // (next to another one they become one; at an end it's the trim that moves)
  cutSel = now && now.id;
  drawWave();
  // it plays on from just before, so the join is heard
  if (on) play(Math.max(Q.tin, now ? now.start - 1 : Q.tin)); else seekTo(now ? (d.g === 's' ? now.start : now.end) : Q.t);
}
$('qtcut').onclick = cutPart;
lane.addEventListener('contextmenu', e => {
  const band = e.target.closest('.qt-cut');
  if (!band || Q.exporting) return;
  e.preventDefault();
  pickCut(band.dataset.id);
  openMenu(e.clientX, e.clientY, [{ text: 'Put Back', hint: 'Del', run: () => FX.putBack(band.dataset.id) }]);
});

function layoutLane() { buildQtRuler(); drawWave(); }
// when the editor changes size the ruler and waveform follow right away, the pictures (which take
// decoding) once it settles
let stripTimer = null;
new ResizeObserver(() => {
  if (!Q.loaded) return;
  buildQtRuler(); drawWave();
  clearTimeout(stripTimer);
  if (Q.player) stripTimer = setTimeout(() => loadStrip(Q.gen, Q.loaded), 250);
}).observe(lane);

function buildQtRuler() {
  const r = $('qtruler');
  r.replaceChildren();
  const w = lane.clientWidth;
  if (!Q.dur || !w) return;
  const pps = w / Q.dur;
  const steps = [0.5, 1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600, 900, 1800, 3600];
  const major = steps.find(s => s * pps >= 70) || 3600, minor = major / 5;
  const n = Math.floor(Q.dur / minor + 1e-6);
  for (let i = 0; i <= n; i++) {
    const t = i * minor, isMajor = i % 5 === 0;
    const d = h('div', 'tick' + (isMajor ? ' major' : ''));
    d.style.left = qpct(t) + '%';
    r.append(d);
    if (isMajor && qpct(t) < 96) {
      const l = h('div', 'tlabel', t < 60 ? (major < 1 ? t.toFixed(1) : Math.round(t)) + 's' : `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`);
      l.style.left = qpct(t) + '%';
      r.append(l);
    }
  }
}

async function loadWave(gen, tab) {
  const w = lane.clientWidth;
  // the waveform shows the voices (Discord voices, NVIDIA's mic track); clips without one show their audio
  const voices = Q.groups.filter(g => g.icon === 'mic').flatMap(g => g.idx);
  const r = await T.qtWave(Q.clip.path, Q.dur, Math.round(w / 3), voices.length ? voices : null);
  if (gen !== Q.gen || !r.ok || !r.peaks) return;
  Q.peaks = tab.peaks = r.peaks;
  drawWave();
}
function drawWave() {
  const c = $('qtwave'), dpr = devicePixelRatio || 1;
  const w = c.clientWidth, hh = c.clientHeight;
  c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr);
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  if (!Q.peaks || !w) return;
  const n = Q.peaks.length, bw = w / n, gaps = FX.map().gaps;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n * Q.dur;
    const v = Math.max(0.04, Q.peaks[i]);
    const bh = v * (hh - 2);
    g.fillStyle = t >= Q.tin && t <= Q.tout && !gaps.some(x => t >= x.c0 && t < x.c1) ? '#b5b6bc' : '#4a4950';
    g.fillRect(Math.round(i * bw * dpr), Math.round((hh - bh) / 2 * dpr), Math.max(1, Math.round((bw - 1) * dpr)), Math.max(1, Math.round(bh * dpr)));
  }
}

async function loadStrip(gen, tab) {
  const c = $('qtstrip'), dpr = devicePixelRatio || 1;
  const w = c.clientWidth, hh = c.clientHeight;
  if (!w || !hh || !Q.player || !Q.dur) return;
  c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr);
  const g = c.getContext('2d');
  const ar = (Q.player.width || 16) / (Q.player.height || 9);
  const tw = hh * ar, n = Math.max(1, Math.ceil(w / tw));
  const times = Array.from({ length: n }, (_x, i) => Math.min(Q.dur - 0.05, (i + 0.5) * Q.dur / n));
  try {
    await Q.player.thumbnails(times, (i, s) => {
      if (gen !== Q.gen) return;
      s.draw(g, Math.round(i * tw * dpr), 0, Math.ceil(tw * dpr), c.height);
    });
  } catch (e) { return; } // the strip just stays as far as it got
  // kept with the tab, so switching back doesn't decode them again
  if (gen === Q.gen && tab) { try { tab.strip = await createImageBitmap(c); tab.stripW = w; } catch (e) { /* ignore */ } }
}
function drawSavedStrip(tab) {
  const c = $('qtstrip');
  c.width = tab.strip.width; c.height = tab.strip.height;
  c.getContext('2d').drawImage(tab.strip, 0, 0);
}

// ---------- trim ----------
function setIn(t) { Q.tin = qclamp(t, 0, Q.tout - 0.1); seekTo(Q.tin); drawWave(); scheduleSave(); }
function setOut(t) { Q.tout = qclamp(t, Q.tin + 0.1, Q.dur); if (Q.t > Q.tout) seekTo(Q.tout); drawWave(); scheduleSave(); }
// the playhead past the other end: that end makes room (the end of the clip, or its start)
function markIn(t) { if (t > Q.tout - 0.1) Q.tout = Q.dur; setIn(t); }
function markOut(t) { if (t < Q.tin + 0.1) Q.tin = 0; setOut(t); }
$('qtreset').onclick = () => { Q.tin = 0; Q.tout = Q.dur; FX.clearCuts(); seekTo(0); drawWave(); scheduleSave(); };
// keep the last seconds of the clip (what a replay is saved for), 0 = the whole clip: a row under Speed and
// the keys 1-4 and 0
const LAST = [5, 10, 15, 30];
function keep(k) {
  if (k === '0') { if (!$('qtreset').disabled) $('qtreset').click(); return; }
  const secs = LAST[k - 1];
  if (secs < Q.dur - 0.1) { Q.tout = Q.dur; Q.tin = Q.dur - secs; } else { Q.tin = 0; Q.tout = Q.dur; }
  seekTo(Q.tin); drawWave(); scheduleSave();
}
const lastBtns = LAST.map((secs, i) => {
  const b = h('button', 'chip', `${secs} s`);
  b.title = `Keep the last ${secs} seconds (${i + 1})`;
  b.onclick = () => keep(String(i + 1));
  return b;
});
$('qtlast').replaceChildren(...lastBtns);
function showLast() {
  lastBtns.forEach((b, i) => {
    b.disabled = !(LAST[i] < Q.dur - 0.1);
    b.classList.toggle('on', !b.disabled && Q.tout > Q.dur - 0.01 && Math.abs(Q.dur - LAST[i] - Q.tin) < 0.01);
  });
}
// typing a start or end time (past the other end, as with I and O: that one makes room)
for (const [id, fn, get] of [['qtin', markIn, () => Q.tin], ['qtout', markOut, () => Q.tout]]) {
  const el = $(id);
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter') el.blur();
    if (e.key === 'Escape') { e.stopPropagation(); el.value = fmt(get()); el.blur(); }
  });
  // (the box shows hundredths, the time is finer: leaving it as it was changes nothing)
  el.addEventListener('blur', () => { const t = parse(el.value); if (Q.dur && !isNaN(t) && el.value !== fmt(get())) fn(t); });
}

// A trim's ends to the millisecond. On a freeze more exactly: it's 2 ms of the clip, so half of one is a quarter of the freeze.
const near = t => { const n = FX.live().layers.some(l => l.type === 'freeze' && t > l.start - 0.001 && t < l.end + 0.001) ? 1e6 : 1000; return Math.round(t * n) / n; };
function editState() {
  const audio = audioState(), fx = FX.state();
  const trimmed = Q.tin > 0.01 || Q.tout < Q.dur - 0.01;
  if (!trimmed && !Object.keys(audio).length && !fx && Q.speed === 1) return null;
  const e = { in: near(Q.tin), out: near(Q.tout), dur: Q.dur, audio };
  if (fx) e.fx = fx;
  if (Q.speed !== 1) e.speed = Q.speed;
  return e;
}
// ---------- undo / redo (Ctrl+Z, Ctrl+Shift+Z): trims, audio rows and effects ----------
const snapNow = () => JSON.stringify({ tin: near(Q.tin), tout: near(Q.tout), audio: audioState(), fx: FX.state(), speed: Q.speed },
  (k, v) => (k === 'png' || k === 'sig' || k === 'missing' || k === 'open' ? undefined : v)); // (open: its slider is showing in the side panel)
function pushHistory() {
  const s = snapNow();
  if (Q.snap !== null && s !== Q.snap) { Q.hist.push(Q.snap); if (Q.hist.length > 100) Q.hist.shift(); Q.future = []; }
  Q.snap = s;
  FX.renderTools();
}
// (false: there's nothing to undo in this clip)
function undo() { if (!Q.info) return; if (JN.cur()) { JN.undo(); return; } flushSave(); if (!Q.hist.length) return false; Q.future.push(Q.snap); applySnap(Q.hist.pop()); }
function redo() { if (!Q.info) return; if (JN.cur()) { JN.redo(); return; } flushSave(); if (!Q.future.length) return; Q.hist.push(Q.snap); applySnap(Q.future.pop()); }
function applySnap(s) {
  putBack(JSON.parse(s));
  Q.snap = s;
  Q.saveTimer = -1;
  flushSave();
}
function putBack(o) {
  pause();
  Q.tin = o.tin; Q.tout = o.tout;
  Q.speed = cleanSpeed(o.speed); renderSpeed();
  for (const g of Q.groups) { const a = o.audio[g.key]; g.mute = !!(a && a.mute); g.vol = a ? qclamp(+a.vol, 0, 2) : 1; }
  FX.load(o.fx, true); // keeps the tool in use (drawing goes on after Ctrl+Z)
  for (const x of FX.sounds()) if (Q.gone && Q.gone.has(x.path)) x.missing = true;
  if (Q.session) Q.session.setMap(FX.map());
  seekTo(qclamp(Q.t, Q.tin, Q.tout));
  drawWave();
  syncSounds();
}
$('qtundo').onclick = () => undo();
$('qtredo').onclick = () => redo();
function scheduleSave() { FX.uncover(); if (JN.cur()) FX.moved(); clearTimeout(Q.saveTimer); Q.saveTimer = setTimeout(flushSave, 250); schedulePrepare(); }
// make the trimmed clip in the background so Copy Video and dragging the card are instant
function schedulePrepare(ms = 900) {
  clearTimeout(Q.prepTimer);
  Q.prepTimer = setTimeout(() => {
    if (JN.on() || !Q.loaded || !Q.info || Q.drag || !editState() || FX.state() || Q.speed !== 1) return; // effects and speed take a full encode: made when asked
    T.qtPrepare({ path: Q.clip.path, start: Q.tin, end: Q.tout, audio: audioState() });
  }, ms);
}
// What's saved is the clip as it is right now, even when the editor moves on to another clip meanwhile.
// Saves run one after another, so an older one never lands on top of a newer one.
Q.saving = Promise.resolve(); Q.unsaved = 0; Q.lastSave = null;
function flushSave() {
  if (!Q.saveTimer || !Q.clip || !Q.info) return Q.saving;
  clearTimeout(Q.saveTimer); Q.saveTimer = null;
  const clip = Q.clip, hold = Q.hold;
  // the undo step is the state right now: a stroke started while the pictures below are being made
  // belongs to the next step (two quick strokes were undone together)
  pushHistory();
  const e = hold ? null : editState(), own = JN.cur(); // own: a joined clip, whose changes stay in the strip
  if (own && !hold) { JN.keepEdit(own, e); JN.note(); }
  const drawn = FX.rasterize(); // text, pictures, shapes and drawings as PNGs for the export
  Q.unsaved++;
  if (!hold && !own) Q.lastSave = { clip, e };
  Q.saving = Promise.all([drawn, Q.saving]).then(async ([pics]) => {
    if (hold) { if (Q.clip === clip) showSaveState(); return; } // Edit, not saved yet
    if (e && e.fx) for (const l of e.fx.layers) if (pics.has(l.id)) Object.assign(l, pics.get(l.id));
    if (own) return;
    clip.edit = e;
    await T.qtEdit(clip.path, e);
    updateCardEdit(clip);
    if (Q.clip === clip) refreshListCard(clip);
  }).catch(err => console.error('saving the edit failed:', err)).finally(() => { if (!--Q.unsaved) Q.lastSave = null; });
  return Q.saving;
}

// ---------- audio rows ----------
function buildAudioRows() {
  const box = $('qtaudio');
  box.replaceChildren();
  if (!Q.groups.length && !FX.sounds().length) { box.append(h('div', 'qt-none', 'This clip has no sound.')); }
  const quiet = Q.groups.filter(g => g.silent);
  for (const g of Q.groups) if (!g.silent) box.append(groupRow(g));
  if (quiet.length) {
    const fold = h('button', 'qt-silentfold' + (Q.silentOpen ? ' open' : ''));
    fold.append(icoSpan('chev'), h('span', '', `${quiet.length} silent track${quiet.length > 1 ? 's' : ''}`));
    fold.onclick = () => { Q.silentOpen = !Q.silentOpen; buildAudioRows(); FX.renderAll(); };
    box.append(fold);
    if (Q.silentOpen) for (const g of quiet) box.append(groupRow(g));
  }
  function groupRow(g) {
    const row = h('div', 'qt-arow' + (g.open ? ' open' : '') + (g.mute ? ' muted' : '') + (g.silent ? ' silent' : ''));
    const head = h('div', 'qt-ahead');
    const name = h('button', 'qt-aname');
    name.title = 'Volume';
    name.append(icoSpan(g.icon), h('span', 'qt-anametext', g.name), h('span', 'qt-avol', Math.abs(g.vol - 1) > 0.001 ? Math.round(g.vol * 100) + '%' : ''));
    name.onclick = () => { g.open = !g.open; buildAudioRows(); };
    head.append(name);
    // people in Discord clips can be named once; the name is used in every clip they're in
    if (g.user && !g.me) {
      const ren = h('button', 'ibtn sm qt-aren');
      ren.title = g.named ? 'Rename' : 'Name this person';
      ren.append(icoSpan('edit'));
      ren.onclick = () => nameRow(row, g);
      head.append(ren);
    }
    head.append(ptsBtn(g.key));
    const mute = h('button', 'ibtn sm qt-amute');
    mute.title = g.mute ? 'Unmute' : 'Mute';
    mute.append(icoSpan(g.mute ? 'speakerOff' : 'speaker'));
    mute.onclick = () => { g.mute = !g.mute; applyGains(); buildAudioRows(); FX.renderAll(); scheduleSave(); };
    head.append(mute);
    row.append(head);
    if (g.open) {
      const sl = h('div', 'qt-aslider');
      const r = h('input'); r.type = 'range'; r.min = 0; r.max = 200; r.step = 5; setRange(r, Math.round(g.vol * 100));
      const v = h('span', '', Math.round(g.vol * 100) + '%');
      r.oninput = () => { g.vol = r.value / 100; v.textContent = r.value + '%'; if (g.vol > 0) g.mute = false; applyGains(); row.querySelector('.qt-avol').textContent = Math.abs(g.vol - 1) > 0.001 ? r.value + '%' : ''; scheduleSave(); };
      r.onchange = () => { if (FX.selectedId() === 'row:' + g.key) FX.renderAll(); };
      r.ondblclick = () => { setRange(r, 100); r.oninput(); };
      sl.append(r, v);
      row.append(sl);
    }
    return row;
  }
  // added audio (music, sound effects)
  for (const x of FX.sounds()) {
    const row = h('div', 'qt-arow' + (x.open ? ' open' : '') + (x.mute ? ' muted' : '') + (x.missing ? ' missing' : ''));
    const head = h('div', 'qt-ahead');
    const name = h('button', 'qt-aname');
    name.title = x.missing ? 'File not found' : 'Volume';
    name.append(icoSpan('music'), h('span', 'qt-anametext', x.name + (x.missing ? ' (missing)' : '')), h('span', 'qt-avol', Math.abs(x.vol - 1) > 0.001 ? Math.round(x.vol * 100) + '%' : ''));
    name.onclick = () => { x.open = !x.open; buildAudioRows(); };
    const mute = h('button', 'ibtn sm qt-amute');
    mute.title = x.mute ? 'Unmute' : 'Mute';
    mute.append(icoSpan(x.mute ? 'speakerOff' : 'speaker'));
    mute.onclick = () => { x.mute = !x.mute; applyGains(); buildAudioRows(); FX.renderAll(); scheduleSave(); };
    const del = h('button', 'ibtn sm');
    del.title = 'Remove audio';
    del.append(icoSpan('trash'));
    del.onclick = () => FX.remove(x.id);
    head.append(name, ptsBtn('s:' + x.id), mute, del);
    row.append(head);
    if (x.open) {
      const sl = h('div', 'qt-aslider');
      const r = h('input'); r.type = 'range'; r.min = 0; r.max = 200; r.step = 5; setRange(r, Math.round(x.vol * 100));
      const v = h('span', '', Math.round(x.vol * 100) + '%');
      r.oninput = () => { x.vol = r.value / 100; v.textContent = r.value + '%'; if (x.vol > 0) x.mute = false; applyGains(); row.querySelector('.qt-avol').textContent = Math.abs(x.vol - 1) > 0.001 ? r.value + '%' : ''; scheduleSave(); };
      r.ondblclick = () => { setRange(r, 100); r.oninput(); };
      sl.append(r, v);
      row.append(sl);
    }
    box.append(row);
  }
  const add = h('button', 'btn sm ghost qt-addaudio');
  add.append(icoSpan('plus'), document.createTextNode('Add audio'));
  add.onclick = () => FX.useAsset('file:audio');
  box.append(add);
}
// volume points for a row: opens its track on the timeline
function ptsBtn(key) {
  const b = h('button', 'ibtn sm qt-apts' + (FX.allPts()[key] ? ' on' : ''));
  b.title = 'Volume points (in Edit)';
  b.append(icoSpan('points'));
  // in Edit, that row (or added sound) gets selected: its Properties say how to add points
  b.onclick = () => { if (Q.level !== 'edit') setLevel('edit'); FX.select(key.startsWith('s:') ? key.slice(2) : 'row:' + key); };
  return b;
}
function nameRow(row, g) {
  const label = row.querySelector('.qt-aname');
  const inp = h('input', 'qt-ain');
  inp.type = 'text'; inp.maxLength = 40; inp.spellcheck = false;
  inp.value = g.named ? g.name : ''; inp.placeholder = g.name;
  label.replaceWith(inp);
  inp.focus(); inp.select();
  let done = false;
  const finish = async save => {
    if (done) return;
    done = true;
    if (save && inp.value.trim() !== (g.named ? g.name : '')) {
      const r = await T.personName(g.user, inp.value);
      if (r.ok) {
        // everywhere this person shows up, in every open tab
        for (const x of Q.groups) if (x.user === g.user) { x.named = !!r.name; if (r.name) x.name = r.name; }
        if (!r.name && Q.info) { const fresh = (await T.qtOpen(Q.clip.path)); if (fresh.ok) { Q.info.groups = fresh.info.groups; for (const x of Q.groups) { const f = fresh.info.groups.find(y => y.key === x.key); if (f) { x.name = f.name; x.named = f.named; } } } }
      } else status(r.error, 'err', 6000);
    }
    buildAudioRows();
  };
  inp.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  inp.addEventListener('blur', () => finish(true));
}
// each row's volume, following its volume points and the sound fades
function applyGains() {
  if (!Q.session) return;
  const t = Q.playing ? clock() : Q.t, vp = FX.allPts(), fd = FX.fades(), m = FX.map(), o = m.toOut(t);
  let k = 1;
  if (fd.ain) k = Math.min(k, qclamp((o - m.toOut(Q.tin)) / fd.ain, 0, 1));
  if (fd.aout) k = Math.min(k, qclamp((m.toOut(Q.tout) - o) / fd.aout, 0, 1));
  // a cut row plays through its pieces only
  const cuts = FX.cuts();
  for (const g of Q.groups) for (const i of g.idx) Q.session.setGain('t' + i, g.mute || cuts[g.key] ? 0 : g.vol * curveAt(vp[g.key], t) * k);
  if (Object.keys(cuts).length) for (const sp of pieceSpecs('')) { const g = Q.groups.find(x => x.key === sp.row), p = sp.piece; Q.session.setGain(sp.key, g.mute || p.mute ? 0 : g.vol * (p.vol ?? 1) * curveAt(vp[g.key], t) * k); }
  // (one that runs on over the next clip isn't faded with this one)
  for (const x of FX.sounds()) Q.session.setGain('s' + x.id, FX.aMuted(x) ? 0 : x.vol * curveAt(vp['s:' + x.id], o) * (x.on ? 1 : k));
  for (const x of FX.carriedSounds()) Q.session.setGain('c' + x.id, x.vol * curveAt(x.pts, o - x.at));
}

// listening volume (shared with the rest of the app; never changes the export)
function showListen() {
  for (const el of [$('qtlvol'), $('fsvol')]) setRange(el, Math.round(listenVol * 100));
  setIco($('qtlmute').firstElementChild, listenMute || !listenVol ? 'headphonesOff' : 'headphones');
  $('qtlmute').classList.toggle('off', listenMute);
  setIco($('fsmute').firstElementChild, listenMute || !listenVol ? 'headphonesOff' : 'headphones');
  $('fsmute').classList.toggle('off', listenMute);
}
$('qtlvol').addEventListener('input', () => { listenVol = Number($('qtlvol').value) / 100; listenMute = false; applyListen(); showListen(); });
$('qtlmute').onclick = () => { listenMute = !listenMute; applyListen(); showListen(); };
$('qtlisten').addEventListener('wheel', e => {
  e.preventDefault();
  listenVol = Math.min(1, Math.max(0, Math.round(listenVol * 100 - Math.sign(e.deltaY) * 5) / 100));
  listenMute = false; applyListen(); showListen();
}, { passive: false });
showListen();

// ---------- messages and the export confirmation ----------
// A small card at the left of the bottom row: what happened, the file, and what you can do next.
function status(text, cls, hideMs) {
  const s = $('qtstatus');
  s.className = 'qt-status' + (cls ? ' ' + cls : '');
  s.replaceChildren(...(Array.isArray(text) ? text : [text || '']));
  clearTimeout(status.t);
  if (hideMs) armHide(hideMs);
}
function armHide(ms) {
  const s = $('qtstatus');
  status.t = setTimeout(() => { if (s.matches(':hover')) armHide(1500); else { s.classList.add('fade'); status.t = setTimeout(() => status(''), 300); } }, ms);
}
function done({ title, detail, actions = [], warn, cls = 'ok', ms = 10000 }) {
  const card = h('div', 'qt-done');
  const ic = h('span', 'qt-doneicon'); ic.append(icoSpan(cls === 'err' ? 'x' : 'checkCircle'));
  const txt = h('div', 'qt-donetext');
  txt.append(h('b', '', title));
  if (detail) { const d = h('span', 'qt-donedetail', detail); d.title = detail; txt.append(d); }
  if (warn) txt.append(h('span', 'qt-donewarn', warn));
  card.append(ic, txt);
  for (const a of actions) { const b = h('button', 'btn sm', a.text); b.onclick = a.run; card.append(b); }
  status([card], cls, ms);
}
T.onQtProgress(p => {
  if (!Q.exporting) return;
  $('qtbar').value = p;
  const n = $('qtstatus').querySelector('.qt-pct');
  if (n) n.textContent = Math.round(p * 100) + '%';
});
const working = (text, stop) => {
  const w = h('span', 'qt-working'), b = h('button', 'btn sm', 'Cancel');
  b.title = stop ? 'Stop' : 'Stop (Esc)';
  b.onclick = () => { b.disabled = true; (stop || T.cancel)(); };
  w.append(h('span', 'qt-spin'), h('span', '', text + ' '), h('span', 'qt-pct', ''), b);
  status([w]);
  return w;
};
// The open clip's export, beside its button: it goes on while the clip is changed, and the title bar has it once another
// clip is open. Any other message goes first; this one is back with the next step of the export.
const openOne = () => (Q.visible && Q.loaded && Q.clip ? { path: Q.clip.path, draft: JN.on() ? JN.id() : null } : null);
const isOpenOne = (o, x) => !!o && (x.draft || null) === o.draft && (!!o.draft || samePathR(x.path, o.path));
X.here = () => { const o = openOne(); return (o && X.list.filter(j => isOpenOne(o, j)).pop()) || null; };
window.qtExports = () => {
  const o = openOne(), s = $('qtstatus'), j = X.here() || (o && [...X.asked.values()].find(a => !a.seen && !a.quiet && isOpenOne(o, a)));
  let w = s.querySelector('.qt-working.own');
  if (Q.exporting) return;
  if (!j) { if (w) { status(''); $('qtbar').hidden = true; } return; }
  if (w && w.dataset.id && String(j.id) !== w.dataset.id) { status(''); w = null; } // (the clip's other export)
  if (!w) {
    if (s.textContent) { $('qtbar').hidden = true; return; }
    w = working('', async () => { for (const t = Date.now(); !X.here() && Date.now() - t < 5000;) await new Promise(r => setTimeout(r, 30)); if (X.here()) stopExports([X.here()]); });
    w.classList.add('own');
  }
  if (j.id) w.dataset.id = j.id;
  w.children[1].textContent = j.waiting ? 'Waiting for the export before it... ' : j.clips > 1 ? `Combining ${j.clips} clips... ` : 'Exporting... ';
  w.querySelector('.qt-pct').textContent = j.waiting || !j.p ? '' : Math.round(j.p * 100) + '%';
  $('qtbar').hidden = false; $('qtbar').value = j.p || 0;
};

// ---------- copy / export ----------
// one from before the page started again (see the end of library.js)
const leftRunning = () => { if (window.exportLeft) status('What was being made before the restart is still running. Try again in a moment.', '', 5000); return window.exportLeft; };
async function exportAs(as, dest, target, soundboard) {
  const file = dest !== 'clipboard'; // (goes on by itself; a copy is waited for)
  if (!Q.loaded || !Q.info || Q.exporting || (!file && leftRunning())) return;
  if (D.job && !file) { status('A draft is still being made. Try again in a moment.', '', 5000); return; } // (from its card)
  if (!file) pause();
  const gone = JN.missing();
  if (gone && !(await missingBox(gone, JN.count(), !file))) return;
  if (!Q.loaded || Q.exporting) return; // (while it asked)
  const joined = JN.on() ? JN.items() : null; // the strip's clips as one video, or this clip
  Q.exporting = file ? 'export' : 'copy'; // (before anything is waited for: a double-click made two files)
  $('qt').classList.add('busy');
  if (!Q.saveTimer) Q.saveTimer = -1; // make sure the effects' pictures are saved
  await flushSave();
  // Copy Video is usually ready already; only show progress if it takes a moment
  const slow = file ? 0 : setTimeout(() => { $('qtbar').hidden = false; $('qtbar').value = 0; working(joined ? `Combining ${joined.length} clips...` : `Making the ${as === 'audio' ? 'audio' : 'clip'}...`); }, !target ? 250 : 0);
  const rec = joined && JN.rec(), was = rec && rec.id ? draftNow(rec.id) : null;
  const o = joined ? { paths: joined, ...rec, edits: await JN.forExport(), as, dest, target: target || 0 } : { path: Q.clip.path, start: Q.tin, end: Q.tout, as, dest, audio: audioState(), fx: FX.state(), speed: Q.speed, target: target || 0, soundboard: !!soundboard };
  if (file) { exportNow(o, was, soundboard); return; }
  const r = await (joined ? T.qtJoin(o) : T.qtExport(o));
  clearTimeout(slow);
  Q.exporting = false;
  $('qt').classList.remove('busy');
  $('qtbar').hidden = true;
  if (!Q.loaded) return;
  if (!r.ok) { done({ title: "Couldn't copy it", detail: r.error, cls: 'err', ms: 15000 }); return; }
  if (r.cancelled) { status('Stopped. Nothing was copied.', '', 5000); return; }
  done({ title: as === 'audio' ? 'Audio copied' : 'Copied', detail: `${r.out.split(/[\\/]/).pop()}  ·  ${fmtSize(r.size)}`,
    warn: r.size > discordBytes() && as !== 'audio' ? `Over ${discordSize()}: ${discordTier()[2]}.${target ? '' : ` Try Copy under ${discordSize()}.`}` : 'Paste into Discord with Ctrl+V.', ms: 9000 });
}
// The clip as it is now is handed over, and the editor is free again. was: the draft as it is now (combined clips)
async function exportNow(o, was, soundboard) {
  const name = clipTitle(Q.clip), about = { path: o.paths ? o.paths[0] : o.path, draft: (o.paths && o.id) || null, clips: o.paths ? o.paths.length : 1, quiet: o.dest === 'saveas' };
  Q.exporting = false;
  $('qt').classList.remove('busy');
  if (!about.quiet) status('');
  const r = await exportFile(o, about);
  if (!r) return;
  if (o.paths && o.as === 'video' && r.ok && !r.cancelled) draftMade(o.id, was);
  // (somewhere else by now, or busy with a copy: the message at the bottom of the window says it)
  if (!isOpenOne(openOne(), about) || Q.exporting || FS.on) { exportEnded(r, name); return; }
  if (r.cancelled) { status('Export stopped.', '', 5000); return; }
  if (!r.ok) { done({ title: "Couldn't export it", detail: r.error, cls: 'err', ms: 15000 }); return; }
  done({ title: soundboard ? 'Sound exported' : 'Exported', warn: soundboard ? 'Add it in Discord: Server Settings > Soundboard.' : '', detail: `${r.out.split(/[\\/]/).pop()}  ·  ${fmtSize(r.size)}`, actions: [{ text: 'Show in folder', run: () => T.reveal(r.out) }], ms: soundboard ? 20000 : 12000 });
}
$('qtcopy').onclick = () => exportAs('video', 'clipboard');
$('qtsave').onclick = () => exportAs('video', 'save');
$('qtreveal').onclick = () => { if (Q.clip) T.libAction('reveal', Q.clip.path); };

// replace the original with the trimmed clip (asks first)
async function replaceOriginal() {
  if (!Q.loaded || !Q.info || Q.exporting || leftRunning()) return;
  if (exportsUsing(p => samePathR(p, Q.clip.path)).length) { done({ title: "It's still being exported", detail: "Replace the original when that's done.", cls: 'err', ms: 6000 }); return; }
  const trimmed = Q.tin > 0.01 || Q.tout < Q.dur - 0.01;
  if (!trimmed) { done({ title: 'Nothing to replace', detail: 'Trim the clip first.', cls: 'err', ms: 5000 }); return; }
  if (FX.hasVisual()) { done({ title: 'Replace Original only trims', detail: 'Crop, zoom, text, parts cut out and the other picture effects need an export. Hide or remove them first.', cls: 'err', ms: 8000 }); return; }
  pause();
  if (!(await confirmBox({
    title: 'Replace the original?',
    body: `The original video will be permanently deleted. The trimmed clip (${fmtLen(Q.tout - Q.tin)}) takes its place with the same ${L.renameFiles && Q.clip.title ? 'date and audio tracks, under the name "' + Q.clip.title + '"' : /\.(mp4|m4v|mov)$/i.test(Q.clip.path) ? 'file name, date and audio tracks' : 'date and audio tracks, as an .mp4 file'}.${inDraft(Q.clip.path) ? ' A draft uses this clip: its trim in there starts over.' : ''}`,
    ok: 'Replace',
  }))) return;
  const tab = Q.loaded, c = Q.clip;
  await flushSave();
  if (Q.loaded !== tab) return;
  const start = Q.tin, end = Q.tout;
  // cancelled or failed, everything is as it was: changes in Edit that aren't saved yet and the undo steps too
  const was = { st: tabState(), hold: Q.hold, base: Q.editBase, hist: Q.hist, future: Q.future };
  // the file can't be in use while it's replaced
  Q.gen++;
  closeMedia();
  await T.qtClose(c.path);
  Q.exporting = 'replace';
  $('qt').classList.add('busy');
  $('qtbar').hidden = false; $('qtbar').value = 0;
  working('Replacing the original...');
  const r = await T.qtReplace({ path: c.path, start, end });
  Q.exporting = false;
  $('qt').classList.remove('busy');
  $('qtbar').hidden = true;
  if (Q.loaded !== tab) return;
  if (r.ok && !r.cancelled) {
    // with Settings > File names it was renamed after the clip, too
    if (r.path && !samePathR(r.path, c.path)) { const from = c.path; window.clipMovedHere({ from, to: r.path, name: r.name, url: r.url }); }
    c.size = r.size; c.duration = r.duration;
    c.edit = null;
    L.thumbs.delete(c.path);
    tab.st = null; tab.peaks = null; tab.strip = null;
    if (L.data) L.dirty = true;
    updateCardEdit(c);
  } else tab.st = was.st;
  Q.loaded = null;
  await load(tab);
  if ((!r.ok || r.cancelled) && Q.loaded === tab && Q.info) {
    if (was.hold && Q.hold) Q.editBase = was.base;
    Q.hist = was.hist; Q.future = was.future;
    FX.renderTools(); showSaveState();
  }
  if (!r.ok) done({ title: "Couldn't replace it", detail: r.error, cls: 'err', ms: 15000 });
  else if (!r.cancelled) done({ title: 'Original replaced', detail: `${c.name}  ·  ${fmtSize(r.size)}  ·  ${fmtLen(r.duration)}`, ms: 9000 });
}

// a menu button opens its menu, or closes it when it's already open
function menuOpenFor(id) {
  const m = $('ctxmenu');
  if (!m.hidden && m.dataset.for === id) { hideMenu(); return true; }
  return false;
}
function markMenu(id) { $('ctxmenu').dataset.for = id; $(id).classList.add('open'); }
const trimmedNow = () => Q.tin > 0.01 || Q.tout < Q.dur - 0.01;
// greyed out until there's a trim, and it says why
const replaceItem = () => ({ icon: 'replace', text: 'Replace Original', run: replaceOriginal, cls: 'danger', disabled: !trimmedNow(), hint: trimmedNow() ? '' : 'Trim first' });
// Discord's soundboard: an MP3 of up to 5.2 seconds (main makes sure too; 5.1 here because an MP3 comes out a bit longer)
const SOUNDBOARD = 5.1;
function soundboardItem() {
  const m = FX.map(), fits = m.toOut(Q.tout) - m.toOut(Q.tin) <= SOUNDBOARD + 0.005;
  return { icon: 'speaker', text: 'Export for Soundboard (Discord)', run: () => exportAs('audio', 'save', 0, true), disabled: !fits, hint: fits ? '' : `Trim to ${SOUNDBOARD} s first` };
}
function menuAbove(id, items) {
  const r = $(id).getBoundingClientRect();
  openMenu(r.right, r.top - 6, items, true);
  const m = $('ctxmenu'); m.style.top = Math.max(8, r.top - m.offsetHeight - 6) + 'px';
  markMenu(id);
}
$('qtsavemenu').onclick = e => {
  e.stopPropagation();
  if (menuOpenFor('qtsavemenu')) return;
  menuAbove('qtsavemenu', [
    { icon: 'export', text: 'Export As...', run: () => exportAs('video', 'saveas') },
    { icon: 'export', text: `Export under ${discordSize()} (Discord)`, run: () => exportAs('video', 'save', discordBytes()) },
    { icon: 'music', text: 'Export Audio As...', run: () => exportAs('audio', 'saveas') },
    ...(JN.on() ? [] : [soundboardItem()]),
    ...(JN.cur() ? [] : ['-', replaceItem()]),
  ]);
};
$('qtcopymenu').onclick = e => {
  e.stopPropagation();
  if (menuOpenFor('qtcopymenu')) return;
  menuAbove('qtcopymenu', [
    { icon: 'copy', text: `Copy under ${discordSize()} (Discord)`, run: () => exportAs('video', 'clipboard', discordBytes()) },
    { icon: 'music', text: 'Copy Audio', run: () => exportAs('audio', 'clipboard') },
  ]);
};
$('qtmore').onclick = e => {
  e.stopPropagation();
  if (menuOpenFor('qtmore')) return;
  const r = $('qtmore').getBoundingClientRect();
  openMenu(r.right, r.bottom + 6, [
    { icon: 'copy', text: 'Copy Video', run: () => exportAs('video', 'clipboard') },
    { icon: 'music', text: 'Copy Audio', run: () => exportAs('audio', 'clipboard') },
    '-',
    { icon: 'export', text: 'Export Video File', run: () => exportAs('video', 'save') },
    { icon: 'export', text: 'Export Audio File', run: () => exportAs('audio', 'save') },
    '-',
    { icon: 'edit', text: 'Rename', run: editTitle },
    ...(!JN.cur() && combinedOf(libClip()) ? [{ icon: 'join', text: 'Edit Combined Clips', run: () => openDraft(combinedOf(libClip())) }] : []),
    { icon: 'star', text: favNow() ? 'Remove from Favorites' : 'Add to Favorites', run: () => setFav([libClip()], !favNow()) },
    ...(JN.cur() ? [] : [replaceItem()]),
  ], true);
  markMenu('qtmore');
};

// Favorites: the open clip as the library knows it (a refresh replaces the library's clip objects)
const libClip = () => (L.data && L.data.clips.find(x => samePathR(x.path, Q.clip.path))) || Q.clip;
const favNow = () => !!libClip().fav;

// ---------- shortcuts ----------
const KEYS = () => [['↑  ↓', 'Previous / next clip'], ['Space', 'Play / pause'], ['I  O', 'Set start / end at the playhead (paused, it can leave the trim)'],
  ['1  2  3  4', `Trim: keep the last ${LAST.join(', ').replace(/, (\d+)$/, ' or $1')} seconds`], ['0', 'Trim: the whole clip'], ['X', 'Trim: cut out a part'], ['Del', 'Trim: delete the clip'],
  ['E', 'Edit / back to Trim'], ['T G S A', 'Edit: text, picture, shape, add audio'], ['V  C', 'Edit: select / razor (cut)'], ['Del', 'Edit: delete the selected effect'], ['Ctrl+Z', 'Undo'], ['Ctrl+Shift+Z', 'Redo'], [',  .', 'One frame back / forward'], ['←  →', 'One frame (Shift = 1 second)'],
  ['J  L', `Back / forward ${skipSecs()} seconds`], ['Home  End', 'Jump to start / end of the trim'], ['Shift+,  .', 'Watch slower / faster (the clip stays as it is)'], ['F', 'Full screen (Esc leaves)'], ['F2', 'Rename'], ['Ctrl+C', 'Copy the trimmed clip'],
  ['Esc', 'Deselect'], ['Ctrl+W', 'Close the clip']];
window.qtKeys = KEYS; // the ☰ menu's Keyboard Shortcuts lists them too
$('qthelp').onclick = e => {
  e.stopPropagation();
  if ($('qthelpbox')) { closeHelp(); return; }
  const b = h('div', 'qt-helpbox'); b.id = 'qthelpbox';
  for (const [k, d] of KEYS()) b.append(h('kbd', '', k), h('span', '', d));
  $('qt').querySelector('.qt-box').append(b);
  popIn(b);
};
function closeHelp() { const b = $('qthelpbox'); if (b) { popOut(b); b.remove(); } }
document.addEventListener('pointerdown', e => { const b = $('qthelpbox'); if (b && !b.contains(e.target) && e.target.closest('#qthelp') === null) closeHelp(); });

const FS_KEYS = [' ', 'arrowleft', 'arrowright', ',', '.', '<', '>', 'j', 'l', 'home', 'end'];
function onKey(e) {
  if (!Q.visible) return;
  if (document.querySelector('.modal-ov')) return; // a dialog is open
  const ctrl = e.ctrlKey || e.metaKey;
  let k = e.key.toLowerCase();
  if (e.shiftKey && !ctrl && !e.altKey) { if (e.code === 'Comma') k = '<'; else if (e.code === 'Period') k = '>'; } // (other keyboards have other signs there)
  // Settings is over the editor: Esc closes it, and no key reaches the clip behind it
  if (settingsOpen()) { if (k === 'escape') { e.preventDefault(); e.stopPropagation(); closeSettings(); } return; }
  // text boxes (times, names) handle their own keys
  if ((e.target.tagName === 'INPUT' && e.target.type !== 'range') || e.target.tagName === 'TEXTAREA') return;
  e.stopPropagation();
  // full screen: F or Esc leaves; only the playback keys work there
  if (FS.on) {
    if (k === 'escape' && !$('ctxmenu').hidden) { e.preventDefault(); hideMenu(); return; }
    if (k === 'escape' || (k === 'f' && !ctrl && !e.altKey)) { e.preventDefault(); setFull(false); return; }
    if (!(ctrl && k === 'w') && (ctrl || e.altKey || !FS_KEYS.includes(k))) { e.preventDefault(); return; }
    fsWake();
  }
  if (k === 'escape') {
    e.preventDefault();
    if (!$('ctxmenu').hidden) { hideMenu(); return; }
    if ($('gpicker')) { closeGamePicker(); return; }
    if ($('qthelpbox')) { closeHelp(); return; }
    if (Q.exporting) { T.cancel(); return; }
    if (JN.stopAdding()) return;
    if (cutSel && Q.level === 'trim') { pickCut(null); return; }
    FX.onKey(e, 'escape'); // deselects / ends a tool; Esc never leaves the editor
    return;
  }
  if (ctrl && k === 'w') { e.preventDefault(); qtHide(); return; }
  // Ctrl+B: the sidebar (and the clip list with it)
  if (ctrl && k === 'b') { e.preventDefault(); toggleSidebar(); return; }
  if (ctrl && k === 'o') { e.preventDefault(); pickFile(); return; }
  if (ctrl && k === ',') { e.preventDefault(); openSettings(); return; }
  if (e.altKey && (k === 'arrowleft' || k === 'arrowright')) { e.preventDefault(); navInput(k === 'arrowleft' ? -1 : 1, true); return; }
  if (ctrl && k === 'z') { e.preventDefault(); if (Q.goal) return; if (e.shiftKey) redo(); else if (undo() === false && !e.repeat && Q.level === 'trim') undoLast(); return; } // (Del, then Ctrl+Z)
  if (ctrl && !e.shiftKey && !e.altKey && !Q.goal && FX.onCtrl(e, k)) { e.preventDefault(); return; }
  if (ctrl && k === 'c') { if (String(window.getSelection())) return; e.preventDefault(); soon(() => exportAs('video', 'clipboard')); return; }
  if (ctrl && k === 'v') { pasteKey(); return; }
  if (ctrl && k === 'f') { e.preventDefault(); findClips(); return; }
  if (k === 'f2') { e.preventDefault(); editTitle(); return; }
  if (ctrl || e.altKey) return;
  // up and down: the next clip in the list; held down, one after another as fast as they open
  if (k === 'arrowdown' || k === 'arrowup') { e.preventDefault(); if (!(e.repeat && Q.goal)) step(k === 'arrowdown' ? 1 : -1); return; }
  // (a part that's cut out was just made or clicked: that's what goes, not the clip)
  if (Q.level === 'trim' && (k === 'delete' || k === 'backspace') && cutSel) { e.preventDefault(); if (!Q.exporting) FX.putBack(cutSel); return; }
  if (Q.level === 'trim' && k === 'delete') { e.preventDefault(); if (!e.repeat && !Q.goal) deleteOpen(); return; }
  if (Q.exporting) return; // (the two above ask about it first)
  if (Q.level === 'trim' && /^[0-4]$/.test(k) && !e.shiftKey) { e.preventDefault(); if (e.repeat) return; soon(() => { if (Q.level === 'trim') keep(k); }); return; }
  if (!Q.dur || Q.goal) return;
  if (FX.onKey(e, k)) { e.preventDefault(); return; }
  if (k === 'e') { e.preventDefault(); if (Q.level === 'edit') backToTrim(); else setLevel('edit'); return; }
  if (k === 'f') { e.preventDefault(); setFull(true); return; }
  const frameStep = 1 / Q.fps;
  let handled = true;
  if (k === ' ') toggle();
  else if (k === 'x' && Q.level === 'trim') cutPart();
  else if (k === 'i') markIn(now());
  else if (k === 'o') markOut(now());
  else if (k === 'arrowleft') { pause(); stepBy(-(e.shiftKey ? 1 : frameStep)); }
  else if (k === 'arrowright') { pause(); stepBy(e.shiftKey ? 1 : frameStep); }
  else if (k === '<') watchStep(-1);
  else if (k === '>') watchStep(1);
  else if (k === ',') { pause(); stepBy(-frameStep); }
  else if (k === '.') { pause(); stepBy(frameStep); }
  else if (k === 'j') stepBy(-skipSecs());
  else if (k === 'l') stepBy(skipSecs());
  else if (k === 'home') toStart();
  else if (k === 'end') toEnd();
  else handled = false;
  if (handled) e.preventDefault();
}
