// ---------- the Clips library, the title bar's library tab, back/forward, Settings ----------
// The library lists every clip in the user's clip folders (NVIDIA's per-game folders, Discord's
// clip folder, the Trimmed folder, anything they add). The sidebar lists games across the chosen
// folders; the Folders button picks which folders count. Back/forward (title bar arrows, mouse side
// buttons, Alt+arrows) moves between views and open clips like a browser.

const L = {
  data: null, scanning: false, again: false, dirty: true, loading: null,
  mine: 0,             // goes up with every change made here to a clip (star, trim, name, deleted)
  game: 'all', folders: null, kind: 'all', sort: 'new', q: '',
  gameSort: 'recent',  // the games in the sidebar and Edit's Clips picker: 'recent' (newest clip first) or 'alpha'
  gq: '',              // the sidebar's game search
  months: true,        // split Newest/Oldest into month sections
  side: { w: 300, collapsed: false },
  folderOpen: false,   // the Folders panel in the sidebar
  thumbs: new Map(),   // path -> { url, duration, error }
  sel: new Set(), anchor: -1, // selected clip paths; last clicked (for Shift+click)
  list: [], shown: 0,  // filtered clips and how many are on the page so far
  seen: {},            // view -> when it was last left (clips saved after that are NEW)
  opened: new Set(),   // clips opened this session (no longer NEW)
  viewKey: null, newSince: null,
  sound: false,        // hover previews' sound: off at every start, on until the app closes
  cardVol: 0.3,        // how loud they are (Home's slider), remembered
};
try {
  const p = JSON.parse(localStorage.getItem('library') || '{}');
  for (const k of ['game', 'kind', 'sort']) if (typeof p[k] === 'string') L[k] = p[k];
  if (p.oldExportsSeen) L.oldExportsSeen = true;
  if (p.gameSort === 'alpha') L.gameSort = 'alpha';
  if (Array.isArray(p.folders)) L.folders = p.folders.filter(x => typeof x === 'string');
  if (typeof p.months === 'boolean') L.months = p.months;
  if (p.cardVol > 0 && p.cardVol <= 1) L.cardVol = p.cardVol;
  if (p.side) L.side = { w: Math.min(460, Math.max(220, +p.side.w || 300)), collapsed: !!p.side.collapsed };
  if (p.seen && typeof p.seen === 'object') L.seen = p.seen;
} catch (e) { /* ignore */ }
const saveLibPrefs = () => {
  try { localStorage.setItem('library', JSON.stringify({ game: L.game, folders: L.folders, kind: L.kind, sort: L.sort, gameSort: L.gameSort, months: L.months, side: L.side, seen: L.seen, oldExportsSeen: L.oldExportsSeen, cardVol: L.cardVol })); } catch (e) { /* ignore */ }
};

// The filters above the cards (Nov 4, his call): Clips are the short saved moments (Discord clips,
// NVIDIA Instant Replay, Encore replays), Recordings the full ones, Edited anything Backstage made or
// changed: exports, replaced originals, clips with a saved trim or edit.
const KINDS = [['all', 'All'], ['clip', 'Clips'], ['recording', 'Recordings'], ['edited', 'Edited'], ['fav', 'Favorites']];
if (!KINDS.some(([k]) => k === L.kind)) L.kind = 'all'; // saved from before 1.49.0, when they went by app
const isEdited = c => !!(c.edited || c.edit);
const kindHas = (c, k) => k === 'all' || (k === 'edited' ? isEdited(c) : k === 'fav' ? !!c.fav : c.type === k);
// Discord's upload limit (Settings > Discord uploads, Oct 22, 2026 sizes): the size warnings and the
// "Copy under" / "Export under" target follow it
const DISCORD_TIERS = [[20, 'Free', 'Discord needs Nitro to send it'], [50, 'Nitro Basic', 'too big for Nitro Basic'], [100, 'Boosted server', 'too big for a boosted server'], [1024, 'Nitro', 'too big for Discord even with Nitro']];
const discordTier = () => DISCORD_TIERS.find(t => t[0] === L.discordLimit) || DISCORD_TIERS[0];
const discordBytes = () => discordTier()[0] * 1048576;
const discordSize = () => (discordTier()[0] >= 1024 ? discordTier()[0] / 1024 + ' GB' : discordTier()[0] + ' MB');
const KIND_BADGE = { discord: 'Clip', replay: 'Instant Replay', echo: 'Replay', recording: 'Recording', export: 'Export', combined: 'Combined' };
const isExport = c => c.kind === 'export' || c.kind === 'combined';
const SRC_LOOK = {
  nvidia: { label: 'NVIDIA', icon: 'gamepad', color: '#1e1e1e', img: 'img/nvidia.png' },
  discord: { label: 'Discord', icon: 'chat', color: '#1e1e1e', img: 'img/discord.png' },
  encore: { label: 'Encore', icon: 'gamepad', color: '#1e1e1e', img: 'img/encore.png' },
  folder: { label: '', icon: 'folder', color: '#2e2d31' },
  trimmed: { label: 'Old exports', icon: 'scissors', color: '#1f8b4c' },
};
const samePathR = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
// (one formatter each: making a new one per call was a good part of what a card cost)
const WHEN = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const MONTH = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const fmtWhen = ms => WHEN.format(new Date(ms));
const fmtDay = ms => DAY.format(new Date(ms)); // where it can be from any year
const fmtMonth = ms => MONTH.format(new Date(ms));
const isToday = ms => { const a = new Date(ms), b = new Date(); return a.getDate() === b.getDate() && a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear(); };
const fmtLen = s => { s = Math.round(s); const m = Math.floor(s / 60); return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`; };
const hue = s => { let x = 0; for (const c of s) x = (x * 31 + c.charCodeAt(0)) | 0; return Math.abs(x) % 360; };
const folderName = p => p.split(/[\\/]/).filter(Boolean).pop() || p;
const srcLabel = f => (f.kind === 'trimmed' && L.exportTo && samePathR(f.path, L.exportTo) ? 'Exports' : SRC_LOOK[f.kind].label || folderName(f.path));
// A clip's title: the name you gave it, else its file name. Discord's file names end in a long random ID and
// have no date, so until they're renamed those show the game and when the clip was made.
const RANDOM_ID = /_(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{17,20})(?=\.\w+$|_trim)/i;
const fileBase = c => (c.name || '').replace(/\.\w+$/, '');
const clipTitle = c => c.title || (!c.name || RANDOM_ID.test(c.name) ? `${c.gameName || 'Clip'}, ${fmtWhen(c.date)}` : fileBase(c));
// what the rename box starts with
const nameToEdit = c => c.title || (RANDOM_ID.test(c.name || '') ? '' : fileBase(c));

// ---------- title bar ----------
// the view's name in the middle of the title bar (like Discord's server name) closes the editor
$('libtab').onclick = () => showLibrary();
$('navback').onclick = () => navInput(-1, true);
$('navfwd').onclick = () => navInput(1, true);
let appVersion = '';
// settings the page itself acts on
const skipSecs = () => L.skip || 10;
function useSettings(r) {
  L.hoverPlay = r.hoverPlay; $('libgrid').classList.toggle('nohover', r.hoverPlay === false); $('cardsound').hidden = r.hoverPlay === false; L.exportTo = r.exportTo;
  if (L.skip !== r.skip) { L.skip = r.skip; if (window.qtSkipChanged) window.qtSkipChanged(); }
}
T.settingsGet().then(r => { if (r.ok) { appVersion = r.version; L.deleteMode = r.deleteMode; L.editSave = r.editSave; L.renameFiles = r.renameFiles; L.dry = r.dry; L.discordLimit = r.discordLimit; useSettings(r); } });
// the test copy says so, in the title bar and the window title
window.APP_TITLE = T.isTest ? `${T.appName} (Test build)` : T.appName;
if (T.isTest) $('testbadge').hidden = false;
document.title = window.APP_TITLE;
// every shortcut, in a dialog like Discord's
// ---------- updates ----------
// Ask first (default): a soft "Update available" button in the title bar opens what's new with
// Download / Later. Later turns it into a quiet icon. Once downloaded: "Restart to update".
// Automatic: downloads in the background and only shows "Restart to update". Off: Help > Check only.
let upd = { state: 'idle' };
const VER = v => String(v || '').split('.').map(n => parseInt(n, 10) || 0);
const newerThan = (a, b) => { const x = VER(a), y = VER(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
function showUpdate(u) {
  upd = u || upd;
  const b = $('updbtn'), t = $('updtext');
  const ask = upd.state === 'available', dl = upd.state === 'downloading' && upd.mode !== 'auto', ready = upd.state === 'ready';
  b.hidden = !(ask || dl || ready);
  b.classList.toggle('quiet', ask && !!upd.later);
  if (ask) { t.textContent = upd.later ? '' : 'Update available'; b.dataset.tip = upd.later ? `Update ${upd.version} available` : `What's new in ${upd.version}`; }
  else if (dl) { t.textContent = `Downloading ${upd.progress || 0}%`; b.dataset.tip = `Downloading ${upd.version}`; }
  else if (ready) { t.textContent = 'Restart to update'; b.dataset.tip = `Update to ${upd.version}`; }
}
T.onUpdate(u => {
  const was = upd.state;
  showUpdate(u);
  if (checkingByHand && was === 'checking') {
    checkingByHand = false;
    if (u.state === 'none') libToast(`You're on the latest version (${appVersion}).`);
    else if (u.state === 'available') updateBox();
    else if (u.state === 'error') libToast("Couldn't check for updates: " + u.error, 'err');
  }
  if (was === 'downloading' && u.failed && u.mode !== 'auto') libToast("Couldn't download the update: " + u.error, 'err');
});
T.updateGet().then(showUpdate);
let checkingByHand = false;
async function checkUpdates() {
  const u = await T.updateGet();
  if (!u.enabled) { libToast('Updates are checked in the installed app.'); return; }
  if (u.state === 'available') { updateBox(); return; }
  if (u.state === 'ready') { libToast(`${u.version} is ready. Restart to update.`); return; }
  checkingByHand = true;
  libToast('Checking for updates...');
  T.updateCheck();
}
// The installer closes the app about a second after it starts, so everything is settled first
async function installUpdate() {
  if (window.qtCanClose && !(await window.qtCanClose())) return;
  const r = await T.updateInstall();
  if (r && r.busy) libToast('An export is still running. Restart to update when it\'s done.');
}
$('updbtn').onclick = () => {
  if (upd.state === 'ready') installUpdate();
  else if (upd.state === 'available') updateBox();
};

// The updater brings the notes as GitHub's HTML (&gt; for >): back to the same Markdown, as text
// only. Tags are dropped and entities decoded by hand, nothing is ever parsed as HTML.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
function htmlNotes(text) {
  const t = String(text || '');
  if (!/<\/?[a-z][^>]*>|&[#a-z0-9]+;/i.test(t)) return t;
  return t.replace(/\r/g, '')
    .replace(/<h[1-6][^>]*>/gi, '\n## ').replace(/<\/h[1-6]>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ').replace(/<br\s*\/?>|<\/p>|<\/li>|<\/ul>|<\/ol>/gi, '\n')
    .replace(/<\/?(strong|b)>/gi, '**').replace(/<\/?code>/gi, '`')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (m, e) => {
      const k = e.toLowerCase();
      if (ENTITIES[k] !== undefined) return ENTITIES[k];
      const n = k[0] === '#' ? (k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10)) : NaN;
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    })
    .replace(/\n(?:[ \t]*\n)+(?=[ \t]*- )/g, '\n'); // one list stays one list
}
// Release notes are short Markdown (headings, "- " lists, **bold**, `code`); turned into elements, never HTML.
function mdNodes(text) {
  text = htmlNotes(text);
  const out = []; let list = null;
  const inline = str => {
    const e = h('p');
    for (const part of String(str).split(/(\*\*[^*]+\*\*|`[^`]+`)/)) {
      if (!part) continue;
      if (/^\*\*.+\*\*$/.test(part)) e.append(h('strong', '', part.slice(2, -2)));
      else if (/^`.+`$/.test(part)) e.append(h('code', '', part.slice(1, -1)));
      else e.append(document.createTextNode(part));
    }
    return e;
  };
  for (const raw of String(text || '').replace(/\r/g, '').replace(/<[^>]+>/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) { list = null; continue; }
    const m = line.match(/^#{1,6}\s+(.*)$/);
    if (m) { list = null; out.push(h('h4', '', m[1])); continue; }
    const li = line.match(/^[-*•]\s+(.*)$/);
    if (li) {
      if (!list) { list = h('ul', 'notes'); out.push(list); }
      const item = h('li'); item.append(...inline(li[1]).childNodes); list.append(item); continue;
    }
    list = null; out.push(inline(line));
  }
  return out.length ? out : [h('p', '', 'Bug fixes and improvements.')];
}
// one release's notes under its version and date
function releaseNodes(r) {
  const head = h('h3', 'relhead', r.version);
  if (r.date) head.append(h('small', '', new Date(r.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })));
  return [head, ...mdNodes(r.notes)];
}
// The notes for versions after `from` up to `to` (both optional), newest first. Falls back to the
// notes the updater brought when GitHub can't be reached.
async function releasesBetween(from, to, fallback) {
  const r = await T.changelog().catch(() => ({ ok: false }));
  if (r && r.ok && r.releases.length) {
    return r.releases.filter(x => (!from || newerThan(x.version, from)) && (!to || !newerThan(x.version, to)));
  }
  return fallback ? [{ version: fallback.version, notes: fallback.notes }] : null;
}
// While a dialog (or Settings) is open the keyboard stays in it: Tab goes round its own controls, and the
// function it returns puts the focus back where it was. `ov` is the full window, `box` the panel on it.
const focusHolds = [];
function holdFocus(ov, box) {
  const before = document.activeElement, ring = !!before && before.matches(':focus-visible');
  focusHolds.push(ov);
  box.tabIndex = -1;
  const key = e => {
    if (e.key !== 'Tab' || focusHolds[focusHolds.length - 1] !== ov) return;
    const all = [...box.querySelectorAll('button,input,textarea,select')].filter(x => !x.disabled && x.tabIndex >= 0 && x.getClientRects().length);
    if (!all.length) { e.preventDefault(); return; }
    const first = all[0], last = all[all.length - 1], at = document.activeElement;
    if (!box.contains(at) || at === box || at === (e.shiftKey ? first : last)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
  };
  window.addEventListener('keydown', key, true);
  box.focus({ preventScroll: true });
  return () => {
    window.removeEventListener('keydown', key, true);
    const i = focusHolds.indexOf(ov);
    if (i >= 0) focusHolds.splice(i, 1);
    if (!ov.contains(document.activeElement) && document.activeElement !== document.body) return; // it has moved on already
    document.activeElement.blur();
    if (before && before.isConnected && !ov.contains(before)) before.focus({ preventScroll: true, focusVisible: ring }); // (no ring where there was none)
  };
}
// Enter on a button you've moved to presses that button, not the dialog's main one
const onOwnButton = (ov, main) => { const a = document.activeElement; return !!a && a.tagName === 'BUTTON' && a !== main && ov.contains(a); };
// "Update available": what's new since your version, the size, Download / Later
async function updateBox() {
  if (document.querySelector('.modal.upd')) return;
  hideMenu(); hideTip();
  const ov = h('div', 'modal-ov'), box = h('div', 'modal wide upd');
  const x = h('button', 'modal-x'); x.append(icoSpan('x'));
  const sub = h('div', 'updsub', `Version ${upd.version}${upd.size ? '  ·  ' + fmtSize(upd.size) : ''}  ·  you have ${appVersion}`);
  const body = h('div', 'modal-body updnotes');
  body.append(h('p', '', 'Loading the changelog...'));
  const row = h('div', 'modal-btns');
  const later = h('button', 'mbtn', 'Later'), go = h('button', 'mbtn primary', 'Download');
  row.append(later, go);
  box.append(x, h('h2', '', 'Update available'), sub, body, row);
  ov.append(box); document.body.append(ov);
  requestAnimationFrame(() => ov.classList.add('on'));
  const free = holdFocus(ov, box);
  const done = () => { document.removeEventListener('keydown', key, true); free(); ov.classList.remove('on'); setTimeout(() => ov.remove(), 160); };
  const key = e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); later.click(); } else if (e.key === 'Enter' && !onOwnButton(ov, go)) { e.preventDefault(); go.click(); } };
  document.addEventListener('keydown', key, true);
  x.onclick = () => later.click();
  ov.addEventListener('pointerdown', e => { if (e.target === ov && e.button === 0) later.click(); });
  later.onclick = () => { done(); if (!upd.later) T.updateLater(); };
  go.onclick = () => { done(); T.updateDownload(); };
  const list = await releasesBetween(appVersion, upd.version, upd);
  body.replaceChildren(...(list && list.length ? list.flatMap(releaseNodes) : mdNodes(upd.notes)));
}
// Help > Changelog: every version's notes
async function changelogBox() {
  infoBox('Changelog', [h('p', '', 'Loading...')]);
  const body = document.querySelector('.modal-ov:last-child .modal-body');
  const list = await releasesBetween(null, null, null);
  if (!body || !body.isConnected) return;
  if (!list) { body.replaceChildren(h('p', '', "Couldn't reach GitHub. "), (() => { const a = h('button', 'linkbtn', 'Open the releases page'); a.onclick = () => T.openUrl('https://github.com/EchoCR772/backstage/releases'); return a; })()); return; }
  body.replaceChildren(...list.flatMap(r => releaseNodes(r)));
  body.classList.add('updnotes');
}
// after an update: what changed, once
T.whatsNew().then(async w => {
  if (!w) return;
  const list = await releasesBetween(null, w.version, w);
  const mine = list && list.find(r => r.version === w.version);
  infoBox(`What's new in ${w.version}`, mdNodes(mine ? mine.notes : w.notes));
});

// a simple dialog with a title and text (or nodes)
function infoBox(title, body) {
  hideMenu();
  const ov = h('div', 'modal-ov'), box = h('div', 'modal wide');
  const x = h('button', 'modal-x'); x.append(icoSpan('x'));
  const content = h('div', 'modal-body');
  content.append(...(typeof body === 'string' ? mdNodes(body) : body));
  box.append(x, h('h2', '', title), content);
  ov.append(box); document.body.append(ov);
  requestAnimationFrame(() => ov.classList.add('on'));
  const free = holdFocus(ov, box);
  const done = () => { document.removeEventListener('keydown', key, true); free(); ov.classList.remove('on'); setTimeout(() => ov.remove(), 160); };
  const key = e => { e.stopPropagation(); if (e.key === 'Escape' || (e.key === 'Enter' && !onOwnButton(ov))) { e.preventDefault(); done(); } };
  document.addEventListener('keydown', key, true);
  x.onclick = done;
  ov.addEventListener('pointerdown', e => { if (e.target === ov && e.button === 0) done(); });
}
// ---------- Free Up Space (☰ > File, and Settings) ----------
// Trimmed clips can keep only their trimmed part: the originals wait in "Kept originals" until they're put back or
// deleted, and that's when the space comes back. The other two lists delete whole clips, the usual way.
const OLD_DAYS = 180, LONG_SECS = 180, SPACE_ROWS = 200;
const spaceClips = () => (L.data ? L.data.clips : []).filter(c => !c.fav && c.size > 0 && !inDraft(c.path));
// what a trimmed clip keeps (null: nothing to cut off, or it has effects)
const spaceCut = c => { const e = c.edit, d = c.duration || (e && e.dur) || 0; return e && !e.fx && e.out > e.in && d - (e.out - e.in) > 0.5 ? { a: e.in / d, b: Math.min(1, e.out / d), len: e.out - e.in, dur: d } : null; };
const spaceKeeps = c => { const t = spaceCut(c); return estSize(c.size, t.len, t.dur); };
// the lists: what's in them (no = the trimmed ones that can't be shortened, by path) and what one clip in it frees
const SPACE = {
  trimmed: { name: 'Trimmed clips', get: no => spaceClips().filter(c => spaceCut(c) && !no[c.path]).sort((a, b) => SPACE.trimmed.frees(b) - SPACE.trimmed.frees(a) || b.date - a.date), frees: c => c.size - spaceKeeps(c), none: 'No trimmed clips to shorten. Clips with effects stay as they are.' },
  long: { name: 'Longest recordings', get: () => spaceClips().filter(c => c.duration >= LONG_SECS).sort((a, b) => b.duration - a.duration), frees: c => c.size, none: `Nothing over ${LONG_SECS / 60} minutes.` },
  old: { name: 'Old and untouched', get: () => spaceClips().filter(c => Date.now() - c.date > OLD_DAYS * 864e5 && !c.edit && !c.title && !c.edited).sort((a, b) => b.size - a.size), frees: c => c.size, none: 'No clips over 6 months old that were never named, trimmed or exported.' },
};
// asks the main process, which looks into the files; the same clips aren't looked at twice
let spaceAsked = { key: null, no: null };
function spaceNo() {
  const list = spaceClips().filter(spaceCut), key = list.map(c => [c.path, c.size, c.date, c.edit.in, c.edit.out].join('|')).join('\n');
  if (spaceAsked.key !== key) {
    const mine = spaceAsked = { key, no: T.spaceCheck(list.map(c => c.path)).then(r => { if (!r.ok && spaceAsked === mine) spaceAsked = { key: null, no: null }; return r.ok ? r.no : {}; }) };
  }
  return spaceAsked.no;
}
async function freeSpaceBox(start = 'trimmed') {
  await showLibrary();
  if (window.qtIsOpen && window.qtIsOpen()) return; // kept editing
  let busy = false, tab = start, note = '', kept = [], no = {};
  const { body, box } = dialog('Free up space', 'space', () => busy);
  const tabs = h('div', 'sp-tabs'), list = h('div', 'sp-list'), foot = h('div', 'sp-foot');
  body.append(h('p', '', 'Nothing is picked for you. Favorites and clips in drafts are never listed.'), tabs, list);
  box.append(foot);
  const picked = { trimmed: new Set(), long: new Set(), old: new Set() };
  const frees = c => SPACE[tab].frees(c);
  const sum = cs => cs.reduce((s, c) => s + frees(c), 0);
  const pics = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { pics.unobserve(e.target); const c = e.target._clip, k = knownThumb(c); (k ? Promise.resolve(k) : T.libThumb(c.path).then(r => { keepThumb(c, r); return r; })).then(r => { if (r && r.url) e.target.style.backgroundImage = `url("${r.url}")`; }); } }, { root: list, rootMargin: '400px 0px' });

  function row(c) {
    const on = picked[tab].has(c.path), el = h('button', 'sp-row' + (on ? ' on' : ''));
    el.setAttribute('role', 'checkbox'); el.setAttribute('aria-checked', on);
    const tick = h('span', 'sp-tick'); tick.append(icoSpan('check'));
    const pic = h('span', 'sp-pic'); pic._clip = c; pics.observe(pic);
    const text = h('span', 'sp-text'), size = h('span', 'sp-size');
    const t = tab === 'trimmed' ? spaceCut(c) : null;
    text.append(h('b', '', clipTitle(c)), h('span', '', t ? `Keeps ${fmtLen(t.len)} of ${fmtLen(t.dur)}` : `${c.gameName}  ·  ${fmtDay(c.date)}${c.duration ? '  ·  ' + fmtLen(c.duration) : ''}`));
    el.append(tick, pic, text);
    if (t) {
      const bar = h('span', 'sp-bar'), part = h('span'); part.style.left = t.a * 100 + '%'; part.style.width = Math.max(1.5, (t.b - t.a) * 100) + '%'; bar.append(part);
      el.append(bar); size.append(h('b', '', `${fmtSize(c.size)} → ${fmtSize(spaceKeeps(c))}`), h('span', '', `frees about ${fmtSize(frees(c))}`));
    } else size.append(h('b', '', fmtSize(c.size)));
    el.append(size);
    el.onclick = () => { if (busy) return; note = ''; const s = picked[tab]; if (s.has(c.path)) s.delete(c.path); else s.add(c.path); const x = s.has(c.path); el.classList.toggle('on', x); el.setAttribute('aria-checked', x); footer(); };
    return el;
  }
  function keptRow(o) {
    const el = h('div', 'sp-row kept'), text = h('span', 'sp-text'), size = h('span', 'sp-size');
    text.append(h('b', '', o.name), h('span', '', `Set aside ${fmtDay(o.at)}`));
    size.append(h('b', '', fmtSize(o.size)));
    const back = h('button', 'btn sm', 'Put Back'); back.title = 'The whole clip again, with its trim';
    back.onclick = async () => {
      if (busy) return;
      busy = true;
      const r = await T.spacePutBack(o.id);
      busy = false; note = r.ok ? `${o.name} is whole again.` : r.error;
      await reload();
    };
    el.append(text, size, back);
    return el;
  }
  const chosen = () => SPACE[tab].get(no).filter(c => picked[tab].has(c.path));
  function footer(progress) {
    const say = h('div', 'sp-say'), cs = tab === 'kept' ? [] : chosen();
    const btn = (text, cls, run, off) => { const b = h('button', 'mbtn ' + cls, text); b.disabled = !!off; b.onclick = run; return b; };
    foot.replaceChildren(say);
    if (busy) { say.append(h('b', '', progress || 'Starting...'), h('span', '', 'You can cancel. The clips already done stay done.')); foot.append(btn('Cancel', '', () => { T.cancel(); foot.querySelector('button').disabled = true; })); return; }
    if (tab === 'kept') {
      const total = kept.reduce((s, o) => s + o.size, 0);
      say.append(h('b', '', note || `${plural(kept.length, '1 original', '# originals')}, ${fmtSize(total)}`), h('span', '', 'Deleting the originals frees the space, and can\'t be undone.'));
      foot.append(btn(`Delete Originals (${fmtSize(total)})`, 'danger', async () => {
        if (!(await confirmBox({ title: `Delete ${plural(kept.length, '1 original', '# originals')}?`, body: `This frees ${fmtSize(total)}. The trimmed clips stay. The parts that were cut off are gone for good, not in the Recycle Bin.` }))) return;
        const r = await T.spaceDelete(kept.map(o => o.id), true);
        note = r.ok ? (r.failed.length ? `Couldn't delete: ${r.failed.join('; ')}` : `Freed ${fmtSize(r.freed)}.`) : r.error;
        await reload();
      }, !kept.length));
      return;
    }
    say.append(h('b', '', note || (cs.length ? `${cs.length} selected, ${tab === 'trimmed' ? 'about ' : ''}${fmtSize(sum(cs))}` : 'Nothing selected')),
      h('span', '', tab === 'trimmed' ? 'The originals are kept until you delete them. That frees the space.' : L.deleteMode === 'delete' ? 'These are deleted for good.' : 'These go to the Recycle Bin. Emptying it frees the space.'));
    if (tab === 'trimmed') foot.append(btn('Keep Trimmed Parts', 'primary', keep, !cs.length));
    else foot.append(btn(cs.length > 1 ? `Delete ${cs.length} Clips` : 'Delete', 'danger', async () => { await trashClips(cs); note = ''; draw(); }, !cs.length));
  }
  async function keep() {
    const cs = chosen();
    note = ''; busy = true; list.classList.add('busy'); footer();
    step = p => footer(`Keeping trimmed parts: ${p.at} of ${p.of}`);
    const r = await T.spaceKeep(cs.map(c => c.path));
    step = null; busy = false; list.classList.remove('busy');
    if (!r.ok) { note = r.error; draw(); return; }
    picked.trimmed.clear();
    const why = r.left.map(x => `${clipTitle(cs.find(c => samePathR(c.path, x.path)))}: ${x.why}`);
    note = `${r.done.length ? `${plural(r.done.length, '1 clip', '# clips')} shortened.` : r.cancelled ? 'Cancelled.' : 'Nothing was changed.'}${why.length ? ` Left as ${why.length === 1 ? 'it was' : 'they were'}: ${why.join('; ')}.` : ''}`;
    if (r.done.length) tab = 'kept';
    await reload();
  }
  let step = null;
  spaceStep = p => { if (step) step(p); };
  spaceDraw = () => { if (list.isConnected && !busy) draw(); };
  function draw() {
    const names = Object.entries(SPACE).map(([k, v]) => [k, v.name]).concat(kept.length || tab === 'kept' ? [['kept', `Kept originals (${kept.length})`]] : []);
    tabs.replaceChildren(...names.map(([k, name]) => { const b = h('button', 'chip' + (k === tab ? ' on' : ''), name); b.onclick = () => { if (busy || k === tab) return; tab = k; note = ''; draw(); list.scrollTop = 0; }; return b; }));
    pics.disconnect();
    if (tab === 'kept') { list.replaceChildren(...(kept.length ? kept.map(keptRow) : [h('div', 'sp-none', 'No originals are kept.')])); footer(); return; }
    const got = SPACE[tab].get(no), shown = got.slice(0, SPACE_ROWS);
    for (const p of [...picked[tab]]) if (!shown.some(c => c.path === p)) picked[tab].delete(p);
    list.replaceChildren(...(shown.length ? shown.map(row) : [h('div', 'sp-none', SPACE[tab].none)]));
    if (got.length > shown.length) list.append(h('div', 'sp-none', `The first ${SPACE_ROWS} of ${got.length}.`));
    if (shown.length > 1) {
      const every = shown.every(c => picked[tab].has(c.path)), b = h('button', 'linkbtn', every ? 'Select none' : 'Select all');
      b.onclick = () => { if (busy) return; note = ''; for (const c of shown) if (every) picked[tab].delete(c.path); else picked[tab].add(c.path); draw(); };
      tabs.append(b);
    }
    footer();
  }
  async function reload() {
    L.mine++; await loadLibrary();
    const o = await T.spaceOriginals();
    if (o.ok) kept = o.list;
    draw();
  }
  list.append(h('div', 'sp-none', 'Looking...'));
  const [o, not] = await Promise.all([T.spaceOriginals(), spaceNo()]);
  if (o.ok) kept = o.list;
  no = not;
  draw();
}
let spaceStep = null, spaceDraw = null;
T.onSpaceProgress(p => { if (spaceStep) spaceStep(p); });
// ---------- reports: a problem, and replies to the ones sent ----------
let reportsUnread = 0;
function showReportsDot() { $('appmenu').classList.toggle('dot', reportsUnread > 0); }
T.onReports(n => {
  const more = n > reportsUnread;
  reportsUnread = n; showReportsDot();
  if (more) libToast(`You have a reply to a report. Help > My Reports.`, null, 8000);
});
T.reportsList(false).then(r => { if (r.ok) { reportsUnread = r.unread; showReportsDot(); } });
// a dialog with our own buttons; returns { box, body, done }
// (stay: while it says so, the dialog can't be closed)
function dialog(title, cls = '', stay = null) {
  hideMenu(); hideTip();
  const ov = h('div', 'modal-ov'), box = h('div', 'modal wide ' + cls);
  const x = h('button', 'modal-x'); x.append(icoSpan('x'));
  const body = h('div', 'modal-body');
  box.append(x, h('h2', '', title), body);
  ov.append(box); document.body.append(ov);
  requestAnimationFrame(() => ov.classList.add('on'));
  const free = holdFocus(ov, box);
  const done = () => { if (stay && stay()) return; document.removeEventListener('keydown', key, true); free(); ov.classList.remove('on'); setTimeout(() => ov.remove(), 160); };
  const key = e => {
    if (focusHolds[focusHolds.length - 1] !== ov) return; // a question is open on top of it
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') { if (e.key === 'Escape') { e.preventDefault(); done(); } e.stopPropagation(); return; }
    e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); done(); }
    else if (cls === 'space' && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && !e.repeat) { e.preventDefault(); undoLast(); } // (it deletes clips too)
  };
  document.addEventListener('keydown', key, true);
  x.onclick = done;
  ov.addEventListener('pointerdown', e => { if (e.target === ov && e.button === 0) done(); });
  return { box, body, done };
}
async function problemBox() {
  const { box, body, done } = dialog('Report a problem', 'report');
  const what = h('textarea', 'modal-in report-ta'); what.rows = 4; what.placeholder = 'What happened? (what you expected, and what you got instead)'; what.maxLength = 4000;
  const doing = h('textarea', 'modal-in report-ta'); doing.rows = 2; doing.placeholder = 'What were you doing when it happened? (optional)'; doing.maxLength = 2000;
  const inc = h('label', 'report-check'); const cb = h('input'); cb.type = 'checkbox'; cb.checked = true;
  inc.append(cb, document.createTextNode(' Include the app\'s log and PC details (Windows version, graphics card, settings)'));
  const pre = h('pre', 'report-pre'); pre.hidden = true; pre.textContent = 'Loading...';
  const see = h('button', 'linkbtn', "See what's sent"); see.onclick = () => { pre.hidden = !pre.hidden; see.textContent = pre.hidden ? "See what's sent" : "Hide what's sent"; };
  body.append(what, doing, inc, see, pre, h('p', 'report-note', 'Your Windows username is taken out of everything first. No clips or pictures are sent. Replies show up in Help > My Reports.'));
  const row = h('div', 'modal-btns');
  const cancel = h('button', 'mbtn', 'Cancel'), send = h('button', 'mbtn primary', 'Send');
  row.append(cancel, send); box.append(row);
  cancel.onclick = done;
  what.focus();
  const d = await T.problemDetails();
  pre.textContent = d.ok ? d.text : d.error;
  if (d.ok && !d.ready) { send.disabled = true; body.append(h('p', 'report-note warn', "Reports aren't switched on in this version yet.")); }
  send.onclick = async () => {
    if (what.value.trim().length < 5) { what.focus(); libToast('Say what happened first.', 'err'); return; }
    send.disabled = true; send.textContent = 'Sending...';
    const r = await T.problemSend({ what: what.value, doing: doing.value, details: cb.checked });
    if (!r.ok) { send.disabled = false; send.textContent = 'Send'; libToast(r.error, 'err'); return; }
    done(); libToast('Sent. Thanks! Replies show up in Help > My Reports.');
  };
}
async function reportsBox() {
  const { body } = dialog('My reports', 'reports');
  body.append(h('p', '', 'Checking for replies...'));
  const r = await T.reportsList(true);
  body.replaceChildren();
  if (!r.ok) { body.append(h('p', '', r.error)); return; }
  if (!r.reports.length) body.append(h('p', '', r.ready ? "You haven't sent any reports yet. Help > Report a Problem sends one." : "Reports aren't switched on in this version yet."));
  for (const x of r.reports.slice().reverse()) {
    const card = h('div', 'rep' + (x.unread ? ' new' : ''));
    const head = h('div', 'rep-head');
    head.append(h('b', '', x.title || (x.kind === 'recorder' ? 'Recording software info' : 'Problem')), h('span', 'rep-state ' + x.state, x.state === 'closed' ? 'Closed' : 'Open'));
    card.append(head, h('div', 'rep-sub', `${x.kind === 'recorder' ? 'Recording software info' : 'Problem'} #${x.n}  ·  sent ${new Date(x.at).toLocaleString()}`));
    if (!x.replies.length) card.append(h('div', 'rep-none', 'No reply yet.'));
    for (const y of x.replies) { const rp = h('div', 'rep-reply'); rp.append(h('div', 'rep-when', new Date(y.at).toLocaleString()), ...mdNodes(y.body)); card.append(rp); }
    body.append(card);
  }
  await T.reportsSeen();
  reportsUnread = 0; showReportsDot();
}
function aboutBox() {
  const link = (text, url) => { const a = h('button', 'linkbtn', text); a.onclick = () => T.openUrl(url); return a; };
  const p = (...kids) => { const e = h('p'); e.append(...kids); return e; };
  infoBox(`${T.appName} ${appVersion}`, [
    p('Trim and share your game clips. Made by Echo.'),
    p(link('github.com/EchoCR772/backstage', 'https://github.com/EchoCR772/backstage')),
    h('h3', '', 'Open-source parts'),
    p('FFmpeg (GPL v3), used to read and make videos. Source: ', link('ffmpeg.org', 'https://ffmpeg.org/download.html'), ', build: ', link('ffmpeg-static', 'https://github.com/eugeneware/ffmpeg-static')),
    p('Mediabunny (MPL 2.0), Electron (MIT), electron-updater (MIT). Full notices: ', link('THIRD_PARTY_NOTICES', 'https://github.com/EchoCR772/backstage/blob/main/THIRD_PARTY_NOTICES.md')),
  ]);
}

