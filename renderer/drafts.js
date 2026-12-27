// Drafts: combined videos that aren't exported yet. The editor saves them as they're worked on (join.mjs); the Drafts
// button beside Home's filters shows them, and a click goes on where it was left. Copy and Export work from their cards
// too. An exported one is a clip like any other and no longer a draft, but what it was made of stays saved, so it can be
// changed again (its file carries the id: clip.combined).
// { id, name, done (exported), changed, level, at (which clip was open), t, items: [{ path, clip, edit, dur }] }
// Uses library.js's helpers; main keeps them in combined.json.
const D = { list: [], outside: [], on: false, mine: 0, els: new Map(), job: null };

const drafts = () => D.list.filter(r => !r.done);
const combinedOf = c => (c && c.combined && D.list.find(r => r.id === c.combined)) || null;
const newDraftId = () => 'c' + String(Date.now()) + Math.random().toString(36).slice(2, 8);
async function loadDrafts() {
  const mine = D.mine, r = await T.combined();
  if (!r.ok || mine !== D.mine) return; // (changed here meanwhile: what's here is newer)
  const was = JSON.stringify([D.list, D.outside.map(c => c.path)]);
  D.list = r.list; D.outside = r.outside;
  if (was !== JSON.stringify([D.list, D.outside.map(c => c.path)]) && L.data) renderGrid(false, true);
}
// now: the window is closing, it has to be saved before that
function saveDraft(r, now) {
  D.mine++;
  r.changed = Date.now();
  const i = D.list.findIndex(x => x.id === r.id);
  if (i < 0) D.list.push(r); else D.list[i] = r;
  if (now) { T.combinedNow(r); return; }
  T.combinedSave(r).then(x => { if (!x.ok) libToast(`The draft couldn't be saved: ${x.error}`, 'err'); });
}
function dropDraft(id) {
  D.mine++;
  D.list = D.list.filter(r => r.id !== id);
  T.combinedDelete(id);
}
function draftsMoved(from, to) { for (const x of D.list.flatMap(r => r.items)) if (samePathR(x.path, from)) { x.path = to; D.mine++; } }

// the clip as the library (or main, for one from elsewhere) knows it; null: it's missing
const draftClip = p => (L.data && L.data.clips.find(c => samePathR(c.path, p))) || D.outside.find(c => samePathR(c.path, p)) || null;
const inDraft = p => drafts().some(r => r.items.some(x => samePathR(x.path, p)));
// One of its clips as it's changed in there. Undefined (as it's saved now) when its file is another one meanwhile,
// like one that was replaced by its trimmed version: what was changed is about moments of the old one.
function draftEdit(x, c) {
  const size = x.clip ? +x.clip.split('|').pop() : 0;
  return (c.duration && x.dur ? Math.abs(c.duration - x.dur) > 0.25 : size && c.size !== size) ? undefined : x.edit;
}
const draftClips = r => r.items.map(x => draftClip(x.path));
function draftName(r) {
  if (r.name) return r.name;
  const c = draftClips(r).find(Boolean);
  return `${c ? c.title || c.gameName || clipTitle(c) : 'Clip'} + ${r.items.length - 1} more`;
}
// how long and how big it comes out, about
function draftSize(r) {
  let len = 0, size = 0;
  for (const x of r.items) {
    const f = draftClip(x.path);
    if (!f) continue;
    const e = draftEdit(x, f), c = { ...f, duration: f.duration || x.dur, edit: e === undefined ? f.edit : e }, t = trimOf(c), n = t ? t.len : c.duration || 0;
    len += n; size += t ? estSize(c.size, n, c.duration) : c.size;
  }
  return { len, size };
}

