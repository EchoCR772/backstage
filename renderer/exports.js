// Exports go on by themselves while other clips are watched and edited: main makes them one after another (inBackground
// there) and sends the list with every change. The editor shows the open clip's own export beside its Export button
// (quicktrim.mjs); any other one is behind the button in the title bar.
// X.list: what main is making, { id, name, path, draft, uses, clips, waiting, p }. X.asked: what this page asked for and
// waits on. X.failed: what went wrong while he was somewhere else, until he has seen it.
const X = { list: [], asked: new Map(), failed: [], ended: [], here: () => null, say: null };

const exportsUsing = under => X.list.filter(j => j.uses.some(under));
const exportsRunning = () => Math.max(X.list.length, X.asked.size);
const baseName = n => String(n).split(/[\\/]/).pop().replace(/\.\w+$/, '');

T.onExports(list => { X.list = list; for (const a of X.asked.values()) a.seen = a.seen || list.some(j => j.path === a.path && j.draft === a.draft); showExports(); });
T.exports().then(list => { if (!X.list.length) X.list = list; showExports(); });

// o: for qtExport or qtJoin. about: { path, draft, clips, quiet: a dialog comes first }. The same one asked for twice (a
// double-click) is made once: null then
async function exportFile(o, about) {
  const key = JSON.stringify(o);
  if (X.asked.has(key)) return null;
  X.asked.set(key, { ...about, draft: about.draft || null });
  showExports();
  let r;
  try { r = await (o.paths ? T.qtJoin(o) : T.qtExport(o)); } catch (e) { r = { ok: false, error: e.message }; }
  X.asked.delete(key);
  showExports();
  if (r.ok && !r.cancelled && L.data) { if (window.qtIsOpen && window.qtIsOpen()) L.dirty = true; else loadLibrary(); }
  return r;
}
async function stopExports(list) {
  const ids = list.map(j => j.id);
  T.exportsStop(ids);
  for (const t = Date.now(); X.list.some(j => ids.includes(j.id)) && Date.now() - t < 5000;) await new Promise(r => setTimeout(r, 30));
}
// Clips about to be deleted: asks when one of them is being exported (a nearly finished one gets a moment)
let askingExports = false;
async function mayStopExports(paths) {
  const under = u => paths.some(p => samePathR(p, u));
  for (const t = Date.now(); exportsUsing(under).length && Date.now() - t < 400;) await new Promise(r => setTimeout(r, 30));
  const n = exportsUsing(under).length;
  if (!n) return true;
  if (askingExports) return false;
  askingExports = true;
  const v = await choiceBox({ title: n > 1 ? 'Stop the exports?' : 'Stop the export?', focus: 0,
    body: `${paths.length > 1 ? 'One of these clips is' : 'The clip is'} still being exported. Deleting it now stops that.`,
    buttons: [{ text: 'Keep Exporting', value: null }, { text: 'Stop and Delete', value: 'stop', cls: 'danger' }] });
  askingExports = false;
  if (v) await stopExports(exportsUsing(under));
  return !!v;
}

// ---------- how it went, when the clip isn't in front of him any more ----------
function exportEnded(r, name) {
  if (r.cancelled) return;
  if (!r.ok) X.failed.push({ name, why: r.error });
  X.ended.push({ ...r, name });
  showExports();
  sayEnded();
}
// A message with a button (Cancel, Make It Fit) stays until its time is up, and so does an error: this one comes after it
function sayEnded() {
  clearTimeout(X.wait);
  if (!X.ended.length) return;
  const t = $('libtoast'), ours = X.say && t.firstChild === X.say;
  if (document.body.classList.contains('qtfull') || (t.classList.contains('show') && !ours && (t.classList.contains('act') || t.classList.contains('err')))) { X.wait = setTimeout(sayEnded, 300); return; }
  const list = X.ended.splice(0), good = list.filter(r => r.ok), bad = list.filter(r => !r.ok), last = good[good.length - 1];
  if (bad.length) libToast(bad.length > 1 ? `${bad.length} exports didn't work.` : `Couldn't export ${bad[0].name}: ${bad[0].error || 'try it again.'}`, 'err');
  else libToast(good.length > 1 ? `Exported ${good.length} files.` : `Exported ${last.out.split(/[\\/]/).pop()}.`, null, { text: 'Show in Folder', run: () => T.reveal(last.out) });
  X.say = t.firstChild;
}