function shortcutsBox() {
  if (document.querySelector('.modal .keys')) return;
  const rows = [['Ctrl+O', 'Open a video'], ['Ctrl+V', 'Open a video copied in File Explorer'], ['Ctrl+F', 'Search'], ['Ctrl+A', 'Select all clips'], ['Ctrl+C', 'Copy the selected clips, or the one under the mouse'], ['Delete', 'Delete the selected clips, or the one under the mouse'], ['Ctrl+Z', 'Undo a delete, right after it'], ['F2', 'Rename the clip under the mouse'],
    ['Alt+Left / Right', 'Back / forward'], ['Ctrl+B', 'Show / hide Your Library'], ['Ctrl+,', 'Settings'], ['Ctrl+= / - / 0', 'Zoom in / out / actual size'], ['F11', 'Full screen'], ['Ctrl+/', 'This list'],
    ['', 'In the editor'], ...(window.qtKeys ? window.qtKeys() : [])];
  const grid = h('div', 'keys');
  for (const [k, d] of rows) { if (!k) { grid.append(h('h3', '', d)); continue; } grid.append(h('kbd', '', k), h('span', '', d)); }
  infoBox('Keyboard shortcuts', [grid]);
}
// the menu at the top left: Settings first, one click away (as in Encore, his call Dec 20), then the rest
$('appmenu').onclick = e => {
  e.stopPropagation();
  const m = $('ctxmenu');
  if (!m.hidden && m.dataset.for === 'appmenu') { hideMenu(); return; }
  const r = $('appmenu').getBoundingClientRect();
  const ed = window.qtIsOpen && window.qtIsOpen(), q = window.qtApi;
  const sel = L.sel.size ? selected() : [];
  openMenu(r.left, r.bottom + 6, [
    { text: 'Settings', hint: 'Ctrl+Comma', run: () => openSettings() },
    '-',
    { text: 'File', sub: [
      { text: 'Open Video...', hint: 'Ctrl+O', run: () => pickFile() },
      { text: 'Add Clips Folder...', run: async () => folderAdded(await T.libAddFolder()) },
      '-',
      { text: 'Free Up Space...', run: () => freeSpaceBox() },
      '-',
      { text: 'Close Clip', hint: 'Ctrl+W', run: () => window.closeActiveTab(), disabled: !ed },
      { text: 'Exit', hint: 'Alt+F4', run: () => window.close() },
    ] },
    { text: 'Edit', sub: [
      ...(ed ? [] : [{ text: 'Undo', hint: 'Ctrl+Z', run: undoLast, disabled: !undos.length }, '-']),
      { text: ed ? 'Copy Video' : sel.length > 1 ? `Copy ${sel.length} Videos` : 'Copy Video', hint: 'Ctrl+C', run: () => (ed ? q.copy() : copyClips(sel)), disabled: !ed && !sel.length },
      { text: 'Paste Video', hint: 'Ctrl+V', run: () => T.clipboardFile().then(openResult) },
      { text: 'Delete', hint: 'Del', run: () => trashClips(sel), disabled: ed || !sel.length },
      { text: 'Rename', hint: 'F2', run: () => (ed ? q.rename() : renameClip(sel[0])), disabled: !ed && sel.length !== 1 },
      '-',
      { text: 'Select All', hint: 'Ctrl+A', run: () => selectAll(), disabled: ed },
      { text: 'Clear Selection', hint: 'Esc', run: () => clearSel(), disabled: ed || !sel.length },
      '-',
      { text: 'Find...', hint: 'Ctrl+F', run: findClips },
    ] },
    { text: 'View', sub: [
      { text: 'Your Library', hint: 'Ctrl+B', check: !sideShut(), run: () => toggleSidebar() },
      { text: 'Folders', check: L.folderOpen && !sideShut(), run: () => { if (sideShut()) { openSide(); L.folderOpen = true; } else L.folderOpen = !L.folderOpen; $('folderbox').classList.toggle('open', L.folderOpen); } },
      '-',
      { text: 'Zoom In', hint: 'Ctrl+=', run: () => T.win('zoom-in') },
      { text: 'Zoom Out', hint: 'Ctrl+-', run: () => T.win('zoom-out') },
      { text: 'Actual Size', hint: 'Ctrl+0', run: () => T.win('zoom-reset') },
      '-',
      { text: 'Full Screen', hint: 'F11', run: () => T.win('fullscreen') },
    ] },
    { text: 'Playback', sub: [
      { text: 'Play / Pause', hint: 'Space', run: () => q.toggle(), disabled: !ed },
      { text: 'Previous Clip', hint: 'Up', run: () => q.step(-1), disabled: !ed || !q.hasPrev() },
      { text: 'Next Clip', hint: 'Down', run: () => q.step(1), disabled: !ed || !q.hasNext() },
      '-',
      { text: `Back ${skipSecs()} Seconds`, hint: 'J', run: () => q.seek(-skipSecs()), disabled: !ed },
      { text: `Forward ${skipSecs()} Seconds`, hint: 'L', run: () => q.seek(skipSecs()), disabled: !ed },
      '-',
      { text: 'Watch Slower', hint: 'Shift+,', run: () => q.watch(-1), disabled: !ed },
      { text: 'Watch Faster', hint: 'Shift+.', run: () => q.watch(1), disabled: !ed },
      '-',
      { text: 'Loop Trim', check: q ? q.isLoop() : true, run: () => q.loop(), disabled: !ed },
    ] },
    { text: 'Help', sub: [
      { text: 'Keyboard Shortcuts', hint: 'Ctrl+/', run: shortcutsBox },
      '-',
      upd.state === 'ready' ? { text: `Restart to Update (${upd.version})`, run: installUpdate }
        : upd.state === 'available' ? { text: `Update to ${upd.version}...`, run: updateBox }
        : { text: upd.state === 'downloading' ? `Downloading Update... ${upd.progress || 0}%` : 'Check for Updates...', run: checkUpdates, disabled: upd.state === 'downloading' || upd.state === 'checking' },
      { text: 'Changelog', run: changelogBox },
      '-',
      { text: 'Report a Problem...', run: problemBox },
      { text: reportsUnread ? `My Reports (${reportsUnread} new)` : 'My Reports', run: reportsBox },
      '-',
      { text: `About ${T.appName}`, run: aboutBox },
    ] },
  ]);
  m.dataset.for = 'appmenu';
  $('appmenu').classList.add('open');
};
// the library's name sits in the middle of the title bar; clicking it (or Home) closes the editor
async function showLibrary() {
  closeSettings();
  if (window.qtHide && !(await window.qtHide())) return; // kept editing (unsaved changes)
  $('libtab').classList.add('active');
  if (L.dirty || !L.data) loadLibrary();
  document.title = window.APP_TITLE;
  navCommit();
}

// ---------- back / forward ----------
const H = { list: [], i: -1, applying: false, timer: 0, outside: new Map() }; // outside: open clips that aren't in the library, by path
function navState() {
  const p = window.qtActivePath && window.qtActivePath();
  if (p) return { clip: p };
  return { game: L.game }; // the folder checkboxes are a filter, not a place: back/forward leaves them alone
}
// record where we are; several changes in one go (open a clip -> switch tab) become one step
function navCommit() {
  if (H.applying) return;
  clearTimeout(H.timer);
  H.timer = setTimeout(() => {
    const s = navState(), cur = H.list[H.i];
    if (s.clip && !libClip(s.clip)) H.outside.set(s.clip.toLowerCase(), window.qtActiveClip());
    if (cur && JSON.stringify(cur) === JSON.stringify(s)) return;
    H.list.splice(H.i + 1);
    H.list.push(s);
    if (H.list.length > 100) H.list.shift();
    H.i = H.list.length - 1;
    showNavButtons();
  }, 0);
}
const libClip = p => L.data && L.data.clips.find(c => samePathR(c.path, p));
const navClip = p => libClip(p) || H.outside.get(p.toLowerCase());
// the step Back (-1) or Forward (1) goes to, -1 for none. Back leaves a closed clip closed; Forward opens
// the clip you went back from again (going back closes it), unless its file is gone.
function navNext(d) {
  const cur = JSON.stringify(H.list[H.i]);
  for (let j = H.i + d; j >= 0 && j < H.list.length; j += d) {
    const s = H.list[j];
    if (s.clip && !(d > 0 ? navClip(s.clip) : window.qtHasTab && window.qtHasTab(s.clip))) continue;
    if (JSON.stringify(s) !== cur) return j;
  }
  return -1;
}
function showNavButtons() {
  $('navback').disabled = navNext(-1) < 0;
  $('navfwd').disabled = navNext(1) < 0;
}
async function navGo(d) {
  if (navNext(d) < 0) return;
  if (window.qtCanLeave && !(await window.qtCanLeave())) return;
  clearTimeout(H.timer);
  const j = navNext(d), s = H.list[j];
  if (j < 0) return;
  // the steps passed over go, so Forward undoes exactly this step back
  if (d < 0) H.list.splice(j + 1, H.i - j - 1);
  H.i = j;
  H.applying = true;
  try {
    if (s.clip) { if (!window.qtActivatePath(s.clip)) window.openQuickTrim(navClip(s.clip)); }
    else {
      // a game that has no clips in the ticked folders any more falls back to All clips
      const game = s.game === 'all' || !L.data || L.data.clips.some(c => c.game === s.game && inFolders(c)) ? s.game : 'all';
      const changed = L.game !== game;
      L.game = s.game = game;
      showLibrary();
      if (changed && L.data) { saveLibPrefs(); renderSide(); renderGrid(true); }
    }
  } finally { H.applying = false; }
  showNavButtons();
}
let lastNav = 0;
function navInput(d, key) {
  if (document.querySelector('.modal-ov')) return; // a question is open (unsaved changes, deleting): answer that first
  const now = Date.now();
  if (!key && now - lastNav < 300) return; // the mouse button arrives both as a click and as an app command
  if (!key) lastNav = now;
  hideMenu();
  navGo(d);
}
window.addEventListener('mousedown', e => { if (e.button === 3 || e.button === 4) e.preventDefault(); });
window.addEventListener('mouseup', e => { if (e.button === 3 || e.button === 4) { e.preventDefault(); navInput(e.button === 3 ? -1 : 1); } });
T.onNav(dir => navInput(dir === 'back' ? -1 : 1));
showNavButtons();

// ---------- loading ----------
// (asked for while it's already looking: it looks once more, and this waits for that)
function loadLibrary() {
  if (L.scanning) { L.again = true; return L.loading; }
  return (L.loading = scanLibrary());
}
async function scanLibrary() {
  L.scanning = true; L.dirty = false; L.again = false;
  if (!L.data) libEmpty('Looking for clips...');
  const mine = L.mine, r = await T.libScan();
  if (r.ok) r.clips = r.clips.filter(c => !goingAway.has(c.path)); // deleted, with Undo still showing
  L.scanning = false;
  // a clip was starred, trimmed, renamed or deleted here meanwhile: this doesn't have that yet
  if (r.ok && L.data && mine !== L.mine) L.again = true;
  else if (r.ok) {
    // folder activity often changes nothing we show; then leave the cards alone instead of rebuilding them
    const sig = JSON.stringify([r.folders, r.clips.map(c => [c.path, c.size, c.date, c.duration, c.game, c.gameName, c.title, c.fav, c.edit && c.edit.at, c.combined, c.picked])]);
    if (!(L.data && sig === L.sig)) {
      const first = !L.data;
      L.sig = sig; L.data = r;
      renderLibrary(!first);
      if (first) setTimeout(namesQuestion, 1500);
    }
    loadDrafts();
  } else { libEmpty(r.error); L.sig = null; } // (whatever comes next is shown again)
  if (L.again) return scanLibrary();
}
// also while the editor is open: its clip list is the library's list, so a newly saved clip shows up there
T.onLibChanged(() => {
  for (const [k, u] of gameIcons) if (!u) gameIcons.delete(k); // looked for again (the app may have started offline)
  loadLibrary();
});
T.onSaveFailed(m => libToast(`Your changes aren't saved yet: ${m} Backstage keeps trying.`, 'err'));
T.onLibProgress(n => { if (!L.data) libEmpty(`Reading your clips... ${n}`); });
window.addEventListener('beforeunload', () => { leaveView(); saveLibPrefs(); });

function libEmpty(text, withButton) {
  stopPreview();
  const box = $('libgrid');
  V.rows = []; V.list = []; box.style.height = ''; box.classList.remove('virtual');
  box.replaceChildren();
  const d = h('div', 'libempty');
  d.append(h('div', '', text));
  if (withButton) {
    const b = h('button', 'btn primary'); b.append(icoSpan('plus'), document.createTextNode('Add Folder'));
    b.onclick = async () => folderAdded(await T.libAddFolder());
    d.append(b);
  }
  box.append(d);
}

// update: the library changed under us (keep the scroll position and the cards that are still there)
function renderLibrary(update) {
  const d = L.data;
  if (!d) return;
  if (L.game !== 'all' && !d.clips.some(c => c.game === L.game && inFolders(c))) L.game = 'all';
  renderFolders();
  renderSide();
  renderGrid(false, update);
  if (window.qtListChanged) window.qtListChanged(true); // the editor's clip list, keeping its scroll position
}

// right-click a folder in the Folders panel
function folderMenu(e, f) {
  e.preventDefault(); e.stopPropagation();
  const items = [{ text: 'Open in File Explorer', run: async () => { const x = await T.libOpenFolder(f.path); if (!x.ok) libToast(x.error, 'err'); } }];
  if (f.kind === 'folder') items.push({ text: 'Send Recording Software Info...', run: () => reportBox(f.path) });
  items.push('-', { text: 'Remove from Library', cls: 'danger', run: () => removeFolder(f) });
  openMenu(e.clientX, e.clientY, items);
}
// nothing is deleted: the folder just stops showing up (NVIDIA/Discord come back with "Use the detected folders")
async function removeFolder(f) {
  const x = await T.libRemoveFolder(f.path);
  if (!x.ok) { libToast(x.error, 'err'); return; }
  if (L.folders) { L.folders = L.folders.filter(p => !samePathR(p, f.path)); saveLibPrefs(); }
  libToast(`Removed ${srcLabel(f)} from your library. Nothing was deleted.`);
  L.dirty = true;
  await loadLibrary();
}