// ---------- on Home ----------
const inGame = r => L.game === 'all' || draftClips(r).some(c => c && c.game === L.game);
const draftsHere = () => D.on || drafts().some(inGame);
function showDrafts(on = true) {
  if (D.on === on) return;
  D.on = on;
  clearSel();
  renderGrid(true);
}
// after the filters: another kind of thing, so a thin line is between them. Only there when there's a draft
function draftsChip(chips) {
  if (!draftsHere()) return;
  chips.append(h('i', 'chipline'));
  const b = h('button', 'chip' + (D.on ? ' on' : ''), 'Drafts');
  b.id = 'draftsbtn';
  b.onclick = () => showDrafts(!D.on);
  chips.append(b);
}
function draftList() {
  const q = L.q.trim().toLowerCase(), n = new Map(drafts().map(r => [r, draftSize(r)]));
  const by = { old: (a, b) => a.changed - b.changed, long: (a, b) => n.get(b).len - n.get(a).len, big: (a, b) => n.get(b).size - n.get(a).size }[L.sort] || ((a, b) => b.changed - a.changed);
  return drafts().filter(inGame).filter(r => !q || [draftName(r), ...draftClips(r).filter(Boolean).flatMap(c => [c.title || '', c.gameName, c.name])].join(' ').toLowerCase().includes(q)).sort(by);
}
function paintDrafts(update) {
  const box = $('libgrid'), list = draftList();
  $('libname').textContent = 'Drafts';
  if ($('libicon').dataset.k !== 'drafts') { $('libicon').dataset.k = 'drafts'; $('libicon').replaceChildren(iconAvatar('join', '#1a191c')); }
  $('libcount').textContent = `${list.length} draft${list.length === 1 ? '' : 's'}`;
  if (!list.length) { D.els.clear(); return libEmpty(L.q ? `No drafts match "${L.q}".` : 'No drafts.'); }
  if (!update) D.els.clear();
  V.rows = []; V.list = [];
  box.classList.add('virtual');
  // a card stays while nothing on it changed, so a refresh doesn't blink
  const els = list.map(r => {
    const key = JSON.stringify([r, draftClips(r).map(c => c && [c.path, c.title, c.gameName, thumbStamp(c), c.duration])]), had = D.els.get(r.id);
    if (had && had._key === key) return had;
    const el = draftCard(r);
    el._key = key;
    return el;
  });
  D.els = new Map(els.map(el => [el._draft.id, el]));
  if (els.length !== box.childNodes.length || els.some((el, i) => box.childNodes[i] !== el)) box.replaceChildren(...els);
  placeDrafts();
}
function placeDrafts() {
  const { cols, cw, ch } = gridCell($('libgrid').clientWidth || 1000), top = 14;
  [...D.els.values()].forEach((el, i) => Object.assign(el.style, { left: i % cols * (cw + V_GAP) + 'px', top: top + Math.floor(i / cols) * (ch + V_GAP) + 'px', width: cw + 'px', height: ch + 'px' }));
  $('libgrid').style.height = top + Math.ceil(D.els.size / cols) * (ch + V_GAP) - V_GAP + 'px';
}
// looks like a clip's card, with its clips side by side
function draftCard(r) {
  const el = h('div', 'clip draft'), clips = draftClips(r), gone = clips.filter(c => !c).length, have = clips.filter(Boolean);
  el._draft = r;
  el._clip = { path: '' }; // (it isn't a clip)
  el.tabIndex = 0;
  const pics = h('div', 'dpics');
  for (const c of clips.slice(0, 4)) {
    const p = h('div', 'dpic');
    if (!c) p.append(h('span', '', 'Missing'));
    else {
      const show = x => { if (x && x.url) { const i = new Image(); i.alt = ''; i.draggable = false; i.src = x.url; p.replaceChildren(i); } }, known = knownThumb(c);
      if (known) show(known); else T.libThumb(c.path).then(x => { keepThumb(c, x); show(x); });
    }
    pics.append(p);
  }
  if (clips.length > 4) pics.lastChild.append(h('b', '', `+${clips.length - 4}`));
  const kind = h('span', 'ckind'); kind.append(h('span', 'cklabel', 'Draft'));
  const button = (cls, icon, title, run) => { const b = h('button', cls); b.title = title; b.append(icoSpan(icon)); b.onclick = e => { e.stopPropagation(); run(b); }; return b; };
  const acts = h('div', 'cact');
  acts.append(button('cbtn', 'more', 'More', b => { const x = b.getBoundingClientRect(); draftMenu(x.right - 8, x.bottom + 4, el._draft); }), button('cbtn', 'trash', 'Delete', () => deleteDraft(el._draft)));
  const { len, size } = draftSize(r), games = new Set(have.map(c => c.gameName));
  const bottom = h('div', 'cbottom'), sub = h('div', 'csubrow'), bar = h('div', 'hbar'), btns = h('div', 'cbtns');
  sub.append(h('span', 'csub', [gone ? `${gone} of ${clips.length} clips missing` : `${clips.length} clips`, games.size === 1 && L.game === 'all' ? [...games][0] : '', have.length ? '≈ ' + fmtSize(size) : ''].filter(Boolean).join('  ·  ')), h('span', 'cdur', len ? fmtLen(len) : ''));
  btns.append(button('hbtn', 'export', 'Export', () => makeDraft(el._draft, 'save')), button('hbtn primary', 'copy', 'Copy Video', () => makeDraft(el._draft, 'clipboard')));
  bar.append(btns);
  bottom.append(h('div', 'ctitle', draftName(r)), sub, bar);
  el.append(pics, kind, acts, bottom);
  el.onclick = () => openDraft(el._draft);
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === el) openDraft(el._draft); });
  el.addEventListener('contextmenu', e => { e.preventDefault(); draftMenu(e.clientX, e.clientY, el._draft); });
  return el;
}
function draftMenu(x, y, r) {
  const gone = draftClips(r).filter(c => !c).length;
  openMenu(x, y, [
    { icon: 'copy', text: 'Copy Video', run: () => makeDraft(r, 'clipboard') },
    ...(draftSize(r).size > discordBytes() ? [{ icon: 'copy', text: `Copy under ${discordSize()} (Discord)`, run: () => makeDraft(r, 'clipboard', discordBytes()) }] : []),
    { icon: 'export', text: 'Export', run: () => makeDraft(r, 'save') },
    { icon: 'scissors', text: 'Edit', run: () => openDraft(r) },
    { icon: 'edit', text: 'Rename', run: () => renameDraft(r) },
    ...(gone && r.items.length - gone > 1 ? [{ icon: 'x', text: gone > 1 ? 'Remove Missing Clips' : 'Remove Missing Clip', run: () => { saveDraft({ ...r, at: 0, items: r.items.filter(i => draftClip(i.path)) }); renderGrid(false, true); } }] : []),
    '-',
    { icon: 'trash', text: 'Delete', run: () => deleteDraft(r), cls: 'danger' },
  ]);
}
async function renameDraft(r) {
  const t = await promptBox({ title: 'Rename draft', body: 'The name is also used for its file when you copy or export it.', value: r.name || '', placeholder: draftName({ ...r, name: null }), ok: 'Save' });
  if (t === null || t.trim() === (r.name || '')) return;
  const now = D.list.find(x => x.id === r.id);
  if (!now) return;
  saveDraft({ ...now, name: t.trim() || null });
  renderGrid(false, true);
}
function deleteDraft(r) {
  const name = draftName(r);
  dropDraft(r.id);
  renderGrid(false, true);
  undoable(`Deleted ${name}. Its clips are still there.`, () => { saveDraft(r); renderGrid(false, true); });
}
// back to where it was left
function openDraft(r) {
  const left = draftClips(r).filter(Boolean);
  if (left.length < 2) { libToast(left.length ? 'Only one of its clips is still there.' : 'Its clips are missing.', 'err'); return; }
  window.openCombined(r);
}