// ---------- the button in the title bar and its list ----------
function showExports() {
  const b = $('expbtn'), on = X.list.find(j => !j.waiting) || X.list[0], more = X.list.length - 1, here = X.here();
  // (the open clip's own export shows beside its Export button)
  b.hidden = !(X.failed.length || (on && (more || here !== on)));
  b.classList.toggle('bad', !on);
  if (!b.hidden) {
    $('exptext').textContent = on ? `Exporting ${Math.round(on.p * 100)}%` : X.failed.length > 1 ? `${X.failed.length} exports failed` : 'Export failed';
    $('expmore').textContent = on && more ? `+${more}` : '';
    b.style.setProperty('--p', on ? on.p : 0);
  } else closeExports();
  if ($('exppop')) fillExports();
  if (window.qtExports) window.qtExports();
}
function fillExports() {
  const p = $('exppop'), rows = new Map([...p.children].map(r => [r.dataset.id, r]));
  const row = (id, name, x) => {
    let r = rows.get(id);
    if (!r) {
      r = h('div', 'xp-row'); r.dataset.id = id;
      const t = h('div', 'xp-text'), b = h('button', 'ibtn sm');
      t.append(h('b', '', name), h('span', 'xp-say'));
      b.title = x.why ? 'Dismiss' : 'Stop'; b.append(icoSpan('x')); b.onclick = () => { b.disabled = true; x.off(); };
      r.append(t, b);
      if (!x.why) r.append(h('i', 'xp-bar'));
    }
    r.querySelector('.xp-say').textContent = x.say;
    r.classList.toggle('bad', !!x.why);
    r.style.setProperty('--p', x.p || 0);
    return r;
  };
  const list = [
    ...X.list.map(j => row('j' + j.id, baseName(j.name), { say: j.waiting ? 'Waiting' : `${Math.round(j.p * 100)}%`, p: j.p, off: () => stopExports([j]) })),
    ...X.failed.map((f, i) => row(`f${f.id || (f.id = 1 + i + Date.now())}`, baseName(f.name), { say: f.why || "It didn't finish.", why: true, off: () => { X.failed = X.failed.filter(y => y !== f); showExports(); } })),
  ];
  // (rows that stay aren't touched: a button being pressed keeps its click)
  list.forEach((r, i) => { if (p.children[i] !== r) p.insertBefore(r, p.children[i] || null); });
  while (p.children.length > list.length) p.lastChild.remove();
}
function closeExports() {
  const p = $('exppop');
  if (!p) return false;
  popOut(p); p.remove();
  $('expbtn').classList.remove('open');
  if (X.seen) { X.failed = X.failed.filter(f => !X.seen.has(f)); X.seen = null; showExports(); } // (read)
  return true;
}
$('expbtn').onclick = () => {
  if (closeExports() || Date.now() - X.shutAt < 400) return;
  hideMenu(); hideTip();
  const p = h('div', 'exppop'), r = $('expbtn').getBoundingClientRect(); p.id = 'exppop';
  p.style.top = r.bottom + 6 + 'px'; p.style.right = Math.max(8, innerWidth - r.right) + 'px';
  document.body.append(p);
  fillExports();
  X.seen = new Set(X.failed);
  $('expbtn').classList.add('open');
  popIn(p);
};
// a click outside closes it, and only that (like the menus)
document.addEventListener('pointerdown', e => {
  const p = $('exppop');
  if (!p || p.contains(e.target)) return;
  const onButton = $('expbtn').contains(e.target);
  closeExports();
  if (onButton) X.shutAt = Date.now();
  if (e.button !== 0 || onButton) return;
  e.stopPropagation();
  const eat = ev => { ev.stopPropagation(); ev.preventDefault(); };
  window.addEventListener('click', eat, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', eat, true), 600);
}, true);
// (before the editor's own keys)
window.addEventListener('keydown', e => { if (e.key === 'Escape' && $('exppop') && $('ctxmenu').hidden) { e.preventDefault(); e.stopImmediatePropagation(); closeExports(); } }, true);