// ---------- adding folders, and the optional "help add this recording software" card ----------
async function folderAdded(x) {
  if (!x || !x.ok) { if (x && x.error) libToast(x.error, 'err'); return; }
  if (x.already) { libToast('That folder is already in your library.'); return; }
  if (!x.changed) return;
  // a new folder is ticked right away (when only some folders are ticked)
  if (L.folders && x.added && !L.folders.some(p => samePathR(p, x.added))) { L.folders.push(x.added); saveLibPrefs(); }
  libToast('Folder added.');
  L.dirty = true;
  await loadLibrary();
  if (x.added) reportCard(x.added);
}
window.folderAdded = folderAdded;
// A small card beside the new folder's row: easy to ignore (fades after 15 s), ✕ closes it for good.
async function reportCard(dir) {
  const f = liveFolders().find(x => samePathR(x.path, dir));
  if (!f || f.kind !== 'folder') return; // NVIDIA, Discord and the trimmed folder are known already
  const r = await T.reportCard(dir);
  if (!r.ok || !r.show) return;
  if (!$('setov').hidden) { L.pendingCard = dir; return; }
  document.querySelectorAll('.rcard').forEach(e => e.remove());
  if (!sideShut() && !L.folderOpen) { L.folderOpen = true; $('folderbox').classList.add('open'); }
  const card = h('div', 'rcard');
  const x = h('button', 'rc-x'); x.append(icoSpan('x')); x.title = "Don't show this again";
  const see = h('button', 'btn sm primary', "See what's sent");
  const btns = h('div', 'rc-btns'); btns.append(see);
  card.append(x, h('div', 'rc-title', 'Help add this recording software?'),
    h('div', 'rc-text', `Send how ${srcLabel(f)} stores its clips, so Backstage can find it automatically for everyone. You'll see exactly what's sent first.`), btns);
  document.body.append(card);
  const place = () => {
    const row = [...document.querySelectorAll('#folderlist .frow')].find(e => samePathR(e.title, dir));
    const side = $('libside').getBoundingClientRect();
    const rr = row && row.offsetParent ? row.getBoundingClientRect() : null;
    card.style.left = side.right + 12 + 'px';
    card.style.top = Math.max(52, Math.min(window.innerHeight - card.offsetHeight - 12, rr ? rr.top + rr.height / 2 - 28 : 110)) + 'px';
  };
  setTimeout(() => { place(); card.classList.add('on'); }, 260); // after the Folders panel slides open
  let timer = setTimeout(close, 15000);
  card.addEventListener('pointerenter', () => clearTimeout(timer));
  card.addEventListener('pointerleave', () => { timer = setTimeout(close, 6000); });
  function close() { card.classList.remove('on'); setTimeout(() => card.remove(), 200); window.removeEventListener('resize', place); }
  window.addEventListener('resize', place);
  x.onclick = () => { T.reportCard(dir, 'dismiss'); close(); };
  see.onclick = () => { close(); reportBox(dir); };
}
// The preview: the exact text that would be sent, the software's name (editable), Send / Cancel.
async function reportBox(dir) {
  hideMenu(); hideTip();
  const ov = h('div', 'modal-ov'), box = h('div', 'modal wide report');
  const x = h('button', 'modal-x'); x.append(icoSpan('x'));
  const body = h('div', 'modal-body');
  body.append(h('p', '', 'Reading the folder...'));
  const row = h('div', 'modal-btns');
  const cancel = h('button', 'mbtn', 'Cancel'), send = h('button', 'mbtn primary', 'Send');
  send.disabled = true;
  row.append(cancel, send);
  box.append(x, h('h2', '', 'Send recording software info?'), body, row);
  ov.append(box); document.body.append(ov);
  requestAnimationFrame(() => ov.classList.add('on'));
  const free = holdFocus(ov, box);
  const done = () => { document.removeEventListener('keydown', key, true); free(); ov.classList.remove('on'); setTimeout(() => ov.remove(), 160); };
  const key = e => { if (e.target.tagName === 'INPUT') { if (e.key === 'Escape') { e.preventDefault(); done(); } e.stopPropagation(); return; } e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); done(); } };
  document.addEventListener('keydown', key, true);
  cancel.onclick = done; x.onclick = done;
  ov.addEventListener('pointerdown', e => { if (e.target === ov && e.button === 0) done(); });
  const r = await T.reportBuild(dir);
  if (!r.ok) { body.replaceChildren(h('p', '', r.error)); send.remove(); cancel.textContent = 'Close'; row.style.gridTemplateColumns = '1fr'; return; }
  const name = h('input', 'modal-in');
  name.type = 'text'; name.value = r.recorder; name.placeholder = 'Which recording software is this? (e.g. SteelSeries Moments)'; name.maxLength = 100; name.spellcheck = false;
  const pre = h('pre', 'report-pre', r.text);
  body.replaceChildren(
    h('p', '', 'This is everything that gets sent. It helps add automatic folder detection for this software in a later version.'),
    h('div', 'report-label', 'Recording software'), name,
    h('div', 'report-label', `App version: ${r.version}`),
    h('div', 'report-label', 'Folder details'), pre,
    h('p', 'report-note', 'Your Windows username is replaced with %USERNAME%. No clips, pictures or other personal info are sent.'));
  send.disabled = false;
  if (!r.recorder) name.focus();
  send.onclick = async () => {
    send.disabled = true; send.textContent = 'Sending...';
    const y = await T.reportSend(dir, name.value.trim(), r.text);
    if (!y.ok) { send.disabled = false; send.textContent = 'Send'; libToast(y.error, 'err'); return; }
    done(); libToast('Sent. Thanks for helping!');
    if (!$('setov').hidden) renderSettings();
  };
}

// ---------- which folders count (the Folders button in the sidebar) ----------
const liveFolders = () => (L.data ? L.data.folders.filter(f => !f.missing) : []);
// the chosen folders' paths: by default all of them (the old exports folder too, since 1.49.0: its
// clips show under Edited)
function chosenFolders() {
  const live = liveFolders();
  if (L.folders && !L.oldExportsSeen) {
    // a saved choice from before 1.49.0 left the old exports folder out: put it in once
    const old = live.find(f => f.kind === 'trimmed');
    if (old && !L.folders.some(p => samePathR(p, old.path))) L.folders.push(old.path);
    L.oldExportsSeen = true; saveLibPrefs();
  }
  let list = L.folders ? live.filter(f => L.folders.some(p => samePathR(p, f.path))) : live;
  if (!list.length) list = live;
  return list.map(f => f.path);
}
const inFolders = c => chosenFolders().some(p => samePathR(p, c.root));
function renderFolders() {
  const live = liveFolders(), chosen = chosenFolders();
  const box = $('folderlist');
  box.replaceChildren();
  for (const f of live) {
    const on = chosen.some(p => samePathR(p, f.path));
    const n = L.data.clips.filter(c => samePathR(c.root, f.path)).length;
    const look = SRC_LOOK[f.kind];
    const row = h('button', 'frow' + (on ? ' on' : ''));
    row.title = f.path;
    const box2 = h('span', 'fchk'); box2.append(icoSpan('check'));
    row.append(box2, iconAvatar(look.icon, look.color, look.img), h('span', 'fname', srcLabel(f)), h('span', 'fcount', String(n)));
    row.oncontextmenu = e => folderMenu(e, f);
    row.onclick = () => {
      let next = chosen.slice();
      if (on) { if (next.length === 1) return; next = next.filter(p => !samePathR(p, f.path)); } // at least one stays on
      else next.push(f.path);
      L.folders = next;
      saveLibPrefs();
      renderLibrary();
    };
    box.append(row);
  }
  // add another folder (OBS, SteelSeries, anything) right here
  const add = h('button', 'frow fadd');
  const plus = h('span', 'fplus'); plus.append(icoSpan('plus'));
  add.append(h('span', 'fspace'), plus, h('span', 'fname', 'Add folder'));
  add.onclick = async () => folderAdded(await T.libAddFolder());
  box.append(add);
  const all = live.length && chosen.length === live.length;
  $('foldertext').textContent = !live.length ? 'No folders' : all ? 'All folders'
    : chosen.length <= 2 ? chosen.map(p => srcLabel(live.find(f => samePathR(f.path, p)))).join(', ') : `${chosen.length} folders`;
}
$('folderbtn').onclick = () => {
  if (sideShut()) { openSide(); L.folderOpen = true; }
  else L.folderOpen = !L.folderOpen;
  $('folderbox').classList.toggle('open', L.folderOpen);
  hideTip();
};

// ---------- tooltips (Spotify-style: a small dark label above the thing you hover) ----------
// A tooltip is a few words: the control's name, a little context where it helps, and its key if it has one
// ("Razor: cut a block (C)"). Never a sentence of instructions, and none where the control already says it.
const tip = { el: null, timer: 0 };
function showTip(el, text, pos) {
  const t = $('tip');
  clearTimeout(tip.hideTimer);
  t.textContent = text || el.dataset.tip;
  t.classList.toggle('rail', pos === 'right' || pos === 'left');
  t.hidden = false;
  const r = el.getBoundingClientRect(), w = t.offsetWidth, ht = t.offsetHeight;
  let x, y;
  if (pos === 'left') { x = r.left - w - 10; y = r.top + r.height / 2 - ht / 2; }
  else if (pos === 'right' || el.dataset.tipPos === 'right') {
    const box = pos === 'right' ? (el.querySelector('.gav') || el).getBoundingClientRect() : r;
    x = box.right + 12; y = box.top + box.height / 2 - ht / 2;
  }
  else {
    x = r.left + r.width / 2 - w / 2; y = r.top - ht - 8;
    // no room above, or it would land in the title bar (Windows draws its buttons over it): show it below
    if (y < 4 || (r.top >= 40 && y < 42)) y = r.bottom + 8;
  }
  t.style.left = Math.max(6, Math.min(x, innerWidth - w - 6)) + 'px';
  t.style.top = Math.max(4, Math.min(y, innerHeight - ht - 4)) + 'px';
  // restart the fade for each new label: jump to invisible with no transition, then fade in
  t.style.transition = 'none';
  t.classList.remove('on');
  void t.offsetWidth;
  t.style.transition = '';
  t.classList.add('on');
}
function hideTip() {
  clearTimeout(tip.timer);
  const t = $('tip');
  const wasRail = t.classList.contains('rail') && t.classList.contains('on');
  tip.el = null;
  t.classList.remove('on');
  clearTimeout(tip.hideTimer);
  // the sidebar labels fade out quickly (like Discord's); others just disappear
  if (wasRail) tip.hideTimer = setTimeout(() => { if (!tip.el) t.hidden = true; }, 110);
  else t.hidden = true;
}
document.addEventListener('mouseover', e => {
  // the app's own controls (buttons, icons, sliders) get this style: their title="" is turned
  // into one when hovered. Everything else (file names, game names, paths) keeps the normal tooltip.
  const titled = e.target.closest && e.target.closest('[title]');
  if (titled && titled.matches('button:not(.frow):not(.qt-title), input[type=range], .ibtn, .btn, .chip, .tb-btn')) {
    const tt = titled.getAttribute('title');
    titled.removeAttribute('title');
    if (tt) titled.dataset.tip = tt; else delete titled.dataset.tip;
  }
  const rail = e.target.closest && $('libside').classList.contains('collapsed') && e.target.closest('#libside [data-rail-tip]');
  if (rail) {
    if (rail === tip.el) return;
    hideTip();
    tip.el = rail;
    showTip(rail, rail.dataset.railTip, 'right'); // no delay
    return;
  }
  const el = e.target.closest && e.target.closest('[data-tip]');
  if (el === tip.el) return;
  hideTip();
  if (!el) return;
  tip.el = el;
  tip.timer = setTimeout(() => { if (tip.el === el && el.isConnected) showTip(el); }, 250);
});
document.addEventListener('pointerdown', () => { if (tip.el) { const el = tip.el; hideTip(); tip.el = el; } }, true);
window.addEventListener('blur', hideTip);

// ---------- sidebar ----------
// Collapsed by you (saved), or for now because the editor has no room beside it (L.squeezed, worked out in
// quicktrim.mjs). Opening it then keeps it open (L.wide) until the window changes size.
function sideShut() { return L.side.collapsed || !!L.squeezed; }
applySide();
function applySide() {
  const shut = sideShut();
  $('library').style.setProperty('--sidew', (shut ? 80 : L.side.w) + 'px');
  document.documentElement.style.setProperty('--sidew', (shut ? 80 : L.side.w) + 'px'); // the editor page sits beside it
  $('libside').classList.toggle('collapsed', shut);
  if (shut) { L.folderOpen = false; $('folderbox').classList.remove('open'); }
  $('sidetoggle').dataset.tip = shut ? 'Open Your Library' : 'Collapse Your Library';
  $('sidetoggle').dataset.tipPos = shut ? 'right' : '';
  if (tip.el === $('sidetoggle')) showTip($('sidetoggle'));
  if (window.qtSideChanged) window.qtSideChanged(); // the editor's clip list goes with it
}
function openSide() { L.side.collapsed = false; L.squeezed = false; L.wide = true; applySide(); saveLibPrefs(); }
function toggleSidebar() {
  if (sideShut()) { openSide(); return; }
  L.side.collapsed = true; applySide(); saveLibPrefs();
}
$('sidetoggle').onclick = toggleSidebar;

// drag the edge to resize; drag it narrow enough and it collapses
$('sidegrip').addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  e.preventDefault();
  const grip = $('sidegrip'), left = $('libside').getBoundingClientRect().left;
  grip.setPointerCapture(e.pointerId);
  document.body.classList.add('resizing');
  const move = ev => {
    const w = ev.clientX - left;
    if (w < 150) { if (!L.side.collapsed) { L.side.collapsed = true; applySide(); } return; }
    L.side.collapsed = false; L.squeezed = false; L.wide = true;
    L.side.w = Math.min(460, Math.max(220, Math.round(w)));
    applySide();
  };
  const up = () => {
    grip.removeEventListener('pointermove', move);
    document.body.classList.remove('resizing');
    saveLibPrefs();
  };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', up, { once: true });
  grip.addEventListener('pointercancel', up, { once: true });
});
$('sidegrip').addEventListener('dblclick', () => { L.side.w = 300; openSide(); });

// a game's picture: its icon from Discord's game list, else a frame from its newest clip,
// else its initials
const gameIcons = new Map(); // game name -> icon url or null
function avatar(name, path) {
  if (/^desktop$/i.test(name)) return iconAvatar('monitor', '#2e2d31');
  const a = h('div', 'gav');
  a.style.background = `hsl(${hue(name)} 45% 32%)`;
  a.textContent = name.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '?';
  const picture = url => { a.textContent = ''; a.style.background = `#222 url("${url}") center/cover`; };
  const thumb = () => {
    if (!path) return;
    const fill = r => { if (r && r.url) picture(r.url); };
    const known = L.thumbs.get(path);
    if (known) fill(known); else T.libThumb(path).then(r => { L.thumbs.set(path, r); fill(r); });
  };
  if (gameIcons.has(name)) { const u = gameIcons.get(name); if (u) picture(u); else thumb(); }
  else T.gameIcon(name).then(u => { gameIcons.set(name, u || null); if (u) picture(u); else thumb(); });
  return a;
}
function iconAvatar(icon, color, img) {
  const a = h('div', 'gav ico-av' + (img ? ' logo ' + img.replace(/^img\/|\.png$/g, '') : ''));
  a.style.background = color;
  if (img) { const i = new Image(); i.src = img; i.alt = ''; i.draggable = false; a.append(i); } else a.append(icoSpan(icon));
  return a;
}

// games among `clips`, newest first
function gamesOf(clips) {
  const m = new Map();
  for (const c of clips) {
    let g = m.get(c.game);
    if (!g) { g = { key: c.game, name: c.gameName, count: 0, latest: 0, latestPath: null }; m.set(c.game, g); }
    g.count++;
    if (c.date > g.latest) { g.latest = c.date; g.latestPath = c.path; }
  }
  return [...m.values()].sort((a, b) => b.latest - a.latest);
}

function renderSide() {
  const d = L.data;
  const top = $('sidefixed'), box = $('games'), was = rowOn();
  top.replaceChildren(); box.replaceChildren();
  const row = (name, count, av, on, click, title) => {
    const r = h('div', 'game' + (on ? ' on' : ''));
    r.dataset.row = name;
    // collapsed sidebar: the name pops up right next to the picture, straight away (like Discord)
    r.dataset.railTip = name;
    // like Spotify: picture, name, and a quieter line underneath
    const txt = h('div', 'gtext');
    const nm = h('span', 'gname', name);
    nm.title = title || name; // expanded: the full name if it's cut off
    txt.append(nm, h('span', 'gcount', `${count} clip${count === 1 ? '' : 's'}`));
    r.append(av, txt);
    r.onclick = click;
    return r;
  };
  // clicking the one you're on does nothing (All clips) or goes back to all clips (a game)
  const pick = key => () => {
    const from = D.on;
    D.on = false;
    // from the editor: back to the library, on the game clicked
    // in the editor the games filter its clip list (the same way they filter the library)
    if (window.qtIsOpen && window.qtIsOpen()) {
      if (key === L.game && key !== 'all') key = 'all';
      if (key !== L.game) { L.game = key; saveLibPrefs(); renderSide(); renderGrid(true); if (window.qtListChanged) window.qtListChanged(); }
      return;
    }
    if (key === L.game && !from) { if (key === 'all') { showLibrary(); return; } key = 'all'; }
    L.game = key; saveLibPrefs(); renderSide(); renderGrid(true); showLibrary();
  };
  // the filter above the cards (Clips, Recordings, Edited) narrows the games too
  const here = d.clips.filter(c => inFolders(c) && kindHas(c, L.kind));
  // Home: back to the big cards (from the editor), or to the top of them
  const home = h('div', 'game home');
  home.dataset.railTip = home.dataset.row = 'Home';
  const ht = h('div', 'gtext'); ht.append(h('span', 'gname', 'Home'));
  home.append(iconAvatar('home', '#1a191c'), ht);
  home.onclick = () => { if (window.qtIsOpen && window.qtIsOpen()) showLibrary(); else $('libscroll').scrollTo({ top: 0, behavior: 'smooth' }); };
  top.append(home);
  // All clips stays put above the games, which scroll on their own; a line separates them
  const all = row('All clips', here.length, iconAvatar('grid', '#1a191c'), L.game === 'all', pick('all'));
  all.classList.add('allclips');
  top.append(all, h('div', 'gdiv'));
  // games with no clips in the chosen folders aren't listed; the search box narrows them down
  const games = sortGames(gamesOf(here)).filter(g => gameMatch(g, L.gq));
  for (const g of games) {
    const r = row(g.name, g.count, avatar(g.name, g.latestPath), L.game === g.key, pick(g.key));
    r.addEventListener('contextmenu', e => gameMenu(e, g));
    box.append(r);
  }
  if (!games.length && L.gq) box.append(h('div', 'gempty', 'No games match'));
  rowsDrawn(top, was); rowsDrawn(box, was);
  $('gsorttext').textContent = L.gameSort === 'alpha' ? 'A-Z' : 'Recent';
}

// ---------- finding a game: search and sort (the sidebar and Edit's Clips picker) ----------
// sorted by name (numbers in order, case ignored), or as gamesOf gives them (newest clip first)
const sortGames = games => (L.gameSort === 'alpha' ? games.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })) : games);
// "dead" finds Deadlock, "cod" finds Call of Duty (first letters of the words), "2" finds Destiny 2
function gameMatch(g, q) {
  q = String(q || '').trim().toLowerCase();
  if (!q) return true;
  const name = g.name.toLowerCase();
  if (name.includes(q)) return true;
  const flat = name.replace(/[^a-z0-9]+/g, ''), qq = q.replace(/[^a-z0-9]+/g, '');
  if (qq && flat.includes(qq)) return true;
  const initials = name.split(/[^a-z0-9]+/).filter(Boolean).map(w => w[0]).join('');
  return !!qq && initials.startsWith(qq);
}
function gameSortMenu(btn, after) {
  const m = $('ctxmenu');
  if (!m.hidden && m.dataset.for === 'gsort') { hideMenu(); return; }
  const r = btn.getBoundingClientRect();
  openMenu(r.right, r.bottom + 6, [['recent', 'Recent'], ['alpha', 'Alphabetical']].map(([k, label]) => ({
    icon: L.gameSort === k ? 'check' : 'blank', text: label, cls: L.gameSort === k ? 'cur' : '',
    run: () => { L.gameSort = k; saveLibPrefs(); renderSide(); if (after) after(); },
  })), true, 'gsort');
  btn.classList.add('open');
}
// the sidebar: a search button that opens into a box (like Spotify's Your Library), and the sort button
function openGameSearch() {
  if (sideShut()) openSide();
  $('gsearchin').focus();
}
function closeGameSearch() {
  $('gsearchin').value = '';
  if (L.gq) { L.gq = ''; renderSide(); }
}
$('gsearchbtn').onclick = openGameSearch;
$('gsearchin').addEventListener('input', () => { L.gq = $('gsearchin').value; renderSide(); $('games').scrollTop = 0; });
$('gsearchin').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeGameSearch(); $('gsearchin').blur(); }
  else if (e.key === 'Enter') { const first = $('games').querySelector('.game'); if (first) first.click(); }
});
$('gsearchx').addEventListener('pointerdown', e => e.preventDefault()); // keeps the box focused
$('gsearchx').onclick = e => { e.preventDefault(); closeGameSearch(); $('gsearchin').focus(); };
$('gsortbtn').onclick = e => { e.stopPropagation(); gameSortMenu($('gsortbtn')); };