// ---------- Copy and Export from a card ----------
// An export takes a while, and the draft can be opened and changed meanwhile: then it's still a draft when it's done
const draftNow = id => { const r = D.list.find(x => x.id === id); return r ? JSON.stringify(r.items.map(i => [i.path, i.edit])) : null; };
function draftMade(id, was) {
  window.qtJoin.sync(id);
  if (was === null || draftNow(id) !== was) return;
  window.qtJoin.doneElsewhere(id);
  saveDraft({ ...D.list.find(x => x.id === id), done: true });
  if (L.data) renderGrid(false, true);
}
async function exportDraft(r, n, target) {
  const was = draftNow(r.id);
  let o;
  try { o = { ...await window.qtJoin.exportOf(r), as: 'video', dest: 'save', target: target || 0 }; } catch (e) { libToast(e.message, 'err'); return; }
  const x = await exportFile(o, { path: o.paths[0], draft: r.id, clips: n });
  if (!x) return;
  if (x.ok && !x.cancelled) draftMade(r.id, was);
  exportEnded(x, draftName(r));
}
// clips of it that aren't there now would be left out: asks first
const missingBox = (gone, n, copy) => confirmBox({ title: gone > 1 ? `${gone} clips are missing` : 'A clip is missing', body: `Go on with the other ${n}?`, ok: copy ? 'Copy' : 'Export', danger: false });
async function makeDraft(r, dest, target) {
  const file = dest !== 'clipboard';
  if (D.job && !file) { libToast('Another one is still being made.', 'err'); return; }
  if (window.exportLeft && !file) { libToast('The export from before the restart is still running. Try again in a moment.', 'err'); return; }
  const gone = draftClips(r).filter(c => !c).length, n = r.items.length - gone;
  if (n < 2) { openDraft(r); return; } // (says so)
  if (gone && !(await missingBox(gone, n, dest === 'clipboard'))) return;
  if (file) return exportDraft(r, n, target);
  const job = D.job = { p: 0 }, t = $('libtoast');
  const text = () => `Combining ${n} clips... ${Math.round(job.p * 100)}% `;
  job.show = p => {
    job.p = p;
    if (job.btn && t.contains(job.btn)) t.firstChild.data = text();
    else if (!t.classList.contains('show') || !job.btn) { libToast(text(), null, { text: 'Cancel', run: () => T.cancel(), ms: 3600e3 }); job.btn = t.querySelector('.toastbtn'); }
  };
  job.show(0);
  let x;
  try { x = await T.qtJoin({ ...await window.qtJoin.exportOf(r), as: 'video', dest, target: target || 0 }); } catch (e) { x = { ok: false, error: e.message }; }
  D.job = null;
  if (!x.ok) { libToast(x.error, 'err'); return; }
  if (x.cancelled) { libToast('Stopped. Nothing was copied.'); return; }
  libToast(x.size > discordBytes() ? `Copied. It's ${fmtSize(x.size)}: over ${discordSize()}, ${discordTier()[2]}.` : 'Copied. Paste into Discord with Ctrl+V.', null,
    x.size > discordBytes() && !target ? { text: 'Make It Fit', run: () => makeDraft(r, dest, discordBytes()), ms: 10000 } : null);
}
T.onQtProgress(p => { if (D.job) D.job.show(p); });