// Edit's Clips tab: a button showing the game the clip list is on; it opens a list of the games with
// a search box and the sort button. Picking one filters the clip list like the sidebar does.
function fillGamePick(btn) {
  if (!btn || !L.data) return;
  const here = L.data.clips.filter(c => inFolders(c) && kindHas(c, L.kind));
  const g = L.game === 'all' ? null : gamesOf(here).find(x => x.key === L.game);
  const av = g ? avatar(g.name, g.latestPath) : iconAvatar('grid', '#1a191c');
  const txt = h('div', 'gtext');
  txt.append(h('span', 'gname', g ? g.name : 'All clips'), h('span', 'gcount', `${g ? g.count : here.length} clip${(g ? g.count : here.length) === 1 ? '' : 's'}`));
  const chev = icoSpan('chev'); chev.classList.add('chev');
  btn.replaceChildren(av, txt, chev);
}
window.fillGamePick = fillGamePick;
let pickerShutAt = 0;
function closeGamePicker() {
  const p = $('gpicker');
  if (!p) return;
  popOut(p);
  p.remove();
  document.querySelectorAll('.gpick.open').forEach(b => b.classList.remove('open'));
}
// The games in a list to search and sort. From the button above Edit's clip list it filters that list.
// change: { clips, x, y } picks a game for those clips instead (Change Game...)
function openGamePicker(anchor, change) {
  if ($('gpicker')) { closeGamePicker(); return; }
  if (Date.now() - pickerShutAt < 400 || !L.data) return; // the click on its button that just closed it
  hideMenu(); hideTip();
  const here = change ? L.data.clips : L.data.clips.filter(c => inFolders(c) && kindHas(c, L.kind));
  const cur = change ? (change.clips.every(c => c.game === change.clips[0].game) ? change.clips[0].game : '') : L.game;
  const p = h('div', 'gpicker'); p.id = 'gpicker';
  const box = h('label', 'search');
  const input = h('input'); input.type = 'text'; input.placeholder = change ? 'Search or type a game' : 'Search games'; input.spellcheck = false;
  box.append(icoSpan('search'), input);
  const sort = h('button', 'ibtn gpsort'); sort.id = 'gpsort'; sort.append(icoSpan('sort'));
  sort.dataset.tip = 'Sort';
  const top = h('div', 'gp-top'); top.append(box, sort);
  const list = h('div', 'gp-list');
  p.append(top, list);
  let hi = 0;
  const choose = (key, name) => {
    closeGamePicker();
    if (change) { changeGame(change.clips, key === 'auto' ? null : { name, key }); return; }
    if (key !== L.game) { L.game = key; saveLibPrefs(); renderSide(); renderGrid(true); if (window.qtListChanged) window.qtListChanged(); }
  };
  const mark = () => list.querySelectorAll('.gp-row').forEach((r, i) => { r.classList.toggle('hi', i === hi); if (i === hi) r.scrollIntoView({ block: 'nearest' }); });
  const fill = () => {
    const q = input.value;
    const rows = [];
    const row = (key, name, count, av, label) => {
      const r = h('div', 'gp-row' + (key === cur ? ' on' : ''));
      const txt = h('div', 'gtext'); txt.append(h('span', 'gname', label || name), h('span', 'gcount', typeof count === 'string' ? count : `${count} clip${count === 1 ? '' : 's'}`));
      r.append(av, txt);
      if (key === cur) r.append(icoSpan('check'));
      r.onclick = () => choose(key, name);
      r.addEventListener('mousemove', () => { const i = rows.indexOf(r); if (i !== hi) { hi = i; mark(); } });
      rows.push(r);
    };
    if (!q.trim() && !change) row('all', 'All clips', here.length, iconAvatar('grid', '#1a191c'));
    if (!q.trim() && change && change.clips.some(c => c.picked)) row('auto', '', change.clips.length > 1 ? 'What each clip came with' : 'What the clip came with', iconAvatar('undo', '#1a191c'), 'Automatic');
    const games = sortGames(gamesOf(here));
    for (const g of games.filter(x => gameMatch(x, q))) row(g.key, g.name, g.count, avatar(g.name, g.latestPath));
    // a game that isn't in the library yet
    const typed = q.replace(/\s+/g, ' ').trim();
    if (change && typed && !games.some(g => g.name.toLowerCase() === typed.toLowerCase())) row('', typed, 'New game', iconAvatar('plus', '#1a191c'), `Use "${typed}"`);
    list.replaceChildren(...rows);
    if (!rows.length) list.append(h('div', 'gempty', 'No games match'));
    hi = Math.max(0, rows.findIndex(r => r.classList.contains('on')));
    if (q.trim()) hi = 0;
    mark();
  };
  input.addEventListener('input', fill);
  input.addEventListener('keydown', e => {
    const rows = list.querySelectorAll('.gp-row');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (rows.length) { hi = (hi + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length; mark(); } }
    else if (e.key === 'Enter') { e.preventDefault(); if (rows[hi]) rows[hi].click(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeGamePicker(); }
  });
  sort.onclick = e => { e.preventDefault(); e.stopPropagation(); gameSortMenu(sort, () => { fill(); input.focus(); }); };
  document.body.append(p);
  const r = change ? { left: change.x, bottom: Math.max(42, Math.min(change.y, innerHeight - 440)) - 6, width: 0 } : anchor.getBoundingClientRect();
  const w = Math.max(r.width, 300);
  p.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  p.style.top = (r.bottom + 6) + 'px';
  p.style.width = w + 'px';
  p.style.maxHeight = Math.max(200, Math.min(change ? 420 : Infinity, innerHeight - r.bottom - 22)) + 'px';
  if (anchor) anchor.classList.add('open');
  fill();
  input.focus();
  popIn(p);
}
window.openGamePicker = openGamePicker;
// a click outside the picker closes it, and only that (like the menus); its sort menu counts as inside
document.addEventListener('pointerdown', e => {
  const p = $('gpicker');
  if (!p || p.contains(e.target) || $('ctxmenu').contains(e.target)) return;
  const onAnchor = e.target.closest && e.target.closest('.gpick');
  closeGamePicker();
  if (onAnchor) pickerShutAt = Date.now();
  if (e.button !== 0 || onAnchor) return;
  e.stopPropagation();
  const eat = ev => { ev.stopPropagation(); ev.preventDefault(); };
  window.addEventListener('click', eat, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', eat, true), 600);
}, true);
window.addEventListener('blur', closeGamePicker);
window.addEventListener('resize', closeGamePicker);

// ---------- grid ----------
function scope() {
  return L.data.clips.filter(c => inFolders(c) && (L.game === 'all' || c.game === L.game));
}
function filtered(base) {
  const q = L.q.trim().toLowerCase();
  let list = base.filter(c => kindHas(c, L.kind));
  if (q) list = list.filter(c => (c.gameName + ' ' + c.name + ' ' + c.sub + ' ' + (c.title || '')).toLowerCase().includes(q));
  const dur = c => { const t = L.thumbs.get(c.path); return (t && t.duration) || c.duration || 0; };
  const by = {
    new: (a, b) => b.date - a.date,
    old: (a, b) => a.date - b.date,
    long: (a, b) => dur(b) - dur(a) || b.date - a.date,
    big: (a, b) => b.size - a.size,
  }[L.sort] || ((a, b) => b.date - a.date);
  return list.sort(by);
}

// ---------- NEW clips ----------
// Like Discord: clips saved since you last looked at this view are marked NEW; the mark goes away
// once you leave the view or open the clip.
const viewKey = () => JSON.stringify([L.game, chosenFolders().map(p => p.toLowerCase()).sort()]);
function leaveView() { if (L.viewKey) L.seen[L.viewKey] = Date.now(); }
function enterView() {
  const k = viewKey();
  if (k === L.viewKey) return;
  leaveView();
  L.viewKey = k;
  // a view never seen before: what's new since the app was last open
  L.newSince = L.seen[k] || L.seen.quit || Date.now();
  const keys = Object.keys(L.seen);
  if (keys.length > 200) for (const x of keys.sort((a, b) => L.seen[a] - L.seen[b]).slice(0, keys.length - 200)) delete L.seen[x];
  saveLibPrefs();
}
window.addEventListener('beforeunload', () => { L.seen.quit = Date.now(); saveLibPrefs(); });
const isNew = c => L.newSince && c.date > L.newSince && !L.opened.has(c.path);

function libTitle() {
  const d = L.data;
  const base = scope();
  const g = L.game === 'all' ? null : base[0] || d.clips.find(c => c.game === L.game);
  const chosen = chosenFolders(), live = liveFolders();
  const one = chosen.length === 1 && live.length > 1 ? live.find(f => samePathR(f.path, chosen[0])) : null;
  $('libname').textContent = g ? g.gameName : one ? `All ${srcLabel(one)} clips` : 'All clips';
  // the game's (or folder's) picture, like Discord's server icon
  const hk = g ? 'g:' + g.game : one ? 'f:' + one.path : 'all';
  if ($('libicon').dataset.k !== hk) {
    $('libicon').dataset.k = hk;
    const look = one ? SRC_LOOK[one.kind] : null;
    $('libicon').replaceChildren(g ? avatar(g.gameName, (gamesOf(base)[0] || {}).latestPath)
      : look ? iconAvatar(look.icon, look.color, look.img) : iconAvatar('grid', '#1a191c'));
  }
}

function pickKind(k) {
  if (k === L.kind && !D.on) return; // All while on All: nothing moves
  D.on = false;
  L.kind = k; saveLibPrefs(); renderSide(); renderGrid(true);
  if (window.qtListChanged) window.qtListChanged();
}
function renderGrid(resetScroll, update) {
  const d = L.data;
  if (!d) return;
  enterView();
  libTitle();
  const base = scope();
  // the filters: only ones that pick out some of what's here, not none or all of it. Clicking the one
  // that's on turns it off; the sidebar's games follow it.
  const chips = $('libkinds');
  chips.replaceChildren();
  const count = k => base.reduce((n, c) => n + (kindHas(c, k) ? 1 : 0), 0);
  if (L.kind !== 'all' && !count(L.kind)) { L.kind = 'all'; saveLibPrefs(); renderSide(); }
  const show = KINDS.filter(([k]) => k !== 'all' && (k === L.kind || (count(k) > 0 && count(k) < base.length)));
  if (show.length || draftsHere()) {
    for (const [k, label] of [KINDS[0], ...show]) {
      const on = L.kind === k && !D.on, c = h('button', 'chip' + (on ? ' on' : ''), label);
      c.onclick = () => pickKind(on ? 'all' : k);
      chips.append(c);
    }
  }
  draftsChip(chips);
  $('sorttext').textContent = (SORTS.find(x => x[0] === L.sort) || SORTS[0])[1];

  const from = update && L.list[L.anchor]; // (Shift+click still goes from the clip clicked last)
  L.list = filtered(base);
  const here = new Set(L.list.map(c => c.path));
  for (const p of [...L.sel]) if (!here.has(p)) L.sel.delete(p);
  L.anchor = from ? L.list.findIndex(c => c.path === from.path) : -1;
  queueMicrotask(showSel);
  const total = L.list.reduce((s, c) => s + c.size, 0);
  $('libcount').textContent = `${L.list.length} clip${L.list.length === 1 ? '' : 's'}  ·  ${fmtSize(total)}`;
  if (!update) stopPreview(); // (a refresh leaves the card that's playing alone, unless its clip changed)
  const box = $('libgrid');
  const keep = resetScroll ? 0 : $('libscroll').scrollTop;
  if (D.on) { V.els.clear(); paintDrafts(update); $('libscroll').scrollTop = keep; return; }
  if (D.els.size) { D.els.clear(); box.replaceChildren(); }
  // a new view (another game, a filter) makes its cards again, so the first screen waves in; a
  // refresh keeps the cards whose clip hasn't changed, so nothing blinks
  if (!update) { V.els.clear(); box.replaceChildren(); }
  else for (const [p, el] of V.els) { const c = L.list.find(x => x.path === p); if (!c || thumbStamp(el._clip) !== thumbStamp(c)) { if (preview.el === el) stopPreview(); el.remove(); V.els.delete(p); } else refreshCard(el, c); }
  if (!d.folders.length) return libEmpty('No clips yet. Add the folder your recorder saves to, or drop it here.', true);
  if (!d.folders.some(x => !x.missing)) return libEmpty(d.folders.length > 1 ? "Your clip folders can't be found. If they're on another drive, check that it's connected." : "Your clip folder can't be found. If it's on another drive, check that it's connected.", true);
  if (!d.clips.length) return libEmpty('No clips in your folders yet. If your recorder saves somewhere else, add that folder or drop it here.', true);
  if (!L.list.length) return libEmpty(L.q ? `No clips match "${L.q}".` : 'No clips here.');
  box.querySelector('.libempty')?.remove();
  V.fresh = !update; V.t0 = performance.now(); V.waved = 0;
  layoutGrid();
  $('libscroll').scrollTop = keep;
  paintGrid();
  backgroundThumbs();
}

// ---------- the home grid: virtual scrolling ----------
// Only the rows on screen (and some above and below) have cards; the rest of the grid is empty
// space worked out from the scroll position, so scrolling stays smooth however many clips there
// are, and whatever card you land on is there to click. Cards that scroll away are kept (up to
// V_KEEP) with their pictures, so scrolling back is instant. Cards only wave in when a view opens
// (V.fresh): while scrolling they're simply there, no fade.
const V = { rows: [], list: [], height: 0, cols: 1, cw: 310, ch: 232, els: new Map(), heads: new Map(), fresh: false, t0: 0, waved: 0, raf: 0 };
const V_GAP = 18, V_MIN = 310, V_BAR = 66, V_OVER = 900, V_KEEP = 360;
let vHeadH = 0;
// how many cards fit beside each other in a width, and their size
function gridCell(W) {
  const cols = Math.max(1, Math.floor((W + V_GAP) / (V_MIN + V_GAP))), cw = (W - V_GAP * (cols - 1)) / cols;
  return { cols, cw, ch: Math.round(cw * 9 / 16) + V_BAR }; // the whole video (16:9), and the glass under it
}
function layoutGrid() {
  const box = $('libgrid');
  box.classList.add('virtual');
  const W = box.clientWidth || 1000;
  if (!vHeadH) { const m = h('h4', 'month', 'May 2026'); m.style.visibility = 'hidden'; box.append(m); const cs = getComputedStyle(m); vHeadH = m.offsetHeight + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom); m.remove(); }
  V.w = W; Object.assign(V, gridCell(W));
  const byDate = (L.sort === 'new' || L.sort === 'old') && L.months;
  V.list = L.list; V.rows = [];
  let y = 0, i = 0;
  while (i < L.list.length) {
    // one month (or everything when not sorted by date)
    const month = byDate ? (isToday(L.list[i].date) ? 'Today' : fmtMonth(L.list[i].date)) : '';
    let j = i;
    while (j < L.list.length && (!byDate || (isToday(L.list[j].date) ? 'Today' : fmtMonth(L.list[j].date)) === month)) j++;
    if (byDate) { V.rows.push({ head: month, y }); y += vHeadH; }
    for (let k = i; k < j; k += V.cols) { V.rows.push({ from: k, to: Math.min(j, k + V.cols), y }); y += V.ch + V_GAP; }
    y -= V_GAP; // no gap under a month's last row (the next heading has its own space)
    i = j;
  }
  V.height = Math.max(0, y);
  box.style.height = V.height + 'px';
}
function paintGrid() {
  const box = $('libgrid'), sc = $('libscroll');
  if (!V.rows.length) return;
  silenceOnScreen();
  const top = box.getBoundingClientRect().top - sc.getBoundingClientRect().top; // the grid's top, on screen
  const y0 = -top - V_OVER, y1 = -top + sc.clientHeight + V_OVER;
  const want = new Set(), heads = new Set();
  const firstOnScreen = V.rows.find(r => r.y + (r.head ? vHeadH : V.ch) > -top);
  for (const r of V.rows) {
    const rh = r.head ? vHeadH : V.ch;
    if (r.y + rh < y0) continue;
    if (r.y > y1) break;
    if (r.head) {
      heads.add(r.head);
      let el = V.heads.get(r.head);
      if (!el) { el = h('h4', 'month vhead', r.head); V.heads.set(r.head, el); }
      el.style.top = r.y + 'px';
      if (el.parentNode !== box) box.append(el);
      continue;
    }
    for (let i = r.from; i < r.to; i++) {
      const c = V.list[i], col = (i - r.from);
      want.add(c.path);
      let el = V.els.get(c.path);
      if (!el) {
        // only the first screen of a new view waves in
        const wave = V.fresh && V.waved < 15 && firstOnScreen && r.y < -top + sc.clientHeight;
        el = card(c, wave);
        if (wave) el._waveAt = V.t0 + (V.waved++) * 45; // 45 ms apart
        V.els.set(c.path, el);
      } else if (el._clip !== c || !el.parentNode) { refreshCard(el, c); el.classList.toggle('sel', L.sel.has(c.path)); numberTick(el); } // (badges and names may have changed while it was away)
      el.style.left = col * (V.cw + V_GAP) + 'px'; el.style.top = r.y + 'px'; el.style.width = V.cw + 'px'; el.style.height = V.ch + 'px';
      if (el.parentNode !== box) box.append(el);
      if (!el._thumbing) loadThumb(el);
    }
  }
  V.fresh = false; // after the first paint, new cards are just there
  // off-screen cards leave the page; the most recent ones are kept for coming back
  for (const [p, el] of V.els) if (!want.has(p) && el.parentNode) { if (preview.el === el) stopPreview(); el.remove(); }
  for (const [k, el] of V.heads) if (!heads.has(k) && el.parentNode) el.remove();
  if (V.els.size > V_KEEP) for (const p of V.els.keys()) { if (V.els.size <= V_KEEP) break; if (!want.has(p)) V.els.delete(p); }
}
const queuePaint = () => { if (!V.raf) V.raf = requestAnimationFrame(() => { V.raf = 0; paintGrid(); }); };
$('libscroll').addEventListener('scroll', queuePaint, { passive: true });
// (watches the scroll box, not the grid: the grid's own height is set here, which would loop)
new ResizeObserver(() => requestAnimationFrame(() => { if (D.els.size) placeDrafts(); if (!V.rows.length) return; const w = $('libgrid').clientWidth; if (w && w !== V.w) { V.w = w; layoutGrid(); paintGrid(); } })).observe($('libscroll'));
$('libscroll').addEventListener('scroll', hideMenu, { passive: true });

// a round arrow that slides down over the top of a scrolled list and takes it back up
function backToTop(sc) {
  const b = h('button', 'totop');
  b.title = 'Back to top';
  b.append(icoSpan('up'));
  b.onclick = () => sc.scrollTo({ top: 0, behavior: 'smooth' });
  sc.parentElement.append(b);
  sc.addEventListener('scroll', () => { b.style.top = (sc.offsetTop + 10) + 'px'; b.classList.toggle('show', sc.scrollTop > 240); }, { passive: true });
}
backToTop($('games'));
backToTop($('libscroll'));

// A picture is kept for one version of the file (its size and time): a clip that was still being
// written when it was first seen (Encore saves a replay in a few seconds) gets a new one once it's done.
const thumbStamp = c => `${c.size}:${c.mtime || 0}`;
function knownThumb(c) { const t = L.thumbs.get(c.path); return t && t.stamp === thumbStamp(c) ? t : null; }
function keepThumb(c, r) { if (r) r.stamp = thumbStamp(c); L.thumbs.set(c.path, r); }
function loadThumb(el) {
  if (el._thumbing) return Promise.resolve();
  el._thumbing = true;
  thumbObs.unobserve(el);
  const c = el._clip, known = knownThumb(c);
  if (known) { paintCard(el, known); return Promise.resolve(); }
  return T.libThumb(c.path).then(r => { keepThumb(c, r); paintCard(el, r); });
}
const thumbObs = new IntersectionObserver(es => {
  for (const e of es) if (e.isIntersecting) loadThumb(e.target);
}, { root: $('libscroll'), rootMargin: '1600px 0px' }); // load pictures well before they scroll into view
// and keep loading the rest in the background, in order, so nothing is blank when you get there
let bgThumbs = 0;
function backgroundThumbs() {
  const run = ++bgThumbs;
  let i = 0;
  const next = () => {
    if (run !== bgThumbs) return;
    while (i < V.list.length && knownThumb(V.list[i])) i++;
    const c = V.list[i++];
    // every length is known now: Longest puts the clips whose length wasn't in their place
    if (!c) { if (L.sort === 'long' && L.data && filtered(scope()).some((x, n) => x !== L.list[n])) renderGrid(false, true); return; }
    T.libThumb(c.path).then(r => {
      keepThumb(c, r);
      const el = V.els.get(c.path); if (el && el.isConnected && !el._thumbing) loadThumb(el);
      return window.requestIdleCallback ? requestIdleCallback(next, { timeout: 300 }) : setTimeout(next, 16);
    });
  };
  setTimeout(next, 600); // after the first screen has had its turn
}

// Encore cards on screen once scrolling stops: main works out their silent tracks ahead of time, so
// the editor opens with them already folded (only what's looked at, not the whole library)
let silenceTimer = null;
function silenceOnScreen() {
  clearTimeout(silenceTimer);
  silenceTimer = setTimeout(() => {
    if ($('libgrid').classList.contains('scrolling') || $('library').classList.contains('away')) return;
    const r = $('libscroll').getBoundingClientRect();
    const paths = [...document.querySelectorAll('#libgrid .clip')].filter(el => {
      const b = el.getBoundingClientRect(), c = el._clip;
      return c && c.origin === 'encore' && !isExport(c) && c.size > 0 && b.bottom > r.top && b.top < r.bottom;
    }).map(el => el._clip.path);
    if (paths.length) T.silencePrefetch(paths);
  }, 300);
}

// the Encore card under the mouse is checked first: it's the likeliest to be opened next
const silenceFirst = c => { if (c && c.origin === 'encore' && !isExport(c) && c.size > 0) T.silenceFirst(c.path); };

// scrolling: no hover effects or previews on the cards sliding under the mouse - they made it stutter.
// The card that's playing keeps playing as long as the mouse is still on it (his report, Dec 20); it keeps
// the mouse (.pvkeep) so its own hover doesn't end, and stops once the scroll takes it from under the mouse.
let scrollIdle = null, scrollCheck = 0;
const previewUnder = () => {
  const el = preview.el;
  if (!el || !el.isConnected) return false;
  const r = el.getBoundingClientRect();
  return mouseAt.x >= r.left && mouseAt.x < r.right && mouseAt.y >= r.top && mouseAt.y < r.bottom;
};
const checkPreview = () => { scrollCheck = 0; if (preview.el && !preview.dragging && !previewUnder()) stopPreview(); };
$('libscroll').addEventListener('scroll', () => {
  const g = $('libgrid');
  if (!g.classList.contains('scrolling')) {
    g.classList.add('scrolling');
    clearTimeout(preview.timer); // a preview that hadn't started waits for the scroll to end
    if (preview.el && !preview.dragging) {
      if (previewUnder()) preview.el.classList.add('pvkeep');
      else stopPreview();
    }
  }
  if (preview.el && !scrollCheck) scrollCheck = requestAnimationFrame(checkPreview);
  clearTimeout(scrollIdle);
  scrollIdle = setTimeout(() => {
    g.classList.remove('scrolling');
    silenceOnScreen();
    previewUnderMouse(); // the card that ended up under the mouse
  }, 160);
}, { passive: true });
// a click while the cards are still ignoring the mouse (right after scrolling) still opens the card
// under it: the scrolling state ends on the press and the click goes to that card
let scrollPress = null;
$('libscroll').addEventListener('pointerdown', e => {
  const g = $('libgrid');
  scrollPress = null;
  if (!g.classList.contains('scrolling') || e.button !== 0) return;
  clearTimeout(scrollIdle);
  g.classList.remove('scrolling');
  const hit = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.closest && x.closest('#libgrid .clip'));
  scrollPress = hit ? hit.closest('#libgrid .clip') : null;
}, true);
$('libscroll').addEventListener('click', e => {
  const el = scrollPress; scrollPress = null;
  if (el && el.isConnected && !(e.target.closest && e.target.closest('.clip'))) { e.stopPropagation(); el.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, metaKey: e.metaKey })); }
}, true);
const mouseAt = { x: -1, y: -1 };
window.addEventListener('pointermove', e => { mouseAt.x = e.clientX; mouseAt.y = e.clientY; }, { passive: true });

function card(c, wave) {
  // starts as a dark placeholder; fades in once its picture is ready (paintCard)
  const el = h('div', 'clip' + (wave ? ' loading' : '') + (L.sel.has(c.path) ? ' sel' : ''));
  el._clip = c;
  el.tabIndex = 0;
  el.draggable = true;
  el.append(h('div', 'cback'), h('div', 'ph'), h('div', 'shade2'));
  const chk = h('button', 'cchk');
  chk.title = 'Select (Ctrl+click)';
  chk.append(icoSpan('check'));
  chk.onclick = e => { e.stopPropagation(); toggleSel(c, e.shiftKey); };
  el.append(chk);
  const b = h('span', 'ckind');
  el.append(b);
  // Favorites: the star, top right (always showing on a starred clip, on hover otherwise)
  const fav = h('button', 'cbtn cfav');
  fav.append(icoSpan('star'));
  fav.onclick = e => { e.stopPropagation(); setFav([el._clip], !el._clip.fav); };
  el.append(fav);
  const acts = h('div', 'cact');
  const more = h('button', 'cbtn'); more.title = 'More'; more.append(icoSpan('more'));
  more.onclick = e => { e.stopPropagation(); const r = more.getBoundingClientRect(); showMenu(r.right - 8, r.bottom + 4, el._clip, el); };
  const del = h('button', 'cbtn'); del.title = 'Delete'; del.append(icoSpan('trash'));
  del.onclick = e => { e.stopPropagation(); trashClips(L.sel.has(el._clip.path) ? selected() : [el._clip]); };
  acts.append(more, del);
  el.append(acts);
  // sound of the hover previews, for every card (bottom right of the video; the seek bar's picture takes its place)
  const snd = h('button', 'cbtn csnd');
  snd.append(icoSpan('speaker'));
  snd.onclick = e => { e.stopPropagation(); setSound(!L.sound); };
  el.append(snd);
  showSound(snd);
  // bottom: the title with Trim and Copy beside it on hover, the details, and the seek bar on the video's edge
  const bottom = h('div', 'cbottom');
  bottom.append(h('div', 'ctitle'));
  const subrow = h('div', 'csubrow');
  subrow.append(h('span', 'csub'), h('span', 'cdur'));
  bottom.append(subrow, h('div', 'cfile')); // the actual file name, on every card
  const hb = h('div', 'hbar');
  const trk = h('div', 'trk'); trk.append(h('div', 'hov'), h('div', 'fill'));
  let early = false; // pressed as the bar came up: that's a press on the card
  trk.addEventListener('pointerdown', e => { early = barJustUp(); if (early) return; e.stopPropagation(); if (e.button === 0) seekPreview(el, el._clip, e); });
  trk.addEventListener('pointermove', e => barPicture(el, el._clip, e.clientX));
  trk.onclick = e => { if (!early) e.stopPropagation(); };
  const btns = h('div', 'cbtns');
  const edit = h('button', 'hbtn'); edit.append(icoSpan('scissors')); edit.title = 'Trim';
  edit.onclick = e => { e.stopPropagation(); openClip(el._clip, el); };
  const copy = h('button', 'hbtn primary'); copy.append(icoSpan('copy'));
  copy.title = 'Copy Video';
  copy.onclick = e => { e.stopPropagation(); copyClips([el._clip]); };
  btns.append(edit, copy);
  hb.append(trk, btns);
  bottom.append(hb);
  el.append(bottom);
  refreshCard(el, c);
  numberTick(el);
  el.onclick = e => {
    if (e.ctrlKey || e.metaKey) toggleSel(el._clip);
    else if (e.shiftKey) toggleSel(el._clip, true);
    else if (L.sel.size) toggleSel(el._clip);
    else openClip(el._clip, el);
  };
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === el) openClip(el._clip, el); }); // (not Enter on one of its buttons)
  el.addEventListener('contextmenu', e => { e.preventDefault(); showMenu(e.clientX, e.clientY, el._clip, el); });
  el.addEventListener('mouseenter', () => { schedulePreview(el, el._clip); readyDrag(el._clip, 250); silenceFirst(el._clip); });
  el.addEventListener('mouseleave', () => { if (preview.menu !== el) { if (preview.el === el && !preview.dragging) stopPreview(); else if (bar.el === el && !preview.dragging) dropBar(); clearTimeout(preview.timer); } clearTimeout(dragTimer); });
  el.addEventListener('pointerdown', e => { if (e.button === 0) { cardDown = true; readyDrag(el._clip, 0); } });
  el.addEventListener('dragstart', e => (onBar ? e.preventDefault() : dragOut(e, el._clip))); // (dragging the seek bar isn't dragging the file)
  thumbObs.observe(el);
  return el;
}
// the parts of a card that follow the clip's details (title, badges, length)
function refreshCard(el, c) {
  el._clip = c;
  el.querySelector('.ctitle').textContent = clipTitle(c);
  el.querySelector('.ctitle').title = c.name;
  // an edited clip shows the size it will have when dragged, copied or exported
  const sz = (trimOf(c) ? '≈ ' : '') + fmtSize(madeSize(c));
  const sub = [L.game === 'all' ? c.gameName : '', c.sub, sz].filter(Boolean).join('  ·  ');
  el.querySelector('.csub').textContent = sub;
  el.querySelector('.cfile').textContent = c.name;
  el.classList.toggle('filetitle', !c.title && !RANDOM_ID.test(c.name)); // the title says it already
  setLength(el.querySelector('.cdur'), c);
  const b = el.querySelector('.ckind');
  b.replaceChildren();
  if (isNew(c)) b.append(h('span', 'cnew', 'NEW'));
  if (c.origin) { const t = h('span', 'csrc ' + c.origin), i = new Image(); i.src = SRC_LOOK[c.origin].img; i.alt = ''; i.draggable = false; t.append(i); b.append(t); }
  if (KIND_BADGE[c.kind] || c.origin) b.append(h('span', 'cklabel', KIND_BADGE[c.kind] || SRC_LOOK[c.origin].label));
  b.hidden = !b.childNodes.length;
  b.classList.toggle('hasnew', isNew(c));
  el.classList.toggle('fav', !!c.fav);
  const fav = el.querySelector('.cfav');
  if (fav) { setIco(fav.firstChild, c.fav ? 'starOn' : 'star'); fav.title = c.fav ? 'Remove from Favorites' : 'Add to Favorites'; }
}
// star or unstar clips: saved in the app (favorites.json, follows renames), the filter and lists follow
async function setFav(list, on) {
  if (!list.length) return;
  const r = await T.clipFav(list.map(c => c.path), on);
  if (!r.ok) return libToast(r.error, 'err');
  L.mine++;
  const done = new Set(r.paths.map(p => p.toLowerCase()));
  for (const c of (L.data && L.data.clips) || []) if (done.has(c.path.toLowerCase())) c.fav = on;
  for (const c of list) if (done.has(c.path.toLowerCase())) c.fav = on; // a clip opened from outside the library
  if (!L.data) return;
  renderSide();
  renderGrid(false, true);
  if (window.qtListChanged) window.qtListChanged(true);
}
// Change Game...: the clips go under another game in the library (the files stay where they are); null = the clip's own
async function changeGame(clips, game) {
  const list = clips.filter(c => (game ? c.game !== game.key : c.picked));
  if (!list.length) return;
  await setGames(list.map(c => [c.path, game]), done => {
    const n = done.length === 1 ? '1 clip' : `${done.length} clips`, one = L.data.clips.find(c => samePathR(c.path, done[0][0]));
    undoable(game || done.length === 1 ? `${n} moved to ${game ? (one && one.gameName) || game.name : (one && one.gameName) || 'its own game'}` : `${n} back under their own games`, () => setGames(done));
  });
}
async function setGames(list, then) {
  const r = await T.clipGame(list);
  if (!r.ok) { libToast(r.error, 'err'); return; }
  if (!r.done.length) return;
  L.mine++;
  await loadLibrary(); // (which game a name belongs to is worked out there)
  if (window.qtGamesChanged) window.qtGamesChanged();
  if (then) then(r.done);
}
const cardsFor = path => [...document.querySelectorAll('#libgrid .clip')].filter(el => samePathR(el._clip.path, path));

// ---------- dragging a card out (into Discord, a folder...) ----------
// What's dropped is the clip as you left it: trimmed, with your audio changes, under its name. That
// file is made ahead of time (hovering or pressing the card) since a drag needs it at once.
let dragTimer = null;
const needsMaking = c => !!(c.edit || c.title);
function readyDrag(c, ms) {
  if (earlyDrag) return;
  clearTimeout(dragTimer);
  if (!needsMaking(c)) return;
  dragTimer = setTimeout(() => T.dragPrepare(c.path), ms);
}
// Dragged before that file is made: a small picture of the card follows the mouse, and the real drag takes
// over the moment the file is there, wherever the mouse is by then (over another program too). Let go
// sooner and nothing is dropped. The file has to be whole first: handing over the path of one that's still
// being made gives the other program an empty file, and while Electron's startDrag runs the main process
// can't finish making it (its promises wait for the drag to end).
// Over the editor's Trim page a clip can also be dropped to join it to the open one (join.mjs), ready or not.
let earlyDrag = null, outClip = null;
const draggedClip = () => outClip; // the clip in the system's drag
function dragEarly(e, c, card) {
  const src = dragPicture(c, card), ghost = h('div', 'dragghost'), d = { on: true, dropped: false };
  if (src) { const pic = new Image(); pic.src = src; ghost.append(pic); }
  ghost.append(h('span', 'spin'));
  const follow = m => { ghost.style.transform = `translate(${m.clientX + 10}px, ${m.clientY + 10}px)`; };
  const hide = () => { d.on = false; ghost.remove(); window.qtJoin.unhover(); if (card) card.classList.remove('lifted'); };
  const move = m => { if (!(m.buttons & 1)) up(m); else { follow(m); if (d.on) ghost.classList.toggle('in', window.qtJoin.hover(m.clientX, m.clientY)); } };
  const swallow = k => { k.stopPropagation(); k.preventDefault(); };
  const end = () => {
    if (d.on) hide();
    earlyDrag = null;
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
    window.removeEventListener('keydown', key, true);
    // letting go over a card isn't a click on it
    window.addEventListener('click', swallow, true);
    setTimeout(() => { window.removeEventListener('click', swallow, true); document.body.classList.remove('dragearly'); }, 0);
  };
  const up = m => {
    if (d.on && m.type === 'pointerup' && window.qtJoin.dropIn(c, m.clientX, m.clientY)) hide();
    else if (d.on) { d.dropped = true; libToast('Let go too soon. Getting it ready...'); }
    end();
  };
  const key = k => { if (k.key === 'Escape') { swallow(k); hide(); } }; // (the button is still down: up() ends it)
  earlyDrag = d;
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  window.addEventListener('keydown', key, true);
  document.body.classList.add('dragearly');
  if (card) card.classList.add('lifted');
  follow(e);
  document.body.append(ghost);
  T.dragPrepare(c.path).then(r => {
    if (!d.on && !d.dropped) return; // Escape
    if (d.on) end();
    if (!r.ok) return libToast(r.error, 'err');
    if (d.dropped) return libToast('Ready. Drag it again.');
    startOut(c, r.out, card);
  });
}
function dragOut(e, c) {
  e.preventDefault();
  cardDown = false; // (the drag keeps the release to itself)
  if (earlyDrag) return;
  stopPreview();
  const card = e.currentTarget && e.currentTarget.classList && e.currentTarget.classList.contains('clip') ? e.currentTarget : null;
  const file = needsMaking(c) ? T.dragReady(c.path) : c.path;
  if (file) startOut(c, file, card); else dragEarly(e, c, card);
}
function startOut(c, file, card) {
  // our own window shouldn't offer "Drop to edit" for it; the card lifts away while it's dragged
  document.body.classList.add('dragout');
  if (card) card.classList.add('lifted');
  outClip = c;
  const done = () => { outClip = null; window.qtJoin.unhover(); document.body.classList.remove('dragout'); if (card) card.classList.remove('lifted'); window.removeEventListener('pointermove', done); };
  setTimeout(() => window.addEventListener('pointermove', done), 300);
  T.dragStart(c.path, file, dragPicture(c, card));
}
// The picture under the mouse while dragging a clip out: a small version of its card (frame, name
// in up to two lines, length), drawn at twice the size so it's sharp on high-DPI screens. It's as wide
// as Windows' drag picture can be, which leaves no room for the file path Electron would add beside it.
const DRAG_W = 150, DRAG_H = 112;
function dragPicture(c, card) {
  try {
    const S = 2, W = DRAG_W * S, H = DRAG_H * S, R = 10 * S;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    const round = () => { g.beginPath(); g.moveTo(R, 0); g.arcTo(W, 0, W, H, R); g.arcTo(W, H, 0, H, R); g.arcTo(0, H, 0, 0, R); g.arcTo(0, 0, W, 0, R); g.closePath(); };
    round(); g.save(); g.clip();
    g.fillStyle = '#1a191c'; g.fillRect(0, 0, W, H);
    const img = card && card.querySelector(':scope > img');
    if (img && img.naturalWidth) { // cover
      const k = Math.max(W / img.naturalWidth, H / img.naturalHeight), iw = img.naturalWidth * k, ih = img.naturalHeight * k;
      g.drawImage(img, (W - iw) / 2, (H - ih) / 2, iw, ih);
    }
    const grad = g.createLinearGradient(0, H * 0.35, 0, H);
    grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,.85)');
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    // name: one line if it fits, else two balanced lines (split after a comma when there is one);
    // only a very long name gets "..."
    const pad = 9 * S, maxW = W - pad * 2;
    const fit = (txt, w) => { if (g.measureText(txt).width <= w) return txt; while (txt.length > 1 && g.measureText(txt + '...').width > w) txt = txt.slice(0, -1); const sp = txt.lastIndexOf(' '); if (sp > txt.length - 12 && sp > 0) txt = txt.slice(0, sp); return txt.replace(/[\s,.:;·-]+$/, '') + '...'; };
    g.font = `600 ${12 * S}px Inter, "Segoe UI", sans-serif`;
    const name = clipTitle(c);
    let lines = [name];
    if (g.measureText(name).width > maxW) {
      const words = name.split(/\s+/);
      let best = null;
      for (let i = 1; i < words.length; i++) { // the split that keeps both lines inside and closest in length
        const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
        const wa = g.measureText(a).width, wb = g.measureText(b).width;
        let score = Math.abs(wa - wb) + (/,$/.test(a) ? -100 * S : 0) + (wa > maxW ? 1e6 : 0) + (wb > maxW ? 1e5 : 0);
        if (!best || score < best.score) best = { a, b, score };
      }
      lines = best ? [fit(best.a, maxW), fit(best.b, maxW)] : [fit(name, maxW)];
    }
    const lh = 15 * S, metaY = H - pad;
    // under the name: the length (or trimmed length), and the game when there's room
    const t = trimOf(c), len = (t ? '✂ ' : '') + fmtLen(t ? t.len : c.duration || 0);
    g.font = `500 ${10.5 * S}px Inter, "Segoe UI", sans-serif`; g.fillStyle = 'rgba(255,255,255,.75)';
    const withGame = c.gameName ? len + '  ·  ' + c.gameName : len;
    g.fillText(g.measureText(withGame).width <= maxW ? withGame : c.gameName ? fit(withGame, maxW) : len, pad, metaY);
    g.font = `600 ${12 * S}px Inter, "Segoe UI", sans-serif`; g.fillStyle = '#fff';
    lines.forEach((ln, i) => g.fillText(ln, pad, metaY - 14 * S - (lines.length - 1 - i) * lh));
    g.restore();
    round(); g.lineWidth = S; g.strokeStyle = 'rgba(255,255,255,.14)'; g.stroke();
    return cv.toDataURL('image/png');
  } catch (err) { return null; }
}

// ---------- saved trims on cards ----------
// the part of the clip that's kept (whole clip when it hasn't been trimmed)
// a clip's trim and speed (Trim's Speed row); len = how long the file it makes plays
// the trim and how long the file it makes plays (the trim's speed and Edit's speed parts: TimeMap)
const trimOf = c => {
  const e = c.edit, d = c.duration || (e && e.dur) || 0, s = e && [0.25, 0.5, 1.5, 2, 4].includes(+e.speed) ? +e.speed : 1;
  const sp = e && e.fx && Array.isArray(e.fx.layers) ? e.fx.layers.filter(l => l && TimeMap.TYPES.includes(l.type) && l.end > l.start) : [];
  if (!e || !d || (e.in <= 0.01 && e.out >= d - 0.01 && s === 1 && !sp.length)) return null;
  const a = Math.max(0, e.in || 0), b = Math.min(d, e.out || d);
  const m = TimeMap.build(sp, s, d);
  return { a, b, s, len: m.toOut(b) - m.toOut(a), parts: sp.length, gaps: m.gaps };
};
const showLength = (el, c) => setLength(el.querySelector('.cdur'), c);
function setLength(d, c) {
  if (!d) return;
  const t = trimOf(c);
  d.replaceChildren();
  if (t) { d.append(icoSpan('scissors'), document.createTextNode(fmtLen(t.len))); d.title = `Trimmed from ${fmtLen(c.duration)}`; }
  else { d.textContent = c.duration ? fmtLen(c.duration) : ''; d.removeAttribute('title'); }
}
// the editor changed a clip (trim, name): update its cards and the library's copy of it
function updateCardEdit(c) {
  L.mine++;
  const lib = L.data && L.data.clips.find(x => samePathR(x.path, c.path));
  if (lib && lib !== c) { lib.edit = c.edit; lib.title = c.title; if (c.duration) lib.duration = c.duration; }
  for (const el of cardsFor(c.path)) refreshCard(el, lib || c);
}

// ---------- selecting ----------
const selected = () => L.list.filter(c => L.sel.has(c.path));
// Join: the selected clips in the order they were ticked (their ticks show it), at most JOIN_MAX
const JOIN_MAX = 50;
const inOrder = () => { const m = new Map(selected().map(c => [c.path, c])); return [...L.sel].map(p => m.get(p)).filter(Boolean); };
function joinClips(list) { if (list.length < 2 || list.length > JOIN_MAX) return; clearSel(); window.startJoin(list); }
function numberTick(el) {
  const n = L.selN && L.selN.get(el._clip.path), b = el.querySelector('.cchk');
  if (n) b.dataset.n = n; else delete b.dataset.n;
}
function toggleSel(c, range) {
  const i = L.list.indexOf(c);
  if (range && L.anchor >= 0 && i >= 0) {
    const [a, b] = L.anchor < i ? [L.anchor, i] : [i, L.anchor];
    for (let k = a; k <= b; k++) L.sel.add(L.list[k].path);
  } else {
    if (L.sel.has(c.path)) L.sel.delete(c.path); else L.sel.add(c.path);
    L.anchor = i;
  }
  showSel();
}
function selectAll() {
  if (D.on) return; // (drafts aren't clips)
  for (const c of L.list) L.sel.add(c.path); showSel(); }
function clearSel() { L.sel.clear(); L.anchor = -1; showSel(); }
function showSel() {
  const list = selected();
  L.selN = list.length > 1 && list.length <= JOIN_MAX ? new Map(inOrder().map((c, i) => [c.path, i + 1])) : null;
  for (const el of document.querySelectorAll('#libgrid .clip:not(.draft)')) { el.classList.toggle('sel', L.sel.has(el._clip.path)); numberTick(el); }
  $('libgrid').classList.toggle('selecting', list.length > 0);
  $('selbar').hidden = !list.length;
  $('libtools').hidden = !!list.length;
  $('seljoin').hidden = list.length < 2;
  $('seljoin').disabled = list.length > JOIN_MAX;
  $('seljoin').title = list.length > JOIN_MAX ? `Up to ${JOIN_MAX} clips` : 'Make one video of these clips, in this order';
  const big = list.some(c => madeSize(c) > discordBytes()), fav = list.length > 0 && list.every(c => c.fav);
  $('selfit').hidden = !big;
  $('selfit').lastChild.data = list.length > 1 ? 'Make Them Fit' : 'Make It Fit';
  $('selfit').title = `Copy under ${discordSize()} (Discord)`;
  $('selfav').title = fav ? 'Remove from Favorites' : 'Add to Favorites';
  $('selfav').setAttribute('aria-label', $('selfav').title);
  $('selfav').classList.toggle('on', fav);
  setIco($('selfav').firstChild, fav ? 'starOn' : 'star');
  if (list.length) $('seltext').textContent = `${list.length} selected  ·  ${fmtSize(list.reduce((s, c) => s + c.size, 0))}`;
}
$('selall').onclick = selectAll;
$('selcopy').onclick = () => copyClips(selected());
$('selfit').onclick = () => fitClips(selected());
$('selfav').onclick = () => { const list = selected(); setFav(list, !list.every(c => c.fav)); };
$('seljoin').onclick = () => joinClips(inOrder());
$('seldel').onclick = () => trashClips(selected());
$('selclear').onclick = clearSel;

// What the cards started and closing the app would stop: a copy being made, clips being made to fit, an export from
// before a crash. Asked about like an export in the editor (mayStop in quicktrim.mjs).
let copying = 0;
const making = () => (window.exportLeft || exportsRunning() ? 'export' : fitting || copying || copyingAudio || D.job ? 'copy' : null);
let askingMaking = false; // one question at a time (the window's X pressed twice)
async function mayStopMaking() {
  for (const t = Date.now(); making() && Date.now() - t < 400;) await new Promise(r => setTimeout(r, 30)); // (a quick one gets a moment to finish)
  const what = making();
  if (!what) return true;
  if (askingMaking) return false;
  askingMaking = true;
  const n = exportsRunning(), one = X.list[0];
  const v = await choiceBox({
    title: what === 'export' ? (n > 1 ? 'Stop the exports?' : 'Stop the export?') : 'Stop copying?', focus: 0,
    body: n > 1 ? `${n} exports aren't done yet. Closing now stops them.` : n ? `${one ? baseName(one.name) : 'A clip'} is still being exported. Closing now stops it.`
      : what === 'export' ? 'The export from before the restart is still running. Closing now stops it.' : "What you're copying isn't ready yet. Closing now stops it.",
    buttons: [{ text: what === 'export' ? 'Keep Exporting' : 'Keep Copying', value: null }, { text: 'Stop and Close', value: 'stop', cls: 'danger' }],
  });
  askingMaking = false;
  if (!v) return false;
  if (n) T.exportsStop();
  if (fitting) T.fitCancel();
  if (window.exportLeft || copyingAudio || D.job) { T.audioCancel(); T.cancel(); }
  for (const t = Date.now(); (exportsRunning() || fitting || window.exportLeft || copyingAudio || D.job) && Date.now() - t < 5000;) await new Promise(r => setTimeout(r, 30));
  return true; // (Copy Video's ffmpeg stops with the app)
}

// Copy Video from cards: trims, audio changes and names are applied (made ahead when possible)
async function copyClips(list) {
  if (!list.length) return;
  const edited = list.filter(c => c.edit).length;
  const slow = setTimeout(() => libToast(edited > 1 ? `Making ${edited} trimmed clips...` : 'Making the trimmed clip...'), 300);
  copying++;
  const r = await T.copyClips(list.map(c => c.path));
  copying--;
  clearTimeout(slow);
  if (!r.ok) return libToast(r.error, 'err');
  const big = r.files.filter(f => f.size > discordBytes()).length;
  const what = list.length === 1 ? 'Copied' : `Copied ${list.length} clips`;
  const one = big === 1 && list.length === 1;
  libToast(big ? `${what}. ${one ? `It's ${fmtSize(r.files[0].size)}: ` : `${big === 1 ? 'One of them is' : `${big} of them are`} over ${discordSize()}: `}${discordTier()[2].replace(/\bit\b/, one || big === 1 ? 'it' : 'them')}.` : `${what}. Paste into Discord with Ctrl+V.`, null,
    big ? { text: list.length === 1 ? 'Make It Fit' : 'Make Them Fit', run: () => fitClips(list), ms: 10000 } : null);
}
// Make It Fit / Copy under 20 MB: every clip under Discord's limit, made smaller only where it has to be. The
// message shows how far along it is; whatever was copied before stays on the clipboard until they're all ready.
let fitting = null;
async function fitClips(list) {
  if (!list.length) return;
  const many = list.length > 1, job = fitting = { btn: null, text: '' }, t = $('libtoast');
  job.show = p => {
    job.text = `${p.of > 1 ? `Making them fit: ${p.at} of ${p.of}` : 'Making it fit'}... ${Math.round(p.p * 100)}% `;
    if (job.btn && t.contains(job.btn)) t.firstChild.data = job.text;
    else if (!t.classList.contains('show') || !job.btn) { libToast(job.text, null, { text: 'Cancel', run: () => T.fitCancel(), ms: 3600e3 }); job.btn = t.querySelector('.toastbtn'); }
  };
  const r = await T.fitClips(list.map(c => c.path), discordBytes());
  if (fitting !== job) return; // another one took over
  fitting = null;
  if (r.cancelled) return;
  if (!r.ok) return libToast(r.error, 'err');
  const n = r.files.length, long = r.left.filter(x => x.long), bad = r.left.filter(x => !x.long);
  const name = x => clipTitle(list.find(c => samePathR(c.path, x.path)));
  if (!n) return libToast(bad.length ? bad[0].error : many ? `They're too long to fit in ${discordSize()}. Trim them shorter first.` : long[0].error, 'err');
  const soft = r.files.filter(f => f.height && f.height <= 480).length;
  const say = [
    many ? `${r.waiting ? 'Ready:' : 'Copied'} ${n} clip${n > 1 ? 's' : ''} under ${discordSize()}.` : `${r.waiting ? 'Ready' : 'Copied'}. It's ${fmtSize(r.files[0].size)}.`,
    soft && (n === 1 ? "It's long for that size, so it will look soft." : soft === 1 ? "One of them is long for that size, so it will look soft." : `${soft} of them are long for that size, so they will look soft.`),
    long.length && (long.length === 1 ? `${name(long[0])} is too long to fit and was left out.` : `${long.length} are too long to fit and were left out.`),
    bad.length && (bad.length === 1 ? `${name(bad[0])} couldn't be made.` : `${bad.length} couldn't be made.`),
    n > 10 && 'Discord takes 10 files at a time.',
    !r.waiting && 'Paste into Discord with Ctrl+V.',
  ].filter(Boolean);
  libToast(say.join(' '), null, r.waiting ? { text: 'Copy', run: async () => { const c = await T.copyMade(r.files.map(f => f.out)); libToast(c.ok ? 'Copied. Paste into Discord with Ctrl+V.' : c.error, c.ok ? '' : 'err'); }, ms: 60e3 } : { ms: say.length > 2 ? 9000 : 5000 });
}
T.onFitProgress(p => { if (fitting) fitting.show(p); });
// how big a clip comes out as it's saved, about
const madeSize = c => { const tr = trimOf(c); return tr ? estSize(c.size, tr.len, c.duration || (c.edit && c.edit.dur)) : c.size; };

// Copy Audio from a card: the sound of its saved trim (rows' volumes, added sounds, speed), as the editor's Copy Audio makes it
let copyingAudio = false;
async function copyAudio(c) {
  if (copyingAudio) return;
  copyingAudio = true;
  const slow = setTimeout(() => libToast('Making the audio...'), 300);
  try {
    const r = await T.copyAudio(c.path);
    clearTimeout(slow);
    if (!r.ok) return libToast(r.error, 'err');
    if (r.cancelled) return;
    libToast('Audio copied. Paste into Discord with Ctrl+V.');
  } finally { clearTimeout(slow); copyingAudio = false; }
}

// cards fade in one after another in reading order (a wave), however the pictures happen to load
const showCard = el => {
  const wait = Math.max(0, (el._waveAt || 0) - performance.now());
  setTimeout(() => requestAnimationFrame(() => el.classList.remove('loading')), wait);
};
function paintCard(el, r) {
  if (r && r.url) {
    const img = h('img');
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    img.onerror = () => { img.remove(); el.classList.add('noimg'); showCard(el); };
    img.src = r.url;
    el.querySelector('.cback').style.backgroundImage = `url("${r.url}")`; // blurred, behind the glass and beside odd shapes
    // only shown once the picture is decoded, so it never pops in half-drawn
    (img.decode ? img.decode() : Promise.resolve()).then(() => { el.prepend(img); showCard(el); }, () => { el.prepend(img); showCard(el); });
  } else if (r && r.error && !r.triedPlayer) {
    // ffmpeg couldn't read it; the built-in player often can, so take the frame from there
    r.triedPlayer = true;
    playerThumb(el._clip).then(x => {
      if (x && x.url) { keepThumb(el._clip, x); paintCard(el, x); } else paintCard(el, r);
    });
  } else {
    el.classList.add('noimg');
    el.querySelector('.ph').textContent = r && r.error ? "Can't preview this file" : '';
    showCard(el);
  }
  const c = el._clip;
  if (r && r.duration && !c.duration) { c.duration = r.duration; showLength(el, c); }
}

// one at a time: load the clip in a hidden player, grab a frame about a third in, save it
let playerQueue = Promise.resolve();
function playerThumb(c) {
  if (!c.size) return Promise.resolve(null); // an empty file (a recorder claiming the name): nothing to load
  const job = playerQueue.then(() => new Promise(resolve => {
    const vid = document.createElement('video');
    vid.muted = true; vid.preload = 'auto';
    let done = false;
    const finish = x => { if (done) return; done = true; clearTimeout(timer); vid.removeAttribute('src'); vid.load(); resolve(x); };
    const timer = setTimeout(() => finish(null), 8000);
    vid.addEventListener('error', () => finish(null));
    vid.addEventListener('loadedmetadata', () => { vid.currentTime = isFinite(vid.duration) && vid.duration > 1 ? vid.duration * 0.3 : 0; });
    vid.addEventListener('seeked', async () => {
      try {
        const w = 480, ht = Math.round(w * (vid.videoHeight || 270) / (vid.videoWidth || 480));
        const cv = document.createElement('canvas'); cv.width = w; cv.height = ht;
        cv.getContext('2d').drawImage(vid, 0, 0, w, ht);
        finish(await T.libSaveThumb(c.path, cv.toDataURL('image/jpeg', 0.8), vid.duration));
      } catch (e) { finish(null); }
    }, { once: true });
    vid.src = c.url;
  }));
  playerQueue = job.catch(() => null);
  return job;
}

function openClip(c, el) {
  if (isNew(c)) { L.opened.add(c.path); for (const x of cardsFor(c.path)) refreshCard(x, c); }
  openQuickTrim(c, el);
}

// ---------- hover preview ----------
// menu: the card whose menu is open. It keeps playing until the menu closes (also with the mouse on
// the menu), and no other card starts meanwhile (his report, Dec 20).
const preview = { el: null, video: null, timer: null, menu: null };
// how long the mouse rests on a card before it plays: crossing cards on the way somewhere starts nothing
const HOVER_MS = 350;
function schedulePreview(el, c) {
  clearTimeout(preview.timer);
  if (earlyDrag || L.hoverPlay === false || $('libgrid').classList.contains('scrolling')) return; // off: Settings > Hover previews
  if (!$('ctxmenu').hidden && preview.menu !== el) return;
  if (preview.el === el) return; // back on the card whose menu is open: it plays on, not from the start
  preview.timer = setTimeout(() => startPreview(el, c), HOVER_MS);
}
// the card under the mouse gets its preview without the mouse having to leave and come back
// (after scrolling, and once a menu is dismissed)
function previewUnderMouse() {
  const el = document.elementFromPoint(mouseAt.x, mouseAt.y);
  const cardEl = el && el.closest && el.closest('#libgrid .clip');
  if (cardEl && cardEl !== preview.el) schedulePreview(cardEl, cardEl._clip);
}
function startPreview(el, c) {
  stopPreview();
  if (!el.isConnected || $('library').classList.contains('away')) return;
  if (!c.size) return; // an empty file (a recorder claiming the name) has nothing to play
  const vid = h('video');
  vid.muted = !L.sound; vid.volume = 0; vid.playsInline = true; vid.loop = true; vid.preload = 'auto';
  // Big clips are read from the drive as they play; the first time, the first frame shows up
  // well before the rest is buffered, so the picture would stall and jump. Wait until the
  // browser says it can keep playing, and only show the video once it has really drawn a few
  // frames in a row - until then the thumbnail stays up.
  vid.addEventListener('loadedmetadata', () => {
    if (preview.dragging) return; // the seek bar is being held; it decides where to start
    vid.currentTime = trimOf(c) ? trimOf(c).a : 0; // every hover starts from the beginning (of the trim)
    vid.playbackRate = trimOf(c) ? trimOf(c).s : 1; // and plays at the clip's speed
  }, { once: true });
  vid.addEventListener('play', () => riseSound(vid), { once: true }); // (also when the seek bar starts it)
  const shown = () => { vid.classList.add('on'); barUp(el, vid); };
  let started = false;
  const go = () => {
    if (started || preview.video !== vid || preview.dragging) return;
    started = true;
    vid.play().catch(() => { /* ignore */ });
    if (vid.requestVideoFrameCallback) {
      let frames = 0;
      const seen = () => { if (preview.video !== vid) return; if (++frames >= 3) shown(); else vid.requestVideoFrameCallback(seen); };
      vid.requestVideoFrameCallback(seen);
    } else vid.addEventListener('playing', () => setTimeout(shown, 120), { once: true });
  };
  vid.addEventListener('canplaythrough', go);
  // some files never report "can play through" (long recordings on a slow drive); don't wait forever
  vid.addEventListener('canplay', () => setTimeout(go, 700));
  vid.src = c.url;
  el.insertBefore(vid, el.querySelector('.shade2'));
  preview.el = el; preview.video = vid;
  const fill = el.querySelector('.fill');
  const tick = () => {
    if (preview.video !== vid) { fill.style.width = '0'; return; }
    const t = trimOf(c);
    if (t && !preview.dragging && !vid.seeking && (vid.currentTime >= t.b || vid.currentTime < t.a - 0.3)) vid.currentTime = t.a; // loop the kept part
    // (what's cut out isn't played; one that reaches the end starts it over)
    const gap = t && !preview.dragging && !vid.seeking && t.gaps.find(g => vid.currentTime >= g.c0 && vid.currentTime < g.c1 - 0.05);
    if (gap) vid.currentTime = gap.c1 < t.b - 0.05 || gap.c0 <= t.a ? gap.c1 : t.a;
    const a = t ? t.a : 0, b = t ? t.b : vid.duration;
    if (vid.duration && !preview.dragging) fill.style.width = Math.min(100, Math.max(0, (vid.currentTime - a) / (b - a) * 100)) + '%';
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
// Sound for the previews: off at every start. The speaker on a card or beside Home's volume slider turns it on
// for every card until the app closes. How loud is the slider's own setting, apart from the editor's volume.
const cardGain = () => L.cardVol * L.cardVol;
// the sound comes up over a moment, so a loud clip never starts at full strength
function riseSound(vid) {
  const t0 = performance.now();
  clearInterval(vid._rise);
  const step = () => {
    const k = Math.min(1, (performance.now() - t0) / 400);
    vid.volume = cardGain() * k;
    if (k === 1 || preview.video !== vid) { clearInterval(vid._rise); vid._rise = 0; }
  };
  vid._rise = setInterval(step, 25);
  step();
}
function showCardVol() {
  setIco($('cardmute').firstElementChild, L.sound ? 'speaker' : 'speakerOff');
  $('cardmute').title = L.sound ? 'Mute previews' : 'Unmute previews';
  $('cardmute').setAttribute('aria-pressed', String(L.sound));
  setRange($('cardvol'), Math.round(L.cardVol * 100));
  $('cardsound').classList.toggle('off', !L.sound);
}
// all the way down mutes, anything above unmutes; the level kept is the last one that could be heard
function setCardVol(v) {
  if (v > 0) L.cardVol = v;
  if (L.sound !== v > 0) setSound(v > 0);
  else { saveLibPrefs(); showCardVol(); }
  if (v <= 0) setRange($('cardvol'), 0);
  if (preview.video && !preview.video._rise) preview.video.volume = cardGain();
}
$('cardmute').onclick = () => setSound(!L.sound);
$('cardvol').oninput = () => setCardVol(Number($('cardvol').value) / 100);
$('cardvol').addEventListener('pointerup', () => $('cardvol').blur()); // or Delete and Ctrl+C would stay with the slider
$('cardsound').addEventListener('wheel', e => {
  e.preventDefault();
  setCardVol(Math.min(1, Math.max(0, Math.round(Number($('cardvol').value) - Math.sign(e.deltaY) * 5) / 100)));
}, { passive: false });
function showSound(b) {
  setIco(b.firstChild, L.sound ? 'speaker' : 'speakerOff');
  b.title = L.sound ? 'Mute' : 'Unmute';
  b.setAttribute('aria-pressed', String(!!L.sound));
}
function setSound(on) {
  L.sound = on;
  saveLibPrefs();
  showCardVol();
  for (const el of V.els.values()) showSound(el.querySelector('.csnd'));
  if (preview.video) { preview.video.muted = !on; if (on) riseSound(preview.video); }
}
showCardVol();
// switching to a game or another window: the card left playing goes quiet
window.addEventListener('blur', () => { if (preview.video) preview.video.muted = true; });
window.addEventListener('focus', () => { if (preview.video) preview.video.muted = !L.sound; });

// The seek bar works like YouTube's (measured there, Dec 20): a thin line on the video's bottom edge that
// comes up into the video when the mouse is near it, with a small picture and the time of the moment under
// the mouse. While it's held that picture fills the video, and the clip jumps once, when it's let go.
let onBar = false; // the mouse went down on a seek bar
let cardDown = false; // the mouse is down on a card
let barAt = 0; // when the bar of the playing card began to take the mouse
window.addEventListener('pointerup', () => { onBar = false; cardDown = false; }, true);
window.addEventListener('pointercancel', () => { onBar = false; cardDown = false; }, true);
window.addEventListener('pointermove', e => { if (!(e.buttons & 1)) cardDown = false; }, { capture: true, passive: true }); // (let go in another program after dragging a clip there: nothing says so here)
// The bar only comes up, and takes the mouse, once the card's video shows (.canseek): until then that part of
// the card drags or opens the clip like the rest. Not in the middle of a press either.
function barUp(el, vid) {
  if (preview.video !== vid || L.hoverPlay === false || el.classList.contains('canseek')) return; // (hover previews off: the bar is always there)
  if (cardDown) { setTimeout(barUp, 50, el, vid); return; }
  el.classList.add('canseek');
  barAt = performance.now();
  const trk = el.querySelector('.trk');
  if (document.elementFromPoint(mouseAt.x, mouseAt.y) === trk) barPicture(el, el._clip, mouseAt.x); // the mouse was waiting there
}
// a press this soon after was meant for the card: nobody reacts that fast
const barJustUp = () => performance.now() - barAt < 300;
const PV_W = 132, BAR_IN = 12; // the picture's width, and how far the raised bar is from the sides (style.css)
const bar = { el: null, box: null, video: null, want: null, busy: false };
function barPicture(el, c, x) {
  if (!c.size || $('libgrid').classList.contains('selecting')) return;
  if (bar.el !== el) {
    dropBar();
    const box = h('div', 'pv'), vid = h('video'), time = h('span');
    vid.muted = true; vid.playsInline = true; vid.preload = 'auto';
    const next = () => { if (bar.video !== vid || bar.busy || bar.want === null || !vid.duration) return; bar.busy = true; vid.currentTime = bar.want; bar.want = null; };
    vid.addEventListener('loadedmetadata', next);
    vid.addEventListener('seeked', () => { bar.busy = false; vid.classList.add('on'); next(); });
    vid.src = c.url;
    box.append(vid, time);
    el.querySelector('.hbar').append(box);
    Object.assign(bar, { el, box, video: vid, want: null, busy: false, next });
  }
  const trk = el.querySelector('.trk'), r = trk.getBoundingClientRect(), w = el.clientWidth, left = el.getBoundingClientRect().left;
  const f = Math.min(1, Math.max(0, (x - r.left) / r.width)), t = trimOf(c), dur = c.duration || bar.video.duration || 0;
  bar.want = t ? t.a + f * (t.b - t.a) : f * dur;
  bar.next();
  bar.box.lastChild.textContent = fmtLen(f * (t ? t.len : dur));
  bar.box.style.left = Math.max(PV_W / 2 + BAR_IN, Math.min(w - PV_W / 2 - BAR_IN, x - left)) + 'px';
  const done = (parseFloat(el.querySelector('.fill').style.width) || 0) / 100, hov = el.querySelector('.hov');
  hov.style.left = done * 100 + '%';
  hov.style.width = Math.max(0, f - done) * 100 + '%';
}
function dropBar() {
  if (bar.video) { bar.video.removeAttribute('src'); bar.video.load(); bar.box.remove(); }
  bar.el = bar.box = bar.video = null;
}
function seekPreview(el, c, e) {
  onBar = true;
  const trk = el.querySelector('.trk'), fill = el.querySelector('.fill');
  if (preview.el !== el) startPreview(el, c);
  const vid = preview.video;
  if (!vid) return;
  let f = 0;
  const at = ev => {
    const r = trk.getBoundingClientRect();
    f = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
    fill.style.width = (f * 100) + '%';
  };
  preview.dragging = true;
  barPicture(el, c, e.clientX);
  el.classList.add('scrubbing');
  vid.pause();
  at(e);
  trk.setPointerCapture(e.pointerId);
  const move = ev => at(ev);
  const done = () => {
    trk.removeEventListener('pointermove', move);
    preview.dragging = false;
    el.classList.remove('scrubbing');
    if (preview.video !== vid) return;
    const go = () => { const t = trimOf(c); vid.currentTime = t ? t.a + f * (t.b - t.a) : f * vid.duration; vid.play().catch(() => { /* ignore */ }); vid.classList.add('on'); };
    if (vid.duration) go(); else vid.addEventListener('loadedmetadata', go, { once: true });
    if (!el.matches(':hover')) stopPreview(); // let go outside the card
  };
  trk.addEventListener('pointermove', move);
  trk.addEventListener('pointerup', done, { once: true });
  trk.addEventListener('pointercancel', done, { once: true });
}
function stopPreview() {
  clearTimeout(preview.timer);
  dropBar();
  if (preview.el) preview.el.classList.remove('pvkeep', 'canseek');
  const vid = preview.video;
  if (vid) { vid.pause(); vid.removeAttribute('src'); vid.load(); vid.remove(); }
  preview.el = preview.video = null;
  preview.dragging = false;
}

// ---------- right-click menu ----------
// items: { icon, text, hint, run, cls, disabled } or { ..., sub: [items] } (opens to the side on hover) or '-'
function fillMenu(m, items) {
  m.replaceChildren();
  const checks = items.some(it => it && it.check !== undefined);
  for (const it of items) {
    if (it === '-') { m.append(h('div', 'msep')); continue; }
    const b = h('button', it.cls || ''); b.setAttribute('role', 'menuitem');
    if (checks) { const c = icoSpan(it.check ? 'check' : 'blank'); c.classList.add('mcheck'); b.append(c); }
    if (it.icon) b.append(icoSpan(it.icon));
    b.append(h('span', '', it.text));
    if (it.hint) b.append(h('span', 'mhint', it.hint));
    if (it.sub) { const c = icoSpan('back'); c.classList.add('flip', 'msub'); b.append(c); b.classList.add('hassub'); }
    if (it.disabled) b.disabled = true;
    if (it.sub) {
      const show = () => { for (const x of m.querySelectorAll('.hassub')) x.classList.toggle('subopen', x === b); openSub(b, it.sub); };
      b.addEventListener('mouseenter', show);
      b.onclick = show;
    } else {
      if (m.id === 'ctxmenu') b.addEventListener('mouseenter', () => { closeSub(); for (const x of m.querySelectorAll('.hassub')) x.classList.remove('subopen'); });
      b.onclick = () => { hideMenu(); stopPreview(); it.run(); }; // stopped first: renaming or deleting needs the file let go
    }
    m.append(b);
  }
}
// Every menu and popup fades in and out, very briefly, as in Windows (his rule, Dec 15: "like
// milliseconds"). Showing one calls popIn; closing one calls popOut just before it's hidden or
// removed. popOut leaves a copy that fades where the popup was and then goes, so the popup itself
// still closes at once and every check of whether it's open stays as it was. The copy keeps the
// id only when its look depends on it (#ctxmenu, #ctxsub); the real one comes first in the page,
// so lookups by id still find it. Windows' "Animation effects" off (reduced motion) skips both.
const POP_IN = 60, POP_OUT = 50;
const popCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function popIn(el) {
  if (!el || !el.animate || popCalm()) return;
  el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: POP_IN, easing: 'ease-out' });
}
function popOut(el, keepId) {
  if (!el || el.hidden || !el.isConnected || !el.animate || popCalm() || !el.getClientRects().length) return;
  const g = el.cloneNode(true);
  if (!keepId) g.removeAttribute('id');
  g.classList.add('popghost');
  g.setAttribute('aria-hidden', 'true');
  el.after(g);
  const done = () => g.remove();
  g.animate([{ opacity: getComputedStyle(el).opacity }, { opacity: 0 }], { duration: POP_OUT, easing: 'ease-in', fill: 'forwards' }).finished.then(done, done);
  setTimeout(done, POP_OUT + 100); // also when the page is too busy to run the animation
}
// cardEl: the card the menu is for, which plays on
function openMenu(x, y, items, alignRight, forName, cardEl) {
  if (!cardEl || preview.el !== cardEl) stopPreview();
  preview.menu = cardEl || null;
  const m = $('ctxmenu');
  if (!inMenu(document.activeElement)) MK.from = document.activeElement;
  closeSub();
  m.dataset.for = forName || ''; // set before measuring: some menus are narrower (CSS by data-for)
  fillMenu(m, items);
  m.hidden = false;
  const r = m.getBoundingClientRect();
  if (alignRight) x -= r.width;
  m.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
  popIn(m);
  m.classList.toggle('keys', MK.used);
  if (MK.used) menuItems(m)[0]?.focus(); // opened with the keyboard: it's on the first item right away
  if (cardEl && preview.el !== cardEl) schedulePreview(cardEl, cardEl._clip); // right-clicked before it started
}
function openSub(btn, items) {
  let sm = $('ctxsub');
  if (!sm) { sm = h('div'); sm.id = 'ctxsub'; sm.hidden = true; document.body.append(sm); }
  const was = !sm.hidden && sm.dataset.from === btn.textContent;
  if (!was) popOut(sm, true);
  sm.dataset.from = btn.textContent;
  fillMenu(sm, items);
  sm.hidden = false;
  const r = btn.getBoundingClientRect(), mr = btn.parentElement.getBoundingClientRect(), w = sm.offsetWidth, ht = sm.offsetHeight;
  const x = mr.right - 2 + w > innerWidth - 8 ? mr.left - w + 2 : mr.right - 2; // right against the menu, like Spotify's
  sm.style.left = Math.max(8, x) + 'px';
  sm.style.top = Math.max(8, Math.min(r.top - 5, innerHeight - ht - 8)) + 'px';
  if (!was) popIn(sm);
}
function closeSub() { const sm = $('ctxsub'); if (sm && !sm.hidden) { popOut(sm, true); sm.hidden = true; } }
function showMenu(x, y, c, el) {
  const many = L.sel.has(c.path) && L.sel.size > 1 ? selected() : null;
  if (many) {
    openMenu(x, y, [
      { icon: 'copy', text: `Copy ${many.length} Videos`, run: () => copyClips(many) },
      ...(many.some(x => madeSize(x) > discordBytes()) ? [{ icon: 'copy', text: `Copy each under ${discordSize()} (Discord)`, run: () => fitClips(many) }] : []),
      { icon: 'join', text: `Combine ${many.length} Clips`, run: () => joinClips(inOrder()), disabled: many.length > JOIN_MAX },
      many.some(x => !x.fav) ? { icon: 'star', text: `Add ${many.length} to Favorites`, run: () => setFav(many, true) }
        : { icon: 'star', text: `Remove ${many.length} from Favorites`, run: () => setFav(many, false) },
      { icon: 'gamepad', text: 'Change Game...', run: () => openGamePicker(null, { clips: many, x, y }) },
      '-',
      { icon: 'trash', text: `Delete ${many.length} Videos`, run: () => trashClips(many), cls: 'danger' },
    ], false, '', el);
    return;
  }
  // in the editor: another clip can be put after the open one, or in and out of the strip
  const jn = window.qtJoin, ed = el && el.classList.contains('lc') && window.qtActiveClip();
  const join = !ed ? [] : jn.shown() || jn.on() ? [jn.has(c.path) ? { icon: 'x', text: 'Take Out', run: () => jn.take(c) } : { icon: 'join', text: 'Add to Combined Video', run: () => jn.put(c), disabled: jn.count() >= JOIN_MAX }]
    : samePathR(ed.path, c.path) ? [] : [{ icon: 'join', text: 'Combine with the Open Clip', run: () => jn.beside(c) }];
  openMenu(x, y, [
    { icon: 'copy', text: 'Copy Video', run: () => copyClips([c]) },
    ...(madeSize(c) > discordBytes() ? [{ icon: 'copy', text: `Copy under ${discordSize()} (Discord)`, run: () => fitClips([c]) }] : []),
    { icon: 'music', text: 'Copy Audio', run: () => copyAudio(c) },
    { icon: 'scissors', text: 'Edit', run: () => openClip(c, el) },
    ...(combinedOf(c) ? [{ icon: 'join', text: 'Edit Combined Clips', run: () => openDraft(combinedOf(c)) }] : []),
    { icon: 'edit', text: 'Rename', run: () => renameClip(c) },
    { icon: 'star', text: c.fav ? 'Remove from Favorites' : 'Add to Favorites', run: () => setFav([c], !c.fav) },
    ...(L.data && L.data.clips.some(z => samePathR(z.path, c.path)) ? [{ icon: 'gamepad', text: 'Change Game...', run: () => openGamePicker(null, { clips: [c], x, y }) }] : []),
    ...join,
    '-',
    { icon: 'folder', text: 'Show in Folder', run: () => T.libAction('reveal', c.path) },
    '-',
    { icon: 'trash', text: 'Delete', run: () => trashClips([c]), cls: 'danger' },
  ], false, '', el);
}
// the menu closed: its card stops, unless the mouse is on it
function dropMenuCard() {
  const el = preview.menu;
  preview.menu = null;
  if (!el || el.matches(':hover')) return;
  clearTimeout(preview.timer);
  if (preview.el === el) stopPreview();
}
const MENU_BUTTONS = ['appmenu', 'libsort', 'gsortbtn', 'gpsort', 'qtsavemenu', 'qtcopymenu', 'qtmore', 'qtwatch', 'etlwatch', 'fswatch']; // buttons that open a menu; clicking one again closes it
function hideMenu() { const m = $('ctxmenu'); if (MK.used && inMenu(document.activeElement)) menuFocusBack(); if (!m.hidden) { popOut(m, true); m.hidden = true; } closeSub(); dropMenuCard(); for (const id of MENU_BUTTONS) { const b = $(id); if (b) b.classList.remove('open'); } }
// While any menu is open, a click outside it only closes it (like Discord): clicking the button that
// opened it closes it, and clicking a card doesn't also open the clip. Every menu goes through
// openMenu/#ctxmenu, so this covers all of them. A right-click elsewhere still opens that menu.
document.addEventListener('pointerdown', e => {
  const m = $('ctxmenu'), sub = $('ctxsub');
  if (m.hidden || m.contains(e.target) || (sub && sub.contains(e.target))) return;
  hideMenu();
  if (e.button !== 0) return;
  previewUnderMouse();
  e.stopPropagation();
  const eat = ev => { ev.stopPropagation(); ev.preventDefault(); };
  window.addEventListener('click', eat, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', eat, true), 600);
}, true);
window.addEventListener('blur', hideMenu);

// ---------- keys in menus and lists ----------
// Menus: up/down (round the ends), Home/End, right opens a side menu, left closes it, Enter or Space picks.
// Lists of rows (the games, Edit's tabs): one Tab stop each, up/down inside, Enter or Space picks. A list only
// takes keys when it was reached with the keyboard: after a mouse click they stay the editor's.
const MK = { used: false, from: null }; // used: the last input was a key; from: what had the focus before the menu
const inMenu = a => !!a && !!a.closest('#ctxmenu,#ctxsub');
const menuItems = m => [...m.querySelectorAll('button:not(:disabled)')];
function menuFocusBack() {
  const a = MK.from;
  document.activeElement.blur();
  if (a && a.isConnected && a !== document.body) a.focus({ preventScroll: true, focusVisible: true });
}
function stepIn(list, at, k) {
  const n = list.length, i = list.indexOf(at);
  if (k === 'Home') return list[0];
  if (k === 'End') return list[n - 1];
  return list[k === 'ArrowDown' ? (i + 1) % n : (i < 1 ? n : i) - 1];
}
function menuKey(e) {
  const m = $('ctxmenu'), sub = $('ctxsub'), k = e.key, a = document.activeElement;
  const inSub = !!sub && !sub.hidden && sub.contains(a), box = inSub ? sub : m, on = inMenu(a) ? a : null;
  // where the mouse is counts as being on it
  const at = on || (inSub ? null : m.querySelector('.subopen') || m.querySelector('button:hover'));
  if (k === 'Tab') { hideMenu(); return false; }
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(k)) {
    const to = stepIn(menuItems(box), at, k);
    if (!to) return true;
    if (!inSub) { closeSub(); for (const x of m.querySelectorAll('.subopen')) x.classList.remove('subopen'); }
    m.classList.add('keys'); if (sub) sub.classList.add('keys');
    to.focus();
  } else if (k === 'ArrowRight' || (on && !inSub && on.classList.contains('hassub') && (k === 'Enter' || k === ' '))) {
    if (inSub || !at || !at.classList.contains('hassub')) return true;
    at.click();
    $('ctxsub').classList.add('keys');
    menuItems($('ctxsub'))[0]?.focus();
  } else if (k === 'ArrowLeft') {
    if (!inSub) return true;
    m.querySelector('.subopen')?.focus();
    closeSub(); for (const x of m.querySelectorAll('.subopen')) x.classList.remove('subopen');
  } else if ((k === 'Enter' || k === ' ') && on) on.click();
  else return false;
  return true;
}
// rows drawn again (rowsDrawn) keep the focus where it was
const ROWS = '#sidefixed,#games,#edittabs';
function rowOn() { const a = document.activeElement; return a && a.dataset.row && a.closest(ROWS) ? { row: a.dataset.row, ring: a.matches(':focus-visible') } : null; }
function rowsDrawn(box, was) {
  const all = [...box.querySelectorAll('.game')];
  const same = was && all.find(r => r.dataset.row === was.row), stop = same || all.find(r => r.classList.contains('on')) || all[0];
  for (const r of all) { r.tabIndex = r === stop ? 0 : -1; r.setAttribute('role', 'button'); }
  if (same) same.focus({ preventScroll: true, focusVisible: was.ring });
}
function rowKeys(e, a) {
  const k = e.key;
  if (k === 'Enter' || k === ' ') { a.click(); return true; }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(k)) return false;
  const all = [...a.closest(ROWS).querySelectorAll('.game')];
  const to = stepIn(all, a, k);
  for (const r of all) r.tabIndex = r === to ? 0 : -1;
  to.focus();
  return true;
}
window.addEventListener('pointerdown', () => { MK.used = false; }, true);
window.addEventListener('pointermove', () => { for (const id of ['ctxmenu', 'ctxsub']) $(id)?.classList.remove('keys'); }, { capture: true, passive: true });
window.addEventListener('keydown', e => {
  MK.used = true;
  if (e.ctrlKey || e.altKey || e.metaKey || document.querySelector('.modal-ov')) return;
  const a = document.activeElement;
  const done = !$('ctxmenu').hidden ? menuKey(e) : !!a && a.matches(':focus-visible') && !!a.dataset.row && !!a.closest(ROWS) && rowKeys(e, a);
  if (done) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);

// ---------- files that don't have their clip's name yet ----------
// After the update that renames files along with clips: one question about the clips named before it, with
// every old and new file name. Skip has the focus, so a stray Enter renames nothing.
const plural = (n, one, many) => (n === 1 ? one : many.replace('#', n));
async function askNames(x, once) {
  const n = x.list.length, box = h('div', 'nameslist');
  for (const f of x.list) {
    const row = h('div', 'namesitem');
    row.append(h('div', 'nm-old', f.name), h('div', 'nm-new', f.toName));
    box.append(row);
  }
  const go = await choiceBox({
    title: plural(n, 'Rename 1 file to match the name you gave it?', 'Rename # files to match the names you gave them?'),
    body: (once ? 'Renaming a clip now renames its file too. ' : '') + plural(n, 'This file still has its old name.', 'These files still have their old names.') + ' You can put the old names back in Settings > File names.',
    extra: box, focus: 0,
    buttons: [{ text: once ? 'Skip' : 'Cancel', value: 'skip' }, { text: 'Rename', value: 'go', cls: 'primary' }],
  });
  if (once && go) await T.namesAnswered(); // (closed without an answer: asked again next time)
  if (go !== 'go') return;
  stopPreview();
  tellNames(await T.namesApply(x.list.map(f => f.from)), 'Renamed');
}
// what happened, and why for every file that was left alone
function tellNames(r, did) {
  if (!r.ok) return libToast(r.error, 'err');
  if (r.dry !== undefined) return libToast(`Test build: nothing was changed (${plural(r.dry, '1 file', '# files')}).`);
  if (!r.left.length && !r.stopped) return libToast(`${did} ${plural(r.done, '1 file', '# files')}.`);
  const out = [h('p', '', `${did} ${plural(r.done, '1 file', '# files')}.`)];
  if (r.stopped) out.push(h('p', '', `Stopped at "${r.stopped.name}": ${r.stopped.why}${r.stopped.rest ? ` ${plural(r.stopped.rest, '1 more file was', '# more files were')} left alone.` : ''}`));
  if (r.left.length) {
    const ul = h('ul', 'notes');
    for (const x of r.left) ul.append(h('li', '', `${x.name}: ${x.why}`));
    out.push(h('p', '', 'Left alone:'), ul);
  }
  infoBox(r.stopped ? 'Not all files were renamed' : 'Some files kept their name', out);
}
// the question itself: once, on Home with nothing else open (What's new goes first)
async function namesQuestion() {
  const x = await T.namesPlan();
  if (!x.ok || !x.ask) return;
  const free = () => !document.querySelector('.modal-ov') && $('setov').hidden && !window.qtActivePath?.();
  while (!free()) await new Promise(r => setTimeout(r, 500));
  const y = await T.namesPlan(); // things may have changed while it waited
  if (y.ok && y.ask && free()) askNames(y, true);
}

// ---------- rename (in the app; the file too with Settings > File names) ----------
async function renameClip(c) {
  const body = L.dry ? 'The name is used in the app and for exports and copies. In the test build the file itself always keeps its name.' : L.renameFiles ? 'The video file is renamed too (Settings > File names). The name is also used for exports and copies.'
    : 'The name is used in the app and for exports and copies. The file itself keeps its name (Settings > File names can change that).';
  const t = await promptBox({ title: 'Rename clip', body, value: nameToEdit(c), placeholder: clipTitle({ ...c, title: null }), ok: 'Save' });
  if (t === null || t.trim() === nameToEdit(c)) return;
  setClipTitle(c, t);
}
async function setClipTitle(c, t) {
  const from = c.path;
  const r = await T.renameClip(from, t);
  if (!r.ok) return libToast(r.error, 'err');
  c.title = r.title;
  if (r.kept) libToast(`Saved the name. The file keeps its old one: ${r.kept}.`, 'err');
  updateCardEdit(c);
  if (window.qtTitleChanged) window.qtTitleChanged(from, r.title);
  if (r.path && !samePathR(r.path, from)) clipMoved({ from, to: r.path, name: r.name, url: r.url });
}
// a clip's file was renamed (Settings > File names): everything that knows it by its path follows
function clipMoved({ from, to, name, url }) {
  L.mine++;
  for (const x of H.list) if (x.clip && samePathR(x.clip, from)) x.clip = to; // Forward still finds it
  const move = c => { if (c && samePathR(c.path, from)) { c.path = to; c.name = name; c.url = url; } };
  if (L.data) L.data.clips.forEach(move);
  if (L.deleting) L.deleting.forEach(move);
  D.outside.forEach(move); draftsMoved(from, to);
  if (window.qtClipMoved) window.qtClipMoved(from, to, move);
  if (L.thumbs.has(from)) { L.thumbs.set(to, L.thumbs.get(from)); L.thumbs.delete(from); }
  if (L.sel.has(from)) L.sel = new Set([...L.sel].map(p => (p === from ? to : p))); // (keeps the order they were ticked in)
  if (L.opened.has(from)) { L.opened.delete(from); L.opened.add(to); }
  if (V.els.has(from)) { if (preview.el === V.els.get(from)) stopPreview(); V.els.get(from).remove(); V.els.delete(from); }
  if (L.data) renderGrid(false, true);
}
T.onClipMoved(clipMoved);
window.clipMovedHere = clipMoved;

// after deleting clips or a game folder (Recycle Bin or for good, per Settings)
function afterTrash(r, what) {
  if (!r.ok) { libToast(r.error, 'err'); return false; }
  if (r.cancelled) return false;
  L.mine++;
  const gone = new Set((r.trashed || []).map(p => p.toLowerCase()));
  // it, or a folder it's in
  const under = p => { for (let x = p.toLowerCase(), i = x.length; i > 0; i = Math.max(x.lastIndexOf('\\', i - 1), x.lastIndexOf('/', i - 1))) if (gone.has(x.slice(0, i))) return true; return false; };
  L.data.clips = L.data.clips.filter(c => !under(c.path));
  for (const p of [...L.sel]) if (under(p)) L.sel.delete(p);
  renderLibrary(true);
  showSel();
  if (r.failed && r.failed.length) libToast(`Couldn't delete: ${r.failed.join('; ')}`, 'err');
  else libToast(r.permanent ? `Deleted ${what}.` : `Moved ${what} to the Recycle Bin.`);
  return true;
}
// ---------- confirm before deleting (styled like Discord's) ----------

// a Discord-style dialog; with `value` it has a text box and resolves to its text (null = cancelled)
function confirmBox({ title, body, names = [], ok = 'Delete', danger = true, value, placeholder }) {
  return new Promise(resolve => {
    hideTip(); hideMenu();
    const ov = h('div', 'modal-ov'), box = h('div', 'modal');
    const x = h('button', 'modal-x'); x.append(icoSpan('x')); x.setAttribute('aria-label', 'Close');
    const row = h('div', 'modal-btns');
    const cancel = h('button', 'mbtn', 'Cancel'), go = h('button', 'mbtn ' + (danger ? 'danger' : 'primary'), ok);
    row.append(cancel, go);
    box.append(x, h('h2', '', title), ...names.map(t => h('div', 'modal-name', t)), h('p', '', body));
    let input = null;
    if (value !== undefined) {
      input = h('input', 'modal-in');
      input.type = 'text'; input.value = value; input.placeholder = placeholder || ''; input.spellcheck = false; input.maxLength = 120;
      box.append(input);
    }
    box.append(row);
    ov.append(box);
    document.body.append(ov);
    requestAnimationFrame(() => ov.classList.add('on'));
    const free = holdFocus(ov, box);
    const done = v => {
      document.removeEventListener('keydown', key, true);
      free();
      ov.classList.remove('on');
      setTimeout(() => ov.remove(), 160);
      resolve(input ? (v ? input.value : null) : v);
    };
    const key = e => {
      e.stopPropagation(); // the app's own shortcuts wait while this is open
      if (e.key === 'Escape') { e.preventDefault(); done(false); }
      else if (e.key === 'Enter' && !onOwnButton(ov, go)) { e.preventDefault(); done(true); }
    };
    document.addEventListener('keydown', key, true);
    cancel.onclick = () => done(false);
    x.onclick = () => done(false);
    go.onclick = () => done(true);
    ov.addEventListener('pointerdown', e => { if (e.target === ov && e.button === 0) done(false); });
    if (input) { input.focus(); input.select(); } else go.focus();
  });
}
const promptBox = o => confirmBox({ danger: false, ...o, value: o.value ?? '' });
// a question with several answers: buttons [{ text, value, cls }] left to right (the last one is
// the default for Enter); Esc, the x and clicking outside answer null. `extra` goes under the text;
// `focus`: the button that has the focus instead of the last one, which Enter then picks
function choiceBox({ title, body, buttons, extra, focus = buttons.length - 1 }) {
  return new Promise(resolve => {
    hideTip(); hideMenu();
    const ov = h('div', 'modal-ov'), box = h('div', 'modal choice');
    const x = h('button', 'modal-x'); x.append(icoSpan('x')); x.setAttribute('aria-label', 'Close');
    const row = h('div', 'modal-btns n' + buttons.length);
    const free = holdFocus(ov, box);
    const done = v => { document.removeEventListener('keydown', key, true); free(); ov.classList.remove('on'); setTimeout(() => ov.remove(), 160); resolve(v); };
    const els = buttons.map(b => { const el = h('button', 'mbtn ' + (b.cls || ''), b.text); el.onclick = () => done(b.value); row.append(el); return el; });
    const key = e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); done(null); }
      else if (e.key === 'Enter' && !onOwnButton(ov)) { e.preventDefault(); done(buttons[focus].value); }
    };
    box.append(x, h('h2', '', title), h('p', '', body), ...(extra ? [extra] : []), row);
    ov.append(box); document.body.append(ov);
    requestAnimationFrame(() => ov.classList.add('on'));
    document.addEventListener('keydown', key, true);
    x.onclick = () => done(null);
    ov.addEventListener('pointerdown', e => { if (e.target === ov && e.button === 0) done(null); });
    els[focus].focus();
  });
}

// false when one of them is still being exported or copied, and that should go on
const mayDelete = async list => await mayStopExports(list.map(c => c.path)) && (!window.qtMayDelete || window.qtMayDelete(list.map(c => c.path)));
// Clips for the Recycle Bin go from the library at once and the message offers Undo. The files themselves aren't
// touched until the message is gone, or Backstage closes.
const goingAway = new Set();
// closing: what's deleted goes now
async function deleteNow() {
  endUndos();
  const n = goingAway.size, say = setTimeout(() => libToast(`Deleting ${plural(n, '1 clip', '# clips')}...`, null, { ms: 60e3 }), 400);
  for (const t = Date.now(); goingAway.size && Date.now() - t < 5000 + n * 100;) await new Promise(r => setTimeout(r, 30));
  clearTimeout(say);
}
async function deleteLater(list, leave) {
  if (!(await mayDelete(list))) return;
  L.deleting = list; // (a clip renamed in the editor gets its new file name as it closes)
  if (leave) await leave();
  if (window.qtCloseTabsFor) await window.qtCloseTabsFor(list.map(c => c.path), []);
  L.deleting = null;
  const place = new Map(L.data.clips.map((c, i) => [c.path, i]));
  const going = list.filter(c => !goingAway.has(c.path)).map(c => ({ c, path: c.path, at: place.get(c.path) || 0 })).sort((a, b) => a.at - b.at);
  if (!going.length) return;
  for (const g of going) { goingAway.add(g.path); L.sel.delete(g.path); }
  L.data.clips = L.data.clips.filter(x => !goingAway.has(x.path));
  L.mine++; renderLibrary(true); showSel();
  const one = going.length === 1 && going[0];
  undoable(one ? `Deleted ${clipTitle(one.c)}.${inDraft(one.path) ? ' A draft uses it.' : ''}` : `Deleted ${going.length} clips.`, () => {
    const here = new Set(L.data.clips.map(x => x.path));
    for (const g of going) { goingAway.delete(g.path); if (!here.has(g.path)) L.data.clips.splice(g.at, 0, g.c); }
    L.mine++; renderLibrary(true);
    if (spaceDraw) spaceDraw(); // (deleted in Free Up Space: back in its list)
    if (window.qtIsOpen && window.qtIsOpen()) for (const g of going) window.qtJoin.back(g.c); // (one of the combined clips)
    if (leave && one && window.qtIsOpen()) openQuickTrim(one.c); // deleted in the editor: it opens again
  }, async () => {
    const paths = going.map(g => g.path), r = await T.libTrash(paths, true, 'recycle');
    for (const p of paths) goingAway.delete(p);
    L.mine++; binnedAt = Date.now();
    const why = r.ok ? r.failed || [] : [r.error];
    if (!why.length) return;
    L.sig = null; // (shown again even when the folder is as it was before)
    await loadLibrary(); // still there: back in the library
    if (L.data.clips.some(x => paths.includes(x.path))) libToast(`Couldn't delete: ${why.slice(0, 2).join('; ')}${why.length > 2 ? `; and ${why.length - 2} more` : ''}`, 'err');
  });
}
// leave: called once it's going to happen (the editor opens another clip first)
async function trashClips(list, leave) {
  if (!list.length) return;
  stopPreview();
  if (list.length === 1 && L.deleteMode !== 'delete') return deleteLater(list, leave);
  const n = list.length, size = fmtSize(list.reduce((s, c) => s + c.size, 0)), used = list.filter(c => inDraft(c.path)).length;
  if (!(await confirmBox({
    title: n === 1 ? 'Delete this clip?' : `Delete ${n} clips?`,
    names: [...list.slice(0, n > 3 ? 2 : 3).map(clipTitle), ...(n > 3 ? [`and ${n - 2} more`] : [])], // which ones, as on their cards
    body: (L.deleteMode === 'delete'
      ? (n === 1 ? `The clip (${size}) will be permanently deleted.` : `${n} clips (${size}) will be permanently deleted.`)
      : `This moves ${n} clips (${size}) to the Recycle Bin, so you can still get them back.`) + (used ? (n === 1 ? ' A draft uses it.' : ` ${used === 1 ? 'One of them is' : `${used} of them are`} used in a draft.`) : ''),
  }))) return;
  if (L.deleteMode !== 'delete') return deleteLater(list, leave);
  if (!(await mayDelete(list))) return;
  L.deleting = list; // (a clip renamed in the editor gets its new file name as it closes)
  if (leave) await leave();
  if (window.qtCloseTabsFor) await window.qtCloseTabsFor(list.map(c => c.path), []);
  const paths = list.map(c => c.path);
  L.deleting = null;
  afterTrash(await T.libTrash(paths, true), n === 1 ? 'the clip' : `${n} clips`);
}

// right-click a game in the sidebar: its folder(s), or (Discord, no folders) its clips
function gameMenu(e, g) {
  e.preventDefault();
  const every = L.data.clips.filter(c => c.game === g.key && inFolders(c));
  const clips = every.filter(c => kindHas(c, L.kind)); // the ones showing with the filter above the cards, as the sidebar counts
  const all = clips.length === 1 ? '1 clip' : `all ${clips.length} clips`;
  const dirs = new Set();
  let loose = 0;
  for (const c of every) {
    const root = String(c.root).replace(/[\\/]+$/, ''), sep = root.includes('\\') ? '\\' : '/';
    const parts = c.path.slice(root.length + 1).split(/[\\/]/);
    if (parts.length > 1) dirs.add(root + sep + parts[0]); else loose++;
  }
  // a folder that also holds another game's clips, or one of the clip folders, isn't this game's to delete
  const under = (d, p) => String(p).toLowerCase().startsWith(d.toLowerCase() + (d.includes('\\') ? '\\' : '/'));
  const shared = [...dirs].some(d => L.data.clips.some(c => c.game !== g.key && under(d, c.path)) || L.data.folders.some(f => samePathR(f.path, d) || under(d, f.path)));
  const items = [];
  if (dirs.size) items.push({ icon: 'folder', text: dirs.size > 1 ? 'Open folders' : 'Open folder', run: () => { for (const d of dirs) T.libAction('reveal-folder', d); } });
  items.push({ icon: 'check', text: `Select ${all}`, run: async () => {
    await showLibrary(); // (from the editor)
    if (window.qtIsOpen && window.qtIsOpen()) return; // kept editing
    if (L.q) { L.q = $('libsearch').value = ''; renderGrid(true); }
    if (L.game !== g.key) { L.game = g.key; saveLibPrefs(); renderSide(); renderGrid(true); navCommit(); }
    selectAll();
  } });
  items.push('-');
  if (dirs.size && !loose && !shared && clips.length === every.length) { // (not while the filter hides some of what's in it)
    items.push({ icon: 'trash', cls: 'danger', text: `Delete folder${dirs.size > 1 ? 's' : ''}`, run: async () => {
      const st = await T.libFolderStats([...dirs]);
      if (!st.ok) return libToast(st.error, 'err');
      const what = [`${st.videos} video${st.videos === 1 ? '' : 's'}`];
      if (st.other) what.push(`${st.other} other file${st.other === 1 ? '' : 's'} (screenshots and such)`);
      if (!(await confirmBox({
        title: `Delete the ${g.name} folder${dirs.size > 1 ? 's' : ''}?`,
        body: L.deleteMode === 'delete'
          ? `Everything in it will be permanently deleted: ${what.join(' and ')}, ${fmtSize(st.bytes)}.`
          : `Everything in it goes to the Recycle Bin: ${what.join(' and ')}, ${fmtSize(st.bytes)}. You can still get it back from there.`,
      })) || !(await mayDelete(every))) return;
      if (window.qtCloseTabsFor) await window.qtCloseTabsFor([], [...dirs]);
      if (afterTrash(await T.libTrashFolders([...dirs], g.name, true), `the ${g.name} folder${dirs.size > 1 ? 's' : ''}`) && L.game === g.key) {
        L.game = 'all'; saveLibPrefs(); renderSide(); renderGrid(true);
      }
    } });
  } else {
    items.push({ icon: 'trash', cls: 'danger', text: `Delete ${all}`, run: () => trashClips(clips) });
  }
  openMenu(e.clientX, e.clientY, items);
}

// ---------- Undo for what was just done to clips ----------
// Deleting clips or a draft, and Change Game. It has a message of its own, so another one never takes the Undo away.
// The message shows the last thing done, and Ctrl+Z on Home does the same as its button; after that the one before it
// can be undone. When the message goes, so does the chance: gone() is called for each then.
const UNDO_MS = 8000, UNDO_OLD = 60e3; // (one after another for minutes: the older ones don't wait for the last)
let undos = [], undoTimer = null, binnedAt = 0;
function undoable(text, run, gone) {
  const now = Date.now(), old = undos.filter(u => now - u.t > UNDO_OLD);
  undos = undos.filter(u => !old.includes(u)).concat({ text, run, gone, t: now });
  showUndo();
  for (const u of old) if (u.gone) u.gone();
}
function showUndo() {
  const t = $('undotoast'), u = undos[undos.length - 1];
  clearTimeout(undoTimer);
  if (u) {
    const b = h('button', 'toastbtn', 'Undo');
    if (!(window.qtIsOpen && window.qtIsOpen())) b.title = 'Undo (Ctrl+Z)';
    b.onclick = e => { e.stopPropagation(); hideTip(); undoLast(); };
    t.replaceChildren(u.text, b);
    undoTimer = setTimeout(endUndos, UNDO_MS);
  } else for (const b of t.querySelectorAll('button')) b.remove(); // (its text fades out)
  t.className = u ? 'show act' : '';
  $('libtoast').style.setProperty('--up', u ? t.offsetHeight + 8 + 'px' : '0px'); // other messages show above it
}
function undoLast() {
  const u = undos.pop();
  if (!u) return false;
  showUndo();
  u.run();
  return true;
}
function endUndos() {
  const all = undos;
  undos = [];
  showUndo();
  for (const u of all) if (u.gone) u.gone();
}

let toastTimer = null;
let toastGone = null;
// act: { ms } how long it stays, and a button in it { text, run, gone }: gone() is called when the message goes away (its time
// is up or another one takes its place) without the button being pressed
function libToast(text, cls, act) {
  const t = $('libtoast'), before = toastGone;
  toastGone = null;
  if (before) before();
  t.textContent = text;
  t.className = 'show' + (cls ? ' ' + cls : '') + (act && act.text ? ' act' : '');
  const hide = () => { clearTimeout(toastTimer); t.className = ''; const g = toastGone; toastGone = null; if (g) g(); };
  if (act && act.text) {
    const b = h('button', 'toastbtn', act.text);
    b.onclick = e => { e.stopPropagation(); toastGone = null; hide(); act.run(); };
    t.append(b);
    toastGone = act.gone || null;
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hide, act ? act.ms || 8000 : cls === 'err' ? 7000 : 3500);
}

// ---------- toolbar ----------
let searchTimer = null;
$('libsearch').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { L.q = $('libsearch').value; if (L.data) renderGrid(true); }, 120);
});
$('libsearchx').addEventListener('pointerdown', e => e.preventDefault()); // keeps the box focused
$('libsearchx').onclick = e => {
  e.preventDefault();
  clearTimeout(searchTimer);
  $('libsearch').value = L.q = ''; $('libsearch').focus();
  if (L.data) renderGrid(true);
};
// sort menu: a button like Discord's "Recent" that opens a small menu with a check on the current choice
const SORTS = [['new', 'Newest'], ['old', 'Oldest'], ['long', 'Longest'], ['big', 'Largest']];
$('libsort').onclick = e => {
  e.stopPropagation();
  const m = $('ctxmenu');
  if (!m.hidden && m.dataset.for === 'sort') { hideMenu(); return; }
  const r = $('libsort').getBoundingClientRect();
  openMenu(r.right, r.bottom + 6, SORTS.map(([k, label]) => ({
    icon: L.sort === k ? 'check' : 'blank', text: label, cls: L.sort === k ? 'cur' : '',
    run: () => { L.sort = k; saveLibPrefs(); renderGrid(true); },
  })).concat(L.sort === 'new' || L.sort === 'old' ? ['-', {
    icon: L.months ? 'check' : 'blank', text: 'Separate by month', cls: L.months ? 'cur' : '',
    run: () => { L.months = !L.months; saveLibPrefs(); renderGrid(); },
  }] : []), true);
  m.dataset.for = 'sort';
  $('libsort').classList.add('open');
};

// The clip a key like Delete or F2 is about when none is selected: the card under the mouse, or the one
// reached with the keyboard (its ring shows). A card that only has the focus because it was clicked shows nothing
// of that, so with the mouse somewhere else no key is about it.
let typedAt = 0; // when something was last typed in a box
window.addEventListener('input', () => { typedAt = Date.now(); }, true);
let byTab = false, byKey = null; // byKey: what got the focus with the keyboard
window.addEventListener('focusin', e => { byKey = MK.used ? e.target : null; });
window.addEventListener('keydown', e => { if (e.key === 'Tab') byTab = true; }, true);
window.addEventListener('pointermove', () => { byTab = false; }, { capture: true, passive: true });
function keyCard() {
  const a = document.activeElement, focused = a && a === byKey && a._clip ? a : null;
  return byTab ? focused : document.querySelector('#libgrid .clip:hover') || focused;
}
const keyClip = () => { const el = keyCard(); return el && el._clip; };
const draftOf = () => { const el = keyCard(); return D.on && el ? el._draft : null; };
// Find...: the search box, from the editor too
async function findClips() {
  await showLibrary();
  if (window.qtIsOpen && window.qtIsOpen()) return; // kept editing
  $('libsearch').focus(); $('libsearch').select();
}
// keys while the library is showing
function libKey(e) {
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (ctrl && k === 'f') { e.preventDefault(); $('libsearch').focus(); $('libsearch').select(); return true; }
  const typing = e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT';
  if (!typing && ctrl && k === 'a') { e.preventDefault(); selectAll(); return true; }
  // (the search box keeps its own Ctrl+Z, unless something was deleted since the last letter)
  if (ctrl && k === 'z' && !e.shiftKey && !e.altKey && (!typing || (undos.length && undos[undos.length - 1].t > typedAt))) {
    e.preventDefault();
    if (!e.repeat && !undoLast() && Date.now() - binnedAt < 60e3) libToast('Too late to undo. It\'s in the Recycle Bin.');
    return true;
  }
  if (!typing && k === 'delete') {
    e.preventDefault();
    const c = keyClip();
    if (L.sel.size) trashClips(selected());
    else if (c && draftOf()) deleteDraft(draftOf());
    else if (c) trashClips([c]);
    return true;
  }
  if (!typing && k === 'f2') {
    const c = L.sel.size ? L.sel.size === 1 && selected()[0] : keyClip();
    if (c) { e.preventDefault(); if (draftOf()) renameDraft(draftOf()); else renameClip(c); return true; }
  }
  if (!typing && ctrl && k === 'c' && !String(window.getSelection())) {
    const c = keyClip();
    if (L.sel.size || c) { e.preventDefault(); if (draftOf()) makeDraft(draftOf(), 'clipboard'); else copyClips(L.sel.size ? selected() : [c]); return true; }
  }
  if (k === 'escape') {
    if (!$('ctxmenu').hidden) { hideMenu(); previewUnderMouse(); }
    else if (L.sel.size) clearSel();
    else if ($('libsearch').value) { $('libsearch').value = ''; L.q = ''; renderGrid(true); }
    else if (L.game !== 'all') navInput(-1, true);
    return true;
  }
  return false;
}

// ---------- settings (an overlay over the library) ----------
const settingsOpen = () => !$('setov').hidden;
let freeSettings = null;
function openSettings() {
  hideMenu(); hideTip();
  const ov = $('setov');
  if (!ov.hidden) return;
  ov.hidden = false;
  setNav.picked = null;
  $('setscroll').scrollTop = 0;
  requestAnimationFrame(() => ov.classList.add('on'));
  freeSettings = holdFocus(ov, $('setov').firstElementChild);
  renderSettings();
}
function closeSettings() {
  const ov = $('setov');
  if (ov.hidden) return;
  if (freeSettings) { freeSettings(); freeSettings = null; }
  ov.classList.remove('on');
  setTimeout(() => {
    if (!ov.classList.contains('on')) ov.hidden = true;
    if (L.pendingCard) { const d = L.pendingCard; L.pendingCard = null; reportCard(d); }
  }, 160);
  if (L.dirty) loadLibrary();
}
$('setclose').onclick = closeSettings;
$('setov').addEventListener('pointerdown', e => { if (e.target === $('setov') && e.button === 0) closeSettings(); });

// One long page in four groups, with a list on the left that jumps to them (as in Encore, his call
// Dec 20; separate pages are the fallback if he doesn't like it). The list follows the scrolling.
const SET_GROUPS = [['library', 'Library'], ['editing', 'Editing'], ['sharing', 'Sharing'], ['app', 'App']];
const setNav = { picked: null }; // the group just clicked stays lit until you scroll: a short last one can't reach the top
function markSetNav() {
  const sc = $('setscroll'), top = sc.getBoundingClientRect().top;
  let cur = setNav.picked || SET_GROUPS[0][0];
  if (!setNav.picked) {
    for (const g of $('setbody').querySelectorAll('.setgroup')) if (g.getBoundingClientRect().top - top < 50) cur = g.dataset.group;
    if (sc.scrollTop > 0 && sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2) cur = SET_GROUPS[SET_GROUPS.length - 1][0];
  }
  for (const b of $('setnav').children) b.setAttribute('aria-current', b.dataset.group === cur);
}
for (const [id, name] of SET_GROUPS) {
  const b = h('button', '', name);
  b.dataset.group = id;
  b.onclick = () => {
    const g = $('setbody').querySelector(`.setgroup[data-group="${id}"]`), sc = $('setscroll');
    if (!g) return;
    setNav.picked = id;
    markSetNav();
    sc.scrollTo({ top: sc.scrollTop + g.getBoundingClientRect().top + g.clientTop - sc.getBoundingClientRect().top, behavior: popCalm() ? 'auto' : 'smooth' });
  };
  $('setnav').append(b);
}
$('setscroll').addEventListener('scroll', markSetNav, { passive: true });
for (const ev of ['wheel', 'pointerdown', 'keydown']) $('setscroll').addEventListener(ev, () => { setNav.picked = null; }, { passive: true });

async function renderSettings() {
  const r = await T.settingsGet();
  const box = $('setbody');
  const nameOf = x => `${x.closest('.setsec')?.firstChild.textContent}/${x.textContent}`;
  const at = box.contains(document.activeElement) ? nameOf(document.activeElement) : null; // gets the focus back below
  // some rows fill in a moment later: the page keeps its height until then, so it doesn't move under you
  box.style.minHeight = $('setscroll').scrollHeight + 'px';
  clearTimeout(renderSettings.t);
  renderSettings.t = setTimeout(() => { box.style.minHeight = ''; }, 800);
  box.replaceChildren();
  if (!r.ok) { box.append(h('div', 'setnote', r.error)); return; }
  useSettings(r);
  const groups = {};
  for (const [id, name] of SET_GROUPS) {
    const g = groups[id] = h('div', 'setgroup');
    g.dataset.group = id;
    g.append(h('h2', '', name));
    box.append(g);
  }
  const section = (group, title, note) => {
    const s = h('section', 'setsec');
    s.append(h('h3', '', title));
    if (note) s.append(h('p', 'setnote', note));
    groups[group].append(s);
    return s;
  };
  // a card of choices, one of them on: [value, name, note]
  const choices = (opts, cur, pick) => {
    const c = h('div', 'setcard');
    for (const [id, name, note] of opts) {
      const row = h('button', 'setrow setopt' + (cur === id ? ' on' : ''));
      const t = h('div', 'settext'); t.append(h('div', 'setname', name), h('div', 'setpath wrap', note));
      row.append(h('span', 'radio'), t);
      row.onclick = () => { if (cur !== id) pick(id); };
      c.append(row);
    }
    return c;
  };
  // something that's on or off: one row with a switch
  const switchRow = (name, note, on, set) => {
    const row = h('button', 'setrow setopt' + (on ? ' on' : '')), t = h('div', 'settext');
    t.append(h('div', 'setname', name), h('div', 'setpath wrap', note));
    row.append(t, h('span', 'toggle'));
    row.setAttribute('role', 'switch');
    row.setAttribute('aria-checked', String(on));
    row.onclick = () => { on = !on; row.classList.toggle('on', on); row.setAttribute('aria-checked', String(on)); set(on); };
    return row;
  };
  const after = async fn => { const x = await fn(); if (x && !x.ok) libToast(x.error, 'err'); L.dirty = true; L.thumbs.clear(); renderSettings(); };

  // clip folders
  const fs = section('library', 'Clip folders', 'Where the library looks. NVIDIA, Discord and Encore folders are found automatically; removing one only hides it, nothing is deleted. You can also drop a folder onto the window to add it.');
  const list = h('div', 'setcard');
  for (const f of r.folders) {
    const row = h('div', 'setrow');
    const look = SRC_LOOK[f.kind];
    const txt = h('div', 'settext');
    const name = h('div', 'setname', srcLabel(f));
    if (f.missing) name.append(h('small', 'bad', '  not found'));
    txt.append(name, h('div', 'setpath', f.path));
    const open = h('button', 'btn sm ghost', 'Open');
    open.disabled = f.missing;
    open.onclick = async () => { const x = await T.libOpenFolder(f.path); if (!x.ok) libToast(x.error, 'err'); };
    const rm = h('button', 'btn sm ghost', 'Remove');
    rm.onclick = () => after(() => T.libRemoveFolder(f.path));
    row.append(iconAvatar(look.icon, look.color, look.img), txt, open, rm);
    list.append(row);
  }
  if (!r.folders.length) list.append(h('div', 'setnote pad', 'No folders yet.'));
  fs.append(list);
  const btns = h('div', 'setbtns');
  const add = h('button', 'btn sm'); add.append(icoSpan('plus'), document.createTextNode('Add folder'));
  add.onclick = async () => { await folderAdded(await T.libAddFolder()); L.thumbs.clear(); renderSettings(); };
  btns.append(add);
  if (r.custom && r.detected.length) {
    const reset = h('button', 'btn sm ghost', 'Use the detected folders');
    reset.title = r.detected.join('\n');
    reset.onclick = () => after(() => T.libResetFolders());
    btns.append(reset);
  }
  fs.append(btns);

  // file names: Rename and Replace original rename the file itself (on by default)
  const fns = section('library', 'File names', 'Names you give clips are used for exports and copies.');
  const fnc = h('div', 'setcard');
  fnc.append(switchRow('Rename the files too', 'Renaming a clip, or Replace Original on a named clip, renames the video file too. An open clip is renamed when you leave it. Off: only the name in Backstage changes.',
    r.renameFiles, async on => { L.renameFiles = on; await T.settingsSet({ renameFiles: on }); }));
  fns.append(fnc);
  // clips named before that, and the way back
  T.namesPlan().then(x => {
    if (!x.ok || !fnc.isConnected) return;
    const line = (title, note, btn, go) => {
      const row = h('div', 'setrow namesrow'), t = h('div', 'settext'), b = h('button', 'btn sm ghost', btn);
      t.append(h('div', 'setname', title), h('div', 'setpath wrap', note));
      b.onclick = async () => { b.disabled = true; await go(); renderSettings(); };
      row.append(t, b); fnc.append(row);
    };
    const n = x.list.length;
    if (n) line(n === 1 ? "1 file doesn't have its clip's name" : `${n} files don't have their clip's name`, 'You named the clip and the file kept its old name.', 'Rename...', () => askNames(x, false));
    if (x.back) line(x.back === 1 ? '1 file was renamed to match its clip' : `${x.back} files were renamed to match their clips`, 'Puts the old file names back. The names in Backstage stay.', 'Put Back...', async () => {
      if (await confirmBox({ title: x.back === 1 ? 'Put the old file name back?' : `Put ${x.back} old file names back?`, body: 'The clips keep their names in Backstage.', ok: 'Put Back', danger: false })) tellNames(await T.namesBack(), 'Put back');
    });
  });

  // hover previews
  const hvc = h('div', 'setcard');
  hvc.append(switchRow('Play the clip', 'From the start of the trim. The speaker on a card turns the sound on. Off: just the picture, and you can still press the bar on a clip to look through it.',
    r.hoverPlay, async on => { r.hoverPlay = on; useSettings(r); await T.settingsSet({ hoverPlay: on }); }));
  section('library', 'Hover previews', 'What a clip does when the mouse is on it.').append(hvc);

  // skip length
  const sks = section('editing', 'Skip length', 'How far the skip buttons and the J and L keys move.');
  const skc = h('div', 'setcard'), skr = h('div', 'setrow');
  for (const n of [5, 10, 15]) {
    const b = h('button', 'chip' + (r.skip === n ? ' on' : ''), `${n} seconds`);
    b.onclick = async () => { if (r.skip === n) return; await T.settingsSet({ skip: n }); renderSettings(); };
    skr.append(b);
  }
  skc.append(skr);
  sks.append(skc);

  // where exports go
  const exs = section('sharing', 'Exports', 'Where exported videos and audio are saved.');
  const pickExports = async what => {
    const x = await T.exportFolder(what);
    if (!x.ok) { libToast(x.error, 'err'); return; }
    if (!x.changed) return;
    // the folder joins the library, ticked right away when only some folders are ticked
    if (L.folders && x.added && !L.folders.some(p => samePathR(p, x.added))) { L.folders.push(x.added); saveLibPrefs(); }
    L.dirty = true;
    renderSettings();
  };
  const exc = choices([
    ['clip', 'Next to the clip', 'An export lands in the same folder as the clip it came from.'],
    ['pick', 'In one folder', r.exportTo ? 'Every export goes there, and it shows in your library.' : 'Choose a folder for every export. It shows in your library too.'],
  ], r.exportTo ? 'pick' : 'clip', pickExports);
  if (r.exportTo) {
    const row = h('div', 'setrow'), t = h('div', 'settext'), b = h('button', 'btn sm ghost', 'Change...');
    t.append(h('div', 'setname', folderName(r.exportTo)), h('div', 'setpath', r.exportTo));
    b.onclick = () => pickExports('pick');
    row.append(iconAvatar('folder', '#2e2d31'), t, b);
    exc.append(row);
  }
  exs.append(exc);

  // Discord's upload limit: what Copy under / Export under aim for and when a copy is called too big
  L.discordLimit = r.discordLimit;
  const dus = section('sharing', 'Discord uploads', 'The biggest file you can send on Discord. Copy under and Export under make the video fit it, and a copy that\'s too big says so.');
  const duc = h('div', 'setcard');
  for (const [mb, name, note] of [[20, 'Free (20 MB)', 'Without Nitro.'], [50, 'Nitro Basic (50 MB)', 'Also anyone in a server at boost level 2.'], [100, 'Boosted server (100 MB)', 'Anyone in a server at boost level 3.'], [1024, 'Nitro (1 GB)', 'Copy under only makes a smaller file when the clip is over 1 GB.']]) {
    const row = h('button', 'setrow setopt' + (r.discordLimit === mb ? ' on' : ''));
    const t = h('div', 'settext'); t.append(h('div', 'setname', name));
    if (note) t.append(h('div', 'setpath wrap', note));
    row.append(h('span', 'radio'), t);
    row.onclick = async () => { if (r.discordLimit === mb) return; await T.settingsSet({ discordLimit: mb }); L.discordLimit = mb; renderSettings(); };
    duc.append(row);
  }
  dus.append(duc);

  // Discord account
  const ds = section('sharing', 'Your Discord account', 'Used to label your own voice "You" in Discord clips. Found automatically from the clips you saved; set it here if it picks the wrong person.');
  const card = h('div', 'setcard');
  const row = h('div', 'setrow');
  const txt = h('div', 'settext');
  const cur = r.discordIdManual || r.discordIdDetected;
  txt.append(h('div', 'setname', cur ? `User ID ${cur}` : 'Not found yet'),
    h('div', 'setpath', r.discordIdManual ? 'Set by you' : r.discordIdDetected ? 'Detected from your clips' : 'Open a few Discord clips or add your Discord clips folder'));
  const input = h('input', 'setinput');
  input.placeholder = 'Discord user ID';
  input.value = r.discordIdManual || '';
  input.spellcheck = false;
  const save = h('button', 'btn sm', 'Save');
  save.onclick = () => after(() => T.settingsSet({ discordIdManual: input.value }));
  input.addEventListener('keydown', e => { if (e.key === 'Enter') save.click(); });
  row.append(txt, input, save);
  if (r.discordIdManual) {
    const auto = h('button', 'btn sm ghost', 'Use detected');
    auto.onclick = () => after(() => T.settingsSet({ discordIdManual: null }));
    row.append(auto);
  }
  card.append(row);
  ds.append(card);

  // deleting
  L.deleteMode = r.deleteMode;
  const dls = section('library', 'Deleting', 'What Delete does with clips and game folders.');
  const dlc = h('div', 'setcard');
  for (const [id, name, note] of [['recycle', 'Move to the Recycle Bin', 'You can still get them back from there, or with Undo (Ctrl+Z) right after. A single clip goes without asking.'], ['delete', 'Delete permanently', 'Gone right away, and the space is freed. They can\'t be brought back.']]) {
    const row = h('button', 'setrow setopt' + (r.deleteMode === id ? ' on' : ''));
    const t = h('div', 'settext'); t.append(h('div', 'setname', name), h('div', 'setpath wrap', note));
    row.append(h('span', 'radio'), t);
    row.onclick = async () => { if (r.deleteMode === id) return; await T.settingsSet({ deleteMode: id }); renderSettings(); };
    dlc.append(row);
  }
  dls.append(dlc);

  // Free Up Space, with how much there is to free, and the originals it kept
  const fus = section('library', 'Free up space', 'Shorten clips to the part you trimmed, or clear out long and old ones. You pick which. Favorites and clips in drafts are never listed.');
  const fuc = h('div', 'setcard'), fur = h('div', 'setrow'), fut = h('div', 'settext', 'Checking...'), fub = h('button', 'btn sm ghost', 'Free Up Space...');
  fub.onclick = () => { closeSettings(); freeSpaceBox(); };
  fur.append(fut, fub); fuc.append(fur); fus.append(fuc);
  (async () => {
    if (!L.data) await loadLibrary();
    const no = await spaceNo(), each = new Map(), parts = [];
    if (!fut.isConnected) return;
    for (const k of Object.values(SPACE)) {
      const list = k.get(no);
      if (list.length) parts.push(`${k.name}: ${fmtSize(list.reduce((n, c) => n + k.frees(c), 0))}`);
      for (const c of list) each.set(c.path, Math.max(each.get(c.path) || 0, k.frees(c))); // (in two lists: counted once)
    }
    fut.replaceChildren(h('div', 'setname', parts.length ? `Up to ${fmtSize([...each.values()].reduce((a, b) => a + b, 0))} to free` : 'Nothing to free right now'));
    if (parts.length) fut.append(h('div', 'setpath wrap', parts.join('  ·  ')));
  })();
  T.spaceOriginals().then(o => {
    if (!o.ok || !o.list.length || !fuc.isConnected) return;
    const row = h('div', 'setrow'), t = h('div', 'settext'), b = h('button', 'btn sm ghost', 'Show');
    t.append(h('div', 'setname', `${plural(o.list.length, '1 original', '# originals')} kept, ${fmtSize(o.list.reduce((n, x) => n + x.size, 0))}`), h('div', 'setpath wrap', 'Whole clips from before they were shortened. They take up space until you delete them.'));
    b.onclick = () => { closeSettings(); freeSpaceBox('kept'); };
    row.append(t, b); fuc.append(row);
  });

  // saving edits made in the editor's Edit view (Trim always saves as you go)
  L.editSave = r.editSave;
  const svs = section('editing', 'Saving edits', 'How changes made in Edit are kept. Trims made in Trim always save as you go.');
  const esc = h('div', 'setcard');
  for (const [id, name, note] of [['manual', 'Save Changes or Cancel', 'Edit has Cancel and Save Changes buttons, and asks before leaving with unsaved changes.'], ['auto', 'Save automatically', 'Changes save as you make them; Edit just has Back to Trim.']]) {
    const row = h('button', 'setrow setopt' + (r.editSave === id ? ' on' : ''));
    const t = h('div', 'settext'); t.append(h('div', 'setname', name), h('div', 'setpath wrap', note));
    row.append(h('span', 'radio'), t);
    row.onclick = async () => { if (r.editSave === id) return; await T.settingsSet({ editSave: id }); L.editSave = id; if (window.qtSaveModeChanged) window.qtSaveModeChanged(); renderSettings(); };
    esc.append(row);
  }
  svs.append(esc);

  // updates
  const us = section('app', 'Updates', 'New versions come from the GitHub releases page.');
  const uc = h('div', 'setcard');
  const modes = [['ask', 'Ask first', 'Tells you when there is an update and shows what changed. Nothing downloads until you click Download.'],
    ['auto', 'Automatic', 'Downloads updates in the background and installs them the next time the app restarts.'],
    ['off', 'Off', "Doesn't check by itself. Use Help > Check for Updates."]];
  for (const [id, name, note] of modes) {
    const row = h('button', 'setrow setopt' + (r.updateMode === id ? ' on' : ''));
    const dot = h('span', 'radio');
    const t = h('div', 'settext'); t.append(h('div', 'setname', name), h('div', 'setpath wrap', note));
    row.append(dot, t);
    row.onclick = async () => { if (r.updateMode === id) return; await T.settingsSet({ updateMode: id }); renderSettings(); };
    uc.append(row);
  }
  const vrow = h('div', 'setrow');
  vrow.append(h('div', 'settext', `Version ${r.version}`));
  const chk = h('button', 'btn sm ghost', 'Check now'); chk.onclick = () => { closeSettings(); checkUpdates(); };
  const log = h('button', 'btn sm ghost', 'Changelog'); log.onclick = () => changelogBox();
  vrow.append(chk, log);
  uc.append(vrow);
  us.append(uc);

  // thumbnails
  const ts = section('app', 'Thumbnails', 'Previews for the library are saved so they load instantly. Clearing them is safe; they get made again as you scroll.');
  const tc = h('div', 'setcard');
  const trow = h('div', 'setrow');
  trow.append(h('div', 'settext', `${r.cache.files} files  ·  ${fmtSize(r.cache.bytes)}`));
  const clear = h('button', 'btn sm ghost', 'Clear');
  clear.onclick = () => after(() => T.thumbsClear());
  trow.append(clear);
  tc.append(trow);
  ts.append(tc);

  // empty folders
  const es = section('library', 'Empty folders', 'NVIDIA makes a folder for every game it sees, even if you never saved a clip. Folders with no files at all can go.');
  const ec = h('div', 'setcard');
  const erow = h('div', 'setrow');
  const etxt = h('div', 'settext', 'Checking...');
  erow.append(etxt);
  ec.append(erow);
  es.append(ec);
  T.libEmptyFolders().then(x => {
    const list = (x.ok && x.folders) || [];
    etxt.replaceChildren(h('div', 'setname', list.length ? `${list.length} empty folder${list.length === 1 ? '' : 's'}` : 'No empty folders'));
    if (list.length) {
      etxt.append(h('div', 'setpath wrap', list.map(folderName).join(', ')));
      const b = h('button', 'btn sm ghost', 'Delete');
      b.onclick = async () => {
        if (!(await confirmBox({
          title: `Delete ${list.length} empty folder${list.length === 1 ? '' : 's'}?`,
          body: `${list.map(folderName).join(', ')}. There are no files in them, and NVIDIA makes them again if you record that game.`,
        }))) return;
        const y = await T.libTrashEmpty(true);
        if (!y.ok) libToast(y.error, 'err');
        else {
          libToast(y.failed.length ? `Deleted ${y.deleted.length}. Skipped (not empty any more): ${y.failed.join(', ')}` : `Deleted ${y.deleted.length} empty folder${y.deleted.length === 1 ? '' : 's'}.`, y.failed.length ? 'err' : '');
          L.dirty = true; renderSettings();
        }
      };
      erow.append(b);
    }
  });

  // help add recording software (optional)
  const rs = section('app', 'Help add recording software', "Optional. If the app didn't find your recording software's folder by itself, you can send how that software stores its clips, so a later version finds it automatically for everyone. You'll see exactly what's sent before anything goes out.");
  const rc = h('div', 'setcard');
  const rrow = h('div', 'setrow');
  rrow.append(h('div', 'settext', 'Looking at your folders...'));
  rc.append(rrow);
  rs.append(rc);
  T.reportFolders().then(x => {
    rc.replaceChildren();
    const list = (x.ok && x.folders) || [];
    if (!list.length) { const row = h('div', 'setrow'); const t = h('div', 'settext'); t.append(h('div', 'setpath wrap', 'Add your recording software\'s folder first (Folders > Add folder in the sidebar).')); row.append(t); rc.append(row); return; }
    for (const f of list) {
      const row = h('div', 'setrow');
      const t = h('div', 'settext'); t.append(h('div', 'setname', f.guess || folderName(f.path)), h('div', 'setpath', f.path));
      const b = h('button', 'btn sm ' + (f.reported ? 'ghost' : ''), f.reported ? 'Sent · send again' : 'Send info...');
      b.onclick = () => reportBox(f.path);
      row.append(iconAvatar('folder', '#4e5058'), t, b);
      rc.append(row);
    }
  });

  groups.app.append(h('p', 'setnote ver', `${T.appName} ${r.version}`));
  markSetNav();
  if (at) requestAnimationFrame(() => [...box.querySelectorAll('button')].find(x => nameOf(x) === at)?.focus({ preventScroll: true }));
}

// ---------- start ----------
// After a crash the app starts this page again. What the old page had started goes on, and this page says how it went.
// Until a copy or Replace Original from before is done, no other one can start (window.exportLeft).
window.exportLeft = false;
T.restarted().then(r => {
  if (!r.restarted) return;
  window.exportLeft = r.busy;
  libToast(`${T.appName} ran into a problem and started again. Your saved edits are safe.${r.busy || r.going ? ' Your export goes on.' : ''}`, null, { text: 'Report', run: problemBox, ms: 15000, gone: () => { if (r.done) sayLeft(r.done); } });
  for (const x of r.exports) sayLeft(x);
});
function sayLeft(r) {
  if (r.background) { exportEnded(r, r.name); if (r.out) loadLibrary(); return; }
  window.exportLeft = false;
  if (r.cancelled) return;
  if (r.shortened !== undefined) libToast(`Free Up Space went on after the restart: ${plural(r.shortened, '1 clip', '# clips')} shortened.`);
  else if (!r.ok) libToast("The export from before the restart didn't finish. Try it again.", 'err');
  else if (r.copied) libToast('Copied after all. Paste into Discord with Ctrl+V.');
  else libToast('The export from before the restart is done.', null, r.out ? { text: 'Show in folder', run: () => T.reveal(r.out), ms: 12000 } : null);
  loadLibrary();
}
T.onLeftDone(sayLeft);
loadLibrary();
navCommit();
