const { app, BrowserWindow, ipcMain, dialog, shell, Menu, clipboard, net, screen, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFile } = require('child_process');
const { pathToFileURL } = require('url');

let FFMPEG = null;
try {
  FFMPEG = require('ffmpeg-static');
  if (FFMPEG) FFMPEG = FFMPEG.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
} catch (e) { /* fall back to PATH below */ }
if (!FFMPEG || !fs.existsSync(FFMPEG)) FFMPEG = 'ffmpeg';
if (process.env.BACKSTAGE_FFMPEG) FFMPEG = process.env.BACKSTAGE_FFMPEG; // tests: the Linux build can't read MPEG-TS
const joinclips = require('./joinclips.js');
const smartcut = require('./smartcut.js');
const { provenSilent } = require('./silence.js');
const TimeMap = require('./renderer/timemap.js');

const VIDEO_EXT = ['mp4', 'mkv', 'mov', 'webm', 'avi', 'flv', 'ts', 'm4v'];

const state = { outputs: new Set(), child: null, kids: new Set(), cancelled: false, busy: 0 }; // busy: exports running

// ---------- the app's log (userData/logs/app.log): what went wrong, for problem reports ----------
const logFile = () => path.join(app.getPath('userData'), 'logs', 'app.log');
function log(...a) {
  try {
    const f = logFile();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    try { if (fs.statSync(f).size > 1 << 20) fs.renameSync(f, f + '.old'); } catch (e) { /* new file */ }
    const text = a.map(x => (typeof x === 'string' ? x : x instanceof Error ? x.stack || x.message : JSON.stringify(x))).join(' ');
    fs.appendFileSync(f, `${new Date().toISOString()} ${text.slice(0, 4000)}\n`);
  } catch (e) { /* never let logging break anything */ }
}
function logTail(n) {
  try {
    const f = logFile(), st = fs.statSync(f), len = Math.min(st.size, 256 * 1024), b = Buffer.alloc(len);
    const fd = fs.openSync(f, 'r'); fs.readSync(fd, b, 0, len, st.size - len); fs.closeSync(fd);
    return b.toString('utf8').split('\n').slice(-n - 1).join('\n').trim();
  } catch (e) { return ''; }
}
process.on('uncaughtException', e => log('error (main):', e));
process.on('unhandledRejection', e => log('error (main, promise):', e));
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
// video files opened from outside the clip folders (Open file, drag and drop, paste); the overlay
// may read and export these too
const opened = new Set();
let win = null;
const IS_WIN = process.platform === 'win32';
// Windows' own tools by their full path: by name alone Windows looks in the current folder first, and "Open with"
// can start the app in the folder of the clip (a downloaded powershell.exe there would run instead)
const sysTool = (...p) => (IS_WIN && process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', ...p) : p[p.length - 1]);
// Chromium skips drawing pictures it hasn't decoded yet while you scroll and fills them in a
// moment later, which made cards flash blank. Decode them as they're drawn instead.
app.commandLine.appendSwitch('disable-checker-imaging');
// The app's name comes from package.json (productName). Names it used to have (newest first), so a
// rename keeps everyone's settings, caches and trimmed-clips folder.
const APP_NAME = app.getName();
const OLD_NAMES = ['Clip Editor', 'Clip Trimmer'].filter(n => n !== APP_NAME);
(function keepOldData() {
  // After a rename, bring the old name's settings, trims, clip names, thumbnails and library
  // choices over once. Moving the folder is quickest; if the new one already exists (or the old app
  // still had files open), the files are copied instead.
  try {
    const now = app.getPath('userData'), mark = path.join(now, '.migrated');
    if (fs.existsSync(mark)) return;
    for (const n of OLD_NAMES) {
      const old = path.join(app.getPath('appData'), n);
      if (!fs.existsSync(path.join(old, 'settings.json'))) continue;
      if (!fs.existsSync(now)) {
        try { fs.renameSync(old, now); fs.writeFileSync(mark, n); return; } catch (e) { /* copy instead */ }
      }
      fs.mkdirSync(now, { recursive: true });
      for (const f of ['settings.json', 'edits.json', 'names.json', 'people.json', 'games.json', 'thumbs', 'icons', 'Local Storage']) {
        const src = path.join(old, f);
        if (fs.existsSync(src)) { try { fs.cpSync(src, path.join(now, f), { recursive: true, force: true }); } catch (e) { /* skip that one */ } }
      }
      fs.writeFileSync(mark, n);
      return;
    }
    if (fs.existsSync(now)) fs.writeFileSync(mark, '');
  } catch (e) { /* start fresh */ }
})();
const copyDir = () => path.join(app.getPath('temp'), APP_NAME);

// ---------- clipboard (files) ----------

// One PowerShell kept running for clipboard work: starting a new one costs about half a second
// per copy. Commands go in one line at a time; each answer ends with a marker line.
let ps = null;
function psStart() {
  const child = spawn(sysTool('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command',
    "$OutputEncoding = [Console]::OutputEncoding = [Text.Encoding]::UTF8; while ($true) { $l = [Console]::In.ReadLine(); if ($l -eq $null) { break }; try { Invoke-Expression ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($l))) | Out-String -Width 4096 | Write-Output } catch { Write-Output '' }; Write-Output '<<END>>' }"],
  { windowsHide: true });
  const p = { child, buf: '', queue: [] };
  child.stdout.on('data', d => {
    p.buf += d.toString('utf8');
    let i;
    while ((i = p.buf.indexOf('<<END>>')) >= 0) {
      const out = p.buf.slice(0, i);
      p.buf = p.buf.slice(i + 7).replace(/^\r?\n/, '');
      const job = p.queue.shift();
      if (job) { clearTimeout(job.timer); job.resolve(out.trim()); }
    }
  });
  const dead = () => { if (ps === p) ps = null; for (const j of p.queue.splice(0)) { clearTimeout(j.timer); j.resolve(null); } };
  child.on('error', dead);
  child.on('close', dead);
  return p;
}
function powershell(cmd) {
  return new Promise(resolve => {
    try {
      if (!ps) ps = psStart();
      const p = ps;
      const job = { resolve, timer: setTimeout(() => { try { p.child.kill(); } catch (e) { /* ignore */ } }, 15000) };
      p.queue.push(job);
      p.child.stdin.write(Buffer.from(cmd, 'utf8').toString('base64') + '\n');
    } catch (e) { resolve(null); }
  });
}
// started a few seconds after launch so the first copy is quick too
app.whenReady().then(() => setTimeout(() => { if (IS_WIN && !ps) ps = psStart(); }, 4000));
let quitting = false;
// what's waiting to be saved, saved now
function saveAll() {
  if (settingsWait) writeSettings(settingsWait.s);
  for (const f of [...(editsTimer ? [saveEditsNow] : []), ...stores.map(s => s.flush), ...(indexTimer ? [saveIndex] : [])]) { try { f(); } catch (e) { /* ignore */ } }
}
app.on('will-quit', () => {
  quitting = true;
  dropParts();
  // renames waiting for the editor to let go of a clip, then the saved edits (written a moment later otherwise)
  for (const j of [...pendingNames.values()]) { qtFiles.delete(editKey(j.p)); closeFd(j.p); renamePending(j.p); }
  saveAll();
  // What ffmpeg was doing in the background (thumbnails, trims made ahead) stops with the app. Left running it kept
  // the processor busy, and an update installed on quitting couldn't replace ffmpeg.exe.
  if (fitJob) stopJob(fitJob);
  for (const c of [...helpers, ...[...prepared.values()].flatMap(e => [...e.job.kids])]) { try { c.kill(); } catch (e) { /* ignore */ } }
  // an export goes on until it's done; the update then waits for the next time
  if (state.busy && updater) updater.autoInstallOnAppQuit = false;
  if (ps) { try { ps.child.stdin.end(); ps.child.kill(); } catch (e) { /* ignore */ } }
});
// (PowerShell takes curly quotes for plain ones, so those are doubled too)
const psQuote = s => "'" + String(s).replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&') + "'";

// Put a file on the clipboard the same way Explorer's Ctrl+C does, so Discord can paste it.
async function copyFileToClipboard(p) {
  const list = Array.isArray(p) ? p : [p];
  if (QUIET) { quietClip = list.join('\n'); return; }
  if (IS_WIN) {
    const r = await powershell(`Set-Clipboard -LiteralPath ${list.map(psQuote).join(',')}; (Get-Clipboard -Format FileDropList | Select-Object -First 1).FullName`);
    if (!r || !list.some(x => path.resolve(r).toLowerCase() === path.resolve(x).toLowerCase())) throw new Error("Couldn't put the clip on the clipboard.");
    return;
  }
  clipboard.writeText(list.join('\n'));
}

// what's on the clipboard, enough to tell whether something else was copied since
async function clipStamp() {
  if (QUIET) return quietClip;
  const files = IS_WIN ? await powershell("(Get-Clipboard -Format FileDropList).FullName -join '|'") : '';
  try { return JSON.stringify([(await clipboard.read()).map(x => x.types), await clipboard.readText(), files]); } catch (e) { return String(files); }
}

// Path of a file copied in Explorer, or a path copied as text. Tries each source and
// returns the first one that is an existing file.
async function clipboardPath() {
  const isFile = p => { try { return !!p && fs.statSync(cleanPath(p)).isFile(); } catch (e) { return false; } };
  if (QUIET) { const first = quietClip.split('\n')[0]; return isFile(first) ? first : null; }
  if (IS_WIN) {
    try {
      const buf = await clipboard.readBuffer('FileNameW');
      const p = buf && buf.length ? Buffer.from(buf).toString('ucs2').replace(/\0[\s\S]*$/, '') : '';
      if (isFile(p)) return p;
    } catch (e) { /* ignore */ }
    const p = await powershell('(Get-Clipboard -Format FileDropList | Select-Object -First 1).FullName');
    if (isFile(p)) return p;
  }
  const t = String((await clipboard.readText()) || '').trim().split(/\r?\n/)[0];
  return isFile(t) ? cleanPath(t) : '';
}

// Copies made for the clipboard live in temp; clear out ones older than a day.
function cleanCopies() {
  try {
    for (const d of fs.readdirSync(copyDir())) {
      const full = path.join(copyDir(), d);
      if (Date.now() - fs.statSync(full).mtimeMs > 24 * 3600 * 1000) fs.rmSync(full, { recursive: true, force: true });
    }
  } catch (e) { /* folder may not exist yet */ }
}

// ---------- ffmpeg helpers ----------

const FF_WAIT = 30000; // a look at a file or one thumbnail takes well under a second: after this long it's stuck
// ffmpeg's background work (thumbnails, waveforms, silence checks): stopped when the app quits
const helpers = new Set();
function helper(c) { helpers.add(c); c.on('close', () => helpers.delete(c)); c.on('error', () => helpers.delete(c)); return c; }
// Reads ffmpeg's own description of a file (no ffprobe needed).
function ffInfo(file) {
  return new Promise((resolve, reject) => {
    const c = execFile(FFMPEG, ['-hide_banner', '-i', file], { windowsHide: true, maxBuffer: 1 << 22, timeout: FF_WAIT }, (err, _out, stderr) => {
      if (err && err.code === 'ENOENT') return reject(new Error('ffmpeg was not found.'));
      // it couldn't start, or never answered: that says nothing about the file
      if (err && err.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' && (err.killed || typeof err.code === 'string')) {
        return reject(new Error(err.killed ? "The file couldn't be read (no answer from its drive)." : `ffmpeg couldn't start (${err.code}). An antivirus may be blocking it.`));
      }
      const s = String(stderr || '');
      const dm = s.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      const duration = dm ? (+dm[1]) * 3600 + (+dm[2]) * 60 + parseFloat(dm[3]) : 0;
      let video = null, cur = null, comment = '', seenStream = false, turned = 0, inVideo = false;
      const audio = [];
      for (const l of s.split(/\r?\n/)) {
        const sm = l.match(/^\s*Stream #0:\d+.*?: (Video|Audio|Subtitle|Data|Attachment): (.*)$/);
        if (!seenStream && !sm) { const cm = l.match(/^\s+comment\s*:\s*(.+?)\s*$/); if (cm) comment = cm[1]; }
        if (sm) {
          seenStream = true;
          cur = null;
          inVideo = sm[1] === 'Video' && !video && !/attached pic/.test(l);
          if (inVideo) video = sm[2];
          if (sm[1] === 'Audio') {
            cur = { codec: (sm[2].match(/^(\w+)/) || [])[1] || '?', channels: ((sm[2].match(/\d+ Hz, ([^,]+)/) || [])[1] || '').trim(), title: '' };
            audio.push(cur);
          }
          continue;
        }
        const dm2 = inVideo && l.match(/displaymatrix: rotation of (-?[\d.]+)/);
        if (dm2) turned = Math.round(+dm2[1]);
        const t = cur && l.match(/^\s+(title|handler_name)\s*:\s*(.+?)\s*$/);
        if (t) cur[t[1] === 'title' ? 'title' : 'handler'] = t[2];
      }
      resolve({ duration, video, audio, comment, turned });
    });
    helper(c);
  });
}

async function probeVideo(file) {
  const { duration, video, audio, comment, turned } = await ffInfo(file);
  if (!video) throw new Error('No video stream found in that file.');
  const res = video.match(/,\s*(\d{2,5})x(\d{2,5})/);
  const f = video.match(/(\d+(?:\.\d+)?)\s*fps/) || video.match(/(\d+(?:\.\d+)?)\s*tbr/);
  let fps = f ? parseFloat(f[1]) : 30;
  if (!(fps >= 1 && fps <= 480)) fps = 30;
  // a phone's video can be stored on its side with a note to turn it: its size is the turned one, as it's shown
  const side = Math.abs(turned) % 180 === 90;
  // Discord clips label each audio track "<user id>:<kind>": all (full mix), application,
  // voice (one per person), soundboard, all_copy (duplicate of all)
  for (const a of audio) {
    const m = (a.handler || '').match(/^(\d+):([a-z_]+)$/);
    if (m) { a.kind = m[2]; a.user = m[1]; }
  }
  const discord = audio.length > 1 && audio.every(a => a.kind) && audio.some(a => a.kind === 'all');
  // Discord's clip info lists who was in the call, starting with whoever saved the clip
  let owner = null, users = [];
  if (discord) {
    const meta = await readDiscordMeta(file, fs.statSync(file).size);
    if (meta && Array.isArray(meta.users)) users = meta.users.map(String);
    // "You" is whoever saved most of the Discord clips on this PC (learned by the library);
    // until that's known, whoever saved this one
    const st = readSettings();
    owner = st.discordIdManual || st.discordId || users[0] || null;
  }
  // Encore recordings: tracks named in handler_name (Full mix, Microphone, Desktop audio, one per app).
  // Marked with comment "rec-format:N"; the track names alone also identify them (the marker is lost
  // when a file is re-saved by another tool).
  const encore = !discord ? encoreLayout(audio, comment) : null;
  // NVIDIA's own captures ("separate both tracks" gives game audio, then the mic)
  const nvidia = !discord && !encore && (NV_DATE.test(path.basename(file)) || audio.some(a => /^SoundHandle$/.test(a.handler || '')));
  return {
    discord, owner, users, nvidia, encore, videoLine: video,
    name: path.basename(file),
    url: pathToFileURL(file).href,
    codec: (video.match(/^(\w+)/) || [])[1] || '?',
    width: res ? +res[side ? 2 : 1] : null,
    height: res ? +res[side ? 1 : 2] : null,
    turned: !!turned,
    fps: Math.round(fps * 1000) / 1000,
    topFps: await steadyRate(file, fps, video) || topRate(fps, video),
    duration,
    size: fs.statSync(file).size,
    audio,
  };
}

const cleanPath = p => String(p || '').trim().replace(/^"(.*)"$/, '$1');

// The bundled Windows ffmpeg has no software AV1 decoder (NVIDIA's AV1 recordings fail with
// "Bitstream not supported"), but it can decode AV1 on the graphics card - and any PC that
// records AV1 has a card that can decode it.
const av1In = codec => (IS_WIN && /^av1/i.test(codec || '') ? ['-hwaccel', 'd3d11va', '-c:v', 'av1'] : []);

// With uneven frame times "fps" is the average. This is the rate its frames come at, so that an effects export
// (which needs an even rate) has a place for every one: ffmpeg's guess (tbr), or 30 or 60 when it has none.
function topRate(fps, line) {
  const m = line.match(/([\d.]+)(k?)\s*tbr/), tbr = m ? parseFloat(m[1]) * (m[2] ? 1000 : 1) : 0;
  if (!fps || !(tbr > fps)) return fps;
  const top = tbr <= 60 || tbr <= fps * 1.25 ? tbr : fps > 60 ? fps : fps > 30 ? 60 : fps > 15 ? 30 : fps;
  return Math.round(top * 1000) / 1000;
}

// A video of clips with different frame rates (a combined one): neither the average nor ffmpeg's guess is the rate of
// its fastest part. That's looked up in the frame times: the shortest step that's kept for a while (single short ones
// don't count, a recording's times can jump about). null: not such a video, or nothing steady in it.
async function steadyRate(file, fps, line) {
  const m = line.match(/([\d.]+)(k?)\s*tbr/), tbr = m ? parseFloat(m[1]) * (m[2] ? 1000 : 1) : 0;
  if (!(tbr && (tbr < fps * 0.97 || (fps > 60 && tbr > fps * 1.25)))) return null;
  const times = await smartcut.frameTimes(file);
  if (!times) return null;
  const steps = times.slice(1).map((t, i) => t - times[i]), RUN = 15;
  let best = null;
  for (let i = 0; i + RUN <= steps.length; i++) {
    let sum = 0, lo = Infinity, hi = 0;
    for (let k = i; k < i + RUN; k++) { const d = steps[k]; sum += d; if (d < lo) lo = d; if (d > hi) hi = d; }
    if (hi - lo < 0.0008 && (best === null || sum / RUN < best)) best = sum / RUN;
  }
  const top = best && Math.round(1000 / best) / 1000;
  return top && top <= 480 && top >= fps * 0.99 ? (Math.abs(top - Math.round(top)) < 0.02 ? Math.round(top) : top) : null;
}

// A track can start later than the video (someone who joined the call halfway) or have a gap. Mixing and raw
// output go by samples, not times, so silence is filled in where the track has nothing.
const IN_PLACE = 'aresample=async=1:first_pts=0';

// tracks: audio track numbers to draw (mixed together); default the first
function waveform(file, dur, buckets, tracks) {
  return new Promise(resolve => {
    const rate = 2000;
    const total = Math.max(1, dur * rate);
    const peaks = new Array(buckets).fill(0);
    let idx = 0, leftover = null;
    const t = Array.isArray(tracks) && tracks.length ? tracks.filter(i => Number.isInteger(i) && i >= 0) : [0];
    const pick = t.length > 1
      ? ['-filter_complex', t.map((i, n) => `[0:a:${i}]${IN_PLACE}[p${n}];`).join('') + t.map((_i, n) => `[p${n}]`).join('') + `amix=inputs=${t.length}:duration=longest:normalize=0[w]`, '-map', '[w]']
      : ['-map', `0:a:${t[0] || 0}`, '-af', IN_PLACE];
    const c = helper(spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', file, ...pick, '-vn',
      '-ac', '1', '-ar', String(rate), '-f', 's16le', '-'], { windowsHide: true }));
    c.stdout.on('data', d => {
      if (leftover) { d = Buffer.concat([leftover, d]); leftover = null; }
      if (d.length & 1) { leftover = d.subarray(d.length - 1); d = d.subarray(0, d.length - 1); }
      // each sample goes to the bucket for its moment in the clip, so the peaks always span the
      // whole width (rounding the bucket size up used to leave the last few empty)
      for (let i = 0; i < d.length; i += 2) {
        const v = Math.abs(d.readInt16LE(i));
        const b = Math.min(buckets - 1, Math.floor(idx++ * buckets / total));
        if (v > peaks[b]) peaks[b] = v;
      }
    });
    c.on('error', () => resolve(null));
    c.on('close', () => {
      const top = Math.max(1, ...peaks);
      resolve(peaks.map(p => Math.round(p / top * 1000) / 1000));
    });
  });
}

// a free file name in `dir`: "name.ext", then "name (2).ext", ...
function freeName(dir, name, ext) {
  let out = path.join(dir, name + ext);
  for (let n = 2; fs.existsSync(out); n++) out = path.join(dir, `${name} (${n})${ext}`);
  return out;
}

function runFfmpeg(args, length, onProgress, job = state) {
  return new Promise(resolve => {
    if (job.cancelled) { resolve({ ok: false, err: [], cancelled: true }); return; } // cancelled between two steps
    const tail = [];
    const child = spawn(FFMPEG, args, { windowsHide: true });
    if (job.low) { try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (e) { /* ignore */ } } // (behind a game)
    job.child = child;
    (job.kids || (job.kids = new Set())).add(child);
    let buf = '';
    child.stdout.on('data', d => {
      buf += d.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const l of lines) {
        const m = l.match(/^out_time_(?:us|ms)=(\d+)/);
        if (m && length > 0 && onProgress) onProgress(Math.min(1, (+m[1] / 1e6) / length));
      }
    });
    child.stderr.on('data', d => {
      tail.push(...d.toString().split(/\r?\n/).filter(Boolean));
      if (tail.length > 8) tail.splice(0, tail.length - 8);
    });
    child.on('error', e => { job.child = null; job.kids.delete(child); resolve({ ok: false, err: [e.message] }); });
    child.on('close', code => {
      job.child = null;
      job.kids.delete(child);
      if (code !== 0 && !job.cancelled) log(`ffmpeg failed (exit ${code}):`, tail.join(' | '), '| args:', args.filter(x => !String(x).includes(path.sep)).join(' ').slice(0, 1500));
      resolve({ ok: code === 0 && !job.cancelled, err: tail, cancelled: job.cancelled });
    });
  });
}

// ---------- quick trim (the overlay over the library) ----------
// Trims and audio settings are remembered per clip, like Discord: the clip itself is never
// changed, and a file is only made when you copy or save.
const editsFile = () => path.join(app.getPath('userData'), 'edits.json');
let edits = null, editsTimer = null;
const editKey = p => path.resolve(p).toLowerCase();
function allEdits() {
  if (!edits) edits = readData(editsFile()) || {};
  return edits;
}
const editFor = p => allEdits()[editKey(p)] || null;
function setEdit(p, e) {
  const all = allEdits();
  if (e) {
    const { clip, twins, ...x } = e, had = all[editKey(p)] || {}; // (which clip it is, is worked out here)
    const of = clipOf(p);
    all[editKey(p)] = { ...x, at: Date.now(), ...(of ? { clip: of } : {}), ...(had.twins ? { twins: had.twins } : {}) };
  } else delete all[editKey(p)];
  saveEditsSoon();
}
function saveEditsSoon() {
  clearTimeout(editsTimer);
  editsTimer = setTimeout(saveEdits, 300);
}
// A saved edit goes by the file's path, and remembers which clip it was made for: what the clip's name is kept by
// (nameKey) and its size in bytes. So it can follow a file that was moved in File Explorer (followMoved).
const clipId = (key, st) => `${key}|${st.size}`;
const openClips = new Map(); // clips opened in the editor -> their clipId (one can be moved while it's open)
function clipOf(p) {
  let st;
  try { st = fs.statSync(p); } catch (e) { return openClips.get(editKey(p)) || (allEdits()[editKey(p)] || {}).clip || null; }
  const f = loadIndex()[thumbKey(p, st)];
  return st.size && f && f.metaChecked && f.tagsV === 3 ? clipId(nameKey(st, f.meta, f.tags), st) : null; // (null: the next scan fills it in)
}
function saveEdits() { try { saveEditsNow(); } catch (e) { editsTimer = saveFailed('edits.json', e, saveEdits); } }
function saveEditsNow() { clearTimeout(editsTimer); editsTimer = null; writeWhole(editsFile(), JSON.stringify(allEdits())); }
// Something that couldn't be saved (a full drive, mostly) stays in memory and is tried again every few seconds
// and when quitting; the window says so, not more than every 10 minutes.
let saveTold = 0;
function saveFailed(what, e, again) {
  if (Date.now() - saveTold > 10 * 60 * 1000) {
    saveTold = Date.now();
    log(`${what} not saved:`, e.message);
    if (win && !win.isDestroyed()) win.webContents.send('save-failed', niceError(e));
  }
  return setTimeout(again, 5000);
}
const niceError = e => (/ENOSPC|No space left on device/i.test(`${e && e.code} ${e && e.message}`) ? 'The drive is full. Free up some space and try again.' : (e && e.message) || String(e));
// Written beside the old file and then put in its place: a crash or a full disk halfway never leaves half a file
function writeWhole(f, text, quick) {
  const tmp = f + '.new', fd = fs.openSync(tmp, 'w');
  let ok = false;
  try { fs.writeFileSync(fd, text); if (!quick) fs.fsyncSync(fd); ok = true; } // on the disk before it counts
  finally { fs.closeSync(fd); if (!ok) fs.rmSync(tmp, { force: true }); }
  try { fs.renameSync(tmp, f); } catch (e) { fs.writeFileSync(f, text); fs.rmSync(tmp, { force: true }); }
  if (dataSeen.has(f)) dataSeen.set(f, text);
}
const pauseFor = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// Reads one of the app's own data files; null when there is none. A good one is copied to .bak once per run. A
// damaged one (a power cut, a failing disk) is kept aside as .damaged and the copy is used: an empty start would
// be saved over everything the file still held.
const dataSeen = new Map(); // file -> what it held last
function readData(f) {
  let text = null;
  for (let n = 0; ; n++) {
    try { text = fs.readFileSync(f, 'utf8'); break; } catch (e) {
      if (e.code === 'ENOENT') break;
      if (n < 5) { pauseFor(40); continue; } // in use for a moment (an antivirus, a backup)
      log(`can't read ${path.basename(f)}:`, e.message);
      break;
    }
  }
  const good = t => { try { const j = JSON.parse(t); return j && typeof j === 'object' ? j : null; } catch (e) { return null; } };
  const data = text === null ? null : good(text);
  if (data) {
    if (!dataSeen.has(f)) { try { fs.copyFileSync(f, f + '.bak'); } catch (e) { /* no copy this time */ } }
    dataSeen.set(f, text);
    return data;
  }
  if (text === null && !fs.existsSync(f)) return null;
  let old = dataSeen.has(f) ? good(dataSeen.get(f)) : null;
  if (!old) try { old = good(fs.readFileSync(f + '.bak', 'utf8')); } catch (e) { /* no copy yet */ }
  if (text === null) return old; // still locked
  try {
    fs.copyFileSync(f, f + '.damaged');
    if (old) writeWhole(f, JSON.stringify(old));
  } catch (e) { /* tried again next time */ }
  log(`${path.basename(f)} was damaged:`, old ? 'the last good copy is used' : 'started empty');
  return old;
}
const qtFiles = new Set(); // clips open in the overlay; their bytes can be read by the player

// Encoding on the graphics card when there is one (NVIDIA, AMD or Intel), else the CPU. Checked
// once with a tiny test encode, since an encoder can be listed but not work on this PC.
let videoEnc = null;
function encoderWorks(args) {
  return new Promise(resolve => {
    const c = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=0.5',
      ...args, '-f', 'null', '-'], { windowsHide: true });
    const t = setTimeout(() => { try { c.kill(); } catch (e) { /* ignore */ } resolve(false); }, 10000);
    c.on('error', () => { clearTimeout(t); resolve(false); });
    c.on('close', code => { clearTimeout(t); resolve(code === 0); });
  });
}
const rateArgs = k => ['-b:v', `${k}k`, '-maxrate', `${Math.round(k * 1.5)}k`, '-bufsize', `${k * 2}k`];
const ENCODERS = [
  // p3: measured on a 1440p60 clip, 25% faster than p4 at practically the same quality (SSIM .978 vs .979)
  ['h264_nvenc', k => ['-c:v', 'h264_nvenc', '-preset', 'p3', '-tune', 'hq', '-rc', 'vbr', ...rateArgs(k), '-pix_fmt', 'yuv420p']],
  ['h264_amf', k => ['-c:v', 'h264_amf', '-quality', 'quality', '-rc', 'vbr_peak', ...rateArgs(k), '-pix_fmt', 'yuv420p']],
  ['h264_qsv', k => ['-c:v', 'h264_qsv', '-preset', 'medium', ...rateArgs(k), '-pix_fmt', 'nv12']],
];
const X264 = () => ['-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'];
async function pickEncoder() {
  if (videoEnc) return videoEnc;
  for (const [name, args] of ENCODERS) if (await encoderWorks(args(2000))) return (videoEnc = { name, args });
  return (videoEnc = { name: 'libx264', args: X264 });
}

// About the same bitrate as the original: the trim looks the same and stays about the same size per second
function sourceKbps(info) {
  const m = String(info.videoLine || '').match(/(\d+) kb\/s/);
  const k = m ? +m[1] : (info.size && info.duration ? info.size * 8 / info.duration / 1000 * 0.92 : 12000);
  return Math.round(Math.min(60000, Math.max(2000, k)));
}

// ---------- audio rows ----------
// Encore's file contract (marker rec-format:N): audio tracks are named in handler_name.
//  N=2 (Encore 0.4.1+) and files from 0.4.0: "Full mix" = everything incl. the mic, "Microphone",
//  "Desktop audio" (system sound without the mic, only when a mic was recorded), then one per app.
//  Older files (0.3.x, marker 1, no "Desktop audio" track): "Full mix" does NOT include the mic.
const ENCORE_RESERVED = ['full mix', 'microphone', 'desktop audio'];
function encoreLayout(audio, comment) {
  if (!audio || audio.length < 2) return null;
  const names = audio.map(a => (a.handler || '').trim().toLowerCase());
  const m = String(comment || '').match(/rec-format:(\d+)/i);
  if (!m && names[0] !== 'full mix') return null;
  const format = m ? +m[1] : 1;
  const at = n => names.indexOf(n);
  const full = at('full mix'), mic = at('microphone'), desktop = at('desktop audio');
  const apps = names.map((n, i) => (n && !ENCORE_RESERVED.includes(n) ? i : -1)).filter(i => i >= 0);
  // the old layout's Full mix lacks the mic: an untouched export has to add it back
  const old = format < 2 && mic >= 0 && desktop < 0;
  return { format, full, mic, desktop, apps, old };
}
// Discord clips carry each source separately (the game/app, one voice track per person, the
// soundboard) plus a full mix; NVIDIA's "separate tracks" recordings have the game, then the mic.
// Each row ("group") is one or more audio tracks with its own mute and volume.
function audioGroups(info) {
  const a = info.audio || [];
  if (!a.length) return [];
  const g = (key, name, icon, idx, extra) => ({ key, name, icon, idx, ...extra });
  if (info.discord) {
    const of = test => a.map((x, i) => (test(x) ? i : -1)).filter(i => i >= 0);
    const out = [];
    const game = of(x => x.kind === 'application' || !['all', 'all_copy', 'voice', 'soundboard'].includes(x.kind));
    if (game.length) out.push(g('game', 'Game / Desktop', 'gamepad', game));
    // one row per person: you first, then everyone else in the order Discord stored them
    const people = allPeople(), me = info.owner;
    const voices = of(x => x.kind === 'voice').sort((x, y) => (a[y].user === me) - (a[x].user === me) || x - y);
    let n = me && voices.some(i => a[i].user === me) ? 1 : 0;
    for (const i of voices) {
      const u = a[i].user, mine = !!me && u === me;
      out.push(g('v:' + u, mine ? 'You' : people[u] || `Person ${++n}`, 'mic', [i], { user: u, me: mine, named: !mine && !!people[u] }));
    }
    const sb = of(x => x.kind === 'soundboard');
    if (sb.length) out.push(g('sb', 'Soundboard', 'music', sb));
    if (out.length) return out;
    return [g('audio', 'Audio', 'speaker', [Math.max(0, a.findIndex(x => x.kind === 'all'))])];
  }
  if (a.length === 1) return [g('audio', 'Audio', 'speaker', [0])];
  if (info.encore) {
    // one row per track except Full mix (it already contains the rest); Desktop audio only when
    // there are no per-app tracks. Never mixed with the others.
    const E = info.encore, out = [];
    if (E.mic >= 0) out.push(g('e:microphone', 'Microphone', 'mic', [E.mic]));
    for (const i of E.apps) out.push(g('e:' + a[i].handler.trim().toLowerCase(), a[i].handler.trim(), 'speaker', [i]));
    if (E.desktop >= 0 && !E.apps.length) out.push(g('e:desktop audio', 'Desktop audio', 'speaker', [E.desktop]));
    return out.length ? out : [g('audio', 'Audio', 'speaker', [Math.max(0, E.full)])];
  }
  const mic = a.map((x, i) => i).filter(i => i > 0 && (info.nvidia || /\b(mic|microphone|voice|commentary)\b/i.test(a[i].title || '') || a.length === 2));
  const game = a.map((x, i) => i).filter(i => !mic.includes(i));
  return [g('game', 'Game / Desktop', 'gamepad', game), g('voice', 'Microphone', 'mic', mic)].filter(x => x.idx.length);
}
// a group's saved mute/volume (Discord voices saved before there was a row per person used 'voice')
function savedFor(g, audio) {
  const s = (audio || {})[g.key] || (g.key.startsWith('v:') ? (audio || {}).voice : null);
  return { mute: !!(s && s.mute), vol: s ? Math.min(2, Math.max(0, +s.vol || 0)) : 1 };
}
// what goes into the exported file: an untouched Discord clip keeps Discord's own full mix
function sourcesFor(info, audio) {
  const groups = audioGroups(info).map(g => ({ ...g, ...savedFor(g, audio) }));
  const untouched = groups.every(g => !g.mute && Math.abs(g.vol - 1) < 0.001);
  if (info.discord && untouched) { const all = (info.audio || []).findIndex(x => x.kind === 'all'); if (all >= 0) return [{ index: all, gain: 1 }]; }
  // an untouched Encore clip keeps its own Full mix (plus the mic for files whose Full mix lacks it)
  if (info.encore && untouched && info.encore.full >= 0) {
    const E = info.encore;
    return [{ index: E.full, gain: 1 }, ...(E.old ? [{ index: E.mic, gain: 1 }] : [])];
  }
  return groups.filter(g => !g.mute && g.vol > 0.001).flatMap(g => g.idx.map(i => ({ index: i, gain: g.vol })));
}

// ---------- names (only inside the app; files are never renamed) ----------
// Tied to the clip itself rather than its path, so a name survives the file being moved or renamed:
// Discord clips by when they were made and who saved them, others by size and modified time.
const stores = [];
const jsonStore = (file, quick) => {
  let data = null, timer = null;
  const f = () => path.join(app.getPath('userData'), file);
  const all = () => { if (!data) data = readData(f()) || {}; return data; };
  const write = () => { clearTimeout(timer); timer = null; writeWhole(f(), JSON.stringify(data), quick); };
  const attempt = () => { try { write(); } catch (e) { timer = saveFailed(file, e, attempt); } };
  const save = () => { clearTimeout(timer); timer = setTimeout(attempt, 200); };
  // what's waiting to be saved, saved now (throws when it can't be)
  const store = { all, save, flush: () => { if (timer) write(); } };
  stores.push(store);
  return store;
};
const names = jsonStore('names.json'), people = jsonStore('people.json');
// what a clip was before Backstage renamed its file (type, recorder, date, game: things read from
// the old name, like NVIDIA's ".DVR"), keyed like names.json
const kept = jsonStore('kept.json');
// starred clips (Favorites on Home), keyed like names.json so a star follows the clip through renames
const favs = jsonStore('favorites.json');
// Combined videos by their id: drafts, and what the exported ones were made of (done), so they can be changed again
const combined = jsonStore('combined.json');
// clips moved to another game with Change Game..., keyed like names.json: { name, key } (key: the game's in the
// library when it's one of Discord's, for one that only its program name matches)
const picked = jsonStore('gamepicks.json');
const cleanPick = g => { const name = cleanTitle(g && g.name); return name ? { name, ...(/^app:\d+$/.test(g.key) ? { key: g.key } : {}) } : null; };
const allPeople = () => people.all();
// A clip's key for names.json and kept.json: Discord's info, else Encore's encore_id (0.9.36+; follows the
// clip through renames, moves and Replace original), else its size and date
const nameKey = (st, meta, tags) => (meta && meta.createdAt ? `d:${meta.createdAt}:${(meta.users || [])[0] || ''}`
  : tags && tags.encore_id ? `e:${tags.encore_id}` : `s:${st.size}:${Math.round(st.mtimeMs / 1000)}`);
async function titleOf(p) {
  try {
    const st = fs.statSync(p);
    const { e } = await fileFacts(p, path.basename(p), st);
    return names.all()[nameKey(st, e.meta, e.tags)] || null;
  } catch (err) { return null; }
}
const cleanTitle = t => String(t || '').replace(/[\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);

// ---------- making files ----------
// file names for what's made: the clip's name if it has one, else the original's name + "_trim"
const outName = (src, title) => (title ? fileNameFor(title) || safeName(title) : path.basename(src, path.extname(src)).replace(/_trim\d*$/, '') + '_trim');
// a fresh folder in temp for one file (clipboard copies keep a plain name that way)
function tempDir(tag) {
  const d = path.join(copyDir(), `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

// list: [{ index, gain }] audio tracks to keep and how loud ([] = no audio). keepTracks: every audio
// track as it is, plus the file's own info (for replacing the original).
// ---------- effects: crop, zoom, blur, layers, added audio, volume points, fades ----------
// The editor saves them with the trim (edit.fx). Text, pictures, shapes and drawings arrive as
// full-frame transparent PNGs the editor drew itself (in userData/fx), so the export shows
// exactly what the preview did. Any effect means the whole clip is encoded (no smart cut).
const fxDir = () => { const d = path.join(app.getPath('userData'), 'fx'); fs.mkdirSync(d, { recursive: true }); return d; };
const fxFile = name => path.join(fxDir(), path.basename(String(name || '')));
const fxAllowed = new Set(); // added sound files the editor may read
const num = (v, a, b, d = a) => { v = Number(v); return Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d; };
const box01 = b => ({ x: num(b && b.x, 0, 1, 0), y: num(b && b.y, 0, 1, 0), w: num(b && b.w, 0.01, 1, 1), h: num(b && b.h, 0.01, 1, 1) });
const OVERLAYS = ['text', 'image', 'draw', 'shape'];
function cleanFx(fx) {
  if (!fx || typeof fx !== 'object') return null;
  const out = { crop: null, layers: [], sounds: [], vpts: {}, fades: {}, cuts: {}, speeds: [] };
  if (fx.crop) { const c = box01(fx.crop); if (c.w < 0.999 || c.h < 0.999) out.crop = c; }
  const vtracks = Array.isArray(fx.vtracks) ? fx.vtracks : [], atracks = Array.isArray(fx.atracks) ? fx.atracks : [];
  for (const l of Array.isArray(fx.layers) ? fx.layers : []) {
    // speed parts (clip time, on V1): the timeline's own time, worked out by TimeMap
    if (l && l.type === 'speed') {
      if (TimeMap.RATES.includes(+l.rate) && num(l.end, 0, 1e6) > num(l.start, 0, 1e6) + 0.01) {
        out.speeds.push({ type: 'speed', start: num(l.start, 0, 1e6), end: num(l.end, 0, 1e6), rate: +l.rate, mute: !!l.mute, ease: l.ease !== false });
      }
      continue;
    }
    // parts that are cut out, and freezes: TimeMap's too
    if (l && (l.type === 'cut' || l.type === 'freeze')) {
      const x = { type: l.type, start: num(l.start, 0, 1e6), end: num(l.end, 0, 1e6) };
      if (l.type === 'freeze') x.len = num(l.len, 0.05, 60, 1);
      if (x.end > x.start + (l.type === 'cut' ? 0.01 : 1e-5)) out.speeds.push(x);
      continue;
    }
    if (!l || l.hidden || !['zoom', 'blur', ...OVERLAYS].includes(l.type)) continue;
    if (l.type !== 'zoom' && vtracks[l.track | 0] && vtracks[l.track | 0].hidden) continue; // zooms are on V1, which can't be hidden
    const L = { type: l.type, track: num(l.track, 0, 99, 0) | 0, start: num(l.start, 0, 1e6), end: num(l.end, 0, 1e6) };
    if (!(L.end > L.start)) continue;
    if (l.type === 'zoom') {
      Object.assign(L, { box: box01(l.box), ein: num(l.ein, 0, 30, 0), eout: num(l.eout, 0, 30, 0) });
      // steps: zoom on from where it is to another box, from time t over `ease`
      const steps = (Array.isArray(l.steps) ? l.steps : []).filter(st => st && st.box)
        .map(st => ({ t: num(st.t, 0, 1e6), ease: num(st.ease, 0, 10, 0.4), box: box01(st.box) }))
        .filter(st => st.t > L.start && st.t < L.end).sort((a, b) => a.t - b.t);
      if (steps.length) L.steps = steps;
    }
    else if (l.type === 'blur') Object.assign(L, { box: box01(l.box), strength: num(l.strength, 1, 10, 5) });
    else { if (!l.png || !fs.existsSync(fxFile(l.png))) continue; L.png = fxFile(l.png); }
    out.layers.push(L);
  }
  out.layers.sort((a, b) => a.track - b.track || (b.type === 'blur') - (a.type === 'blur')); // higher tracks on top; a track's blur under its drawn layers
  for (const s of Array.isArray(fx.sounds) ? fx.sounds : []) {
    if (!s || s.mute || !(num(s.vol, 0, 2, 1) > 0.001) || typeof s.path !== 'string' || !fs.existsSync(s.path)) continue;
    if (atracks[s.track | 0] && atracks[s.track | 0].mute) continue;
    const S = { key: 's:' + String(s.id), path: s.path, at: num(s.at, 0, 1e6), from: num(s.from, 0, 1e6), to: num(s.to, 0, 1e6), vol: num(s.vol, 0, 2, 1), on: !!s.on };
    if (!(S.to > S.from)) continue;
    out.sounds.push(S);
    // its volume points are kept relative to where it starts
    if (Array.isArray(s.pts) && s.pts.length) out.vpts[S.key] = s.pts.map(p => [S.at + num(p && p[0], 0, 1e6), num(p && p[1], 0, 2, 1)]).sort((a, b) => a[0] - b[0]);
  }
  if (fx.vpts && typeof fx.vpts === 'object') {
    for (const [k, pts] of Object.entries(fx.vpts)) {
      if (!Array.isArray(pts) || !pts.length || k.startsWith('s:')) continue;
      out.vpts[k] = pts.map(p => [num(p && p[0], 0, 1e6), num(p && p[1], 0, 2, 1)]).sort((a, b) => a[0] - b[0]);
    }
  }
  // the clip's own sound rows cut into pieces: each plays from..to (clip time) at `at`
  if (fx.cuts && typeof fx.cuts === 'object') {
    for (const [k, c] of Object.entries(fx.cuts)) {
      if (!c || !Array.isArray(c.pieces) || k.startsWith('s:')) continue;
      out.cuts[k] = c.pieces.filter(p => p && !p.mute).map(p => ({ from: num(p.from, 0, 1e6), to: num(p.to, 0, 1e6), at: num(p.at, 0, 1e6), vol: num(p.vol, 0, 2, 1) }))
        .filter(p => p.to > p.from + 0.001 && p.vol > 0.001).sort((a, b) => a.at - b.at);
    }
  }
  const f = fx.fades || {};
  for (const k of ['vin', 'vout', 'ain', 'aout']) if (num(f[k], 0, 10, 0) > 0) out.fades[k] = num(f[k], 0, 10, 0);
  return out.crop || out.layers.length || out.sounds.length || out.speeds.length || Object.keys(out.vpts).length || Object.keys(out.fades).length || Object.keys(out.cuts).length ? out : null;
}
const f4 = n => String(Math.round(n * 10000) / 10000), f8 = n => n.toFixed(8);
// a volume curve through the points (straight lines between them), on the export's own clock
function curveExpr(pts, off) {
  if (!pts || !pts.length) return null;
  const p = pts.map(([t, v]) => [t - off, v]);
  const segs = [{ to: f4(p[0][0]), e: f4(p[0][1]) }];
  for (let i = 0; i < p.length - 1; i++) {
    const [t1, v1] = p[i], [t2, v2] = p[i + 1];
    segs.push({ to: f4(t2), e: t2 - t1 > 1e-4 ? `${f4(v1)}+(${f4(v2 - v1)})*(t-(${f4(t1)}))/${f4(t2 - t1)}` : f4(v2) });
  }
  segs.push({ e: f4(p[p.length - 1][1]) });
  return stepsExpr('t', segs);
}
// one expression per stretch of time ({ to: where it ends, e }), in order. Halved each time instead of one
// if() inside the next: ffmpeg gives up at about 100 levels.
function stepsExpr(x, segs) {
  if (segs.length === 1) return segs[0].e;
  const m = segs.length >> 1;
  return `if(lt(${x},${segs[m - 1].to}),${stepsExpr(x, segs.slice(0, m))},${stepsExpr(x, segs.slice(m))})`;
}
// zooms: each eases in (smoothstep) over ein, holds, eases out over eout; rect = full frame to box.
// A zoom's steps move its box on to another one from time t over `ease` (smoothstep), the same way
// zoomBoxAt does in the editor: b = b*(1-u) + step*u, one step after another.
function zoomExpr(zooms, off) {
  const ss = (v, a, d) => (d > 0.001 ? `(clip((it-(${f4(v)}))/${f4(d)},0,1))` : `gte(it,${f4(v)})`);
  const terms = zooms.map(z => {
    const S = Math.max(0, z.start - off), E = z.end - off, half = (E - S) / 2;
    const a = Math.min(z.ein, half), b = Math.min(z.eout, half);
    const rin = a > 0.001 ? `clip((it-(${f4(S)}))/${f4(a)},0,1)` : `gte(it,${f4(S)})`;
    const rout = b > 0.001 ? `clip((${f4(E)}-it)/${f4(b)},0,1)` : `lt(it,${f4(E)})`;
    const u = `min(${rin},${rout})`;
    // the box, as expressions of time when there are steps
    const bx = { x: f4(z.box.x), y: f4(z.box.y), w: f4(z.box.w) };
    for (const st of z.steps || []) {
      const v = ss(st.t - off, 0, st.ease), us = st.ease > 0.001 ? `(${v}*${v}*(3-2*${v}))` : v;
      for (const k of ['x', 'y', 'w']) bx[k] = `((${bx[k]})*(1-${us})+${f4(st.box[k])}*${us})`;
    }
    return { e: `(${u})*(${u})*(3-2*(${u}))`, bx };
  });
  const sum = g => terms.map(t => `(${g(t.bx)})*${t.e}`).join('+');
  return { z: `1/(1-(${sum(b => `1-${b.w}`)}))`, x: `(${sum(b => b.x)})*iw`, y: `(${sum(b => b.y)})*ih` };
}
const even = n => Math.max(2, Math.floor(n / 2) * 2);
// A clip's colours from ffmpeg's line about it, "yuv420p(tv, bt709, progressive)" or "(pc, bt709/bt709/iec61966-2-1)":
// { range, matrix, primaries, transfer }, each null when the file doesn't say
const COLOUR = /^(bt709|bt470bg|bt470m|smpte170m|smpte240m|bt2020nc|bt2020|bt2020-10|smpte2084|arib-std-b67|iec61966-2-1|smpte432)$/;
function colourOf(info) {
  const m = String(info.videoLine || '').match(/\b(?:yuv|nv|p01|gbr|gray)\w*\(([^)]*)\)/), out = { range: null, matrix: null, primaries: null, transfer: null };
  for (const w of m ? m[1].split(',').map(x => x.trim()) : []) {
    if (w === 'tv' || w === 'pc') out.range = w;
    const c = w.split('/');
    if (c.length !== 1 && c.length !== 3) continue;
    const [a, b, d] = c.length === 3 ? c : [w, w, w];
    if (COLOUR.test(a)) out.matrix = a;
    if (COLOUR.test(b)) out.primaries = b;
    if (COLOUR.test(d)) out.transfer = d;
  }
  return out;
}
const sizeName = b => b >= 1073741824 ? `${+(b / 1073741824).toFixed(2)} GB` : `${Math.round(b / 1048576)} MB`;
// piece: one clip of a joined video (joinclips.js) instead of a file of its own: { w, h, level, fps, k, sized, soft } = the
// joined video's size and H.264 level, this clip's frame rate and bitrate, whether that rate is a limit, and whether to leave
// the graphics card out
async function fxMake({ src, info, start, length, list, fx, target, out, progress, job, audioOnly, mark = ['-movflags', '+faststart'], speed = 1, piece = null }) {
  fx = fx || { crop: null, layers: [], sounds: [], vpts: {}, fades: {}, cuts: {}, speeds: [] };
  const cuts = fx.cuts || {};
  // The first frame is the one showing at the start. A saved start is rounded to a millisecond, which can land
  // just after that frame, so the whole stretch is read a millisecond early.
  start = Math.max(0, start - 0.001);
  const end = start + length;
  const W = info.width || 1920, H = info.height || 1080, fps = info.topFps || info.fps || 30;
  // The timeline's time (speed parts and the trim's speed): the clip's picture and sound are retimed to
  // it; text, pictures, blur and added sounds are placed on it (O0 = where the trim starts on it).
  const map = TimeMap.build(fx.speeds || [], speed, Math.max(end, info.duration || 0));
  const O0 = map.toOut(start), outLen = map.toOut(end) - O0;
  const segs = [];
  for (const g of map.between(start, end)) {
    const last = segs[segs.length - 1];
    if (last && last.rate === g.rate && last.mute === g.mute && g.c0 - last.c1 < 1e-6) last.c1 = g.c1;
    else segs.push({ ...g, jump: g.c0 - (last ? last.c1 : start) > 1e-6 }); // (jump: something before it is cut out)
  }
  if (!segs.length) throw new Error('Everything in the trim is cut out.');
  let cw = even(W), ch = even(H), cx = 0, cy = 0;
  if (fx.crop) {
    cw = even(fx.crop.w * W); ch = even(fx.crop.h * H);
    cx = Math.max(0, Math.min(W - cw, Math.round(fx.crop.x * W))); cy = Math.max(0, Math.min(H - ch, Math.round(fx.crop.y * H)));
  }
  // the picture is read around long parts that are cut out: going through all of an hour for the two ends of it takes many minutes
  const reads = [{ from: start, to: end }];
  segs.forEach((g, i) => { const at = i ? segs[i - 1].c1 : start; if (!audioOnly && g.c0 - at > 10) { reads[reads.length - 1].to = at + 0.5; reads.push({ from: g.c0 - 1, to: end }); } });
  const inputs = reads.flatMap(r => [...av1In(info.codec), '-ss', r.from.toFixed(6), '-t', (r.to - r.from).toFixed(6), '-i', src]);
  let nIn = reads.length;
  const parts = [];
  let n = 0, cur = '[0:v]';
  if (reads.length > 1) {
    reads.forEach((r, i) => parts.push(`[${i}:v]setpts=PTS+${(r.from - start).toFixed(6)}/TB${i === reads.length - 1 ? ',tpad=stop_mode=clone:stop=1' : ''}[r${i}]`)); // (interleave keeps back the very last frame)
    parts.push(`${reads.map((r, i) => `[r${i}]`).join('')}interleave=nb_inputs=${reads.length}[rall]`); cur = '[rall]';
  }
  const next = () => `[v${n++}]`;
  const seen = l => l.end > O0 && l.start < O0 + outLen; // on the timeline
  const fadeOut = d => { d = Math.min(d, outLen); return `st=${f4(outLen - d)}:d=${f4(d)}`; }; // ends with the clip
  // on from the frame at its start up to the frame before its end, as in the editor
  const f6 = x => String(Math.round(x * 1e6) / 1e6);
  const en = l => `gte(t,${f6(Math.max(0, l.start - O0 - 0.0005))})*lt(t,${f6(l.end - O0 - 0.0005)})`;
  // drawn layers are turned into the clip's own kind of colours (left to itself ffmpeg uses the old TV one,
  // which shifts them); a clip that doesn't say gets what players assume for its size
  const col = colourOf(info), hdr = !!piece && !audioOnly && /^(smpte2084|arib-std-b67)$/.test(col.transfer || '');
  // (joined clips all get the usual colours; an HDR one is brought down to them first, or it would look washed out)
  if (hdr) {
    const o = next();
    parts.push(`${cur}zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=mobius:param=0.5:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p${o}`); cur = o;
    Object.assign(col, { range: 'tv', matrix: 'bt709', primaries: 'bt709', transfer: 'bt709' });
  }
  const matrix = ['bt470bg', 'smpte170m'].includes(col.matrix) || (!col.matrix && H < 720) ? 'bt601' : col.matrix && col.matrix.startsWith('bt2020') ? 'bt2020' : 'bt709';
  const colours = `out_color_matrix=${matrix}:out_range=${col.range === 'pc' ? 'pc' : 'tv'}`;
  // target size: the bitrate that fits, and a smaller picture when that's too few bits for it
  let vk = Math.round(Math.max(2000, sourceKbps(info) * (cw * ch) / (W * H))), ow = cw, oh = ch, ofps = fps;
  const hasAudio = list.length || fx.sounds.length;
  let sized = !!(piece && piece.sized); // encoding to a bitrate that fits the target (else the normal quality settings)
  if (target && !audioOnly) {
    const fit = Math.floor(target * 8 / 1000 / outLen * 0.93 - (hasAudio ? 160 : 0));
    if (fit < 150) throw Object.assign(new Error(`It's too long to fit in ${sizeName(target)}. Trim it shorter first.`), { tooLong: true });
    // a big limit (Nitro's 1 GB) that a normal export already fits: the normal export, checked after
    sized = fit < vk;
    vk = Math.min(vk, fit);
    const bpp = () => vk * 1000 / (ow * oh * ofps);
    for (const hh of [1080, 720, 480]) if (bpp() < 0.05 && oh > hh) { ow = even(cw * hh / ch); oh = hh; }
    if (bpp() < 0.05 && ofps > 60) ofps = 60;
    if (bpp() < 0.05 && ofps > 30) ofps = 30;
  }
  if (piece && !audioOnly) { vk = piece.k; ofps = piece.fps; }
  if (!audioOnly) {
    if (fx.crop) { const o = next(); parts.push(`${cur}crop=${cw}:${ch}:${cx}:${cy}${o}`); cur = o; }
    const zooms = fx.layers.filter(l => l.type === 'zoom' && l.end > start && l.start < end); // clip time
    if (zooms.length) {
      const z = zoomExpr(zooms, start), o = next();
      // (zoompan forgets the clip's colours)
      const keep = [['range', col.range], ['color_primaries', col.primaries], ['color_trc', col.transfer], ['colorspace', col.matrix]].filter(x => x[1]).map(x => x.join('=')).join(':');
      parts.push(`${cur}fps=${f4(fps)}:start_time=0,zoompan=z='${z.z}':x='${z.x}':y='${z.y}':d=1:s=${cw}x${ch}:fps=${f4(fps)}${keep ? `,setparams=${keep}` : ''}${o}`); cur = o;
    }
    // The frames move to their time on the timeline (repeated when slower or frozen, skipped when faster). Those of a
    // part that's cut out all land where it was; the last one of them is the one that's showing where it goes on.
    if (!map.identity) {
      // (with a freeze or a cut the frames have to be counted from exactly where the trim starts, not from the first one)
      const exact = segs.some(g => g.hold || g.jump), X = exact ? 'T' : '(T-STARTT)';
      const e = stepsExpr(X, segs.map(g => ({ to: f4(g.c1 - start), e: `(${f4(g.o0 - O0)}+${g.jump ? `max(0,${X}-${f4(g.c0 - start)})` : `(${X}-${f4(g.c0 - start)})`}/${g.hold ? f8(g.rate) : f4(g.rate)})` })));
      // (a freeze at the very end has no frame after it to last until)
      const held = segs.filter(g => g.hold).reduce((n, g) => n + (g.c1 - g.c0) / g.rate, 0);
      const o = next();
      parts.push(`${cur}setpts='(${e})/TB',fps=${f4(ofps)}${exact ? ':start_time=0' : ''}${held ? `,tpad=stop_mode=clone:stop_duration=${f4(held)}` : ''}${o}`); cur = o;
    }
    // blur boxes and drawn layers, bottom track first: a blur blurs everything under it
    for (const l of fx.layers.filter(x => x.type !== 'zoom' && seen(x))) {
      if (OVERLAYS.includes(l.type)) {
        inputs.push('-i', l.png);
        const s = next(), o = next();
        parts.push(`[${nIn++}:v]format=rgba,scale=${cw}:${ch}:${colours},format=yuva420p${s}`, `${cur}${s}overlay=0:0:enable='${en(l)}'${o}`); cur = o;
        continue;
      }
      const bw = even(l.box.w * cw), bh = even(l.box.h * ch);
      const bx = Math.max(0, Math.min(cw - bw, Math.round(l.box.x * cw))), by = Math.max(0, Math.min(ch - bh, Math.round(l.box.y * ch)));
      // boxblur takes a radius under half the box; the colours are stored at half size, so theirs is under a quarter
      const side = Math.min(bw, bh), want = Math.max(1, Math.round(l.strength * ch / 120));
      const r = Math.max(0, Math.min(Math.ceil(side / 2) - 1, want)), rc = Math.max(0, Math.min(Math.ceil(side / 4) - 1, want));
      const a = next(), b = next(), c = next(), o = next();
      parts.push(`${cur}split=2${a}${b}`, `${b}crop=${bw}:${bh}:${bx}:${by},boxblur=${r}:3:${rc}:3${c}`, `${a}${c}overlay=${bx}:${by}:enable='${en(l)}'${o}`); cur = o;
    }
    const post = [];
    if (piece) post.push(`fps=${f4(ofps)}:start_time=0`);
    else if (ow !== cw || oh !== ch) post.push(`scale=${ow}:${oh}:flags=lanczos`);
    if (ofps !== fps && map.identity && !piece) post.push(`fps=${ofps}`);
    if (fx.fades.vin) post.push(`fade=t=in:st=0:d=${f4(fx.fades.vin)}`);
    if (fx.fades.vout) post.push(`fade=t=out:${fadeOut(fx.fades.vout)}`);
    // a joined clip: as big as fits in the joined video with black around it, in the shared colours, and exactly as
    // many frames as its length (the last one is repeated when the clip stops a little early)
    if (piece) {
      const from = matrix.startsWith('bt') ? `in_color_matrix=${matrix}:` : '', wide = col.range ? `in_range=${col.range}:` : '';
      post.push(`scale=${piece.w}:${piece.h}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos:${from}${wide}out_color_matrix=bt709:out_range=tv`,
        `pad=${piece.w}:${piece.h}:(ow-iw)/2:(oh-ih)/2`, 'setsar=1', 'format=yuv420p', 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv',
        'tpad=stop_mode=clone:stop_duration=1', `trim=end_frame=${Math.max(1, Math.round(outLen * ofps))}`, `setpts=N/${f4(ofps)}/TB`);
    }
    post.push('format=yuv420p');
    parts.push(`${cur}${post.join(',')}[vout]`);
  }
  // sound: the clip's tracks (each with its volume and points, retimed with the picture) and the added
  // sounds (on the timeline), mixed
  // base: the number of its first input. own: read from the clip apart from the picture, `more` seconds further than the trim
  const labels = [], clipSound = (base, own, more = 0) => {
    const r = { inputs: [], parts: [], labels: [], n: base };
    let whole = 0;
    if (own && list.some(s => !cuts[s.key])) { r.inputs.push('-ss', start.toFixed(6), '-t', (length + more).toFixed(6), '-i', src); whole = r.n++; }
    list.forEach((s, i) => {
      const c = curveExpr(fx.vpts[s.key], start);
      const vol = c ? `volume='${f4(s.gain)}*(${c})':eval=frame` : `volume=${f4(s.gain)}`;
      const fmtA = `${IN_PLACE},aresample=48000,${info.audio[s.index] && info.audio[s.index].channels === 'mono' ? 'pan=stereo|c0=c0|c1=c0,' : ''}aformat=sample_fmts=fltp:channel_layouts=stereo`;
      const pieces = cuts[s.key];
      if (!pieces) { r.parts.push(`[${whole}:a:${s.index}]${fmtA},${vol}[a${i}]`); r.labels.push(`[a${i}]`); return; }
      // a cut row: each piece read on its own from the clip and put where it sits on the timeline
      pieces.forEach((p, j) => {
        const from = Math.max(start, p.at), to = Math.min(end + more, p.at + (p.to - p.from));
        if (to <= from + 0.01) return;
        r.inputs.push('-ss', (p.from + from - p.at).toFixed(3), '-t', (to - from).toFixed(3), '-i', src);
        const pv = Math.abs(p.vol - 1) > 0.001 ? `,volume=${f4(p.vol)}` : '';
        r.parts.push(`[${r.n++}:a:${s.index}]${fmtA},adelay=${Math.round((from - start) * 1000)}:all=1,${vol}${pv}[a${i}p${j}]`);
        r.labels.push(`[a${i}p${j}]`);
      });
    });
    r.mixed = `${r.labels.join('')}${r.labels.length > 1 ? `amix=inputs=${r.labels.length}:duration=longest:normalize=0,` : ''}apad=whole_dur=${f4(length + more)}`;
    return r;
  };
  // another speed somewhere: the clip's sound, mixed, is cut where the speed changes. What plays at another speed is made
  // first (stretched), a muted part is silent, and the parts join up again
  let sounds = null; // the folder with what was stretched
  if (map.identity) {
    const r = clipSound(nIn, false);
    inputs.push(...r.inputs); parts.push(...r.parts); labels.push(...r.labels); nIn = r.n;
  } else if (clipSound(0, true).labels.length) {
    const own = g => !g.hold && !g.mute && Math.abs(g.rate - 1) < 1e-6, runs = [];
    segs.forEach((g, j) => {
      if (g.hold || g.mute || own(g)) return;
      const last = runs[runs.length - 1];
      if (last && last.to === j && !g.jump) last.to = j + 1; else runs.push({ from: j, to: j + 1 });
    });
    if (runs.length) {
      sounds = tempDir('sound');
      const r = await stretched({ runs, segs, own, dir: sounds, sound: more => clipSound(0, true, more), start, length, job });
      if (!r.ok) { fs.rm(sounds, { recursive: true, force: true }, () => {}); return r; }
    }
    const heard = segs.map((g, j) => (own(g) ? `[cs${j}]` : null)).filter(Boolean), pieces = [];
    if (heard.length) {
      const r = clipSound(nIn, true);
      inputs.push(...r.inputs); parts.push(...r.parts, `${r.mixed}${heard.length > 1 ? `,asplit=${heard.length}` : ''}${heard.join('')}`); nIn = r.n;
    }
    segs.forEach((g, j) => {
      const run = runs.find(x => j >= x.from && j < x.to);
      if (run && j > run.from) return;
      if (run) { inputs.push('-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', run.file); parts.push(`[${nIn++}:a]aformat=sample_fmts=fltp:channel_layouts=stereo[ct${j}]`); }
      else if (own(g)) parts.push(`[cs${j}]atrim=start=${f6(g.c0 - start)}:end=${f6(g.c1 - start)},asetpts=PTS-STARTPTS[ct${j}]`);
      else parts.push(`aevalsrc=0|0:c=stereo:s=48000:d=${f6((g.c1 - g.c0) / g.rate)},aformat=sample_fmts=fltp:channel_layouts=stereo[ct${j}]`);
      pieces.push(`[ct${j}]`);
    });
    parts.push(`${pieces.join('')}${pieces.length > 1 ? `concat=n=${pieces.length}:v=0:a=1` : 'anull'}[ctime]`);
    labels.push('[ctime]');
  }
  // a sound that runs on over the next combined clip (on) isn't faded with this one, and is read from its start: a seek
  // into an mp3 can be a little off, which would be heard where the clips meet
  const through = [];
  fx.sounds.forEach((s, i) => {
    const from = Math.max(O0, s.at), to = Math.min(O0 + outLen, s.at + (s.to - s.from));
    if (to <= from + 0.01) return;
    const a = s.from + from - s.at;
    if (s.on) inputs.push('-i', s.path); else inputs.push('-ss', a.toFixed(3), '-t', (to - from).toFixed(3), '-i', s.path);
    const c = curveExpr(fx.vpts[s.key], O0);
    const vol = c ? `volume='${f4(s.vol)}*(${c})':eval=frame` : `volume=${f4(s.vol)}`;
    parts.push(`[${nIn++}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo${s.on ? `,atrim=start=${a.toFixed(6)}:end=${(a + to - from).toFixed(6)},asetpts=PTS-STARTPTS` : ''},adelay=${Math.round((from - O0) * 1000)}:all=1,${vol}[s${i}]`);
    (s.on ? through : labels).push(`[s${i}]`);
  });
  let alabel = null;
  const af = [];
  if (fx.fades.ain) af.push(`afade=t=in:st=0:d=${f4(fx.fades.ain)}`);
  if (fx.fades.aout) af.push(`afade=t=out:${fadeOut(fx.fades.aout)}`);
  if (through.length) {
    if (labels.length && af.length) { parts.push(`${labels.join('')}${[labels.length > 1 ? `amix=inputs=${labels.length}:duration=longest:normalize=0` : 'anull', 'apad', ...af].join(',')},atrim=end=${f4(outLen)}[faded]`); labels.length = 0; labels.push('[faded]'); }
    labels.push(...through); af.length = 0;
  }
  if (labels.length) {
    const mix = labels.length > 1 ? `amix=inputs=${labels.length}:duration=longest:normalize=0` : 'anull';
    // silence to the end (a cut or a late sound can end before the trim does); -t stops it there
    parts.push(`${labels.join('')}${[mix, 'apad', ...af].join(',')}[aout]`);
    alabel = '[aout]';
  }
  if (piece && !alabel) { parts.push('anullsrc=r=48000:cl=stereo[aout]'); alabel = '[aout]'; } // a silent clip keeps its place
  if (audioOnly && !alabel) throw new Error('All the audio is muted, so there is nothing to export.');
  const enc = audioOnly ? null : piece && piece.soft ? { name: 'libx264', args: X264 } : await pickEncoder();
  const vargs = (e, k) => {
    if (!sized) return e.name === 'libx264' ? e.args(k) : peaked(e.args(k));
    if (e.name === 'libx264') return ['-c:v', 'libx264', '-preset', 'veryfast', '-b:v', `${k}k`, '-maxrate', `${k}k`, '-bufsize', `${k * 2}k`, '-pix_fmt', 'yuv420p'];
    const a = e.args(k), i = a.indexOf('-maxrate');
    if (i >= 0) a[i + 1] = `${k}k`;
    return peaked(a);
  };
  // A graphics card's encoder writes the peak rate and buffer into the video's settings: the pieces of a join all get
  // the same ones (each keeps its own average), so the joined file has one block of settings (Apple's player wants that)
  const peaked = a => {
    if (!piece || !piece.peak) return a;
    const i = a.indexOf('-maxrate'), j = a.indexOf('-bufsize');
    if (i >= 0) a[i + 1] = `${sized ? piece.peak : Math.round(piece.peak * 1.5)}k`;
    if (j >= 0) a[j + 1] = `${piece.peak * 2}k`;
    return a;
  };
  // Windows allows about 32,000 characters in a command: a long description goes in a file
  const graph = parts.join(';'), script = graph.length > 6000 ? path.join(tempDir('fx'), 'graph.txt') : null;
  if (script) fs.writeFileSync(script, graph);
  const build = (e, k) => {
    const a = ['-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats', ...inputs, ...(script ? ['-filter_complex_script', script] : ['-filter_complex', graph])];
    if (!audioOnly) a.push('-map', '[vout]', ...vargs(e, k), ...(piece ? ['-bf', '0', '-profile:v', 'high', ...(e.name === 'libx264' ? ['-level', piece.level] : []), '-video_track_timescale', '90000'] : []));
    if (alabel) a.push('-map', alabel, ...(piece ? ['-c:a', 'pcm_s16le', '-ar', '48000'] : audioOnly ? ['-c:a', 'libmp3lame', '-b:a', '192k'] : ['-c:a', 'aac', '-b:a', '160k']));
    else a.push('-an');
    a.push('-t', outLen.toFixed(piece ? 6 : 3));
    if (!audioOnly && !piece) a.push(...mark);
    a.push(out);
    return a;
  };
  try {
    if (audioOnly) return await runFfmpeg(build(null, 0), outLen, progress, job);
    let used = enc;
    let r = await runFfmpeg(build(used, vk), outLen, progress, job);
    if (!r.ok && !r.cancelled && enc.name !== 'libx264') { used = { name: 'libx264', args: X264 }; r = await runFfmpeg(build(used, vk), outLen, progress, job); }
    // over the size: again with as much less as it was over
    for (let n = 0; n < 3 && r.ok && target; n++) {
      let size = 0;
      try { size = fs.statSync(out).size; } catch (e) { break; }
      if (size <= target) break;
      if (n === 2) return { ok: false, err: [`It came out over ${sizeName(target)}. Try a shorter trim.`] };
      sized = true;
      vk = Math.max(100, Math.floor(vk * Math.min(0.85, target / size * 0.92)));
      // a graphics card's encoder can miss a small size whatever it's asked for (NVENC on a short, noisy trim came out
      // bigger at a lower rate): the last try is the software one, which keeps to the rate
      if (n === 1 && used.name !== 'libx264') used = { name: 'libx264', args: X264 };
      r = await runFfmpeg(build(used, vk), outLen, progress, job);
    }
    return oh < ch ? { ...r, height: oh } : r;
  } finally { for (const d of [script && path.dirname(script), sounds]) if (d) fs.rm(d, { recursive: true, force: true }, () => {}); }
}

// The parts of a clip's sound that play at another speed (runs: [{ from, to }] of segs), each made into a file of raw
// sound as long as it lasts: run.file. Stretched the way the preview does it (renderer/stretch.mjs).
let stretchLoading = null;
async function stretched({ runs, segs, own, dir, sound, start, length, job }) {
  const { stretchParts, AHEAD } = await (stretchLoading || (stretchLoading = import(pathToFileURL(path.join(__dirname, 'renderer', 'stretch.mjs')).href)));
  const SR = 48000, r = sound(AHEAD), outs = runs.map((_, i) => `[r${i}]`), cut = [];
  const graph = [...r.parts, `${r.mixed}${runs.length > 1 ? `,asplit=${runs.length}` : ''}${outs.join('')}`];
  runs.forEach((x, i) => {
    x.raw = path.join(dir, `${i}.raw`); x.file = path.join(dir, `${i}.f32`);
    graph.push(`[r${i}]atrim=start=${(segs[x.from].c0 - start).toFixed(6)}:end=${(segs[x.to - 1].c1 - start + AHEAD).toFixed(6)},asetpts=PTS-STARTPTS[o${i}]`);
    cut.push('-map', `[o${i}]`, '-f', 'f32le', '-ar', String(SR), '-ac', '2', x.raw);
  });
  const text = path.join(dir, 'graph.txt'); // (Windows allows about 32,000 characters in a command)
  fs.writeFileSync(text, graph.join(';'));
  const made = await runFfmpeg(['-y', '-hide_banner', '-loglevel', 'error', '-nostats', ...r.inputs, '-filter_complex_script', text, ...cut], length, null, job);
  if (!made.ok) return made;
  for (const x of runs) {
    const from = fs.openSync(x.raw, 'r');
    let to = null;
    try {
      to = fs.openSync(x.file, 'w');
      const read = (a, n) => { // (silence before the start and after the end)
        const b = new Float32Array(n * 2), skip = Math.max(0, -a);
        if (n > skip) fs.readSync(from, b, skip * 8, (n - skip) * 8, (a + skip) * 8);
        const l = new Float32Array(n), q = new Float32Array(n);
        for (let k = 0; k < n; k++) { l[k] = b[k * 2]; q[k] = b[k * 2 + 1]; }
        return [l, q];
      };
      const write = ([l, q]) => { const b = new Float32Array(l.length * 2); for (let k = 0; k < l.length; k++) { b[k * 2] = l[k]; b[k * 2 + 1] = q[k]; } fs.writeSync(to, b); };
      const after = segs[x.to], parts = segs.slice(x.from, x.to).map(g => ({ len: (g.c1 - g.c0) / g.rate, rate: g.rate }));
      const whole = await stretchParts({ parts, sr: SR, channels: 2, read, write, on: !!after && !after.jump && own(after), stop: () => job.cancelled });
      if (!whole) return { ok: false, cancelled: true, err: [] };
    } finally { fs.closeSync(from); if (to !== null) fs.closeSync(to); }
    fs.rmSync(x.raw, { force: true });
  }
  return { ok: true };
}

// Backstage's marker on every video it makes: what the original was (type, recorder, game, date), so the
// new file shows under Edited and in the right place whatever it's called later. Written as named MP4
// tags (use_metadata_tags), read back by readMp4Tags.
const MARK = ['-movflags', '+faststart+use_metadata_tags'];
async function markTags(src, what) {
  const st = fs.statSync(src), { e } = await fileFacts(src, path.basename(src), st);
  const lib = (await libFolders()).find(f => !f.missing && inside(f.path, src));
  const parts = lib ? path.relative(lib.path, src).split(path.sep) : [];
  // (a replaced original keeps the game it came with: one picked by hand stays with the clip, and can be taken back)
  const f = clipFacts(path.basename(src), st, e, parts.length > 1 ? parts[0] : null, lib && lib.kind, what === 'replaced');
  return {
    backstage: f.kind === 'export' || f.kind === 'combined' ? 'export' : what, backstage_kind: f.type || '', backstage_origin: f.origin || '',
    backstage_game: f.rawGame && f.rawGame !== 'Other' ? f.rawGame : '', backstage_date: String(Math.round(f.date)),
  };
}
const tagArgs = tags => [...MARK, ...Object.entries(tags).flatMap(([k, v]) => (v ? ['-metadata', `${k}=${v}`] : []))];
const markFor = (src, what) => markTags(src, what).catch(() => ({ backstage: what })).then(tagArgs);
// a combined video: which one it is, what all its clips have in common, and the date of the newest
async function markJoined(paths, id) {
  const mine = { backstage: 'export', backstage_combined: combinedId(id) ? id : '1' };
  try {
    const all = await Promise.all(paths.map(p => markTags(p, 'export'))), same = k => (all.every(t => t[k] === all[0][k]) ? all[0][k] : '');
    return tagArgs({ ...mine, backstage_kind: same('backstage_kind') || 'clip', backstage_origin: same('backstage_origin'),
      backstage_game: same('backstage_game'), backstage_date: String(Math.max(...all.map(t => +t.backstage_date || 0)) || Date.now()) });
  } catch (e) { return tagArgs(mine); }
}
// every sound track copied, except kinds that don't belong in an MP4 (a WebM's Vorbis, an MKV's uncompressed sound)
const tracksAsTheyAre = info => ['-c:a', 'copy', ...info.audio.flatMap((a, i) => (/^(vorbis|pcm_)/i.test(a.codec || '') ? [`-c:a:${i}`, 'aac', `-b:a:${i}`, '192k'] : []))];
// ffmpeg can't find an exact moment in a .ts (it has no index, and a trim could start a second late): it's put in
// an .mkv first, as it is, and the work is done from that
async function makeFile(o) {
  if (!/\.ts$/i.test(o.src)) return makeFrom(o);
  const dir = tempDir('ts'), src = path.join(dir, 'clip.mkv');
  try {
    const r = await runFfmpeg(['-y', '-hide_banner', '-loglevel', 'error', '-i', o.src, '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', src], 0, null, o.job);
    return r.ok ? await makeFrom({ ...o, src }) : r;
  } finally { fs.rm(dir, { recursive: true, force: true }, () => {}); }
}
async function makeFrom({ src, info, start, length, audioOnly, list, out, progress, job, keepTracks, fx, target, mark, speed = 1, onlySmart }) {
  mark = audioOnly ? [] : mark || ['-movflags', '+faststart'];
  if (!keepTracks && (fx || target || speed !== 1)) return fxMake({ src, info, start, length, list, fx, target, out, progress, job, audioOnly, mark, speed });
  if (audioOnly) return runFfmpeg(audioArgs({ src, info, start, length, list, audioOnly, out }), length, progress, job);
  const end = start + length;
  const enc = await pickEncoder();
  // smart cut first: only the bits before the first and after the last keyframe are encoded
  const p = await smartcut.plan(src, info, start, end);
  if (p) {
    const work = tempDir('cut');
    const run = (args, len) => runFfmpeg(args, len, null, job);
    const a = keepTracks
      ? { inputs: ['-ss', start.toFixed(6), '-t', length.toFixed(6), '-i', src], maps: ['-map', '1:a?'], args: [...tracksAsTheyAre(info), '-map_metadata', '1'] }
      : muxAudio({ src, info, start, length, list });
    try {
      const r = await smartcut.cut({ src, info, start, end, p, out, work, run, headArgs: enc.args(sourceKbps(info)), audio: a, progress: x => progress && progress(x), avIn: av1In(info.codec), extra: mark });
      if (r.cancelled || job.cancelled) return { ok: false, cancelled: true, err: [] };
      if (r.ok && await looksRight(out, length, p.head, p.uneven, keepTracks)) return { ...r, smart: true };
    } finally { fs.rm(work, { recursive: true, force: true }, () => {}); }
    fs.rmSync(out, { force: true }); // something was off: make it the normal way
  }
  if (onlySmart) return { ok: false, err: ["it can't be cut without losing quality"] };
  const from = Math.max(0, start - 0.001); // (as in fxMake: the frame showing at the start is the first one)
  const build = videoArgs => {
    const a = ['-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats', ...av1In(info.codec),
      '-ss', from.toFixed(6), '-t', length.toFixed(6), '-i', src, '-map', '0:v:0', ...videoArgs];
    if (keepTracks) a.push('-map', '0:a?', ...tracksAsTheyAre(info), '-map_metadata', '0');
    else a.push(...audioArgs({ src, info, start, length, list, inline: true }));
    a.push(...mark, out);
    return a;
  };
  let r = await runFfmpeg(build(enc.args(sourceKbps(info))), length, progress, job);
  // the card's encoder refused this one (odd size, driver trouble): use the CPU
  if (!r.ok && !r.cancelled && enc.name !== 'libx264') r = await runFfmpeg(build(X264()), length, progress, job);
  return r;
}
// the audio part of an ffmpeg command for `list`; inline: the clip is input 0 already
function audioArgs({ src, info, start, length, list, audioOnly, out, inline }) {
  const a = inline ? [] : ['-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats',
    '-ss', start.toFixed(3), '-t', length.toFixed(3), '-i', src, '-vn'];
  if (!list.length) a.push('-an');
  else if (list.length === 1 && Math.abs(list[0].gain - 1) < 0.001) a.push('-map', `0:a:${list[0].index}`, ...(audioOnly ? ['-af', IN_PLACE] : []));
  else a.push(...mixArgs(info, list, 0));
  if (list.length) a.push(...(audioOnly ? ['-c:a', 'libmp3lame', '-b:a', '192k'] : ['-c:a', 'aac', '-b:a', '192k']));
  if (out) a.push(out);
  return a;
}
// everything becomes 48 kHz stereo so tracks can be mixed; mono is copied to both channels
function mixArgs(info, list, input) {
  const parts = list.map((s, i) => `[${input}:a:${s.index}]${IN_PLACE},volume=${s.gain.toFixed(3)},aresample=48000,` +
    (info.audio[s.index].channels === 'mono' ? 'pan=stereo|c0=c0|c1=c0,' : '') + `aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`);
  if (list.length > 1) parts.push(list.map((_s, i) => `[a${i}]`).join('') + `amix=inputs=${list.length}:duration=longest:normalize=0[aout]`);
  return ['-filter_complex', parts.join(';'), '-map', list.length > 1 ? '[aout]' : '[a0]'];
}
// audio for the smart cut's final step (the joined video is input 0, the clip is input 1)
function muxAudio({ src, start, length, info, list }) {
  const inputs = ['-ss', start.toFixed(6), '-t', length.toFixed(6), '-i', src];
  if (!list.length) return { inputs: [], maps: [], args: ['-an'] };
  if (list.length === 1 && Math.abs(list[0].gain - 1) < 0.001) return { inputs, maps: ['-map', `1:a:${list[0].index}`], args: ['-c:a', 'aac', '-b:a', '192k'] };
  const m = mixArgs(info, list, 1);
  return { inputs, maps: m.slice(0, 2).concat(m.slice(2)), args: ['-c:a', 'aac', '-b:a', '192k'] };
}
// quick check of a smart cut: the right length, and the joins decode cleanly
// anySize: for Replace original, which keeps the original quality however big that is
async function looksRight(file, length, head, uneven, anySize) {
  const max = anySize ? Infinity : discordLimit() * 1048576;
  const clean = extra => new Promise(resolve => {
    execFile(FFMPEG, ['-v', 'error', '-t', String(Math.min(length, head + 1.5)), '-i', file, '-map', '0:v:0', ...extra, '-f', 'null', '-'],
      { windowsHide: true, timeout: 15000 }, (err, _o, stderr) => resolve(!err && !String(stderr || '').trim()));
  });
  try {
    const i = await ffInfo(file);
    if (!i.video || Math.abs(i.duration - length) > 0.25) return false;
    // (uneven frame times, from the plan: the check below doesn't always notice them, so the size counts here too)
    if (uneven && fs.statSync(file).size > max) return false;
    if (await clean([])) return true;
    // Clips with uneven frame times (Discord's) always get a complaint about those times from the check
    // above. Look again with the times left as they are: then only real damage counts. A cut at the
    // original quality is bigger than an encode though, so a copy that wouldn't fit in Discord is still encoded.
    if (fs.statSync(file).size > max) return false;
    return await clean(['-fps_mode', 'passthrough', '-enc_time_base', 'demux']);
  } catch (e) { return false; }
}

// ---------- ready-made trims ----------
// Copy Video and dragging a card into Discord should feel instant, so trims are made ahead of time
// (when you stop changing one, hover its card or press on it) and kept for a while. A smart cut
// takes well under a second, so only the last few are kept.
const prepared = new Map(); // key -> { out, ready: Promise<result>, job, at }
const KEEP_PREPARED = 20;
const exportKey = o => JSON.stringify([editKey(o.path), Math.round(o.start * 1000), Math.round(o.end * 1000), o.sources || [], o.title || '', o.fx || null, o.speed || 1]);
// a file that was handed over (copied, dragged) stays for pasting; cleanCopies clears it after a day
const discard = e => e.ready.then(() => { if (!state.outputs.has(e.out)) try { fs.rmSync(path.dirname(e.out), { recursive: true, force: true }); } catch (err) { /* ignore */ } });
function dropPrepared(forPath) {
  for (const [k, e] of prepared) {
    if (forPath && JSON.parse(k)[0] !== editKey(forPath)) continue;
    prepared.delete(k);
    e.job.cancelled = true;
    for (const c of e.job.kids || []) { try { c.kill(); } catch (err) { /* ignore */ } }
    discard(e);
  }
}
function trimPrepared() {
  const old = [...prepared.entries()].sort((a, b) => b[1].at - a[1].at).slice(KEEP_PREPARED);
  for (const [k, e] of old) {
    prepared.delete(k);
    discard(e);
  }
}
// what a clip's saved edit makes: { src, info, start, end, sources, title, untouched }
async function savedJob(src, o = {}) {
  const info = await probeVideo(src);
  const e = o.edit !== undefined ? o.edit : editFor(src);
  const start = Math.max(0, Number(o.start ?? (e && e.in) ?? 0));
  const end = Math.min(Number(o.end ?? (e && e.out) ?? info.duration), info.duration || Infinity);
  const audio = o.audio !== undefined ? o.audio : (e && e.audio) || {};
  const fx = cleanFx(o.fx !== undefined ? o.fx : e && e.fx);
  const speed = cleanSpeed(o.speed !== undefined ? o.speed : e && e.speed);
  const groups = audioGroups(info);
  let sources;
  // volume points on the clip's own rows: every row is mixed on its own so each can follow its curve
  if (fx && (Object.keys(fx.vpts).some(k => !k.startsWith('s:')) || Object.keys(fx.cuts).length)) {
    sources = groups.map(g => ({ ...g, ...savedFor(g, audio) })).filter(g => !g.mute && g.vol > 0.001)
      .flatMap(g => g.idx.map(i => ({ index: i, gain: g.vol, key: g.key })));
  } else sources = sourcesFor(info, audio).map(x => ({ ...x, key: (groups.find(g => g.idx.includes(x.index)) || {}).key || '' }));
  sources = sources.filter(x => info.audio[x.index] && x.gain > 0.001);
  const title = await titleOf(src);
  const whole = start <= 0.01 && end >= info.duration - 0.01;
  const plainAudio = Object.values(audio).every(a => !a.mute && Math.abs((a.vol === undefined ? 1 : +a.vol) - 1) < 0.001);
  return { info, start, end, sources, title, fx, speed, untouched: whole && plainAudio && !fx && speed === 1 };
}
// the whole trim's speed (Trim's Speed row): 0.25x to 4x, 1 when unset
const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4];
const cleanSpeed = v => (SPEEDS.includes(+v) ? +v : 1);
// make (or reuse) the file for a trim; resolves to { ok, out }
function prepare(src, j) {
  const key = exportKey({ path: src, start: j.start, end: j.end, sources: j.sources, title: j.title, fx: j.fx, speed: j.speed });
  let e = prepared.get(key);
  if (e && e.made && !fs.existsSync(e.out)) { prepared.delete(key); e = null; } // cleared from temp meanwhile
  if (e) { e.at = Date.now(); return e; }
  const dir = tempDir('prep'), out = path.join(dir, outName(src, j.title) + '.mp4');
  const job = { child: null, kids: new Set(), cancelled: false };
  e = { out, job, at: Date.now() };
  e.ready = markFor(src, 'export').then(mark => makeFile({ src, info: j.info, start: j.start, length: j.end - j.start, audioOnly: false, list: j.sources, out, progress: null, job, fx: j.fx, speed: j.speed, mark }))
    .then(r => { if (!r.ok) { if (prepared.get(key) === e) prepared.delete(key); fs.rmSync(dir, { recursive: true, force: true }); } e.made = true; return { ...r, out }; });
  prepared.set(key, e);
  trimPrepared();
  return e;
}
// an untouched clip with a name: the same file under its new name, made instantly as a hard link
// (in a hidden folder on the same drive), or copied if the drive can't do links
async function namedOriginal(src, title) {
  const ext = path.extname(src);
  const root = (await libFolders()).find(f => !f.missing && inside(f.path, src));
  const dir = path.join(root ? root.path : path.dirname(src), '.clip-links', String(Date.now()));
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (IS_WIN) execFile(sysTool('attrib.exe'), ['+h', path.dirname(dir)], { windowsHide: true }, () => {});
    const out = path.join(dir, outName(src, title) + ext);
    fs.linkSync(src, out);
    return out;
  } catch (e) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (err) { /* ignore */ }
    const out = path.join(tempDir('named'), outName(src, title) + ext);
    await fs.promises.copyFile(src, out);
    return out;
  }
}
// (".." is the folder above; "...and then.mp4" is a file in it like any other)
const inside = (dir, p) => { const rel = path.relative(dir, p); return !!rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel); };
// links older than a day go (they cost no space, but keep the folder tidy)
async function cleanLinks() {
  for (const f of await libFolders()) {
    const d = path.join(f.path, '.clip-links');
    let ents = [];
    try { ents = fs.readdirSync(d); } catch (e) { continue; }
    for (const n of ents) { try { if (Date.now() - fs.statSync(path.join(d, n)).mtimeMs > 24 * 3600 * 1000) fs.rmSync(path.join(d, n), { recursive: true, force: true }); } catch (e) { /* ignore */ } }
  }
}
// the file to hand over for a clip as it's saved (trim, audio, name): the original, a named link,
// or a ready-made trim
async function fileFor(src, o) {
  const j = await savedJob(src, o);
  if (j.untouched) return { out: j.title ? await namedOriginal(src, j.title) : src, j };
  if (o.job && o.job.cancelled) return { cancelled: true };
  const e = prepare(src, j);
  if (o.job) o.job.making = e; // Cancel stops this one
  const r = await e.ready;
  if (o.job) { o.job.making = null; if (o.job.cancelled) return { cancelled: true }; }
  if (!r.ok) throw new Error(r.cancelled ? 'Cancelled.' : 'Making the clip failed: ' + (r.err || []).join(' | '));
  e.at = Date.now();
  return { out: e.out, j };
}

// A clip (as saved, or as `o` says) under a size, for pasting into Discord: { out, size, fits, height }. The plain
// copy when that already fits (same quality, made at once), only tried when it's cheap to make (no effects or
// speed: the original or a smart cut) and likely fits. fits: it did; height: the picture's, when it was made smaller.
const fitted = new Map(); // made before: what it was made from -> the result
async function fitFor(src, target, { o = {}, job, progress }) {
  const j = await savedJob(src, o), st = fs.statSync(src);
  if (!(j.end > j.start)) throw new Error('Invalid start/end.');
  if ((j.untouched || (!j.fx && j.speed === 1)) && st.size * (j.end - j.start) / (j.info.duration || 1) <= target) {
    const { out, cancelled } = await fileFor(src, { ...o, job });
    if (cancelled) return { cancelled: true };
    const size = fs.statSync(out).size;
    if (size <= target) { state.outputs.add(out); return { out, size, fits: true }; }
  }
  const key = exportKey({ path: src, start: j.start, end: j.end, sources: j.sources, title: j.title, fx: j.fx, speed: j.speed }) + `|${target}|${st.size}:${st.mtimeMs}`;
  const old = fitted.get(key);
  if (old && fs.existsSync(old.out)) return old;
  const out = path.join(tempDir('copy'), outName(src, j.title) + '.mp4');
  const r = await makeFile({ src, info: j.info, start: j.start, length: j.end - j.start, audioOnly: false, list: j.sources, out, progress, job, fx: j.fx, speed: j.speed, target, mark: await markFor(src, 'export') });
  if (!r.ok) {
    fs.rmSync(path.dirname(out), { recursive: true, force: true });
    if (r.cancelled) return { cancelled: true };
    throw new Error('Export failed: ' + r.err.join(' | '));
  }
  state.outputs.add(out);
  const done = { out, size: fs.statSync(out).size, height: r.height };
  fitted.set(key, done);
  return done;
}
// Make Them Fit: clips from the cards as they're saved, each under `target`, one after another. They go on the
// clipboard together once they're all ready, unless something else was copied meanwhile (`waiting`: they're
// ready to be copied). One that can't be made is left out and named.
let fitJob = null;
async function fitClips(list, target) {
  if (fitJob) stopJob(fitJob);
  const job = fitJob = { child: null, kids: new Set(), making: null, cancelled: false };
  const clips = (Array.isArray(list) ? list : []).filter(p => allowed(p) && fs.existsSync(p));
  if (!clips.length) throw new Error("Those clips aren't there anymore.");
  const files = [], left = [], before = await clipStamp();
  for (const [i, src] of clips.entries()) {
    let most = 0;
    const progress = p => { most = Math.max(most, p); if (win && !win.isDestroyed()) win.webContents.send('fit-progress', { at: i + 1, of: clips.length, p: most }); };
    progress(0);
    try {
      const r = await fitFor(src, target, { job, progress });
      if (r.cancelled || job.cancelled) return { cancelled: true };
      files.push(r);
    } catch (e) {
      if (job.cancelled) return { cancelled: true };
      left.push({ path: src, long: !!e.tooLong, error: niceError(e) });
    }
  }
  if (fitJob === job) fitJob = null;
  const waiting = files.length > 0 && await clipStamp() !== before;
  if (files.length && !waiting) await copyFileToClipboard(files.map(f => f.out));
  return { files, left, waiting };
}
// a job stops: the ready-made trim it waits for and its own ffmpeg
function stopJob(job) {
  job.cancelled = true;
  if (job.stop) job.stop(); // (one that waits for its turn)
  if (job.making) { job.making.job.cancelled = true; for (const c of job.making.job.kids) { try { c.kill(); } catch (e) { /* ignore */ } } }
  for (const c of job.kids) { try { c.kill(); } catch (e) { /* ignore */ } }
}

// Discord's soundboard takes an MP3 or Ogg of up to 5.2 seconds and 512 KB (its developer docs, Dec 2026). An MP3
// comes out up to 0.05 s longer than what goes in; the size is never near the limit (5 s is about 125 KB).
const SOUNDBOARD = 5.1;
// ---------- exports in the background ----------
// An export to a file goes on by itself while other clips are watched and edited, one at a time in the order they were
// asked for. The page shows them (renderer/exports.js), and they carry on when the page crashes. The clips and sounds they
// read can't be renamed, replaced or deleted until they're done (`inUse`). Copies and Replace Original aren't here: those
// are waited for, and use `state`.
const going = new Map(); // id -> job
let exportNo = 0, lastInLine = Promise.resolve();
const inUse = p => { const k = editKey(p); return [...going.values()].some(j => j.uses.has(k)); };
const inUseUnder = dir => [...going.values()].some(j => [...j.uses.values()].some(p => samePath(p, dir) || inside(dir, p)));
const STILL_EXPORTING = "It's still being exported. Try again when that's done.";
const goingList = () => [...going.values()].filter(j => j.name).map(j => ({ id: j.id, name: j.name, path: j.path, draft: j.draft, uses: [...j.uses.values()], clips: j.clips, waiting: j.waiting, p: j.p }));
const tellGoing = () => { if (pageReady && win && !win.isDestroyed()) win.webContents.send('exports', goingList()); };
const usesSounds = (job, fx) => { for (const x of (fx && fx.sounds) || []) if (x && typeof x.path === 'string') job.uses.set(editKey(x.path), x.path); };
async function inBackground(o, paths, make) {
  let over;
  const done = new Promise(r => { over = r; }), t0 = Date.now();
  const job = { id: ++exportNo, child: null, kids: new Set(), making: null, cancelled: false, part: null, low: true, // (low: the editor goes first)
    background: true, waiting: true, p: 0, name: '', path: paths[0], draft: o.id || null, clips: paths.length, uses: new Map(paths.map(p => [editKey(p), p])) };
  const stopped = new Promise(r => { job.stop = r; });
  // its name is known and nothing is left to ask: in line behind the others. False when it was stopped meanwhile
  job.turn = async name => {
    job.name = name; tellGoing();
    const before = lastInLine;
    lastInLine = before.then(() => done);
    await Promise.race([before, stopped]);
    if (job.cancelled) return false;
    for (const p of paths) if (!fs.existsSync(p)) throw new Error(paths.length > 1 ? `${path.basename(p)} isn't there anymore.` : "That clip isn't there anymore.");
    job.waiting = false; tellGoing();
    return true;
  };
  job.progress = p => { job.p = p; tellGoing(); };
  going.set(job.id, job);
  let r = null;
  try { return r = await make(job); } finally {
    going.delete(job.id); over(); tellGoing();
    for (const p of job.uses.values()) renamePending(p); // (a new name that waited for this)
    log(`export ${job.id} ${r ? (r.cancelled ? 'stopped' : 'done') : 'failed'} after ${Math.round((Date.now() - t0) / 1000)} s`);
    if (job.left) { // the page that asked for it is gone: the one there now says how it went
      const x = { ok: !!r, cancelled: !!(r && r.cancelled), out: r && r.out, name: job.name, background: true };
      if (pageReady && win && !win.isDestroyed()) win.webContents.send('left-done', x); else leftExports.push(x);
    }
  }
}
// the app is closing: they stop, and nothing half made stays
function dropParts() {
  for (const j of going.values()) stopJob(j);
  const parts = [state.part, ...[...going.values()].map(j => j.part)].filter(Boolean);
  going.clear();
  if (state.part) stopJob(state);
  // (Windows lets go of a file a moment after ffmpeg is stopped)
  for (const f of parts) for (let n = 0; n < 10; n++) { try { fs.rmSync(f, { force: true }); break; } catch (e) { pauseFor(100); } }
}
async function qtExport(o, job = state) {
  const { path: src, as, dest } = o;
  if (!allowed(src) || !fs.existsSync(src)) throw new Error("That clip isn't there anymore.");
  const audioOnly = as === 'audio';
  const t0 = Date.now();
  job.cancelled = false;
  // Copy Video: the ready-made (or instantly made) file
  const target = Number(o.target) > 0 ? Math.min(4e9, Number(o.target)) : 0;
  if (!audioOnly && !target && (dest === 'clipboard' || dest === 'temp')) {
    const { out, cancelled } = await fileFor(src, { ...o, job });
    if (cancelled) return { cancelled: true };
    state.outputs.add(out);
    if (dest === 'clipboard') await copyFileToClipboard(out);
    return { out, size: fs.statSync(out).size, seconds: Math.round((Date.now() - t0) / 100) / 10 };
  }
  const progress = job.progress || (p => job === state && win && !win.isDestroyed() && win.webContents.send('qt-progress', p));
  // Copy under the Discord limit
  if (!audioOnly && target && (dest === 'clipboard' || dest === 'temp')) {
    const r = await fitFor(src, target, { o, job, progress });
    if (r.cancelled) return r;
    if (dest === 'clipboard') await copyFileToClipboard(r.out);
    return { ...r, seconds: Math.round((Date.now() - t0) / 100) / 10 };
  }
  const j = await savedJob(src, o);
  const { info, start, end, sources: list, title, fx, speed } = j;
  if (!(end > start)) throw new Error('Invalid start/end.');
  const length = end - start, ext = audioOnly ? '.mp3' : '.mp4';
  if (o.soundboard) {
    const map = TimeMap.build((fx && fx.speeds) || [], speed, Math.max(end, info.duration || 0));
    if (map.toOut(end) - map.toOut(start) > SOUNDBOARD + 0.01) throw new Error(`Discord's soundboard takes sounds up to 5.2 seconds. Trim it to ${SOUNDBOARD} or less.`);
  }
  if (job.uses) usesSounds(job, fx);
  if (audioOnly && !list.length && !(fx && fx.sounds.length)) throw new Error((info.audio || []).length ? 'All the audio is muted, so there is nothing to export.' : 'This clip has no sound.');
  let out;
  if (dest === 'clipboard' || dest === 'temp') out = path.join(tempDir('copy'), outName(src, title) + ext);
  else if (dest === 'saveas') {
    out = await askWhere(freeName(exportFolder(src), outName(src, title), ext), audioOnly);
    if (!out) return { cancelled: true };
    if (samePath(out, src)) throw new Error('To overwrite the original, use Replace Original in the Export menu.');
    if (usesSound(src, o.fx, out)) throw new Error('That file is a sound used in this clip. Pick another name.');
  }
  if (job.turn) {
    const over = out && fs.existsSync(out); // (Export As: Windows asked about replacing that one)
    if (!await job.turn(out ? path.basename(out) : outName(src, title) + ext)) return { cancelled: true };
    if (out && !over && fs.existsSync(out)) out = freeName(path.dirname(out), path.basename(out, path.extname(out)), path.extname(out)); // (the one before it made a file with that name)
  }
  if (!out) out = freeName(exportFolder(src), outName(src, title), ext);

  const r = await intoPlace(out, job, async making => makeFile({ src, info, start, length, audioOnly, list, out: making, progress, job, fx, speed, target, mark: await markFor(src, 'export') }));
  if (r.cancelled) return { cancelled: true };
  return await exported({ out: r.out, dest, t0, smart: !!r.smart });
}
// make(file) makes a video or sound at `out`; resolves to { cancelled } or { out, ...what make gave }.
// Over a file that's already there: made beside it and swapped in once it's done, so a cancelled or failed
// export leaves the old file as it was. In the background always, so the library doesn't show half a clip meanwhile
async function intoPlace(out, job, make) {
  const over = fs.existsSync(out), making = over || job.background ? partFile(out, 'exporting', path.extname(out)) : out;
  if (making !== out) job.part = making;
  try {
    const r = await make(making);
    if (r.cancelled) { fs.rmSync(making, { force: true }); return { cancelled: true }; }
    if (!r.ok) { fs.rmSync(making, { force: true }); throw new Error('Export failed: ' + r.err.join(' | ')); }
    if (making !== out) {
      if (!over && fs.existsSync(out)) out = freeName(path.dirname(out), path.basename(out, path.extname(out)), path.extname(out)); // (put there meanwhile)
      try { await swapIn(making, out); } catch (e) { // the old file is in use: the export goes next to it, as "name (2)"
        log("couldn't replace the old export:", e.message);
        out = freeName(path.dirname(out), path.basename(out, path.extname(out)), path.extname(out));
        fs.renameSync(making, out);
      }
      job.part = null;
    }
    if (editFor(out)) setEdit(out, null); // a trim saved for an earlier file with this name isn't this one's
    return { ...r, out };
  } finally { job.part = null; }
}
// Several clips as one video, one after another as they're saved (trims, sound, effects, speed). o = { paths, edits, as, dest, target, id, name }
async function qtJoin(o, job = state) {
  const { as, dest } = o, audioOnly = as === 'audio', t0 = Date.now(), ext = audioOnly ? '.mp3' : '.mp4';
  const paths = (Array.isArray(o.paths) ? o.paths : []).filter(p => typeof p === 'string');
  if (paths.length < 2) throw new Error('Combining takes at least two clips.');
  const target = Number(o.target) > 0 && !audioOnly ? Math.min(4e9, Number(o.target)) : 0;
  job.cancelled = false;
  const edits = Array.isArray(o.edits) && o.edits.length === paths.length ? o.edits : []; // a clip's edit in the join; undefined: its saved one
  const jobs = [];
  for (const [i, p] of paths.entries()) {
    if (!allowed(p) || !fs.existsSync(p)) throw new Error(`${path.basename(p)} isn't there anymore.`);
    let j;
    try { j = await savedJob(p, { edit: edits[i] }); } catch (e) { throw new Error(`${path.basename(p)} can't be read: ${e.message}`); }
    if (!(j.end > j.start)) throw new Error(`${path.basename(p)} can't be read.`);
    if (job.uses) usesSounds(job, j.fx);
    jobs.push({ src: p, ...j, used: edits[i] === undefined ? undefined : (edits[i] || {}).fx || null });
  }
  if (audioOnly && jobs.every(j => !j.sources.length && !(j.fx && j.fx.sounds.length))) throw new Error('These clips have no sound, or all of it is muted.');
  const first = jobs[0], name = fileNameFor(cleanTitle(o.name)) || (first.title ? fileNameFor(first.title) || safeName(first.title) : outName(first.src, null).replace(/_trim$/, '').replace(/_combined( \(\d+\))?$/, '')) + '_combined';
  let out;
  if (dest === 'clipboard' || dest === 'temp') out = path.join(tempDir('copy'), name + ext);
  else {
    const where = freeName(exportFolder(first.src), name, ext);
    out = dest === 'saveas' ? await askWhere(where, audioOnly) : where;
    if (!out) return { cancelled: true };
    if (paths.some(p => samePath(p, out))) throw new Error('That file is one of the clips being combined. Pick another name.');
    if (jobs.some(j => usesSound(j.src, j.used, out))) throw new Error('That file is a sound used in one of these clips. Pick another name.');
  }
  if (job.turn) {
    const over = dest === 'saveas' && fs.existsSync(out);
    if (!await job.turn(path.basename(out))) return { cancelled: true };
    if (!over && fs.existsSync(out)) out = freeName(path.dirname(out), path.basename(out, ext), ext);
  }
  const progress = job.progress || (p => win && !win.isDestroyed() && win.webContents.send('qt-progress', p));
  const work = tempDir('join');
  const parts = jobs.map(j => {
    const { info, start, end, sources, fx, speed } = j, W = info.width || 1920, H = info.height || 1080, crop = (fx && fx.crop) || { w: 1, h: 1 };
    const map = TimeMap.build((fx && fx.speeds) || [], speed, Math.max(end, info.duration || 0));
    return {
      name: j.title || path.basename(j.src), len: map.toOut(end) - map.toOut(start),
      w: even(crop.w * W), h: even(crop.h * H), fps: info.topFps || info.fps || 30, codec: info.codec, kbps: sourceKbps(info) * crop.w * crop.h,
      make: (piece, file, tell) => fxMake({ src: j.src, info, start, length: end - start, list: sources, fx, speed, out: file, progress: tell, job, audioOnly, piece: piece || {} }),
    };
  });
  try {
    const mark = await markJoined(paths, o.id), enc = audioOnly ? null : await pickEncoder();
    const r = await intoPlace(out, job, async making => {
      const x = await joinclips.join({ parts, work, out: making, target, mark, audioOnly, progress, job,
        atOnce: enc && enc.name === 'libx264' ? 2 : 3, // (a graphics card has room for more than the processor does)
        run: (args, length, tell) => runFfmpeg(args, length, tell, job),
        stopAll: () => { for (const c of job.kids) { try { c.kill(); } catch (e) { /* already gone */ } } } });
      if (x.tooLong) throw new Error(`Together they're too long to fit in ${sizeName(target)}. Trim them shorter or take one out.`);
      if (x.over) throw new Error(`It came out over ${sizeName(target)}. Trim the clips shorter or take one out.`);
      if (!x.ok && !x.cancelled && x.name) throw new Error(`"${x.name}" couldn't be combined: ${(x.err || []).join(' | ')}`);
      if (!x.ok) return x;
      const total = parts.reduce((s, p) => s + p.len, 0), got = await ffInfo(making);
      if (Math.abs(got.duration - total) > 0.5) throw new Error(`The combined video came out ${Math.round(got.duration * 10) / 10} s long instead of ${Math.round(total * 10) / 10} s. One of the clips may be damaged.`);
      return x;
    });
    if (r.cancelled) return { cancelled: true };
    return { ...await exported({ out: r.out, dest, t0 }), clips: paths.length };
  } finally { fs.rm(work, { recursive: true, force: true }, () => {}); }
}
// Export as: where to, or null when the dialog was closed
async function askWhere(defaultPath, audioOnly) {
  const r = await dialog.showSaveDialog(win, {
    title: audioOnly ? 'Export audio as' : 'Export clip as', defaultPath,
    filters: audioOnly ? [{ name: 'MP3 audio', extensions: ['mp3'] }] : [{ name: 'MP4 video', extensions: ['mp4'] }],
  });
  if (r.canceled || !r.filePath) return null;
  // "clip v1.5" has no ending of its own, and ffmpeg can't make a file it doesn't know the ending of
  return (audioOnly ? /\.(mp3|m4a|wav)$/i : /\.(mp4|m4v|mov|mkv)$/i).test(r.filePath) ? r.filePath : freeName(path.dirname(r.filePath), path.basename(r.filePath), audioOnly ? '.mp3' : '.mp4');
}
// is that file a sound added to this clip (as saved: muted sounds too)?
function usesSound(src, fx, file) {
  const used = fx !== undefined ? fx : (editFor(src) || {}).fx;
  return !!used && (used.sounds || []).some(s => s && typeof s.path === 'string' && samePath(s.path, file));
}
async function exported({ out, dest, t0, smart }) {
  state.outputs.add(out);
  if (dest === 'clipboard') await copyFileToClipboard(out);
  return { out, size: fs.statSync(out).size, seconds: Math.round((Date.now() - t0) / 100) / 10, smart };
}
// Files that take another file's place are written beside it as ".<name>.replacing.mp4" (or .exporting), which the
// library doesn't list (a clip whose own name starts with a dot it does). One left behind (the app or the PC went off halfway) is removed later, as long as the file it was
// made for is there. (An unfinished export is never the only copy of anything, so those go anyway.)
const partFile = (f, what, ext) => path.join(path.dirname(f), '.' + path.basename(f, path.extname(f)) + `.${what}${ext}`);
const PART = /^\.(.+)\.(replacing|exporting)\.\w+$/i;
function dropLeftover(dir, name, names) {
  const m = PART.exec(name), f = path.join(dir, name);
  if (!m || f === state.part || [...going.values()].some(j => j.part === f) || m[2].toLowerCase() === 'replacing' && !names.some(n => !PART.test(n) && path.basename(n, path.extname(n)) === m[1])) return;
  try { if (Date.now() - fs.statSync(f).mtimeMs > 3600 * 1000) fs.rmSync(f); } catch (e) { /* another time */ }
}

// ---------- replace the original with the trimmed clip ----------
// Only the length changes: every audio track, Discord's clip info (game, people) and the dates stay,
// so the clip keeps its place in the library and its audio can still be changed later.
// The new file takes the original's place. Windows refuses while anything still has the original open (an ffmpeg
// that was just stopped, the library reading it, an antivirus), so it's tried again for a few seconds.
const swapIn = (tmp, src) => whenFree(src, () => fs.renameSync(tmp, src));
async function whenFree(src, change) {
  for (const end = Date.now() + 8000; ;) {
    closeFd(src);
    try { change(); return; } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || Date.now() > end) throw e;
    }
    await new Promise(r => setTimeout(r, 100));
  }
}
// What Replace original made has to be all there before it takes the original's place: ffmpeg can say all went
// well after giving up on a damaged part. Its length and its picture's length are checked, and its sound tracks.
// Returns what's wrong, or null.
async function notWhole(file, src, info, start, length) {
  const got = await ffInfo(file), sec = s => `${Math.round(s * 10) / 10} s`;
  if (!got.video) return 'the new file has no picture';
  if (got.audio.length < info.audio.length) return 'a sound track went missing';
  const [made, had] = await Promise.all([pictureEnd(file, []), pictureEnd(src, ['-ss', start.toFixed(3), '-t', length.toFixed(3)])]);
  // (a recording's picture can stop before its sound: then the original's own is what counts)
  const short = got.duration < length - 0.5 ? got.duration : made < Math.min(had, length) - 0.5 ? made : null;
  return short === null ? null : `the new file came out ${sec(short)} long instead of ${sec(length)}. The clip may be damaged`;
}
// when the last frame ends, from the file's packets (nothing is decoded, so it's quick)
function pictureEnd(file, args) {
  return new Promise(resolve => {
    execFile(FFMPEG, ['-v', 'error', '-nostats', '-progress', 'pipe:1', ...args, '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'],
      { windowsHide: true, maxBuffer: 1 << 24 }, (_err, out) => { const m = [...String(out || '').matchAll(/^out_time_us=(\d+)/gm)].pop(); resolve(m ? +m[1] / 1e6 : 0); });
  });
}
async function qtReplace(o) {
  const src = o.path;
  state.cancelled = false; // (first, so a Cancel from here on counts)
  if (!allowed(src) || !fs.existsSync(src)) throw new Error("That clip isn't there anymore.");
  if (inUse(src)) throw new Error(STILL_EXPORTING);
  const info = await probeVideo(src);
  const start = Math.max(0, Number(o.start)), end = Math.min(Number(o.end), info.duration);
  if (!(end > start)) throw new Error('Invalid start/end.');
  if (start <= 0.01 && end >= info.duration - 0.01) throw new Error("It isn't trimmed, so there's nothing to replace.");
  const st = fs.statSync(src);
  const { e: facts } = await fileFacts(src, path.basename(src), st);
  const oldKey = nameKey(st, facts.meta, facts.tags);
  const box = await readDiscordBox(src, st.size);
  const tmp = partFile(src, 'replacing', '.mp4');
  const progress = p => win && !win.isDestroyed() && win.webContents.send('qt-progress', p);
  state.part = tmp;
  const r = await makeFile({ src, info, start, length: end - start, audioOnly: false, list: [], out: tmp, progress, job: state, keepTracks: true, onlySmart: !!o.aside, mark: await markFor(src, 'replaced') })
    .finally(() => { state.part = null; });
  if (!r.ok) { fs.rmSync(tmp, { force: true }); if (r.cancelled) return { cancelled: true }; throw new Error((o.aside ? '' : 'Replacing failed: ') + r.err.join(' | ')); }
  const wrong = await notWhole(tmp, src, info, start, end - start).catch(e => e.message) || (o.aside && await damaged(tmp, end - start) ? 'the new file has errors in it' : null);
  if (wrong) { log('not replaced:', wrong); fs.rmSync(tmp, { force: true }); throw new Error(`The original was left as it was: ${wrong}.`); }
  if (state.cancelled) { fs.rmSync(tmp, { force: true }); return { cancelled: true }; }
  let aside = null;
  // What's made is an MP4: an .mkv, .ts or .webm becomes "same name.mp4", next to anything that has that name already
  const at = /\.(mp4|m4v|mov)$/i.test(src) ? src : freeName(path.dirname(src), path.basename(src, path.extname(src)), '.mp4');
  try {
    // Discord's clip info goes back on the end, with the new length
    if (box) fs.appendFileSync(tmp, discordBoxWithLength(box, Math.round((end - start) * 1000)));
    dropPrepared(src);
    if (o.aside) aside = await setAside(src, tmp, { size: st.size, key: oldKey });
    else if (at === src) await swapIn(tmp, src);
    else { // the new file is there before the old one goes
      fs.renameSync(tmp, at);
      try { await whenFree(src, () => fs.unlinkSync(src)); } catch (e) { fs.rmSync(at, { force: true }); throw e; }
    }
  } catch (e) { fs.rmSync(tmp, { force: true }); throw new Error("Couldn't replace the original: " + e.message); }
  // the dates go back to the original's (Windows' created date too)
  try { fs.utimesSync(at, st.atime, st.mtime); } catch (e) { /* ignore */ }
  if (IS_WIN) await powershell(`(Get-Item -LiteralPath ${psQuote(at)}).CreationTimeUtc = [DateTimeOffset]::FromUnixTimeMilliseconds(${Math.round(st.birthtimeMs)}).UtcDateTime`);
  // its name moves with it (the size changed), the trim is reset, the audio settings stay
  const nst = fs.statSync(at), now = at === src ? facts : (await fileFacts(at, path.basename(at), nst)).e; // (an MP4's own tags can be read)
  const all = names.all(), newKey = nameKey(nst, now.meta, now.tags);
  // (a copy of the original somewhere else still goes by the old key)
  const copied = aside || [...lastSeen].some(([k, x]) => x.key === oldKey && k !== editKey(src));
  if (all[oldKey] && newKey !== oldKey) { all[newKey] = all[oldKey]; if (!copied) delete all[oldKey]; names.save(); }
  const ka = kept.all();
  if (ka[oldKey] && newKey !== oldKey) { ka[newKey] = ka[oldKey]; if (!copied) delete ka[oldKey]; kept.save(); }
  const fa = favs.all();
  if (fa[oldKey] && newKey !== oldKey) { fa[newKey] = fa[oldKey]; if (!copied) delete fa[oldKey]; favs.save(); }
  const pa = picked.all();
  if (pa[oldKey] && newKey !== oldKey) { pa[newKey] = pa[oldKey]; if (!copied) delete pa[oldKey]; picked.save(); }
  if (at !== src) followFile(src, at);
  const ed = editFor(at), newDur = (await ffInfo(at)).duration || end - start;
  // (and the speed: Replace original only shortens the file)
  const keepAudio = ed && ed.audio && Object.keys(ed.audio).length, keepSpeed = ed && cleanSpeed(ed.speed) !== 1;
  setEdit(at, keepAudio || keepSpeed ? { in: 0, out: newDur, dur: newDur, audio: (ed && ed.audio) || {}, ...(keepSpeed ? { speed: cleanSpeed(ed.speed) } : {}) } : null);
  // Settings > File names: the file takes the clip's name too
  let to = at;
  if (renameFiles() && all[newKey]) { try { to = await renameFile(at, all[newKey]); } catch (e) { /* keeps its name */ } }
  if (aside) saveAside(Object.assign(aside, { now: to, newKey, done: true }));
  return { size: nst.size, duration: newDur, smart: !!r.smart, path: to, name: path.basename(to), url: pathToFileURL(to).href };
}

// ---------- Free Up Space: a trimmed clip keeps only its trimmed part ----------
// Like Replace original, but the original isn't gone: it moves to a hidden folder on the same drive (a rename, so
// it's instant) and stays there until it's put back or deleted. (Not the Recycle Bin: that throws out its oldest
// files for good once it's full.) Each one has its own folder, with a note of where it came from and its trim, so
// nothing depends on Backstage's own data. The space comes back when the originals are deleted.
const ASIDE = '.backstage-originals', NOTE = 'backstage.json';
const asides = new Map(); // id -> the note: { id, dir, file, from, now, size, newSize, key, newKey, title, edit, at, done }
const saveAside = r => writeWhole(path.join(r.dir, NOTE), JSON.stringify({ ...r, id: undefined, dir: undefined }));
const heldFile = r => path.join(r.dir, r.file);
const sizeAt = p => { try { return fs.statSync(p).size; } catch (e) { return -1; } };
function forgetAside(r) { // (only what's ours, never a whole folder tree)
  fs.rmSync(path.join(r.dir, NOTE), { force: true });
  for (const d of [r.dir, path.dirname(r.dir)]) { try { fs.rmdirSync(d); } catch (e) { /* not empty */ } }
  asides.delete(r.id);
}
async function setAside(src, tmp, { size, key }) {
  const root = (await libFolders()).find(f => !f.missing && inside(f.path, src));
  const home = path.join(root ? root.path : path.dirname(src), ASIDE);
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6), dir = path.join(home, id);
  fs.mkdirSync(dir, { recursive: true });
  if (IS_WIN) execFile(sysTool('attrib.exe'), ['+h', home], { windowsHide: true }, () => {});
  const homes = readSettings().asideHomes || [];
  if (!homes.some(h => samePath(h, home))) writeSettings({ ...readSettings(), asideHomes: [...homes, home] });
  const r = { id, dir, file: path.basename(src), from: src, now: src, size, newSize: sizeAt(tmp), key, title: names.all()[key] || null, edit: editFor(src) || null, at: Date.now(), done: false };
  asides.set(id, r); // (being worked on: mendAsides leaves it alone)
  try {
    saveAside(r);
    closeFd(src);
    await swapIn(src, heldFile(r));
    try { await swapIn(tmp, src); } catch (e) { fs.renameSync(heldFile(r), src); throw e; }
  } catch (e) { if (fs.existsSync(heldFile(r))) asides.delete(id); else forgetAside(r); throw e; } // (still set aside: the next look puts it back)
  return r;
}
// every frame and sound of the new file is decoded once: any complaint counts
async function damaged(file, length) {
  const look = async extra => { const r = await runFfmpeg(['-v', 'error', '-progress', 'pipe:1', '-nostats', '-i', file, '-map', '0:v:0', '-map', '0:a?', ...extra, '-f', 'null', '-'], length, null, state); return !r.ok || r.err.length > 0; };
  // (clips with uneven frame times always get a complaint about those: looked at again with the times left alone)
  return await look([]) && await look(['-fps_mode', 'passthrough', '-enc_time_base:v', 'demux']);
}
// Reads what's set aside, in the clip folders and wherever else some was put. One that Backstage was stopped in the
// middle of is put right: the original goes back, as if nothing had happened.
async function readAsides() {
  const homes = [...(await libFolders()).filter(f => !f.missing).map(f => path.join(f.path, ASIDE)), ...(readSettings().asideHomes || [])];
  const seen = new Set();
  for (const home of homes) {
    let ids = [];
    try { ids = fs.readdirSync(home); } catch (e) { continue; }
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (asides.has(id)) continue;
      const dir = path.join(home, id);
      let r;
      try { r = { ...JSON.parse(fs.readFileSync(path.join(dir, NOTE), 'utf8')), id, dir }; } catch (e) { continue; }
      if (typeof r.file !== 'string' || path.basename(r.file) !== r.file || typeof r.from !== 'string') continue;
      try {
        if (!fs.existsSync(heldFile(r))) { if (!r.done && fs.existsSync(r.from)) forgetAside(r); continue; }
        if (!r.done) {
          if (sizeAt(r.from) === r.newSize && r.newSize !== r.size) fs.rmSync(r.from); // the shorter one, made from this original
          if (!fs.existsSync(r.from)) { fs.renameSync(heldFile(r), r.from); if (r.edit) setEdit(r.from, r.edit); log('Free Up Space was interrupted; the original is back'); forgetAside(r); continue; }
          saveAside(Object.assign(r, { done: true })); // something else has its place: it's kept and listed
        }
        asides.set(id, r);
      } catch (e) { log("couldn't look after an original set aside:", e.message); }
    }
  }
  for (const [id, r] of asides) if (r.done && !fs.existsSync(heldFile(r))) asides.delete(id);
}
// a clip with its original set aside got another path
function asideMoved(p, to) { for (const r of asides.values()) if (samePath(r.now, p)) { r.now = to; try { saveAside(r); } catch (e) { /* its drive is gone */ } } }
// why a trimmed clip can't be shortened without losing something, or null
async function notShortened(p) {
  if (inDraft(p)) return 'a draft uses it';
  const e = editFor(p);
  if (!e || !(+e.out > +e.in)) return "it isn't trimmed";
  if (cleanFx(e.fx)) return 'it has effects, which only an export keeps';
  if (!/\.(mp4|m4v|mov)$/i.test(p)) return 'only MP4 clips can be shortened';
  // (ffmpeg only when the file can't be read here: Free Up Space asks this of every trimmed clip each time it opens)
  if (await smartcut.codec(p) !== 'avc' && (await probeVideo(p)).codec !== 'h264') return "its video can't be cut without losing quality";
  return null;
}
// ---------- the file takes the clip's name (Settings > File names, on by default) ----------
// What the old name told Backstage (NVIDIA's ".DVR", the date in NVIDIA's and Encore's names, the game in
// Discord's) is kept first (kept.json), and the saved edit and thumbnail follow the file. A clip open in
// the editor is renamed once the editor lets go of it (switching clips, closing it, quitting).
const renameFiles = () => readSettings().renameFiles !== false && !DRY;
// The test build has the real clips but a throwaway copy of the settings (tools/run-test-copy.ps1): a file it
// renamed would lose its trim, date and kind in the real app. So it only says what it would do.
const DRY = !app.isPackaged && !process.env.BACKSTAGE_LIBRARY;
const pendingNames = new Map(); // editKey(path) -> { p, title }
async function keepFacts(p) {
  const st = fs.statSync(p), { e, unread } = await fileFacts(p, path.basename(p), st);
  if (unread) throw new Error(UNREAD);
  const lib = (await libFolders()).find(f => !f.missing && inside(f.path, p));
  const parts = lib ? path.relative(lib.path, p).split(path.sep) : [];
  const f = clipFacts(path.basename(p), st, e, parts.length > 1 ? parts[0] : null, lib && lib.kind, true);
  const all = kept.all(), key = nameKey(st, e.meta, e.tags);
  all[key] = { kind: f.kind, type: f.type, origin: f.origin, date: Math.round(f.date), ...(f.fromName ? { game: f.rawGame } : {}) };
  kept.save();
}
// the file name a clip's name gives (without the extension), or '' when nothing of it can be in a file name
const fileNameFor = title => plainName(plainName(title).replace(/\.(mp4|mkv|mov|webm|m4v)$/i, ''));
// the file already has that name ("name", or "name (2)" when "name" was taken)
const hasName = (p, t) => { const b = path.basename(p, path.extname(p)); return b === t || (b.startsWith(t + ' (') && /^ \(\d+\)$/.test(b.slice(t.length))); };
function targetName(p, title) {
  const t = fileNameFor(title), ext = path.extname(p), dir = path.dirname(p);
  if (!t || hasName(p, t)) return null;
  const to = path.join(dir, t + ext);
  return fs.existsSync(to) && !samePath(to, p) ? freeName(dir, t, ext) : to;
}
function moveNow(p, to) {
  closeFd(p);
  dropPrepared(p);
  fs.renameSync(p, to);
  return followFile(p, to);
}
// Everything saved under a file's path goes on under its new one. That name was free, so anything still saved under
// it belonged to a file that's gone: it's dropped (again: done before a crash, so what's there is this file's).
function followFile(p, to, again) {
  const ek = editKey(p), tk = editKey(to);
  asideMoved(p, to);
  if (ek !== tk) { // (else only capitals changed: paths are kept without them)
    const all = allEdits(), sil = silence.all();
    if (all[ek]) { all[tk] = all[ek]; delete all[ek]; saveEdits(); } else if (all[tk] && !again) { delete all[tk]; saveEdits(); }
    if (sil[ek]) { sil[tk] = sil[ek]; delete sil[ek]; silence.save(); } else if (sil[tk] && !again) { delete sil[tk]; silence.save(); }
  }
  for (const x of Object.values(combined.all()).flatMap(r => r.items)) if (editKey(x.path) === ek) { x.path = to; combined.save(); }
  // the thumbnail too (same size and date, new path)
  try {
    const st = fs.statSync(to), idx = loadIndex(), a = thumbKey(p, st), b = thumbKey(to, st);
    if (a !== b && idx[a]) { idx[b] = idx[a]; delete idx[a]; saveIndexSoon(); }
    const jpg = path.join(thumbDir(), a + '.jpg');
    if (a !== b && fs.existsSync(jpg)) fs.renameSync(jpg, path.join(thumbDir(), b + '.jpg'));
  } catch (e) { /* made again */ }
  if (opened.has(ek)) { opened.delete(ek); opened.add(tk); }
  if (ek !== tk && lastSeen.has(ek)) { lastSeen.set(tk, lastSeen.get(ek)); lastSeen.delete(ek); }
  return to;
}
async function renameFile(p, title) {
  if (!targetName(p, title)) return p;
  await keepFacts(p);
  const to = targetName(p, title);
  return to ? moveNow(p, to) : p;
}
// the editor let go of a clip: a rename waiting for it happens now
// (Windows refuses while anything still reads the file, like an ffmpeg that was just stopped: tried again for a while)
function renamePending(p, n = 0) {
  const k = editKey(p), j = pendingNames.get(k);
  if (!j || qtFiles.has(k) || inUse(p)) return;
  pendingNames.delete(k);
  try {
    const to = targetName(j.p, j.title);
    if (to && fs.existsSync(j.p)) { moveNow(j.p, to); if (win && !win.isDestroyed()) win.webContents.send('clip-moved', { from: j.p, to, name: path.basename(to), url: pathToFileURL(to).href }); }
  } catch (e) {
    if (['EPERM', 'EBUSY', 'EACCES'].includes(e.code) && n < 20 && !quitting) {
      pendingNames.set(k, j);
      setTimeout(() => { if (pendingNames.get(k) === j) renamePending(p, n + 1); }, 250);
    } else log('rename failed: ' + e.message);
  }
}

// ---------- files that don't have their clip's name yet ----------
// Names given while files kept theirs: one question after the update (and Settings > File names) renames those
// files to match. Every rename is written to renames.log before it happens, so it can be finished after a crash
// and put back. Nothing is ever overwritten, files in use are left alone, and the first real problem stops it.
const renameLog = () => path.join(app.getPath('userData'), 'renames.log');
function logRename(e) {
  const fd = fs.openSync(renameLog(), 'a');
  // (starts on a new line: the one before may have been cut short by a crash)
  try { fs.writeSync(fd, '\n' + JSON.stringify(e) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
// every rename in the log, oldest first: state 'plan' (about to), 'done', 'failed', 'undo' (about to go back), 'undone'
function readRenames() {
  const by = new Map();
  let text = '';
  try { text = fs.readFileSync(renameLog(), 'utf8'); } catch (e) { return []; }
  for (const l of text.split('\n')) {
    let e;
    try { e = JSON.parse(l); } catch (err) { continue; }
    if (!e || !e.id) continue;
    if (e.state === 'plan' && e.from && e.to) by.set(e.id, e); else if (by.has(e.id)) by.get(e.id).state = e.state;
  }
  return [...by.values()];
}
// exactly this name (existsSync doesn't tell "Clip.mp4" from "clip.mp4")
const onDisk = p => { try { return fs.readdirSync(path.dirname(p)).includes(path.basename(p)); } catch (e) { return false; } };
const sameFile = (st, e) => st.size === e.size && Math.round(st.mtimeMs) === e.mtime;
const stamp = p => { const st = fs.statSync(p); return { size: st.size, mtime: Math.round(st.mtimeMs) }; };
// Renames a file only if the new name is free, in one step: Node's rename replaces a file that's in the way, the
// one behind .NET's File.Move doesn't. What counts is what's on the disk afterwards.
async function moveFile(from, to) {
  const was = stamp(from);
  let why = null;
  if (IS_WIN) why = await powershell(`try { [IO.File]::Move(${psQuote(from)}, ${psQuote(to)}); 'OK' } catch { $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }; '{0:x8} {1}' -f $e.HResult, $e.Message }`);
  else { try { fs.linkSync(from, to); fs.unlinkSync(from); } catch (e) { why = e.message; } }
  if (onDisk(to) && !onDisk(from) && sameFile(fs.statSync(to), was)) return;
  const err = new Error(!why || why === 'OK' ? "Windows didn't rename it." : String(why).replace(/^[0-9a-f]{8} /, '').split(/\r?\n/)[0]);
  if (/^800700(20|21)/.test(why || '')) err.inUse = true; // another program has it open
  if (/^800700(50|b7)/i.test(why || '')) err.taken = true; // that name was taken just now
  throw err;
}
// A crash between a rename and its "done": the file has its new name, so what was saved under the old one follows
function finishRenames() {
  for (const e of readRenames()) {
    if (e.state !== 'plan' && e.state !== 'undo') continue;
    const [a, b] = e.state === 'plan' ? [e.from, e.to] : [e.to, e.from];
    try {
      const moved = onDisk(b) && !onDisk(a) && sameFile(fs.statSync(b), e);
      if (moved) followFile(a, b, true);
      logRename({ id: e.id, state: e.state === 'plan' ? (moved ? 'done' : 'failed') : (moved ? 'undone' : 'done') });
    } catch (err) { log('rename check failed: ' + err.message); }
  }
}
// what would be renamed, and what is left alone and why
async function renamePlan() {
  const list = [], left = [];
  if (!Object.keys(names.all()).length) return { list, left, missing: false };
  const lib = await scanNow(), seen = new Set(), groups = new Map(), taken = new Set();
  for (const c of lib.clips) {
    if (!c.title || seen.has(editKey(c.path))) continue;
    seen.add(editKey(c.path));
    try {
      const st = fs.statSync(c.path), { e } = await fileFacts(c.path, c.name, st), key = nameKey(st, e.meta, e.tags);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(c);
    } catch (e) { /* gone since the scan */ }
  }
  for (const same of groups.values()) for (const c of same) {
    const t = fileNameFor(c.title), ext = path.extname(c.path), dir = path.dirname(c.path);
    if (t && hasName(c.path, t)) continue;
    const no = why => left.push({ path: c.path, name: c.name, title: c.title, why });
    if (!t) { no('its name has nothing a file name can have'); continue; }
    if (same.length > 1) { no("there's a copy of it, and both have this name"); continue; } // which one was named isn't known
    let to = path.join(dir, t + ext);
    for (let n = 2; (fs.existsSync(to) && !samePath(to, c.path)) || taken.has(editKey(to)); n++) to = path.join(dir, `${t} (${n})${ext}`);
    if (to.length > 250) { no('the new path would be too long for Windows'); continue; }
    taken.add(editKey(to));
    list.push({ from: c.path, to, name: c.name, toName: path.basename(to), title: c.title });
  }
  return { list, left, missing: lib.folders.some(f => f.missing) };
}
let renaming = null; // one batch at a time
const oneBatch = fn => { if (renaming) throw new Error('Files are being renamed already.'); return renaming = fn().finally(() => { renaming = null; }); };
// ours and others' (a thumbnail being made, a player, a recorder): a moment to finish, then it counts as in use
async function letGo(p) {
  closeFd(p);
  dropPrepared(p);
  for (let n = 0; openElsewhere(p); n++) { if (n === 10) return false; await new Promise(r => setTimeout(r, 300)); }
  return true;
}
const tellMoved = (from, to) => { if (win && !win.isDestroyed()) win.webContents.send('clip-moved', { from, to, name: path.basename(to), url: pathToFileURL(to).href }); };
async function renameToNames(froms) {
  const plan = await renamePlan(), want = new Set((froms || []).map(editKey));
  const todo = plan.list.filter(x => want.has(editKey(x.from)));
  if (DRY) return { done: 0, dry: todo.length, left: [], stopped: null };
  const batch = Date.now(), left = [];
  let done = 0, stopped = null;
  for (const [i, x] of todo.entries()) {
    const no = why => left.push({ name: x.name, why });
    const id = `${batch}-${i}`;
    let planned = false;
    try {
      if (!fs.existsSync(x.from)) { no("it isn't there any more"); continue; }
      if (qtFiles.has(editKey(x.from))) { no("it's open in the editor"); continue; }
      if (inUse(x.from)) { no("it's still being exported"); continue; }
      if (!(await letGo(x.from))) { no("it's open in another program"); continue; }
      // what its old name told Backstage is saved first
      await keepFacts(x.from);
      kept.flush();
      const ext = path.extname(x.to);
      for (let n = 0, to = x.to; ; n++) {
        if (fs.existsSync(to) && !samePath(to, x.from)) to = freeName(path.dirname(x.to), fileNameFor(x.title), ext);
        if (qtFiles.has(editKey(x.from))) { no("it's open in the editor"); break; }
        planned = false;
        logRename({ id: `${id}.${n}`, state: 'plan', at: Date.now(), from: x.from, to, ...stamp(x.from) });
        planned = `${id}.${n}`;
        try { await moveFile(x.from, to); } catch (e) {
          if (onDisk(x.from)) { logRename({ id: planned, state: 'failed' }); planned = false; }
          if (e.taken && n < 3) continue;
          if (e.inUse) { no("it's open in another program"); break; }
          throw e;
        }
        followFile(x.from, to);
        silence.flush();
        logRename({ id: planned, state: 'done' });
        done++;
        tellMoved(x.from, to);
        break;
      }
    } catch (e) {
      log('renaming to the given names stopped: ' + e.message);
      stopped = { name: x.name, why: e.message, rest: todo.length - i - 1 };
      break;
    }
  }
  return { done, left, stopped };
}
const canGoBack = () => readRenames().filter(e => e.state === 'done' && fs.existsSync(e.to));
async function renameBack() {
  const todo = canGoBack().reverse(), left = [];
  if (DRY) return { done: 0, dry: todo.length, left, stopped: null };
  let done = 0, stopped = null;
  for (const [i, e] of todo.entries()) {
    const name = path.basename(e.to), no = why => left.push({ name, why });
    try {
      if (Math.round(fs.statSync(e.to).mtimeMs) !== e.mtime) { no('it changed since'); continue; }
      if (fs.existsSync(e.from) && !samePath(e.from, e.to)) { no('another file has its old name now'); continue; }
      if (qtFiles.has(editKey(e.to))) { no("it's open in the editor"); continue; }
      if (inUse(e.to)) { no("it's still being exported"); continue; }
      if (!(await letGo(e.to))) { no("it's open in another program"); continue; }
      logRename({ id: e.id, state: 'undo' });
      try { await moveFile(e.to, e.from); } catch (err) {
        if (onDisk(e.to)) logRename({ id: e.id, state: 'done' });
        if (err.inUse) { no("it's open in another program"); continue; }
        throw err;
      }
      followFile(e.to, e.from);
      silence.flush();
      logRename({ id: e.id, state: 'undone' });
      done++;
      tellMoved(e.to, e.from);
    } catch (err) {
      log('putting names back stopped: ' + err.message);
      stopped = { name, why: err.message, rest: todo.length - i - 1 };
      break;
    }
  }
  return { done, left, stopped };
}
app.whenReady().then(() => { if (gotLock) finishRenames(); });

// Discord's "uuid" box at the end of the clip: its bytes and where the JSON sits in it
async function readDiscordBox(p, size) {
  let fh;
  try { fh = await fs.promises.open(p, 'r'); } catch (e) { return null; }
  try {
    const h = Buffer.alloc(16);
    let pos = 0;
    for (let n = 0; n < 64 && pos + 8 <= size; n++) {
      if ((await fh.read(h, 0, 16, pos)).bytesRead < 8) break;
      let len = h.readUInt32BE(0);
      const type = h.toString('latin1', 4, 8);
      if (len === 1) len = Number(h.readBigUInt64BE(8)); else if (len === 0) len = size - pos;
      if (len < 8) break;
      if (type === 'uuid' && len < (8 << 20)) {
        const b = Buffer.alloc(len);
        await fh.read(b, 0, len, pos);
        const i = b.indexOf('{"'), j = b.lastIndexOf('}');
        if (i > 0 && j > i) { try { const json = JSON.parse(b.toString('utf8', i, j + 1)); if (json && json.type === 'clip') return { b, i, j, json }; } catch (e) { /* not Discord's */ } }
      }
      pos += len;
    }
  } catch (e) { /* unreadable */ } finally { try { await fh.close(); } catch (e) { /* ignore */ } }
  return null;
}
function discordBoxWithLength(box, ms) {
  const json = Buffer.from(JSON.stringify({ ...box.json, length: ms }), 'utf8');
  const out = Buffer.concat([box.b.subarray(0, box.i), json, box.b.subarray(box.j + 1)]);
  const large = box.b.readUInt32BE(0) === 1;
  if (large) out.writeBigUInt64BE(BigInt(out.length), 8); else out.writeUInt32BE(out.length, 0);
  return out;
}

// ---------- clip library ----------
// Browses the folders clips get saved to: NVIDIA's (one subfolder per game, "Desktop" when no
// game was running) and Discord's (flat; each clip carries Discord's own info - game, time,
// who was in the call, a thumbnail). Both are found on their own; the user can add or remove
// folders, and that list is saved in settings.json.

const LIB_EXT = new Set(['mp4', 'mkv', 'mov', 'webm', 'm4v']);
const NV_DATE = /(\d{4})\.(\d{2})\.(\d{2}) - (\d{2})\.(\d{2})\.(\d{2})/; // "Game 2026.10.27 - 15.36.33.06.DVR.mp4"
// NVIDIA's names always end the time with hundredths ("15.36.33.06"); Encore's don't ("Desktop 2026.10.31 - 21.26.52.mp4")
const NV_HUNDREDTHS = /\d{4}\.\d{2}\.\d{2} - \d{2}\.\d{2}\.\d{2}\.\d{2}/;
const looksEncore = n => NV_DATE.test(n) && !NV_HUNDREDTHS.test(n) && !/\.DVR(_trim\d*)?\.\w+$/i.test(n);
// "Destiny_2_<uuid>.mp4", or newer "Battlefield_6_1426258143645532160.mp4"
const DISCORD_NAME = /^(.*)_(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{17,20})(?=\.\w+$|_trim)/i;
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
let settingsWait = null; // settings that couldn't be written yet: { s, timer }
function readSettings() { return settingsWait ? structuredClone(settingsWait.s) : readData(settingsFile()) || {}; }
function writeSettings(s) {
  if (settingsWait) { clearTimeout(settingsWait.timer); settingsWait = null; }
  try { writeWhole(settingsFile(), JSON.stringify(s, null, 1)); } catch (e) {
    settingsWait = { s: structuredClone(s), timer: saveFailed('settings.json', e, () => { if (settingsWait) writeSettings(settingsWait.s); }) };
  }
}
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };

// (a recorder that isn't there yet, or whose drive is away, is looked for again after a minute)
const LOOK_AGAIN = 60 * 1000;
let nvidiaRoot = null, nvidiaLook = null, nvidiaAt = 0;
function nvidiaFolder() {
  if (nvidiaRoot || !IS_WIN) return Promise.resolve(nvidiaRoot && isDir(nvidiaRoot) ? nvidiaRoot : null);
  if (nvidiaLook && Date.now() - nvidiaAt < LOOK_AGAIN) return nvidiaLook;
  nvidiaAt = Date.now();
  return nvidiaLook = new Promise(resolve => {
    execFile(sysTool('reg.exe'), ['query', 'HKCU\\Software\\NVIDIA Corporation\\Global\\ShadowPlay\\NVSPCAPS', '/v', 'DefaultPathW'],
      { windowsHide: true, timeout: 5000 }, (err, out) => {
        let p = null;
        const m = !err && String(out).match(/DefaultPathW\s+REG_BINARY\s+([0-9A-Fa-f]+)/);
        if (m) p = Buffer.from(m[1], 'hex').toString('utf16le').replace(/\0[\s\S]*$/, '').trim();
        nvidiaRoot = p || null;
        resolve(p && isDir(p) ? p : null);
      });
  });
}

// Windows' Videos folder, '' when it has none that works (moved to a drive that's gone): Electron throws then
const videosDir = () => { try { return app.getPath('videos'); } catch (e) { return ''; } };
// Encore (the recorder made to pair with this app) keeps its save folder in its own settings file
function encoreFolder() {
  if (!IS_WIN) return null;
  try {
    const p = JSON.parse(fs.readFileSync(path.join(app.getPath('appData'), 'Encore', 'settings.json'), 'utf8').replace(/^\uFEFF/, '')).output_dir;
    // that's the folder it makes its own "Encore" folder in, unless it's called that already
    if (typeof p === 'string' && p.trim()) {
      const own = /^encore$/i.test(path.basename(p.trim())) ? p.trim() : path.join(p.trim(), 'Encore');
      if (isDir(own)) return own;
    }
  } catch (e) { /* not installed */ }
  const v = videosDir(), d = v && path.join(v, 'Encore');
  return d && isDir(d) ? d : null;
}

// Discord keeps its clip folder setting in its own database, but its clip logs say where each
// clip was saved, so take the folder of the most recent one. Phoenix (Discord's new app, Dec 2026) has
// its own logs (in Discord\phoenix, later versions in Discord-PhoenixData) and can save somewhere else, so both folders count: { old, phoenix }, null when not found.
let discordRoots, discordAt = 0;
function discordFolders() {
  if (discordRoots && ((discordRoots.old && discordRoots.phoenix) || Date.now() - discordAt < LOOK_AGAIN)) return discordRoots;
  discordAt = Date.now();
  const local = process.env.LOCALAPPDATA || '';
  const newest = (dirs, re) => {
    const found = [];
    for (const dir of dirs) {
      let names = [];
      try { names = fs.readdirSync(dir).filter(n => /clips/i.test(n)); } catch (e) { continue; }
      for (const n of names) {
        try {
          const full = path.join(dir, n), st = fs.statSync(full);
          const fd = fs.openSync(full, 'r'), len = Math.min(st.size, 2 << 20), b = Buffer.alloc(len);
          fs.readSync(fd, b, 0, len, st.size - len); fs.closeSync(fd);
          let m, last = null;
          re.lastIndex = 0;
          while ((m = re.exec(b.toString('utf8')))) last = m[1];
          if (last) found.push({ t: st.mtimeMs, dir: path.dirname(last.trim()) });
        } catch (e) { /* ignore */ }
      }
    }
    const hit = found.sort((a, b) => b.t - a.t).find(f => isDir(f.dir));
    return hit ? hit.dir : null;
  };
  const old = newest(['discord', 'discordptb', 'discordcanary'].map(f => path.join(app.getPath('appData'), f, 'logs')), /(?:save clip:|metadata box to)\s+(.+?\.mp4)/g);
  let phoenix = local ? newest(['Discord', 'DiscordPTB', 'DiscordCanary'].flatMap(f => [path.join(local, f, 'phoenix', 'logs'), path.join(local, f + '-PhoenixData', 'logs')]), /save complete:\s+(.+?\.mp4)/g) : null;
  if (phoenix && old && samePath(phoenix, old)) phoenix = null;
  discordRoots = { old, phoenix };
  return discordRoots;
}

// ---------- where exports go ----------
// Next to the clip they come from (Nov 4, 2026; his call), so a clip and its edited copy sit together
// wherever you browse, unless Settings > Exports names one folder for all of them (exportTo). Tests send them to their own folder (BACKSTAGE_EXPORTS) so fixtures stay clean.
// Before 1.49.0 they went into one folder of their own (next to NVIDIA's folder, named after the app,
// one subfolder per game): that folder stays in the library while it exists, as "Old exports".
async function oldExportsDir() {
  if (process.env.BACKSTAGE_EXPORTS) return process.env.BACKSTAGE_EXPORTS;
  const s = readSettings();
  if (s.exportDir) return s.exportDir;
  const nv = await nvidiaFolder(), base = nv ? path.dirname(nv) : videosDir();
  if (!base) return null;
  for (const n of [APP_NAME, ...OLD_NAMES]) if (isDir(path.join(base, safeName(n)))) return path.join(base, safeName(n));
  return null;
}
// A name as a file name Windows takes: none of its forbidden characters, at most 80 characters (never half an
// emoji), no dot or space at the end, not one of its reserved names ("con", "nul.txt"). '' when nothing is left.
function plainName(n) {
  const s = [...String(n || '').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '').replace(/\p{Cs}/gu, '').replace(/\s+/g, ' ').trim()].slice(0, 80).join('').replace(/[. ]+$/, '');
  return /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\..*)?$/i.test(s) ? '_' + s : s;
}
const safeName = n => plainName(n) || 'Other';
const hasFiles = d => { try { return !!d && fs.readdirSync(d).length > 0; } catch (e) { return false; } };
// the one folder for exports, or null (next to the clip). Not "exportDir": that's the old folder's key.
const exportTo = () => { const p = readSettings().exportTo; return typeof p === 'string' && p ? p : null; };
function exportFolder(src) {
  const one = process.env.BACKSTAGE_EXPORTS ? null : exportTo();
  const dir = process.env.BACKSTAGE_EXPORTS || one || path.dirname(src);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {
    if (!one) throw e;
    throw new Error(`Your exports folder can't be used right now (${one}). Connect its drive, or choose another in Settings > Exports.`);
  }
  return dir;
}

async function libFolders() {
  if (process.env.BACKSTAGE_LIBRARY) {
    const l = process.env.BACKSTAGE_LIBRARY.split(path.delimiter).map(p => ({ path: p, kind: 'folder', missing: !isDir(p) }));
    const ex = process.env.BACKSTAGE_EXPORTS;
    if (hasFiles(ex)) l.push({ path: ex, kind: 'trimmed' });
    return l;
  }
  const nv = await nvidiaFolder(), { old: dc, phoenix } = discordFolders(), enc = encoreFolder(), ex = await oldExportsDir();
  const kindOf = p => (nv && samePath(p, nv) ? 'nvidia' : [dc, phoenix].some(d => d && samePath(p, d)) ? 'discord' : enc && samePath(p, enc) ? 'encore' : 'folder');
  let s = readSettings();
  // Up to 1.52.0 the folder above Encore's was taken for it (all of Videos, usually): Encore's own takes its place.
  // The other one stays, as a plain folder, when it's someone else's too or clips in it were trimmed, named or starred.
  const above = s.encoreSeen;
  if (enc && above && !samePath(above, enc) && samePath(above, path.dirname(enc))) {
    const others = [];
    if (!(Array.isArray(s.folders) && !s.folders.some(p => samePath(p, above)))) await scanFolder(above, 'folder', others, () => {}, [enc]);
    const keep = [nv, dc, phoenix].some(d => d && samePath(d, above)) || others.some(c => c.edit || c.title || c.fav);
    const s2 = readSettings(); // (it may have changed during that)
    if (Array.isArray(s2.folders)) s2.folders = s2.folders.flatMap(p => (samePath(p, above) ? (keep ? [p, enc] : [enc]) : [p]));
    else if (keep) s2.folders = [nv, dc, phoenix, enc, above].filter(Boolean);
    s2.encoreSeen = enc;
    writeSettings(s2);
    s = s2;
  }
  // a saved folder list has never seen Encore: add it once (taking it out later sticks)
  if (enc && !(s.encoreSeen && samePath(s.encoreSeen, enc))) {
    if (Array.isArray(s.folders) && !s.folders.some(p => samePath(p, enc))) s.folders = [...s.folders, enc];
    s.encoreSeen = enc;
    writeSettings(s);
  }
  // the same for the folder Phoenix saves to
  if (phoenix && !(s.phoenixSeen && samePath(s.phoenixSeen, phoenix))) {
    if (Array.isArray(s.folders) && !s.folders.some(p => samePath(p, phoenix))) s.folders = [...s.folders, phoenix];
    s.phoenixSeen = phoenix;
    writeSettings(s);
  }
  const list = (Array.isArray(s.folders) ? s.folders : [nv, dc, phoenix, enc].filter(Boolean)).filter(p => typeof p === 'string' && !(ex && samePath(p, ex)))
    .filter((p, i, all) => all.findIndex(q => typeof q === 'string' && samePath(p, q)) === i); // (two recorders can share one)
  const out = list.map(p => ({ path: p, kind: kindOf(p), missing: !isDir(p) }));
  // the old exports folder stays in the library while it's there (Remove takes it out for good)
  if (hasFiles(ex) && !s.oldExportsOff) out.push({ path: ex, kind: 'trimmed' });
  return out;
}
async function detectedFolders() {
  const { old, phoenix } = discordFolders();
  return [await nvidiaFolder(), old, phoenix, encoreFolder()].filter(Boolean);
}

// Some Discord clips store names with the bytes of "®", "™" etc. read the wrong way
// ("Call of DutyÂ® Black Ops 7"). Turn them back, using Windows' own code page (cp1252).
const CP1252 = { 0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a,
  0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
  0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f };
function fixText(s) {
  s = String(s || '');
  if (!/[\u00c2-\u00f4][\u0080-\u00bf\u0152-\u2122]/.test(s)) return s;
  const bytes = [];
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c < 0x100) bytes.push(c); else if (CP1252[c] !== undefined) bytes.push(CP1252[c]); else return s;
  }
  const t = Buffer.from(bytes).toString('utf8');
  return t.includes('\ufffd') ? s : t;
}
// a game's name without trademark signs ("Battlefield™ 6" -> "Battlefield 6")
const cleanGame = n => fixText(n).replace(/[\u00ae\u2122\u00a9]/g, '').replace(/\s+/g, ' ').trim();

// Discord names a clip after the window when it isn't a game: browser tabs ("Home - Netflix -
// Your Microsoft Edge - Microsoft Edge"), whole screens ("Screen 1"), apps. Those all go under Desktop,
// same as NVIDIA's Desktop folder.
const BROWSER_END = /(microsoft\W{0,3}edge|google\W{0,3}chrome|chromium|mozilla\W{0,3}firefox|firefox|opera(\W{0,3}gx)?|brave|vivaldi|arc|zen browser|librewolf)\W*$/i;
const NOT_GAMES = new Set(['desktop', 'unknown', 'other', 'discord', 'spotify', 'fileexplorer', 'explorer', 'windowsexplorer',
  'obs', 'obsstudio', 'steam', 'epicgameslauncher', 'battlenet', 'riotclient', 'visualstudiocode', 'code', 'notepad',
  'snippingtool', 'photos', 'mediaplayer', 'windowsmediaplayer', 'vlc', 'vlcmediaplayer', 'netflix', 'youtube', 'twitch',
  'crunchyroll', 'disney', 'hulu', 'primevideo', 'peacock', 'settings', 'taskmanager', 'nvidiaapp', 'geforceexperience',
  'microsoftedge', 'googlechrome', 'chrome', 'firefox', 'opera', 'operagx', 'brave', 'whatsapp', 'telegram', 'slack', 'zoom', 'teams', 'microsoftteams']);
function isDesktopName(name) {
  const n = String(name || '').trim();
  if (!n) return true;
  if (/^screen\s*\d*$/i.test(n)) return true;
  if (BROWSER_END.test(n) && /\s[-|–—]\s/.test(n)) return true;
  return NOT_GAMES.has(n.toLowerCase().replace(/\.exe$/, '').replace(/[^a-z0-9]+/g, ''));
}

// A Discord file name cut short from a browser tab's title ("(1) Caedrel - Twitch", "Netflix -
// Personal -", "Caedrel - Twitch - Y"): a "(N) " unread count in front, or a site's name after a dash.
const SITES = /\s-\s*(twitch|youtube|netflix|disney|crunchyroll|peacock|hulu|prime video|max|spotify|weverse|kick|personal|google|reddit|x|twitter|instagram|tiktok|discord|microsoft)\b/i;
const looksLikeTab = n => /^\(\d+\)\s/.test(n) || SITES.test(n) || /\s-\s*$/.test(n);

// NVIDIA names folders after the game with ":" dropped ("Call of Duty  Black Ops 6") or after
// the exe when it doesn't know the game ("peak.exe")
const gameName = folder => folder.replace(/\.exe$/i, '').replace(/\s{2,}/g, ': ').trim() || 'Other';
// What a clip is. kind = its badge: discord | replay (NVIDIA Instant Replay) | echo (Encore's replay) |
// recording | export (made by Backstage) | combined (several clips in one) | other. type = the top filter: clip | recording | null.
// Every recorder marks its files its own way (Discord's info box, NVIDIA's names, Encore's tags);
// a new recorder gets its own line here. Old exports are named "..._trim"; new ones carry Backstage's tags.
const typeOfKind = k => (k === 'discord' || k === 'replay' || k === 'echo' ? 'clip' : k === 'recording' ? 'recording' : null);
function clipKind(name, meta, tags, source) {
  const base = name.replace(/_trim\d*(?=\.\w+$)/i, '');
  if (meta || DISCORD_NAME.test(name)) return 'discord';
  if (/\.DVR\.\w+$/i.test(base)) return 'replay';
  if (source === 'encore' || (tags && tags.encore) || looksEncore(base)) return tags && tags.encore_kind === 'replay' ? 'echo' : 'recording';
  if (NV_DATE.test(base)) return 'recording';
  return 'other';
}
function classify(name, meta, tags, k, source) {
  tags = tags || {};
  const exported = tags.backstage === 'export' || source === 'trimmed' || (!(k && k.kind) && /_trim\d*\.\w+$/i.test(name)); // (a file Backstage renamed can be called anything)
  const was = k && k.kind ? k.kind : clipKind(name, meta, tags, source);
  const kind = !exported ? was : tags.backstage_combined ? 'combined' : 'export';
  // Backstage's marker (exports, replaced originals) says what the original was, wherever the file goes
  const marked = tags.backstage && (tags.backstage_kind === 'clip' || tags.backstage_kind === 'recording') ? tags.backstage_kind : null;
  const type = marked || (k && k.type) || typeOfKind(was);
  return { kind, type, edited: exported || tags.backstage === 'replaced' };
}

// Discord, NVIDIA or Encore - also for trims, whose names keep the original's
function clipOrigin(name, meta, kind) {
  if (kind === 'discord' || meta || DISCORD_NAME.test(name)) return 'discord';
  if (kind === 'encore' || (kind !== 'nvidia' && looksEncore(name))) return 'encore';
  if (kind === 'nvidia' || NV_DATE.test(name) || /\.DVR(_trim\d*)?\.\w+$/i.test(name)) return 'nvidia';
  return null;
}

// Discord stores its clip info as JSON in a "uuid" box at the end of the mp4
// (null: none; undefined: the file couldn't be read)
async function readDiscordMeta(p, size) {
  let fh, bad = false;
  try { fh = await fs.promises.open(p, 'r'); } catch (e) { return undefined; }
  try {
    const h = Buffer.alloc(16);
    let pos = 0;
    for (let n = 0; n < 64 && pos + 8 <= size; n++) {
      if ((await fh.read(h, 0, 16, pos)).bytesRead < 8) break;
      let len = h.readUInt32BE(0), hdr = 8;
      const type = h.toString('latin1', 4, 8);
      if (len === 1) { len = Number(h.readBigUInt64BE(8)); hdr = 16; } else if (len === 0) len = size - pos;
      if (len < hdr) break;
      if (type === 'uuid' && len < (8 << 20)) {
        const b = Buffer.alloc(len - hdr);
        await fh.read(b, 0, b.length, pos + hdr);
        const txt = b.toString('utf8'), i = txt.indexOf('{"');
        if (i >= 0) {
          const body = txt.slice(i, txt.lastIndexOf('}') + 1);
          try { const j = JSON.parse(body); if (j && j.type === 'clip') return j; } catch (e) { /* not Discord's */ }
        }
      }
      pos += len;
    }
  } catch (e) { bad = true; } finally { try { await fh.close(); } catch (e) { /* ignore */ } }
  return bad ? undefined : null;
}

// Tags inside an MP4 (moov > udta > meta): the plain ones ffmpeg writes (©cmt "comment" etc.) and
// named ones (keys box, written with -movflags use_metadata_tags): Encore's encore_kind / encore_game,
// Backstage's own backstage_* marker. Small reads only: the box headers, then udta itself.
// Each recorder marks its files its own way; new ones get their tags read here. (null: the file couldn't be read)
async function readMp4Tags(p, size) {
  let fh, bad = false;
  try { fh = await fs.promises.open(p, 'r'); } catch (e) { return null; }
  const head = Buffer.alloc(16);
  const box = async (pos, end) => {
    if (pos + 8 > end || (await fh.read(head, 0, 16, pos)).bytesRead < 8) return null;
    let len = head.readUInt32BE(0), hdr = 8;
    if (len === 1) { len = Number(head.readBigUInt64BE(8)); hdr = 16; } else if (len === 0) len = end - pos;
    if (len < hdr || pos + len > end) return null;
    return { type: head.toString('latin1', 4, 8), pos, len, hdr };
  };
  const tags = {};
  const parseMeta = b => {
    // a full box (version/flags) in MP4 files, a plain one in some QuickTime files
    let off = b.toString('latin1', 4, 8) === 'hdlr' ? 0 : 4;
    const keys = [];
    let ilst = null;
    while (off + 8 <= b.length) {
      const len = b.readUInt32BE(off), type = b.toString('latin1', off + 4, off + 8);
      if (len < 8 || off + len > b.length) break;
      if (type === 'keys') {
        const n = b.readUInt32BE(off + 12);
        let k = off + 16;
        for (let i = 0; i < n && k + 8 <= off + len; i++) { const kl = b.readUInt32BE(k); if (kl < 8) break; keys.push(b.toString('utf8', k + 8, k + kl)); k += kl; }
      } else if (type === 'ilst') ilst = [off + 8, off + len];
      off += len;
    }
    if (!ilst) return;
    for (let i = ilst[0]; i + 8 <= ilst[1];) {
      const len = b.readUInt32BE(i);
      if (len < 8 || i + len > ilst[1]) break;
      const idx = b.readUInt32BE(i + 4), four = b.toString('latin1', i + 4, i + 8);
      const name = idx >= 1 && idx <= keys.length ? keys[idx - 1] : four === '©cmt' ? 'comment' : null;
      // the value: a 'data' box (type, locale, then the text)
      if (name && len >= 24 && b.toString('latin1', i + 12, i + 16) === 'data') {
        const dl = b.readUInt32BE(i + 8);
        tags[name.toLowerCase()] = b.toString('utf8', i + 24, i + 8 + Math.min(dl, len - 8)).replace(/\0+$/, '');
      }
      i += len;
    }
  };
  try {
    let moov = null;
    for (let pos = 0, n = 0; n < 64; n++) { const b = await box(pos, size); if (!b) break; if (b.type === 'moov') { moov = b; break; } pos += b.len; }
    if (!moov) return tags;
    const end = moov.pos + moov.len;
    const read = async b => { const buf = Buffer.alloc(b.len - b.hdr); await fh.read(buf, 0, buf.length, b.pos + b.hdr); return buf; };
    for (let pos = moov.pos + moov.hdr, n = 0; n < 256; n++) {
      const b = await box(pos, end);
      if (!b) break;
      if (b.type === 'meta' && b.len < (1 << 20)) parseMeta(await read(b));
      if (b.type === 'udta' && b.len < (1 << 20)) {
        const u = await read(b);
        for (let i = 0; i + 8 <= u.length;) {
          const len = u.readUInt32BE(i);
          if (len < 8 || i + len > u.length) break;
          if (u.toString('latin1', i + 4, i + 8) === 'meta') parseMeta(u.subarray(i + 8, i + len));
          i += len;
        }
      }
      pos += b.len;
    }
  } catch (e) { bad = true; } finally { try { await fh.close(); } catch (e) { /* ignore */ } }
  return bad ? null : tags;
}

const thumbDir = () => path.join(app.getPath('userData'), 'thumbs');
let thumbIndex = null, indexTimer = null;
function loadIndex() {
  if (!thumbIndex) { try { thumbIndex = JSON.parse(fs.readFileSync(path.join(thumbDir(), 'index.json'), 'utf8')); } catch (e) { /* none yet */ } }
  if (!thumbIndex || typeof thumbIndex !== 'object') thumbIndex = {};
  return thumbIndex;
}
function saveIndexSoon() {
  clearTimeout(indexTimer);
  indexTimer = setTimeout(saveIndex, 1000);
}
function saveIndex() {
  clearTimeout(indexTimer); indexTimer = null;
  try { fs.mkdirSync(thumbDir(), { recursive: true }); writeWhole(path.join(thumbDir(), 'index.json'), JSON.stringify(thumbIndex), true); } catch (e) { /* made again */ }
}
const thumbKey = (p, st) => require('crypto').createHash('sha1')
  .update(p.toLowerCase() + '|' + st.size + '|' + Math.round(st.mtimeMs)).digest('hex').slice(0, 20);

// What we know about a file without decoding it: Discord's info (read once, then cached).
async function fileFacts(full, name, st) {
  const idx = loadIndex(), key = thumbKey(full, st);
  let e = idx[key];
  // A file that can't be read now (another program has it locked, a drive waking up) isn't remembered as one with
  // nothing in it: it's read again next time.
  let unread = false;
  if (!e || e.metaChecked === undefined) {
    e = e || {};
    const mayHaveMeta = /\.mp4$/i.test(name) && !NV_DATE.test(name);
    const j = mayHaveMeta ? await readDiscordMeta(full, st.size) : null;
    if (j === undefined) unread = true; else e.metaChecked = true;
    if (j) {
      e.meta = {
        app: typeof j.applicationName === 'string' ? j.applicationName : '',
        createdAt: Number(j.createdAt) || 0,
        users: Array.isArray(j.users) ? j.users.map(String) : [],
      };
      if (j.length > 0) e.duration = j.length / 1000;
      // Discord's own thumbnail saves generating one
      const m = typeof j.thumbnail === 'string' && j.thumbnail.match(/^data:image\/jpeg;base64,(.+)$/);
      if (m) {
        try {
          fs.mkdirSync(thumbDir(), { recursive: true });
          fs.writeFileSync(path.join(thumbDir(), key + '.jpg'), Buffer.from(m[1], 'base64'));
          e.thumbReady = true;
        } catch (err) { /* make one later */ }
      }
    }
    if (!unread) { idx[key] = e; saveIndexSoon(); }
  }
  // the file's own tags (recorder and Backstage markers); older index entries get them once
  if (e.tagsV !== 3) { // 2: Encore 0.9.36's tags, 3: with encore_game_exe
    const t = /\.(mp4|m4v|mov)$/i.test(name) ? await readMp4Tags(full, st.size) : null;
    e.tags = {};
    // Encore's (its file contract: one-line values up to 200 characters, unknown tags ignored) and Backstage's own
    for (const k of ['encore_kind', 'encore_game', 'encore_game_exe', 'encore_id', 'backstage', 'backstage_kind', 'backstage_origin', 'backstage_game', 'backstage_date', 'backstage_combined']) if (t && t[k]) e.tags[k] = String(t[k]).slice(0, 200);
    if (t && Object.keys(t).some(k => k.startsWith('encore_'))) e.tags.encore = '1'; // any encore_ tag: Encore made it (a recovered file has only encore_id)
    if (t || !/\.(mp4|m4v|mov)$/i.test(name)) {
      e.tagsV = 3; // only now: another read of the same clip must not find it without its tags
      if (!unread) saveIndexSoon();
    } else unread = true;
  }
  return { key, e, unread };
}

// a clip's date, game, kind and recorder, from (in order) Discord's info, Backstage's and the recorder's
// tags inside the file, what was kept when Backstage renamed it, the folder, the file name
// (asCame: without a game picked by hand)
function clipFacts(name, st, e, folder, source, asCame) {
  const meta = e.meta || null, tags = e.tags || {}, k = kept.all()[nameKey(st, meta, tags)] || null;
  const base = name.replace(/_trim\d*(?=\.\w+$)/i, '');
  const nv = base.match(NV_DATE), dn = name.match(DISCORD_NAME);
  const own = Number(tags.backstage_date) || 0;
  const date = meta && meta.createdAt ? meta.createdAt : own || (k && k.date)
    || (nv ? new Date(+nv[1], +nv[2] - 1, +nv[3], +nv[4], +nv[5], +nv[6]).getTime() : st.mtimeMs);
  const named = tags.backstage_game || tags.encore_game || (k && k.game) || '';
  let game = meta && meta.app ? cleanGame(meta.app)
    : named ? cleanGame(named)
    : folder !== null && folder !== undefined ? gameName(folder)
    : dn ? dn[1].replace(/_/g, ' ').trim() : 'Other';
  const rawGame = game;
  if (game !== 'Other' && isDesktopName(game)) game = 'Desktop';
  const c = classify(name, meta, tags, k, source);
  const origin = tags.backstage_origin && SOURCES.has(tags.backstage_origin) ? tags.backstage_origin : (k && k.origin) || (tags.encore ? 'encore' : clipOrigin(base, meta, source));
  // Encore's program name groups the clip with the same game from other recorders (Discord's list has
  // each game's programs); not for a Backstage export that was given its own game
  const exe = !tags.backstage_game && !(k && k.game) && tags.encore_game_exe ? tags.encore_game_exe : '';
  // (a kept game came from the old file name: it still counts as that, so a cut-short one still finds its full name)
  const ofName = k && k.game ? !tags.backstage_game && !tags.encore_game : !named && (folder === null || folder === undefined) && !!dn;
  const by = !asCame && picked.all()[nameKey(st, meta, tags)]; // Change Game...
  return { date, game, rawGame, exe, fromName: !(meta && meta.app) && ofName, ...c, origin, combined: c.kind === 'combined' ? tags.backstage_combined : null,
    ...(by ? { game: by.name, rawGame: by.name, exe: '', fromName: false, picked: { key: by.key || '' } } : {}) };
}
const SOURCES = new Set(['discord', 'nvidia', 'encore']);

// (roots: every clip folder. One inside another is listed on its own, not again as part of the outer one.)
async function scanFolder(root, kind, out, progress, roots) {
  const walk = async (dir, folder, sub, depth) => {
    let ents;
    try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const d of ents) {
      const full = path.join(dir, d.name);
      if (d.isDirectory()) {
        if (d.name.startsWith('.') || roots.some(r => samePath(r, full))) continue; // (our own hidden folders: named copies)
        if (depth < 4) await walk(full, folder === null ? d.name : folder, folder === null ? '' : (sub ? sub + '/' : '') + d.name, depth + 1);
        continue;
      }
      if (d.isFile() && PART.test(d.name)) { dropLeftover(dir, d.name, ents.map(x => x.name)); continue; } // a file being made (partFile)
      if (!d.isFile() || !LIB_EXT.has(path.extname(d.name).slice(1).toLowerCase())) continue;
      let st;
      try { st = await fs.promises.stat(full); } catch (e) { continue; }
      const { e, unread } = await fileFacts(full, d.name, st);
      progress();
      const meta = e.meta || null, key = nameKey(st, meta, e.tags);
      if (unread) readAgain(full); else followGrowth(full, st, key);
      const f = clipFacts(d.name, st, e, folder, kind);
      out.push({
        path: full, root, url: pathToFileURL(full).href, name: d.name, sub, date: f.date, size: st.size, mtime: Math.round(st.mtimeMs),
        source: kind, kind: f.kind, type: f.type, edited: f.edited, origin: f.origin, combined: f.combined, gameName: f.game, rawGame: f.rawGame, exe: f.exe, fromName: f.fromName, picked: f.picked,
        duration: e.error ? null : (e.duration || null), users: meta ? meta.users : [], edit: editFor(full),
        title: names.all()[key] || null, fav: !!favs.all()[key], id: unread || !st.size ? null : clipId(key, st), birth: st.birthtimeMs,
      });
    }
  };
  await walk(root, null, '', 0);
}

// A clip that couldn't be read just now shows without its name and game: the library looks again, a few times
const unreadTries = new Map();
function readAgain(p) {
  const n = (unreadTries.get(p) || 0) + 1;
  unreadTries.set(p, n);
  if (n <= 6) setTimeout(() => { if (win && !win.isDestroyed()) win.webContents.send('lib-changed'); }, 1000 * 2 ** n).unref();
}
const UNREAD = "The clip can't be read right now. Try again in a moment.";
// A file still being recorded goes by its size and date like any other, and both change until it's done. A name, a
// star or a trim given to it meanwhile goes on with it (the same file, only longer).
const lastSeen = new Map(); // editKey(path) -> { key, size, birth }
function followGrowth(p, st, key) {
  const k = editKey(p), was = lastSeen.get(k);
  lastSeen.set(k, { key, size: st.size, birth: st.birthtimeMs });
  if (!was || was.key === key || !was.key.startsWith('s:') || was.birth !== st.birthtimeMs || st.size <= was.size) return;
  for (const s of [names, kept, favs, picked]) {
    const all = s.all();
    if (!(was.key in all)) continue;
    if (!(key in all)) all[key] = all[was.key];
    delete all[was.key];
    s.save();
  }
  const e = allEdits()[k];
  if (e && e.clip) { e.clip = clipId(key, st); saveEditsSoon(); }
}

// ---------- saved trims follow moved clips ----------
// Trims are saved by the file's path. When a file is moved or renamed outside Backstage its trim goes on with it, but
// only where it's certain that it's the same clip: the same Discord info, encore_id or size and date, and the same size
// in bytes; the old file is gone; and exactly one file could be it. Anything else leaves the trim where it was saved.
const COPY_AGE = 3600 * 1000; // a copy that was there this long beside the original is a copy, not a move in progress
function followMoved(clips) {
  const all = allEdits(), now = Date.now(), at = new Map(), same = new Map();
  let changed = false;
  for (const c of clips) {
    at.set(editKey(c.path), c);
    if (c.id) { if (!same.has(c.id)) same.set(c.id, []); same.get(c.id).push(c); }
  }
  const put = (k, e) => { all[k] = e; changed = true; };
  // the newest first: of two trims left behind for one clip, that's the one it had last
  for (const [k, e] of Object.entries(all).sort((a, b) => (b[1].at || 0) - (a[1].at || 0))) {
    if (all[k] !== e || qtFiles.has(k)) continue; // (one open in the editor follows once it's closed)
    const here = at.get(k);
    if (here && !here.id) continue; // can't be read right now
    if (here && !e.clip) { put(k, { ...e, clip: here.id }); continue; } // saved before 1.53
    if (!e.clip) continue;
    const others = (same.get(e.clip) || []).filter(c => c !== here);
    if (here && here.id === e.clip) {
      const twins = {};
      for (const c of others) { const t = editKey(c.path); twins[t] = (e.twins || {})[t] || now; }
      if (Object.keys(twins).join() !== Object.keys(e.twins || {}).join()) put(k, Object.keys(twins).length ? { ...e, twins } : (({ twins: _t, ...x }) => x)(e));
      continue;
    }
    if (!here && !others.length) continue; // (before asking a drive that may be slow or asleep)
    if (!here && !k.includes('?') && fs.existsSync(k)) continue; // still there, just not in the library
    if (!here && !fs.existsSync(path.parse(k).root)) continue; // on a drive that isn't connected
    const could = others.filter(c => !all[editKey(c.path)] && !(e.clip.startsWith('s:') && e.dur && c.duration && Math.abs(e.dur - c.duration) > 0.25)
      && !qtFiles.has(editKey(c.path)) && !(now - (e.twins || {})[editKey(c.path)] > COPY_AGE) && fs.existsSync(c.path));
    if (could.length === 1) {
      const { twins: _t, ...x } = e;
      put(editKey(could[0].path), x);
      delete all[k];
    } else if (here) {
      // Another file has this path now, or this one was changed by another program. Certainly another clip: its trim
      // waits under a name no file can have, for the clip it belongs to. Else it stays, as it always did.
      const other = key => !key.startsWith('s:'), mine = here.id.slice(0, here.id.lastIndexOf('|')), its = e.clip.slice(0, e.clip.lastIndexOf('|'));
      const known = e.dur && here.duration, longer = known && Math.abs(e.dur - here.duration) > 0.25;
      if (mine !== its && ((other(mine) && other(its)) || (longer && here.birth > e.at))) { put(`${k}?${now}`, e); delete all[k]; }
      else if (known && !longer) put(k, { ...e, clip: here.id });
    }
  }
  if (changed) { saveEditsSoon(); for (const c of clips) c.edit = editFor(c.path); }
}

// Clips in drafts are found again the same way: the file is gone from where it was, and exactly one is that clip.
const movedClips = new Map(); // editKey(where it was) -> where it is
function followCombined(clips) {
  const items = Object.values(combined.all()).flatMap(r => r.items), moves = new Map();
  if (!items.length) return;
  const at = new Map(clips.map(c => [editKey(c.path), c])), same = new Map();
  for (const c of clips) if (c.id) same.set(c.id, same.has(c.id) ? null : c); // (null: more than one)
  for (const x of items) {
    const here = at.get(editKey(x.path));
    if (here) { if (!x.clip && here.id) { x.clip = here.id; combined.save(); } continue; }
    const to = x.clip && same.get(x.clip);
    if (!to || fs.existsSync(x.path) || !fs.existsSync(path.parse(x.path).root)) continue;
    moves.set(x.path, to.path);
    movedClips.set(editKey(x.path), to.path);
    x.path = to.path;
    combined.save();
  }
  // (the editor may have that draft open; a clip whose file it's reading follows once it's closed)
  for (const [from, to] of moves) if (!qtFiles.has(editKey(from))) tellMoved(from, to);
}

let scanning = null;
async function scanLibrary() {
  const folders = await libFolders();
  const clipsOut = [];
  let n = 0;
  const progress = () => { if (++n % 100 === 0 && win && !win.isDestroyed()) win.webContents.send('lib-progress', n); };
  await readAsides().catch(e => log('originals set aside:', e.message)); // (one it was stopped in the middle of goes back first)
  const roots = folders.filter(f => !f.missing).map(f => f.path);
  for (const f of folders) if (!f.missing) await scanFolder(f.path, f.kind, clipsOut, progress, roots);
  followMoved(clipsOut);
  followCombined(clipsOut);
  const listed = new Set(clipsOut.map(c => editKey(c.path)));
  for (const k of lastSeen.keys()) if (!listed.has(k)) lastSeen.delete(k); // (files that are gone)
  for (const c of clipsOut) { delete c.id; delete c.birth; }
  // Discord cuts long game names short in file names ("Warhammer_40000_Da"); older clips have
  // nothing else, so match them to the full name newer clips carry
  const flat = x => x.toLowerCase().replace(/[^a-z0-9]+/g, '');
  // (the full names are compared before browser tabs etc. became "Desktop", so a cut-short tab title
  // finds its tab and goes to Desktop with it)
  const full = [...new Set(clipsOut.filter(c => !c.fromName && c.source !== 'nvidia').map(c => c.rawGame || c.gameName))];
  for (const c of clipsOut) {
    if (!c.fromName) continue;
    // (cut at 20 characters, so a short name is whole: "Portal" isn't "Portal 2")
    const f = flat(c.gameName);
    const hit = f.length >= 4 && (full.find(n => flat(n) === f) || (c.gameName.length >= 14 && full.find(n => flat(n).startsWith(f))));
    if (hit) c.gameName = isDesktopName(hit) ? 'Desktop' : hit;
    else if (looksLikeTab(c.gameName)) c.gameName = 'Desktop';
  }
  for (const c of clipsOut) delete c.rawGame;
  // the same game from different folders ("Peak" and "peak.exe", NVIDIA and Discord, "Overwatch"
  // and "Overwatch 2") becomes one entry: by Discord's list of games when the name is in it, else
  // by its letters and numbers. Named after whichever spelling has the most clips.
  const idx = await Promise.race([loadGameIndex().catch(() => null), new Promise(r => setTimeout(() => r(null), 4000))]);
  // An Encore clip's program (encore_game_exe) is checked first: it stays the same when the name
  // doesn't match ("Call of Duty" vs "Call of Duty®: Black Ops 6").
  const appOf = new Map();
  const keyOf = (name, exe) => {
    const plain = name.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim() || 'other'; // (letters of any alphabet)
    if (!idx || /^(desktop|other)$/i.test(name)) return plain;
    const byExe = exe && idx.exes.get(exeKey(exe));
    if (byExe) { groupApps.set(name, byExe); return 'app:' + byExe.id; }
    if (!appOf.has(name)) { let hit = null; for (const k of nameVariants(name)) { hit = idx.get(k); if (hit) break; } appOf.set(name, hit ? 'app:' + hit.id : plain); }
    return appOf.get(name);
  };
  const games = new Map();
  for (const c of clipsOut) {
    const key = c.picked && c.picked.key && idx && idx.size ? c.picked.key : keyOf(c.gameName, c.exe);
    if (c.picked) c.picked = true;
    delete c.exe;
    let g = games.get(key);
    if (!g) { g = { key, names: new Map(), count: 0, size: 0, latest: 0, latestPath: null }; games.set(key, g); }
    g.names.set(c.gameName, (g.names.get(c.gameName) || 0) + 1);
    g.count++; g.size += c.size;
    if (c.date > g.latest) { g.latest = c.date; g.latestPath = c.path; }
    c.game = key;
  }
  const list = [...games.values()].map(g => ({
    key: g.key, count: g.count, size: g.size, latest: g.latest, latestPath: g.latestPath,
    name: [...g.names.entries()].sort((a, b) => b[1] - a[1] || (/[A-Z]/.test(b[0][0]) - /[A-Z]/.test(a[0][0])))[0][0],
  })).sort((a, b) => b.latest - a.latest);
  const names = new Map(list.map(g => [g.key, g.name]));
  for (const c of clipsOut) c.gameName = names.get(c.game);
  watchFolders(folders.filter(f => !f.missing).map(f => f.path));
  // whoever saved most of the Discord clips here is the person using this PC
  const savers = new Map();
  for (const c of clipsOut) if (c.users && c.users[0]) savers.set(c.users[0], (savers.get(c.users[0]) || 0) + 1);
  const top = [...savers.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] >= 3) {
    const s = readSettings();
    if (s.discordId !== top[0]) { s.discordId = top[0]; writeSettings(s); }
  }
  return { folders, detected: await detectedFolders(), custom: Array.isArray(readSettings().folders), games: list, clips: clipsOut };
}

// thumbnails: one frame from about a third of the way in, cached by path + size + date
const thumbQueue = [], thumbJobs = new Map();
let thumbBusy = 0;
function libThumb(p) {
  if (thumbJobs.has(p)) return thumbJobs.get(p);
  const pr = new Promise(resolve => { thumbQueue.push({ p, resolve }); pumpThumbs(); });
  thumbJobs.set(p, pr);
  pr.then(() => thumbJobs.delete(p));
  return pr;
}
function pumpThumbs() {
  while (thumbBusy < 3 && thumbQueue.length) {
    const job = thumbQueue.pop(); // newest request first: that's what's on screen
    thumbBusy++;
    makeThumb(job.p).catch(() => ({ error: true })).then(r => { thumbBusy--; job.resolve(r); pumpThumbs(); });
  }
}
async function makeThumb(p) {
  const st = fs.statSync(p);
  const { key, e } = await fileFacts(p, path.basename(p), st);
  const file = path.join(thumbDir(), key + '.jpg');
  const url = () => pathToFileURL(file).href + '?' + key;
  if (e.error && e.errV === 2 && Date.now() - (e.errAt || 0) < 24 * 3600 * 1000) return { error: true }; // tried again the next day
  const failed = () => { if (Date.now() - st.mtimeMs > 120000) { e.error = true; e.errV = 2; e.errAt = Date.now(); saveIndexSoon(); } };
  if ((e.thumbReady || e.thumbMade) && e.duration && fs.existsSync(file)) return { duration: e.duration, url: url() };
  const info = await ffInfo(p);
  if (!info.video) { failed(); return { error: true }; }
  delete e.error;
  const codec = (info.video.match(/^(\w+)/) || [])[1];
  e.duration = e.duration || info.duration || 0;
  if (!(e.thumbReady && fs.existsSync(file))) {
    fs.mkdirSync(thumbDir(), { recursive: true });
    const d = e.duration, t = d > 1 ? Math.min(d * 0.3, d - 0.5) : 0;
    // true, false when ffmpeg failed, null when it couldn't start
    const run = out => new Promise(resolve => {
      const c = helper(spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...av1In(codec), '-ss', t.toFixed(2), '-i', p,
        '-frames:v', '1', '-vf', 'scale=480:-2', ...out], { windowsHide: true }));
      const stuck = setTimeout(() => { try { c.kill(); } catch (err) { /* ignore */ } }, FF_WAIT);
      c.on('error', () => { clearTimeout(stuck); resolve(null); });
      c.on('close', code => { clearTimeout(stuck); resolve(code === 0); });
    });
    const made = await run(['-q:v', '5', file]);
    let size = 0;
    try { size = fs.statSync(file).size; } catch (err) { /* not made */ }
    if (!made || !size) {
      fs.rmSync(file, { force: true });
      // A file that's still being written fails now but will work later, so that isn't remembered. Neither is a
      // picture the clip did have but that couldn't be saved (a full drive).
      if (made || (made === false && await run(['-f', 'null', '-']) === false)) failed();
      return { error: true, duration: e.duration };
    }
    e.thumbMade = true;
  }
  saveIndexSoon();
  return { duration: e.duration, url: url() };
}

// ---------- game icons ----------
// Discord publishes the list of games it can detect, each with an icon. NVIDIA names its folders
// after the game, so most folders match a name (or alias) in that list. The list is refreshed
// weekly; icons are downloaded once and kept.
const iconDir = () => path.join(app.getPath('userData'), 'icons');
let gameIndex = null, gameIndexLoading = null;
const flatName = x => String(x).toLowerCase().replace(/[^a-z0-9]+/g, '');
// a program's file name as Discord's list and Encore write it ("VALORANT-Win64-Shipping.exe", "_retail_/wow.exe")
const exeKey = x => String(x).toLowerCase().replace(/\\/g, '/').split('/').pop().replace(/^>/, '').trim();
const groupApps = new Map(); // a game's name -> the Discord game its clips were matched to by program
let gamesAt = 0, gamesTimer = null;
function buildIndex(list) {
  const idx = new Map(), exes = new Map();
  // before 1.51.0 the file was a plain list without programs: [id, icon, ...names]
  const rows = Array.isArray(list) ? list.map(([id, icon, ...names]) => [id, icon, '', ...names]) : (list && list.games) || [];
  for (const [id, icon, ex, ...names] of rows) {
    for (const n of names) { const k = flatName(n); if (k && !idx.has(k)) idx.set(k, { id, icon }); }
    for (const x of String(ex || '').split('|')) if (x) exes.set(x, { id, icon });
  }
  idx.exes = exes;
  return idx;
}
// Discord's list, downloaded and saved; null when it can't be reached
async function fetchGames(file) {
  const t0 = gamesAt = Date.now();
  try {
    const res = await net.fetch('https://discord.com/api/v9/applications/detectable', { signal: AbortSignal.timeout(120000) });
    if (!res.ok) return null;
    const all = await res.json();
    // keep only what's needed: about 1 MB instead of 13. Each game: id, icon, its Windows
    // programs (launchers left out) joined with |, then its names
    // (only names a single game in the whole list uses: "wow.exe" is World of Warcraft and its Classic)
    const exes = a => [...new Set((a && a.executables || []).filter(x => x && x.os === 'win32' && !x.is_launcher && x.name).map(x => exeKey(x.name)).filter(Boolean))];
    const uses = new Map();
    for (const a of all) for (const x of exes(a)) uses.set(x, (uses.get(x) || 0) + 1);
    const list = { v: 2, games: all.filter(a => a && a.icon_hash && a.name).map(a => [a.id, a.icon_hash, exes(a).filter(x => uses.get(x) === 1).join('|'), a.name, ...(a.aliases || [])]) };
    if (!list.games.length) return null;
    try { writeWhole(file, JSON.stringify(list), true); } catch (e) { /* downloaded again next time */ }
    // the library stops waiting for it after 4 seconds: then it's grouped again now
    if (Date.now() - t0 > 3500) setTimeout(libChanged, 100);
    return list;
  } catch (e) { return null; } // offline
}
async function loadGameIndex() {
  if (gameIndex) return gameIndex;
  if (gameIndexLoading) return gameIndexLoading;
  if (Date.now() - gamesAt < 60000) return buildIndex([]); // couldn't be reached just now
  gameIndexLoading = (async () => {
    const file = path.join(app.getPath('userData'), 'games.json');
    let list = null, fresh = false;
    try {
      list = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!list || !(Array.isArray(list) || Array.isArray(list.games))) list = null;
      // (the old format has no programs: downloaded again, kept if offline)
      fresh = !!list && !Array.isArray(list) && Date.now() - fs.statSync(file).mtimeMs < 7 * 24 * 3600 * 1000;
    } catch (e) { /* not downloaded yet */ }
    // last week's list will do to start with, so opening the app never waits for the new one
    if (list && !fresh && !Array.isArray(list)) fetchGames(file).then(l => { if (l) { gameIndex = buildIndex(l); libChanged(); } });
    else if (!fresh) list = await fetchGames(file) || list;
    if (list) return gameIndex = buildIndex(list);
    // no list at all: tried again every 2 minutes, for a PC that was offline when the app started
    clearTimeout(gamesTimer);
    gamesTimer = setTimeout(() => loadGameIndex().then(() => { if (gameIndex) libChanged(); }), 2 * 60 * 1000);
    return buildIndex([]);
  })().finally(() => { gameIndexLoading = null; });
  return gameIndexLoading;
}
// ways the same game gets written: "Modern Warfare 2 (2022)" / "Modern Warfare II", "Overwatch 2" / "Overwatch"
function nameVariants(name) {
  const roman = { ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7' };
  const out = new Set();
  const add = n => { const k = flatName(n); if (k.length >= 3) out.add(k); };
  const base = name.replace(/\.exe$/i, '').replace(/\s{2,}/g, ': ');
  const noParen = base.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  for (const n of [base, noParen, base.replace(/:/g, ''), noParen.replace(/:/g, '')]) {
    add(n);
    add(n.replace(/\b(ii|iii|iv|vi|vii)\b/gi, m => roman[m.toLowerCase()]));
    add(n.replace(/\b([2-7])\b/g, d => Object.keys(roman).find(k => roman[k] === d)));
    add(n.replace(/\s+\d+$/, ''));
  }
  return [...out];
}
const iconJobs = new Map();
async function gameIcon(name) {
  if (!name || /^(desktop|other)$/i.test(name)) return null;
  const idx = await loadGameIndex();
  let hit = groupApps.get(name) || null;
  if (!hit) for (const k of nameVariants(name)) { hit = idx.get(k); if (hit) break; }
  if (!hit) return null;
  const file = path.join(iconDir(), `${hit.id}-${hit.icon}.png`);
  if (fs.existsSync(file)) return pathToFileURL(file).href;
  if (!iconJobs.has(file)) {
    iconJobs.set(file, (async () => {
      try {
        const res = await net.fetch(`https://cdn.discordapp.com/app-icons/${hit.id}/${hit.icon}.png?size=128`);
        if (!res.ok) return null;
        fs.mkdirSync(iconDir(), { recursive: true });
        writeWhole(file, Buffer.from(await res.arrayBuffer()), true);
        return pathToFileURL(file).href;
      } catch (e) { return null; } finally { setTimeout(() => iconJobs.delete(file), 60000); }
    })());
  }
  return iconJobs.get(file);
}

// new clips show up without a refresh
const watchers = new Map(); // folder -> fs.FSWatcher
let clipRoots = []; // the clip folders (some, like a few network drives, can't be watched)
let libTimer = null, growTimer = null, growSince = 0;
const growing = new Map(); // a file being written -> its size when it last changed
function libChanged() {
  clearTimeout(libTimer); clearTimeout(growTimer);
  libTimer = growTimer = null;
  growing.clear();
  if (win && !win.isDestroyed()) win.webContents.send('lib-changed');
}
const refreshSoon = () => { if (!libTimer) libTimer = setTimeout(libChanged, 2000); }; // at most one refresh every 2 s
// Something in a clip folder changed. New, renamed and deleted files show up after 2 s. A file that keeps being
// written (a recording) is looked at once it has been still for 2 s, and every 30 s until then: reading the whole
// library every 2 s for as long as someone records took processor time from their game.
function folderChanged(type, name, root) {
  const base = name ? path.basename(String(name)) : '';
  if (PART.test(base) || String(name || '').split(/[\\/]/).includes('.clip-links')) return; // our own unfinished files and links
  if (type !== 'change' || !base) { refreshSoon(); return; }
  const ext = path.extname(base).slice(1).toLowerCase();
  if (ext && !LIB_EXT.has(ext)) return; // a recorder's log or temporary file
  if (!growTimer) growSince = Date.now();
  if (root) { const f = path.join(root, String(name)); growing.set(f, sizeOf(f)); }
  clearTimeout(growTimer);
  growTimer = setTimeout(grown, Math.max(0, Math.min(2000, growSince + 30000 - Date.now())));
}
const sizeOf = f => { try { return fs.statSync(f).size; } catch (e) { return -1; } };
// Windows tells of a file's new size only now and then (often just after something else looked at it, like the
// library's own read), so 2 s without a word doesn't mean it's done: it's done once its size has stopped changing.
function grown() {
  growTimer = null;
  let still = false;
  for (const [f, was] of growing) { const now = sizeOf(f); if (now !== was) still = true; growing.set(f, now); }
  if (still && Date.now() - growSince < 30000) { growTimer = setTimeout(grown, Math.max(0, Math.min(2000, growSince + 30000 - Date.now()))); return; }
  libChanged();
}
const watchFails = new Map(); // folder -> how often watching it broke off
function watchFolders(list) {
  clipRoots = list;
  for (const [p, w] of watchers) if (!list.some(x => samePath(x, p))) { try { w.close(); } catch (e) { /* ignore */ } watchers.delete(p); }
  for (const p of watchFails.keys()) if (!list.some(x => samePath(x, p))) watchFails.delete(p); // gone: watched again when it's back
  for (const p of list) {
    if ([...watchers.keys()].some(x => samePath(x, p)) || (watchFails.get(p) || 0) >= 3) continue;
    try {
      const w = fs.watch(p, { recursive: true }, (type, name) => folderChanged(type, name, p));
      // the drive was unplugged, or the connection dropped: this watcher is dead, the next refresh makes a new one
      w.on('error', () => {
        if (watchers.get(p) !== w) return;
        try { w.close(); } catch (e) { /* ignore */ }
        watchers.delete(p);
        watchFails.set(p, (watchFails.get(p) || 0) + 1);
        refreshSoon();
      });
      watchers.set(p, w);
    } catch (e) { /* not watchable */ }
  }
}
// A clip folder that went away or came back since the last scan (a USB or network drive) is noticed within 10 s,
// and a recorder set up meanwhile when the window is used again.
let known = [], knownFound = '', looking = false;
function scanned(r) {
  known = [...new Set([...r.folders.map(f => f.path), ...(nvidiaRoot ? [nvidiaRoot] : [])])].map(p => ({ path: p, there: isDir(p) }));
  knownFound = r.detected.join('|');
  return r;
}
async function lookForDrives() {
  if (looking) return; // (a dead network drive can take a while to answer)
  looking = true;
  try {
    for (const f of known) {
      const there = await fs.promises.stat(f.path).then(s => s.isDirectory(), () => false);
      if (there !== f.there) { libChanged(); return; }
    }
  } finally { looking = false; }
}
let foundAt = Date.now();
async function lookForRecorders() {
  if (Date.now() - foundAt < LOOK_AGAIN || scanning) return;
  foundAt = Date.now();
  if ((await detectedFolders()).join('|') !== knownFound) libChanged();
}
function inLibrary(p) {
  if (typeof p !== 'string') return false;
  return clipRoots.some(root => inside(root, p));
}
async function setFolders(list) {
  const s = readSettings();
  s.folders = list;
  writeSettings(s);
}

// ---------- IPC ----------

// Windows' and ffmpeg's own wording for the everyday file problems, in plain words (the log keeps the original)
const PLAIN = [[/(?:ENOSPC\b|(?:(?:Export|Replacing|Making the clip) failed: )?.*No space left on device).*/s, 'The drive is full.'],
  [/\b(?:EBUSY|EPERM|EACCES)\b.*/s, 'The file or its folder is in use by another program, or protected.'],
  [/\bENOENT\b.*/s, "The file or folder isn't there any more."]];
function plainError(m) {
  const hit = PLAIN.find(([re]) => re.test(m));
  if (!hit) return m;
  log('error:', m);
  return m.replace(hit[0], hit[1]);
}
const wrap = fn => async (...a) => {
  try { return { ok: true, ...(await fn(...a)) }; }
  catch (e) { return { ok: false, error: plainError(niceError(e)) }; }
};
// a clip the app may read and export: in the clip folders, or opened by the user
const allowed = p => typeof p === 'string' && (inLibrary(p) || opened.has(editKey(p)) || fxAllowed.has(editKey(p)));

// ---------- byte access for the player and the audio engine ----------
// The overlay decodes the clip itself (renderer/gpuplayer.mjs, engine.mjs) and asks for byte
// ranges. Only clips open in the overlay can be read.
const fds = new Map(); // path -> file descriptor
const readable = p => qtFiles.has(editKey(p)) || fxAllowed.has(editKey(p)); // open clips and the sounds added to them
function fdFor(p) {
  if (!readable(p)) throw new Error('Not an open file.');
  let fd = fds.get(p);
  if (fd === undefined) { fd = fs.openSync(p, 'r'); fds.set(p, fd); }
  return fd;
}
function closeFd(p) {
  for (const [k, fd] of fds) if (samePath(k, p)) { try { fs.closeSync(fd); } catch (e) { /* ignore */ } fds.delete(k); }
}
function closeUnusedFds() {
  for (const [p, fd] of fds) if (!readable(p)) { try { fs.closeSync(fd); } catch (e) { /* ignore */ } fds.delete(p); }
}
ipcMain.handle('file-size', (_e, p) => fs.fstatSync(fdFor(p)).size);
ipcMain.handle('read-range', (_e, p, start, end) => {
  const fd = fdFor(p);
  const len = Math.max(0, Math.min(end - start, 64 * 1024 * 1024));
  const b = Buffer.allocUnsafe(len);
  const n = fs.readSync(fd, b, 0, len, start);
  return new Uint8Array(b.buffer, b.byteOffset, n);
});

// ---------- clips still being saved ----------
// A recorder keeps its file open until it's done (ffmpeg too, through its faststart pass). On Windows,
// opening with no sharing (libuv's UV_FS_O_EXLOCK; Node doesn't name it there) fails while anyone else
// has the file open. Open and close at once: holding it would make the recorder's own reopen fail.
const EXLOCK = 0x10000000;
function openElsewhere(p) {
  if (process.platform !== 'win32') return false;
  try { fs.closeSync(fs.openSync(p, fs.constants.O_RDONLY | EXLOCK)); return false; } catch (e) { return e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES'; }
}
const RECENT = 2 * 60 * 1000; // a file this new that can't be read yet is taken to be still saving
ipcMain.handle('qt-open', wrap(async (_e, p) => {
  if (!allowed(p) || !fs.existsSync(p)) throw new Error("That clip isn't there anymore.");
  const st = fs.statSync(p), recent = Date.now() - st.mtimeMs < RECENT;
  // Only a file changed in the last 2 minutes can be still saving: an older one may just be open in
  // a player. Encore claims the name with an empty file first; other recorders write straight into it.
  // A clip the editor already has open is ours, not a recorder's.
  if (recent && (st.size === 0 || (!qtFiles.has(editKey(p)) && openElsewhere(p)))) return { saving: true };
  // the silence proof reads only the file's index and its audio frames: it runs alongside the probe
  const quick = /\.(mp4|m4v|mov)$/i.test(p) ? quickSilent(p).catch(() => null) : null;
  let info;
  try { info = await probeVideo(p); } catch (err) { if (recent) return { saving: true }; throw err; }
  qtFiles.add(editKey(p));
  await fileFacts(p, path.basename(p), st);
  openClips.set(editKey(p), clipOf(p));
  const groups = audioGroups(info);
  // silent tracks come with the clip (proven in a few tens of milliseconds, or remembered), so its rows
  // are built folded from the start; tracks the proof can't settle are decoded afterwards (unsure)
  let silent = null, unsure = null;
  const h = info.encore && quick ? await quick : null;
  if (h) {
    const idx = groups.flatMap(g => g.idx);
    silent = idx.filter(i => h.tracks[i] === true);
    unsure = idx.filter(i => !(String(i) in h.tracks));
  }
  return { info: { ...info, path: p, groups }, edit: editFor(p), title: await titleOf(p), silent, unsure };
}));

// ---------- silent tracks ----------
// A track is silent only if every decoded sample is exactly 0: no threshold, so a single sample of sound
// keeps it. Decoded as 32-bit float, so even the quietest sound can't round to 0. ffmpeg must decode
// the whole track without an error, or the track counts as having sound. Remembered per file (size + date).
const silence = jsonStore('silence.json', true); // (worked out again if it's ever lost)
const ZEROS = Buffer.alloc(1 << 16);
function allZero(b) {
  for (let o = 0; o < b.length; o += ZEROS.length) {
    const n = Math.min(ZEROS.length, b.length - o);
    if (b.compare(ZEROS, 0, n, o, o + n) !== 0) return false;
  }
  return true;
}
function trackSilent(file, index, low) {
  return new Promise(resolve => {
    let sound = false, bytes = 0, settled = false;
    const finish = v => { if (!settled) { settled = true; resolve(v); } };
    const c = helper(spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-xerror', '-i', file, '-map', `0:a:${index}`, '-vn',
      '-c:a', 'pcm_f32le', '-f', 'f32le', '-'], { windowsHide: true }));
    if (low) { try { os.setPriority(c.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (e) { /* ignore */ } }
    c.stdout.on('data', b => {
      if (sound) return;
      bytes += b.length;
      if (!allZero(b)) { sound = true; finish(false); try { c.kill(); } catch (e) { /* ignore */ } }
    });
    c.stderr.on('data', () => {});
    c.on('error', () => finish(false));
    c.on('close', code => finish(!sound && code === 0 && bytes > 0));
  });
}
// The file's entry in silence.json (a new one when the file changed), shared by every check of it.
function silenceEntry(p) {
  const st = fs.statSync(p), stamp = `${st.size}:${Math.round(st.mtimeMs)}`, k = editKey(p), all = silence.all();
  if (!all[k] || all[k].stamp !== stamp) all[k] = { stamp, tracks: {} };
  return all[k];
}
// First the proof from the AAC frames (silence.js: a track whose every frame carries no sound data is
// exactly silent; about 30 ms for a 2-minute clip). It only ever marks tracks silent; the rest stay
// unknown until decoded.
const fastJobs = new Map();
async function quickSilent(p) {
  const h = silenceEntry(p), k = editKey(p);
  if (h.fast) return h;
  if (!fastJobs.has(k)) {
    fastJobs.set(k, provenSilent(p).then(r => {
      if (r) r.forEach((v, i) => { if (v === true) h.tracks[i] = true; });
      h.fast = true;
      silence.save();
    }).finally(() => fastJobs.delete(k)));
  }
  await fastJobs.get(k);
  return h;
}
// which of these tracks are silent: the proof, then a full decode of what it couldn't settle (a check
// already running is shared)
const silenceJobs = new Map();
async function silentTracks(p, tracks, low) {
  const k = editKey(p);
  const idx = [...new Set((Array.isArray(tracks) ? tracks : []).filter(i => Number.isInteger(i) && i >= 0))];
  for (;;) {
    const h = await quickSilent(p);
    const todo = idx.filter(i => !(String(i) in h.tracks));
    if (!todo.length) return idx.filter(i => h.tracks[i] === true);
    if (silenceJobs.has(k)) { await silenceJobs.get(k).catch(() => {}); continue; }
    const job = (async () => {
      // all tracks at once; in the background at low priority
      const r = await Promise.all(todo.map(i => trackSilent(p, i, low)));
      todo.forEach((i, n) => { h.tracks[i] = r[n]; });
      silence.save();
    })();
    silenceJobs.set(k, job);
    try { await job; } finally { silenceJobs.delete(k); }
  }
}
ipcMain.handle('qt-silent', wrap(async (_e, p, tracks) => {
  if (!readable(p)) throw new Error('Not open.');
  return { silent: await silentTracks(p, tracks) };
}));
// Encore clips on screen get their silent tracks worked out in the background (Home asks for the cards
// showing once scrolling stops), so a clip opens with them already folded. A clip still being saved is
// skipped; it's asked for again once it's done and on screen.
const silenceQueue = [];
let silenceBusy = false;
ipcMain.handle('silence-prefetch', (_e, paths) => {
  const all = silence.all();
  const todo = (Array.isArray(paths) ? paths : []).filter(p => typeof p === 'string' && allowed(p)).filter(p => {
    try { const st = fs.statSync(p), h = all[editKey(p)]; return st.size > 0 && !(h && h.full && h.stamp === `${st.size}:${Math.round(st.mtimeMs)}`); } catch (e) { return false; }
  });
  silenceQueue.length = 0; // only what's on screen now
  silenceQueue.push(...todo);
  runSilenceQueue();
  return todo.length;
});
// the card under the mouse (or the clip next to the open one) goes first: it's the likeliest click
ipcMain.handle('silence-first', (_e, p) => {
  if (typeof p !== 'string' || !allowed(p)) return false;
  const i = silenceQueue.findIndex(x => samePath(x, p));
  if (i >= 0) silenceQueue.splice(i, 1);
  silenceQueue.unshift(p);
  runSilenceQueue();
  return true;
});
async function runSilenceQueue() {
  if (silenceBusy) return;
  silenceBusy = true;
  try {
    while (silenceQueue.length) {
      const p = silenceQueue.shift();
      try {
        const st = fs.statSync(p), h = silence.all()[editKey(p)];
        if (!st.size || (h && h.full && h.stamp === `${st.size}:${Math.round(st.mtimeMs)}`)) continue;
        if (Date.now() - st.mtimeMs < RECENT && openElsewhere(p)) continue;
        const info = await probeVideo(p);
        if (!info.encore) continue;
        await silentTracks(p, audioGroups(info).flatMap(g => g.idx), true);
        const done = silence.all()[editKey(p)];
        if (done) { done.full = true; silence.save(); } // every row's tracks are known
      } catch (e) { /* not readable yet */ }
      await new Promise(r => setTimeout(r, 30));
    }
  } finally { silenceBusy = false; }
}
ipcMain.handle('qt-close', (_e, p) => {
  qtFiles.delete(editKey(p)); closeUnusedFds(); renamePending(p);
  // it was moved while it was open: its trim follows it now
  if (!fs.existsSync(p)) {
    const to = movedClips.get(editKey(p));
    if (to) tellMoved(p, to);
    if (editFor(p) && win && !win.isDestroyed()) win.webContents.send('lib-changed');
  }
});
ipcMain.handle('qt-wave', wrap(async (_e, p, dur, buckets, tracks) => {
  if (!qtFiles.has(editKey(p))) throw new Error('Not open.');
  return { peaks: await waveform(p, dur, Math.max(50, Math.min(4000, buckets | 0)), tracks) };
}));
ipcMain.handle('qt-edit', wrap(async (_e, p, e) => { if (!allowed(p)) throw new Error('Not a library clip.'); setEdit(p, e); return {}; }));
// ---------- combined videos (drafts.js keeps them) ----------
const combinedId = id => typeof id === 'string' && /^c\d[a-z0-9]{6,30}$/.test(id);
const inDraft = p => Object.values(combined.all()).some(r => !r.done && r.items.some(x => samePath(x.path, p)));
function saveCombined(r) {
  if (!r || !combinedId(r.id) || !Array.isArray(r.items) || r.items.length < 2) throw new Error("That can't be saved.");
  // (the page can still have a clip's old path for a moment)
  for (const x of r.items) { const to = x && typeof x.path === 'string' && movedClips.get(editKey(x.path)); if (to && !fs.existsSync(x.path)) x.path = to; }
  const all = combined.all(), had = all[r.id], was = new Map((had ? had.items : []).map(x => [editKey(x.path), x.clip]));
  all[r.id] = {
    id: r.id, name: cleanTitle(r.name) || null, made: had ? had.made : Date.now(), changed: Number(r.changed) || Date.now(), done: !!r.done,
    level: r.level === 'edit' ? 'edit' : 'trim', at: r.at | 0, t: Number(r.t) || 0,
    items: r.items.filter(x => x && typeof x.path === 'string').slice(0, 100) // (50 at most, and those that are missing)
      .map(x => ({ path: x.path, clip: x.clip || clipOf(x.path) || was.get(editKey(x.path)) || null, edit: x.edit || null, dur: Number(x.dur) || 0 })),
  };
  combined.save();
}
// all of them, and the clips in them that aren't in a clip folder (opened from somewhere else)
ipcMain.handle('combined', wrap(async () => {
  const list = Object.values(combined.all()), outside = [];
  for (const p of new Set(list.flatMap(r => r.items.map(x => x.path)))) if (!inLibrary(p) && fs.existsSync(p)) { try { outside.push(await clipFor(p)); } catch (e) { /* it shows as missing */ } }
  return { list, outside };
}));
ipcMain.handle('combined-save', wrap(async (_e, r) => { saveCombined(r); return {}; }));
ipcMain.on('combined-now', (ev, r) => { try { saveCombined(r); } catch (e) { /* nothing to keep */ } ev.returnValue = true; });
ipcMain.handle('combined-delete', wrap(async (_e, id) => { if (combinedId(id)) { delete combined.all()[id]; combined.save(); } return {}; }));
ipcMain.on('qt-edit-now', (ev, p, e) => { if (allowed(p)) setEdit(p, e); ev.returnValue = true; });
const whileBusy = async fn => {
  state.busy++;
  let r = null;
  try { return r = await fn(); } finally {
    state.busy--;
    if (left && !state.busy) { // the page that started it is gone: the one there now says how it went
      left = false;
      renamesLeft();
      const out = r && r.out && state.outputs.has(r.out) ? r.out : null;
      leftDone = { ok: !!r, cancelled: !!(r && r.cancelled), out, copied: !!out && inside(copyDir(), out), shortened: r && r.done ? r.done.length : undefined };
      if (pageReady && win && !win.isDestroyed()) { win.webContents.send('left-done', leftDone); leftDone = null; }
    }
  }
};
const toFile = o => o.dest === 'save' || o.dest === 'saveas';
const strings = list => (Array.isArray(list) ? list : []).filter(p => typeof p === 'string');
ipcMain.handle('qt-export', wrap((_e, o = {}) => (toFile(o) ? inBackground(o, strings([o.path]), job => qtExport(o, job)) : whileBusy(() => qtExport(o)))));
ipcMain.handle('exports', () => goingList());
// ids: which ones, or all of them
ipcMain.handle('exports-stop', wrap(async (_e, ids) => { for (const j of [...going.values()]) if (!ids || ids.includes(j.id)) stopJob(j); return {}; }));
// Copy Audio on a card. It's its own job: an export in the editor can be running, and neither may stop the other
let audioJob = null;
ipcMain.handle('copy-audio', wrap((_e, p) => whileBusy(() => qtExport({ path: p, as: 'audio', dest: 'clipboard' }, audioJob = { child: null, kids: new Set(), cancelled: false }))));
ipcMain.handle('audio-cancel', wrap(async () => { if (audioJob) stopJob(audioJob); return {}; }));
ipcMain.handle('qt-join', wrap((_e, o = {}) => (toFile(o) ? inBackground(o, strings(o.paths), job => qtJoin(o, job)) : whileBusy(() => qtJoin(o)))));
ipcMain.handle('qt-replace', wrap((_e, o) => whileBusy(() => qtReplace(o || {}))));
// ---------- Free Up Space (see setAside) ----------
ipcMain.handle('space-originals', wrap(async () => {
  await readAsides();
  return { list: [...asides.values()].filter(r => r.done).sort((a, b) => b.at - a.at).map(r => ({ id: r.id, name: r.title || path.basename(r.file, path.extname(r.file)), size: r.size, at: r.at })) };
}));
// The original takes its place again, with its trim; the shorter clip goes to the Recycle Bin.
ipcMain.handle('space-putback', wrap(async (_e, id) => {
  const r = asides.get(id);
  if (!r || !fs.existsSync(heldFile(r))) throw new Error("That original isn't there anymore.");
  if (qtFiles.has(editKey(r.now))) throw new Error('That clip is open. Close it first.');
  if (inUse(r.now)) throw new Error(STILL_EXPORTING);
  if (sizeAt(r.now) === r.newSize && inDraft(r.now)) throw new Error('A draft uses the shorter clip. Export or delete that draft first.'); // (its trims are about the short one)
  const all = names.all(), fa = favs.all(), pa = picked.all(), nk = r.newKey;
  // the shorter clip as it was made (not one that was cut again since: that stays beside it)
  if (sizeAt(r.now) === r.newSize) {
    closeFd(r.now); dropPrepared(r.now);
    await shell.trashItem(r.now);
    if (fs.existsSync(r.now)) throw new Error("The shorter clip couldn't be moved to the Recycle Bin.");
    setEdit(r.now, null);
  }
  fs.mkdirSync(path.dirname(r.from), { recursive: true });
  const to = fs.existsSync(r.from) ? freeName(path.dirname(r.from), path.basename(r.from, path.extname(r.from)), path.extname(r.from)) : r.from;
  await swapIn(heldFile(r), to);
  // a name, a star or a game it was given since
  if (nk && nk !== r.key) { if (pa[nk]) { pa[r.key] = pa[nk]; picked.save(); } if (all[nk]) { all[r.key] = all[nk]; names.save(); } if (fa[nk]) { fa[r.key] = fa[nk]; favs.save(); } }
  setEdit(to, r.edit);
  forgetAside(r);
  return { path: to };
}));
// For good: this is what frees the space.
ipcMain.handle('space-delete', wrap(async (_e, ids, confirmed) => {
  if (!confirmed) return { cancelled: true };
  let freed = 0;
  const failed = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const r = asides.get(id);
    if (!r || !r.done) continue;
    try { fs.rmSync(heldFile(r), { force: true }); freed += r.size; forgetAside(r); } catch (e) { failed.push(`${r.title || r.file}: ${e.code === 'EBUSY' || e.code === 'EPERM' ? 'another app is using it' : e.message}`); }
  }
  return { freed, failed };
}));
ipcMain.handle('space-check', wrap(async (_e, paths) => {
  const list = (Array.isArray(paths) ? paths : []).filter(p => inLibrary(p)), no = {};
  await Promise.all(Array.from({ length: 4 }, async () => { for (let p; (p = list.pop());) { const why = await notShortened(p).catch(() => "it can't be read"); if (why) no[p] = why; } }));
  return { no };
}));
// One clip after another. Cancel stops the one being made and leaves the rest; what's done stays done.
ipcMain.handle('space-keep', wrap((_e, paths) => whileBusy(async () => {
  if (DRY) throw new Error('The test build leaves your clips alone. This works in the installed app.');
  const list = (Array.isArray(paths) ? paths : []).filter(p => inLibrary(p) && fs.existsSync(p)), done = [], left = [];
  if (!list.length) throw new Error("Those clips aren't there anymore.");
  // nothing is freed until the originals are deleted, so the trimmed parts need room first
  const need = new Map();
  for (const p of list) {
    const e = editFor(p) || {}, root = (await libFolders()).find(f => !f.missing && inside(f.path, p)), dir = root ? root.path : path.dirname(p);
    need.set(dir, (need.get(dir) || 0) + fs.statSync(p).size * Math.min(1, Math.max(0, (e.out - e.in) / (e.dur || e.out))));
  }
  for (const [dir, n] of need) {
    let free = Infinity;
    try { const s = fs.statfsSync(dir); free = s.bavail * s.bsize; } catch (e) { /* can't tell */ }
    if (free < n * 1.1 + 100 * 1048576) throw new Error(`The trimmed parts need about ${sizeName(n)} first, and ${path.parse(dir).root} has ${sizeName(free)} free. Pick fewer clips.`);
  }
  state.cancelled = false;
  for (const [i, p] of list.entries()) {
    if (state.cancelled) break;
    if (win && !win.isDestroyed()) win.webContents.send('space-progress', { at: i + 1, of: list.length });
    try {
      if (qtFiles.has(editKey(p))) throw new Error('it is open');
      if (inUse(p)) throw new Error('it is still being exported');
      const why = await notShortened(p), e = editFor(p), size = sizeAt(p);
      if (why) throw new Error(why);
      if (state.cancelled) break; // (qtReplace starts by clearing it)
      state.low = true;
      const r = await qtReplace({ path: p, start: e.in, end: e.out, aside: true });
      if (r.cancelled) break;
      done.push({ path: r.path, size, newSize: r.size });
    } catch (err) { left.push({ path: p, why: niceError(err) }); } finally { state.low = false; }
  }
  return { done, left, cancelled: state.cancelled };
})));

// make a trim ahead of time (while editing, hovering a card): o = { path, start?, end?, audio? }
ipcMain.handle('qt-prepare', wrap(async (_e, o) => {
  const src = o && o.path;
  if (!allowed(src) || !fs.existsSync(src)) return {};
  const j = await savedJob(src, o);
  if (!j.untouched && j.end > j.start) prepare(src, j);
  return {};
}));
// ---------- effects: pictures, sounds and the editor's drawn layers ----------
// Named by what's in them, so one that's there is used again: only if it's whole (a full drive used to leave an
// empty one, which every later export then failed on)
function keepFile(f, b) {
  try { if (fs.statSync(f).size === b.length) { fs.utimesSync(f, new Date(), new Date()); return; } } catch (e) { /* not there yet */ }
  writeWhole(f, b, true);
}
// Every change to a text or drawing makes a new picture. Ones no saved edit or combined video uses any more go after 30 days.
function cleanPictures() {
  try {
    const files = [editsFile(), path.join(app.getPath('userData'), 'combined.json')];
    if (!Object.keys(allEdits()).length && !Object.keys(combined.all()).length) return; // nothing to go by
    const used = new Set();
    for (const f of files.flatMap(x => [x, x + '.bak', x + '.damaged'])) {
      let text = '';
      try { text = fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') return; }
      for (const n of text.match(/[0-9a-f]{40}\.\w+/g) || []) used.add(n);
    }
    for (const n of JSON.stringify([allEdits(), combined.all()]).match(/[0-9a-f]{40}\.\w+/g) || []) used.add(n);
    for (const n of fs.readdirSync(fxDir())) {
      if (!/^[0-9a-f]{40}\.\w+$/.test(n) || used.has(n)) continue;
      try { if (Date.now() - fs.statSync(fxFile(n)).mtimeMs > 30 * 24 * 3600 * 1000) fs.rmSync(fxFile(n)); } catch (e) { /* another time */ }
    }
  } catch (e) { /* another time */ }
}
ipcMain.handle('fx-png', wrap(async (_e, dataUrl) => {
  const m = /^data:image\/png;base64,(.+)$/.exec(String(dataUrl || ''));
  if (!m) throw new Error('Not a picture.');
  const b = Buffer.from(m[1], 'base64');
  const name = require('crypto').createHash('sha1').update(b).digest('hex') + '.png';
  const f = fxFile(name);
  keepFile(f, b);
  return { name };
}));
const IMG_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']);
const SND_EXT = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus', 'wma']);
// The sounds added lately, newest first, so Edit's Audio tab can list them. The first time it starts with the
// ones already in saved edits.
const sounds = jsonStore('sounds.json');
const SOUNDS_KEPT = 30, SOUNDS_SHOWN = 12;
function soundList() {
  const s = sounds.all();
  if (!Array.isArray(s.list)) {
    const seen = new Map();
    for (const e of Object.values(allEdits()).reverse()) for (const x of (e && e.fx && e.fx.sounds) || []) {
      if (x && typeof x.path === 'string' && !seen.has(editKey(x.path))) seen.set(editKey(x.path), { path: x.path, name: String(x.name || ''), dur: +x.dur || 0 });
    }
    s.list = [...seen.values()].slice(0, SOUNDS_KEPT);
  }
  return s.list;
}
function noteSound(x) {
  const k = editKey(x.path);
  sounds.all().list = [x, ...soundList().filter(y => editKey(y.path) !== k)].slice(0, SOUNDS_KEPT);
  sounds.save();
}
ipcMain.handle('fx-sounds', wrap(async () => {
  // (one that's gone, or on a drive that isn't there, is left out but not forgotten; a dead network drive isn't waited for)
  const there = await Promise.all(soundList().map(x => Promise.race([
    fs.promises.stat(x.path).then(st => st.isFile(), () => false), new Promise(r => setTimeout(() => r(false), 1500))])));
  const list = soundList().filter((x, i) => there[i] && SND_EXT.has(path.extname(x.path).slice(1).toLowerCase())).slice(0, SOUNDS_SHOWN);
  for (const x of list) fxAllowed.add(editKey(x.path));
  return { sounds: list.map(x => ({ ...x, name: x.name || path.basename(x.path, path.extname(x.path)), url: pathToFileURL(x.path).href })) };
}));
ipcMain.handle('fx-sound-forget', wrap(async (_e, p) => {
  const k = editKey(String(p || ''));
  sounds.all().list = soundList().filter(y => editKey(y.path) !== k);
  sounds.save();
  return {};
}));
async function fxFileInfo(p) {
  const ext = path.extname(p).slice(1).toLowerCase();
  if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw new Error("That file isn't there.");
  if (IMG_EXT.has(ext)) {
    const b = fs.readFileSync(p);
    const file = require('crypto').createHash('sha1').update(b).digest('hex') + '.' + ext;
    keepFile(fxFile(file), b);
    return { kind: 'image', name: path.basename(p), file, url: pathToFileURL(fxFile(file)).href };
  }
  if (SND_EXT.has(ext)) {
    const i = await ffInfo(p);
    if (!i.audio.length || !(i.duration > 0)) throw new Error('That file has no sound.');
    fxAllowed.add(editKey(p));
    const s = { name: path.basename(p, path.extname(p)), path: p, dur: i.duration };
    noteSound(s);
    return { kind: 'audio', ...s, url: pathToFileURL(p).href };
  }
  throw new Error('Only pictures (png, jpg) and sounds (mp3, wav, m4a) can be added.');
}
ipcMain.handle('fx-pick', wrap(async (_e, kind) => {
  const image = kind === 'image';
  const r = await dialog.showOpenDialog(win, {
    title: image ? 'Add a picture' : 'Add audio',
    filters: image ? [{ name: 'Pictures', extensions: [...IMG_EXT] }] : [{ name: 'Sound', extensions: [...SND_EXT] }],
    properties: ['openFile'],
  });
  if (r.canceled || !r.filePaths[0]) return { cancelled: true };
  return fxFileInfo(r.filePaths[0]);
}));
ipcMain.handle('fx-file', wrap((_e, p) => fxFileInfo(String(p || ''))));
// added sounds saved with a clip: the editor may read them again (if they're still there)
ipcMain.handle('fx-allow', wrap(async (_e, list) => ({
  found: (Array.isArray(list) ? list : []).map(p => {
    const ok = typeof p === 'string' && SND_EXT.has(path.extname(p).slice(1).toLowerCase()) && fs.existsSync(p);
    if (ok) fxAllowed.add(editKey(p));
    return ok;
  }),
})));
ipcMain.handle('fx-wave', wrap(async (_e, p, dur, buckets) => {
  if (!fxAllowed.has(editKey(p))) throw new Error('Not an added sound.');
  return { peaks: await waveform(p, dur, Math.max(50, Math.min(4000, buckets | 0)), [0]) };
}));
// Copy Video for clips as they're saved (cards): their trims, audio and names
ipcMain.handle('copy-clips', wrap(async (_e, list) => {
  const outs = [];
  for (const p of (Array.isArray(list) ? list : [])) {
    if (!allowed(p) || !fs.existsSync(p)) continue;
    const { out } = await fileFor(p, {});
    state.outputs.add(out);
    outs.push(out);
  }
  if (!outs.length) throw new Error("Those clips aren't there anymore.");
  await copyFileToClipboard(outs.length === 1 ? outs[0] : outs);
  return { files: outs.map(o => ({ out: o, size: fs.statSync(o).size })) };
}));

// ---------- names ----------
ipcMain.handle('clip-rename', wrap(async (_e, p, title) => {
  if (!allowed(p) || !fs.existsSync(p)) throw new Error("That clip isn't there anymore.");
  const st = fs.statSync(p);
  const { e, unread } = await fileFacts(p, path.basename(p), st);
  if (unread) throw new Error(UNREAD);
  const all = names.all(), key = nameKey(st, e.meta, e.tags), t = cleanTitle(title);
  followGrowth(p, st, key);
  if (t) all[key] = t; else delete all[key];
  names.save();
  dropPrepared(p); // ready-made copies carry the old name
  pendingNames.delete(editKey(p));
  // Settings > File names: the file is renamed too (an open clip once the editor lets go of it, one being exported after that)
  if (t && renameFiles() && targetName(p, t)) {
    await keepFacts(p);
    if (qtFiles.has(editKey(p)) || inUse(p)) { pendingNames.set(editKey(p), { p, title: t }); return { title: t, pending: true }; }
    closeFd(p);
    for (let n = 0; ; n++) {
      const to = targetName(p, t);
      if (!to) break;
      try { await moveFile(p, to); } catch (err) {
        // (in use: perhaps only by a thumbnail being made, so it gets a second)
        if ((err.inUse || err.taken) && n < 4) { await new Promise(r => setTimeout(r, 250)); continue; }
        return { title: t, kept: err.inUse ? "it's open in another program" : err.message };
      }
      followFile(p, to);
      return { title: t, path: to, name: path.basename(to), url: pathToFileURL(to).href };
    }
  }
  return { title: t || null };
}));
// ask: the one-time question is due (never again once answered, or once there was nothing to ask)
ipcMain.handle('names-plan', wrap(async () => {
  const s = readSettings(), r = await renamePlan();
  const due = !s.renameAsked && s.renameFiles !== false;
  if (due && !r.list.length && !r.missing) writeSettings({ ...readSettings(), renameAsked: true });
  return { ...r, ask: due && r.list.length > 0, back: canGoBack().length };
}));
ipcMain.handle('names-answered', wrap(() => { writeSettings({ ...readSettings(), renameAsked: true }); return {}; }));
ipcMain.handle('names-apply', wrap((_e, froms) => oneBatch(() => renameToNames(froms))));
ipcMain.handle('names-back', wrap(() => oneBatch(renameBack)));
// Favorites: star or unstar clips (paths); returns the paths that changed
ipcMain.handle('clip-fav', wrap(async (_e, paths, on) => {
  const all = favs.all(), done = [];
  let busy = false;
  for (const p of [].concat(paths || [])) {
    if (!allowed(p) || !fs.existsSync(p)) continue;
    const st = fs.statSync(p);
    const { e, unread } = await fileFacts(p, path.basename(p), st);
    if (unread) { busy = true; continue; }
    const key = nameKey(st, e.meta, e.tags);
    followGrowth(p, st, key);
    if (on) all[key] = Date.now(); else delete all[key];
    done.push(p);
  }
  if (busy && !done.length) throw new Error(UNREAD);
  favs.save();
  return { paths: done, fav: !!on };
}));
// Change Game: [[path, { name, key } or null for the clip's own]]; returns the ones that changed, with what they had
ipcMain.handle('clip-game', wrap(async (_e, list) => {
  const all = picked.all(), done = [];
  let busy = false;
  for (const [p, g] of Array.isArray(list) ? list : []) {
    if (!allowed(p) || !fs.existsSync(p)) continue;
    const st = fs.statSync(p);
    const { e, unread } = await fileFacts(p, path.basename(p), st);
    if (unread) { busy = true; continue; }
    const key = nameKey(st, e.meta, e.tags), to = cleanPick(g);
    followGrowth(p, st, key);
    done.push([p, all[key] || null]);
    if (to) all[key] = to; else delete all[key];
    dropPrepared(p); // (a copy made ahead says which game it is)
  }
  if (busy && !done.length) throw new Error(UNREAD);
  picked.save();
  return { done };
}));
ipcMain.handle('person-name', wrap(async (_e, id, name) => {
  if (!/^\d{5,25}$/.test(String(id))) throw new Error('Unknown person.');
  const all = people.all(), t = cleanTitle(name).slice(0, 40);
  if (t) all[id] = t; else delete all[id];
  people.save();
  return { name: t || null };
}));

// ---------- dragging clips out (into Discord, a folder, ...) ----------
// The file has to exist the moment the drag starts, so it's made ahead (when the card is hovered
// or pressed); drag-ready answers right away with what's there.
const dragFiles = new Map(); // clip path -> { out, sig }
const dragSig = p => { try { const st = fs.statSync(p); return JSON.stringify([st.size, st.mtimeMs, editFor(p), names.all()]); } catch (e) { return ''; } };
ipcMain.handle('drag-prepare', wrap(async (_e, p) => {
  if (!allowed(p) || !fs.existsSync(p)) throw new Error("That clip isn't there anymore.");
  const sig = dragSig(p), have = dragFiles.get(editKey(p));
  if (have && have.sig === sig && fs.existsSync(have.out)) return { out: have.out };
  const { out } = await fileFor(p, {});
  dragFiles.set(editKey(p), { out, sig });
  return { out };
}));
ipcMain.on('drag-ready', (e, p) => {
  const have = allowed(p) && dragFiles.get(editKey(p));
  e.returnValue = have && have.sig === dragSig(p) && fs.existsSync(have.out) ? have.out : null;
});
ipcMain.on('drag-start', async (e, p, file, picture) => {
  // the clip itself (untouched, no name), or the file made for it
  const have = dragFiles.get(editKey(p));
  if (!allowed(p) || !fs.existsSync(file) || !(samePath(file, p) || (have && have.out === file))) return;
  if (!samePath(file, p)) state.outputs.add(file); // (kept while the other program reads it)
  let icon = null;
  // the card-like picture the window drew (at 2x, so it's sharp on high-DPI screens)
  if (typeof picture === 'string' && /^data:image\/png;base64,/.test(picture) && picture.length < 3e6) {
    try { const img = nativeImage.createEmpty(); img.addRepresentation({ scaleFactor: 2, dataURL: picture }); if (!img.isEmpty()) icon = img; } catch (err) { icon = null; }
  }
  if (!icon) try {
    const st = fs.statSync(p);
    const t = path.join(thumbDir(), thumbKey(p, st) + '.jpg');
    if (fs.existsSync(t)) icon = nativeImage.createFromPath(t).resize({ width: 96 });
  } catch (err) { /* use the app's icon */ }
  if (!icon || icon.isEmpty()) icon = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')).resize({ width: 48 });
  e.sender.startDrag({ file, icon });
});

ipcMain.handle('cancel', wrap(async () => {
  stopJob(state);
  return {};
}));
ipcMain.handle('fit-clips', wrap((_e, list, target) => whileBusy(() => fitClips(list, Math.min(4e9, Math.max(1e6, Number(target) || 0))))));
ipcMain.handle('fit-cancel', wrap(async () => { if (fitJob) stopJob(fitJob); return {}; }));
// files made here, copied after all
ipcMain.handle('copy-made', wrap(async (_e, list) => {
  const outs = (Array.isArray(list) ? list : []).filter(p => state.outputs.has(p) && fs.existsSync(p));
  if (!outs.length) throw new Error("Those copies aren't there anymore.");
  await copyFileToClipboard(outs);
  return {};
}));
ipcMain.handle('reveal', wrap(async (_e, p) => {
  if (!state.outputs.has(p) && !allowed(p)) throw new Error('Unknown file.');
  if (!QUIET) shell.showItemInFolder(p);
  return {};
}));

// ---------- opening files from outside the clip folders ----------
// A clip as the library lists it, for any video file (Open file, drag and drop, paste)
async function clipFor(p) {
  p = cleanPath(p);
  let st;
  try { st = fs.statSync(p); } catch (e) { throw new Error('File not found: ' + p); }
  if (!st.isFile()) throw new Error('That is not a file.');
  if (!VIDEO_EXT.includes(path.extname(p).slice(1).toLowerCase())) throw new Error(`${path.basename(p)} isn't a video the app can open.`);
  const { e } = await fileFacts(p, path.basename(p), st);
  const meta = e.meta || null;
  if (!inLibrary(p)) opened.add(editKey(p));
  const lib = (await libFolders()).find(f => !f.missing && inside(f.path, p));
  const f = clipFacts(path.basename(p), st, e, null, lib && lib.kind);
  return {
    path: p, root: lib ? lib.path : null, url: pathToFileURL(p).href, name: path.basename(p), sub: '', date: f.date, size: st.size,
    source: lib ? lib.kind : 'file', kind: f.kind, type: f.type, edited: f.edited, origin: f.origin, combined: f.combined,
    gameName: f.picked ? f.game : meta && meta.app ? cleanGame(meta.app) : f.fromName || f.game !== 'Other' ? f.game : lib ? '' : 'Opened file', game: '', duration: e.duration || null,
    users: meta ? meta.users : [], edit: editFor(p), title: names.all()[nameKey(st, meta, e.tags)] || null, fav: !!favs.all()[nameKey(st, meta, e.tags)], external: !lib,
  };
}
ipcMain.handle('open-path', wrap(async (_e, p) => ({ clip: await clipFor(p) })));
ipcMain.handle('pick', wrap(async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Open a video clip',
    defaultPath: videosDir(),
    properties: ['openFile'],
    filters: [{ name: 'Video', extensions: VIDEO_EXT }, { name: 'All files', extensions: ['*'] }],
  });
  if (r.canceled || !r.filePaths[0]) return { clip: null };
  return { clip: await clipFor(r.filePaths[0]) };
}));
ipcMain.handle('clipboard-file', wrap(async () => {
  const p = await clipboardPath();
  if (!p) throw new Error('No video on the clipboard. Copy a video file in File Explorer first.');
  return { clip: await clipFor(p) };
}));
ipcMain.handle('path-kind', (_e, p) => { try { const st = fs.statSync(cleanPath(p)); return st.isDirectory() ? 'dir' : st.isFile() ? 'file' : null; } catch (e) { return null; } });
ipcMain.handle('lib-add-folder-path', wrap(async (_e, p) => {
  p = cleanPath(p);
  if (!isDir(p)) throw new Error("That folder isn't there.");
  const cur = await libFolders();
  if (cur.some(f => samePath(f.path, p))) return { changed: false, already: true };
  await setFolders([...cur.filter(f => f.kind !== 'trimmed').map(f => f.path), p]);
  return { changed: true, added: p };
}));

function scanNow() {
  if (!scanning) scanning = scanLibrary().then(scanned).finally(() => { scanning = null; });
  return scanning;
}
ipcMain.handle('lib-scan', wrap(scanNow));
ipcMain.handle('game-icon', async (_e, name) => {
  try { return await gameIcon(String(name || '')); } catch (e) { return null; }
});
ipcMain.handle('lib-save-thumb', async (_e, p, dataUrl, duration) => {
  try {
    if (!allowed(p)) return null;
    const m = String(dataUrl || '').match(/^data:image\/jpeg;base64,(.+)$/);
    if (!m) return null;
    const st = fs.statSync(p);
    const { key, e } = await fileFacts(p, path.basename(p), st);
    const file = path.join(thumbDir(), key + '.jpg');
    fs.mkdirSync(thumbDir(), { recursive: true });
    fs.writeFileSync(file, Buffer.from(m[1], 'base64'));
    delete e.error;
    e.thumbMade = true;
    if (duration > 0 && !e.duration) e.duration = duration;
    saveIndexSoon();
    return { url: pathToFileURL(file).href + '?' + key, duration: e.duration };
  } catch (err) { return null; }
});
ipcMain.handle('lib-thumb', async (_e, p) => {
  if (!allowed(p)) return { error: true };
  try { return await libThumb(p); } catch (e) { return { error: true }; }
});
ipcMain.handle('lib-action', wrap(async (_e, action, p) => {
  if (action === 'copy' && Array.isArray(p)) {
    const list = p.filter(x => inLibrary(x) && fs.existsSync(x));
    if (!list.length) throw new Error("Those clips aren't there anymore.");
    await copyFileToClipboard(list);
    return {};
  }
  if (!(action === 'reveal-folder' ? inLibrary(p) : allowed(p)) || !fs.existsSync(p)) throw new Error("That clip isn't there anymore.");
  if (action === 'reveal') { if (!QUIET) shell.showItemInFolder(p); }
  else if (action === 'copy') await copyFileToClipboard(p);
  else if (action === 'reveal-folder') { if (!isDir(p)) throw new Error("That folder isn't there anymore."); if (!QUIET) shell.openPath(p); }
  else throw new Error('Unknown action.');
  return {};
}));
// ---------- deleting (always to the Recycle Bin, always after asking) ----------
function folderStats(dir) {
  const st = { videos: 0, other: 0, bytes: 0 };
  const walk = d => {
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else {
        try { st.bytes += fs.statSync(full).size; } catch (err) { /* ignore */ }
        if (LIB_EXT.has(path.extname(e.name).slice(1).toLowerCase())) st.videos++; else st.other++;
      }
    }
  };
  walk(dir);
  return st;
}
const openIn = dir => [...qtFiles].some(k => samePath(k, dir) || inside(dir, k));
async function trashAll(list) {
  closeUnusedFds();
  const done = [], failed = [];
  for (const p of list) {
    try { await shell.trashItem(p); done.push(p); } catch (e) { failed.push(path.basename(p) + ': ' + (e.message || e)); }
  }
  return { trashed: done, failed };
}
// Settings > Deleting: 'recycle' (default) moves clips and game folders to the Recycle Bin,
// 'delete' removes them for good. The app asks first with its own confirmation, except for one clip going to the bin (the message has Undo).
const deleteMode = () => (readSettings().deleteMode === 'delete' ? 'delete' : 'recycle');
// how 'recycle': the Recycle Bin whatever the setting says by now
async function deleteAll(list, how) {
  if (how === 'recycle' || deleteMode() === 'recycle') return trashAll(list);
  closeUnusedFds();
  const done = [], failed = [];
  for (const p of list) {
    try { fs.rmSync(p, { recursive: true }); done.push(p); } catch (e) { failed.push(path.basename(p) + ': ' + (e.code === 'EBUSY' || e.code === 'EPERM' ? 'another app is using it' : e.message || e)); }
  }
  return { trashed: done, failed, permanent: true };
}
ipcMain.handle('lib-trash', wrap(async (_e, paths, confirmed, how) => {
  const list = (Array.isArray(paths) ? paths : [paths]).filter(p => inLibrary(p) && fs.existsSync(p) && fs.statSync(p).isFile());
  if (!list.length) throw new Error("Those clips aren't there anymore.");
  const open = list.filter(p => qtFiles.has(editKey(p))), busy = list.filter(p => !open.includes(p) && inUse(p));
  if (open.length && how !== 'recycle') throw new Error('One of them is open. Close it first.');
  if (busy.length && how !== 'recycle') throw new Error(list.length > 1 ? "One of them is still being exported. Try again when that's done." : STILL_EXPORTING);
  if (!confirmed) return { cancelled: true };
  // (deleted a moment ago, and one was opened or exported again since, through a draft: only that one stays)
  const r = await deleteAll(list.filter(p => !open.includes(p) && !busy.includes(p)), how);
  r.failed.push(...open.map(p => path.basename(p) + ': it is open'), ...busy.map(p => path.basename(p) + ': it is still being exported'));
  return r;
}));
// a game's folder(s), e.g. "Peak" and "peak.exe" - only folders inside a clips folder, never
// the clips folder itself
// (nor a folder that is, or holds, another clips folder)
const gameDir = d => inLibrary(d) && isDir(d) && !clipRoots.some(r => samePath(r, d) || inside(d, r));
ipcMain.handle('lib-folder-stats', wrap(async (_e, dirs) => {
  const list = (Array.isArray(dirs) ? dirs : []).filter(gameDir);
  const st = list.map(folderStats).reduce((a, b) => ({ videos: a.videos + b.videos, other: a.other + b.other, bytes: a.bytes + b.bytes }), { videos: 0, other: 0, bytes: 0 });
  return { ...st, folders: list.length };
}));
ipcMain.handle('lib-trash-folders', wrap(async (_e, dirs, label, confirmed) => {
  const list = (Array.isArray(dirs) ? dirs : []).filter(gameDir);
  if (!list.length) throw new Error("That folder isn't there anymore.");
  if (list.some(openIn)) throw new Error('A clip from that folder is open. Close it first.');
  if (list.some(inUseUnder)) throw new Error("A clip from that folder is still being exported. Try again when that's done.");
  if (!confirmed) return { cancelled: true };
  return deleteAll(list);
}));
// NVIDIA makes a folder for every game it sees, clips or not
async function emptyFolders() {
  const out = [];
  for (const f of await libFolders()) {
    if (f.missing) continue;
    let ents = [];
    try { ents = fs.readdirSync(f.path, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of ents) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue; // other apps' (and our) hidden folders
      const full = path.join(f.path, e.name), st = folderStats(full);
      if (!st.videos && !st.other) out.push(full);
    }
  }
  return out;
}
ipcMain.handle('lib-empty-folders', wrap(async () => ({ folders: await emptyFolders() })));
// Deletes a folder only if it holds nothing but (empty) folders; any file inside stops it untouched.
function removeEmptyTree(dir) {
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (!e.isDirectory() || e.isSymbolicLink()) throw new Error('not empty');
      walk(path.join(d, e.name));
    }
  };
  walk(dir); // checks the whole tree first, so nothing is half deleted
  const rm = d => { for (const e of fs.readdirSync(d)) rm(path.join(d, e)); fs.rmdirSync(d); };
  rm(dir);
}
ipcMain.handle('lib-trash-empty', wrap(async (_e, confirmed) => {
  const list = await emptyFolders();
  if (!list.length || !confirmed) return { deleted: [], failed: [] };
  const deleted = [], failed = [];
  for (const p of list) {
    try { removeEmptyTree(p); deleted.push(p); } catch (e) { failed.push(path.basename(p)); }
  }
  return { deleted, failed };
}));

ipcMain.handle('lib-add-folder', wrap(async () => {
  const cur = await libFolders();
  const r = await dialog.showOpenDialog(win, {
    title: 'Add a folder with clips', defaultPath: (cur[0] && cur[0].path) || videosDir(), properties: ['openDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return { changed: false };
  const p = r.filePaths[0];
  if (cur.some(f => samePath(f.path, p))) return { changed: false, already: true };
  await setFolders([...cur.map(f => f.path), p]);
  return { changed: true, added: p };
}));
ipcMain.handle('lib-remove-folder', wrap(async (_e, p) => {
  const ex = await oldExportsDir();
  if (ex && samePath(p, ex)) { const s = readSettings(); s.oldExportsOff = true; writeSettings(s); return { changed: true }; }
  const cur = await libFolders();
  await setFolders(cur.map(f => f.path).filter(x => !samePath(x, p)));
  return { changed: true };
}));
function dirSize(d) {
  let n = 0, files = 0;
  try { for (const f of fs.readdirSync(d)) { try { n += fs.statSync(path.join(d, f)).size; files++; } catch (e) { /* ignore */ } } } catch (e) { /* none yet */ }
  return { bytes: n, files };
}
ipcMain.on('app-name', e => { e.returnValue = APP_NAME; });
// running from source (the test copy) rather than the installed app
ipcMain.on('is-test', e => { e.returnValue = !app.isPackaged; });
// zoom and full screen (the app has no native menu, so these come from its own menu and keys)
ipcMain.handle('win', (_e, what) => {
  if (!win || win.isDestroyed()) return null;
  const wc = win.webContents, z = wc.getZoomLevel();
  if (what === 'zoom-in') wc.setZoomLevel(Math.min(4, z + 0.5));
  else if (what === 'zoom-out') wc.setZoomLevel(Math.max(-3, z - 0.5));
  else if (what === 'zoom-reset') wc.setZoomLevel(0);
  else if (what === 'fullscreen') win.setFullScreen(!win.isFullScreen());
  else if (what === 'full-on' || what === 'full-off') {
    // the editor's full screen view: remembers whether the window was already full screen (F11)
    const was = win.isFullScreen();
    win.setFullScreen(what === 'full-on');
    return { zoom: z, fullscreen: win.isFullScreen(), was };
  }
  return { zoom: wc.getZoomLevel(), fullscreen: win.isFullScreen() };
});
// Discord's upload limit in MB (Settings > Discord uploads): free 20, Nitro Basic 50, a server at boost level 3 100, Nitro 1 GB (Oct 22, 2026)
const DISCORD_LIMITS = [20, 50, 100, 1024];
const discordLimit = () => { const v = readSettings().discordLimit; return DISCORD_LIMITS.includes(v) ? v : DISCORD_LIMITS[0]; };
ipcMain.handle('settings-get', wrap(async () => {
  const s = readSettings();
  return {
    version: app.getVersion(),
    discordIdDetected: s.discordId || null, discordIdManual: s.discordIdManual || null,
    folders: await libFolders(), detected: await detectedFolders(), custom: Array.isArray(s.folders),
    cache: dirSize(thumbDir()),
    updateMode: updateMode(), updates: !!updater, deleteMode: deleteMode(), editSave: s.editSave === 'auto' ? 'auto' : 'manual', renameFiles: s.renameFiles !== false, dry: DRY,
    discordLimit: discordLimit(),
    hoverPlay: s.hoverPlay !== false, skip: SKIPS.includes(s.skip) ? s.skip : 10, exportTo: exportTo(),
  };
}));
ipcMain.handle('settings-set', wrap(async (_e, patch) => {
  const s = readSettings();
  if (patch && 'discordIdManual' in patch) {
    const v = patch.discordIdManual == null ? '' : String(patch.discordIdManual).trim();
    if (v && !/^\d{15,22}$/.test(v)) throw new Error("That doesn't look like a Discord user ID (15-22 digits).");
    if (v) s.discordIdManual = v; else delete s.discordIdManual;
  }
  if (patch && UPDATE_MODES.includes(patch.updateMode)) s.updateMode = patch.updateMode;
  if (patch && ['recycle', 'delete'].includes(patch.deleteMode)) s.deleteMode = patch.deleteMode;
  if (patch && ['manual', 'auto'].includes(patch.editSave)) s.editSave = patch.editSave;
  if (patch && typeof patch.renameFiles === 'boolean') s.renameFiles = patch.renameFiles;
  if (patch && DISCORD_LIMITS.includes(patch.discordLimit)) {
    if (patch.discordLimit !== discordLimit()) dropPrepared(); // ready-made trims were made for the old limit (looksRight)
    s.discordLimit = patch.discordLimit;
  }
  if (patch && typeof patch.hoverPlay === 'boolean') s.hoverPlay = patch.hoverPlay;
  if (patch && SKIPS.includes(patch.skip)) s.skip = patch.skip;
  writeSettings(s);
  if (patch && patch.updateMode) {
    sendUpdate();
    if (patch.updateMode === 'auto') downloadUpdate();
  }
  return {};
}));
const SKIPS = [5, 10, 15]; // seconds the skip buttons and J / L move (Settings > Skip length)
// Settings > Exports: 'clip' = next to each clip, 'pick' = choose one folder. The folder joins the
// library (unless it's already in it), so exports still show up in Backstage.
ipcMain.handle('export-folder', wrap(async (_e, what) => {
  if (what === 'clip') { const s = readSettings(); delete s.exportTo; writeSettings(s); return { changed: true }; }
  if (what !== 'pick') throw new Error('Unknown choice.');
  const r = await dialog.showOpenDialog(win, { title: 'Choose a folder for exports', defaultPath: exportTo() || videosDir(), properties: ['openDirectory', 'createDirectory'] });
  const p = !r.canceled && r.filePaths[0];
  if (!p) return { changed: false };
  const cur = await libFolders();
  // adding a folder that holds the clip folders would list every clip twice
  if (cur.some(f => inside(p, f.path))) throw new Error('Your clip folders are inside that folder. Choose or make a folder just for exports.');
  const s = readSettings();
  s.exportTo = p;
  const old = await oldExportsDir();
  if (old && samePath(old, p)) delete s.oldExportsOff; // the old exports folder, in use again
  writeSettings(s);
  if (cur.some(f => samePath(f.path, p) || inside(f.path, p))) return { changed: true };
  await setFolders([...cur.filter(f => f.kind !== 'trimmed').map(f => f.path), p]);
  return { changed: true, added: p };
}));
ipcMain.handle('thumbs-clear', wrap(async () => {
  fs.rmSync(thumbDir(), { recursive: true, force: true });
  thumbIndex = {};
  return {};
}));
ipcMain.handle('lib-open-folder', wrap(async (_e, p) => {
  if (!(await libFolders()).some(f => samePath(f.path, p))) throw new Error('Unknown folder.');
  const err = await shell.openPath(p);
  if (err) throw new Error(err);
  return {};
}));
ipcMain.handle('lib-reset-folders', wrap(async () => {
  const s = readSettings(); delete s.folders; writeSettings(s);
  return { changed: true };
}));

// ---------- updates (from the GitHub releases) ----------
// Settings > Updates picks how: 'ask' (default: check, show what's new, download when asked),
// 'auto' (download in the background, install on the next restart) or 'off' (only Help > Check for
// Updates). Checks a few seconds after start and every 4 hours.
const upd = { state: 'idle', version: null, notes: null, size: 0, progress: 0, error: null, later: false };
let updater = null;
const UPDATE_MODES = ['ask', 'auto', 'off'];
const updateMode = () => (UPDATE_MODES.includes(readSettings().updateMode) ? readSettings().updateMode : 'ask');
const updState = () => { const { watch, ...u } = upd; return { ...u, mode: updateMode() }; };
function sendUpdate() { if (win && !win.isDestroyed()) win.webContents.send('update', updState()); }
const setUpd = patch => { Object.assign(upd, patch); sendUpdate(); };
const notesText = n => (typeof n === 'string' ? n : Array.isArray(n) ? n.map(x => x.note || '').join('\n') : '');
// A check or download that stops getting anywhere (no answer, no error) is given up, or it would stay
// "Downloading" and block every later check until the app is restarted
let updTimer = null;
function updWatch(ms, stop) { clearTimeout(updTimer); updTimer = ms ? setTimeout(stop, ms) : null; }
const updFailed = e => {
  updWatch(0);
  let error = String(e && e.message || e).split('\n')[0];
  log('update error:', error);
  if (/checksum mismatch/i.test(error)) error = 'The file arrived damaged.';
  else if (/^net::|ECONN|ETIMEDOUT|ENOTFOUND/.test(error)) error = "The connection didn't work.";
  // a download that failed can be started again right away
  setUpd(upd.state === 'downloading' ? { state: 'available', error, failed: true } : upd.state === 'available' || upd.state === 'ready' ? { error } : { state: 'error', error });
};
function downloadUpdate() {
  if (!updater || upd.state !== 'available') return;
  const { CancellationToken } = require('builder-util-runtime'), stop = new CancellationToken(); // (comes with electron-updater)
  upd.watch = () => updWatch(3 * 60 * 1000, () => { updFailed(new Error('The download stopped.')); stop.cancel(); });
  setUpd({ state: 'downloading', progress: 0, later: false, error: null, failed: false });
  upd.watch();
  updater.downloadUpdate(stop).catch(() => {}); // (reported through 'error')
}
function setupUpdates() {
  if (!app.isPackaged || process.env.BACKSTAGE_LIBRARY) return; // dev runs and tests don't update
  try { updater = require('electron-updater').autoUpdater; } catch (e) { return; }
  updater.autoDownload = false;          // downloads start from downloadUpdate() (right away in 'auto')
  updater.autoInstallOnAppQuit = true;   // only does something once an update is downloaded
  updater.fullChangelog = true;
  updater.on('checking-for-update', () => {
    setUpd({ state: 'checking', error: null, failed: false });
    updWatch(60 * 1000, () => { updater.checkForUpdatesPromise = null; updFailed(new Error("GitHub didn't answer.")); }); // (it hands out the stuck check otherwise)
  });
  updater.on('update-not-available', () => { updWatch(0); setUpd({ state: 'none' }); });
  updater.on('update-available', i => {
    if (upd.state !== 'checking') return; // an answer that came after it was given up
    updWatch(0);
    const size = (i.files || []).reduce((n, f) => Math.max(n, f.size || 0), 0);
    setUpd({ state: 'available', version: i.version, notes: notesText(i.releaseNotes), size, later: readSettings().updateLater === i.version });
    if (updateMode() === 'auto') downloadUpdate();
  });
  updater.on('download-progress', p => { if (upd.state !== 'downloading') return; upd.watch(); setUpd({ progress: Math.round(p.percent || 0) }); });
  updater.on('update-downloaded', i => {
    updWatch(0);
    const s = readSettings(); s.whatsNew = { version: i.version, notes: notesText(i.releaseNotes) }; delete s.updateLater; writeSettings(s);
    setUpd({ state: 'ready', version: i.version, later: false });
  });
  updater.on('error', updFailed);
  const check = () => {
    if (updateMode() === 'off' || ['checking', 'downloading', 'ready'].includes(upd.state)) return;
    updater.checkForUpdates().catch(() => {});
  };
  setTimeout(check, 8000);
  setInterval(check, 4 * 3600 * 1000);
}
// links from the About box (only these sites)
ipcMain.handle('open-url', (_e, url) => {
  if (typeof url === 'string' && /^https:\/\/(github\.com|ffmpeg\.org)\//.test(url)) shell.openExternal(url);
});
ipcMain.handle('update-get', () => ({ ...updState(), current: app.getVersion(), enabled: !!updater }));
ipcMain.handle('update-check', async () => {
  if (!updater) return { ...updState(), enabled: false };
  if (['downloading', 'ready'].includes(upd.state)) { sendUpdate(); return updState(); }
  try { await updater.checkForUpdates(); } catch (e) { /* reported through 'error' */ }
  return updState();
});
ipcMain.handle('update-download', () => downloadUpdate());
// "Later": keep the button but make it quiet, also after a restart, until a newer version shows up
ipcMain.handle('update-later', () => {
  if (!upd.version) return;
  const s = readSettings(); s.updateLater = upd.version; writeSettings(s);
  setUpd({ later: true });
});
ipcMain.handle('update-install', () => {
  if (state.busy || going.size) return { busy: true }; // the installer closes the app a second later, done or not
  if (updater && upd.state === 'ready') setImmediate(() => updater.quitAndInstall(true, true));
  return {};
});
// what's new: the notes of the version that was just installed, shown once
ipcMain.handle('whats-new', () => {
  const s = readSettings(), w = s.whatsNew;
  if (!w || w.version !== app.getVersion()) return null;
  delete s.whatsNew; writeSettings(s);
  return w;
});
// The changelog: every published release's notes (Markdown) from GitHub, newest first.
// Kept for 10 minutes; on failure the caller falls back to the notes the updater brought.
const RELEASES_REPO = 'EchoCR772/backstage';
let changelogCache = null;
ipcMain.handle('changelog', wrap(async () => {
  if (changelogCache && Date.now() - changelogCache.at < 10 * 60 * 1000) return { releases: changelogCache.list };
  // package.json's "build" section is stripped from the installed app, so the repo is named here
  const r = await net.fetch(`https://api.github.com/repos/${RELEASES_REPO}/releases?per_page=50`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Backstage' }, signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`GitHub said ${r.status}.`);
  const list = (await r.json()).filter(x => !x.draft && !x.prerelease)
    .map(x => ({ version: String(x.tag_name || '').replace(/^v/, ''), date: x.published_at, notes: x.body || '' }));
  changelogCache = { at: Date.now(), list };
  return { releases: list };
}));

// ---------- recording software reports (optional, always shown before sending) ----------
// For a clips folder the app doesn't detect by itself (OBS, SteelSeries, Medal...), the user can send
// how that software lays out its clips, so a later version can find it for everyone. Nothing is
// sent without the user seeing the exact text and clicking Send. The Windows username is replaced.
// ---------- reports (problems, and info about recording software the app doesn't know) ----------
// Sent to the app's report server: a small Cloudflare Worker (report-worker/ in the repository)
// that files each one as an issue in a private GitHub repository and later hands the replies back
// to the PC that sent it (it gives each report a key only that PC has). Nothing secret is in the app.
const REPORTS_URL = (process.env.BACKSTAGE_REPORT_URL || 'https://backstage-reports.echocr.workers.dev').replace(/\/+$/, '');
async function postReport(body) {
  if (!REPORTS_URL) throw new Error("Reports aren't switched on in this version yet.");
  const r = await net.fetch(REPORTS_URL + '/report', { method: 'POST', body: JSON.stringify({ app: APP_NAME, version: app.getVersion(), ...body }), headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20000) });
  let j = {};
  try { j = await r.json(); } catch (e) { /* not JSON */ }
  if (!r.ok) throw new Error(j.error || `Couldn't send it (${r.status}). Try again later.`);
  if (!Number.isInteger(j.number) || typeof j.key !== 'string') throw new Error("The report server's answer didn't make sense. Try again later.");
  const s = readSettings();
  s.reports = [...(Array.isArray(s.reports) ? s.reports : []), { n: j.number, key: j.key, kind: body.kind, title: String(body.title || '').slice(0, 90), at: Date.now(), state: 'open', replies: [], seen: 0 }];
  writeSettings(s);
  return j;
}
// what a problem report carries besides the person's own words (they see all of it first)
async function problemDetails() {
  const enc = await pickEncoder().catch(() => ({ name: 'unknown' }));
  const s = readSettings(), folders = await libFolders().catch(() => []);
  let gpu = '';
  try { const g = await app.getGPUInfo('basic'); gpu = (g.gpuDevice || []).map(d => `${d.vendorId.toString(16)}:${d.deviceId.toString(16)}${d.active ? ' (in use)' : ''}`).join(', '); } catch (e) { /* unknown */ }
  return {
    windows: `${os.version ? os.version() : 'Windows'} (${os.release()})`,
    gpu, encoder: enc.name,
    settings: [`folders: ${folders.map(f => f.kind).join(', ') || 'none'}`, `updates: ${s.updateMode || 'ask'}`, `deleting: ${s.deleteMode || 'recycle'}`].join('; '),
    log: anonymize(logTail(300)),
  };
}
const detailsText = d => [`App: ${APP_NAME} ${app.getVersion()}`, `Windows: ${d.windows}`, `Graphics: ${d.gpu || 'unknown'}`, `Video encoder: ${d.encoder}`, `Settings: ${d.settings}`, '', 'Log (the last few minutes):', d.log || '(empty)'].join('\n');
ipcMain.handle('problem-details', wrap(async () => { const d = await problemDetails(); return { text: detailsText(d), ready: !!REPORTS_URL }; }));
ipcMain.handle('problem-send', wrap(async (_e, o) => {
  const what = String((o && o.what) || '').trim().slice(0, 4000), doing = String((o && o.doing) || '').trim().slice(0, 2000);
  if (what.length < 5) throw new Error('Say what happened first.');
  const details = o && o.details ? await problemDetails() : null;
  const j = await postReport({ kind: 'problem', title: anonymize(what).split('\n')[0].slice(0, 80), what: anonymize(what), doing: anonymize(doing), details });
  log(`problem report #${j.number} sent`);
  return { number: j.number };
}));
// replies to the reports this PC sent (comments on their issues; ones starting with // are private)
let checkingReports = null;
async function checkReports() {
  if (!REPORTS_URL) return { reports: [] };
  if (checkingReports) return checkingReports;
  checkingReports = (async () => {
    const s = readSettings(), list = Array.isArray(s.reports) ? s.reports : [];
    for (const r of list) {
      if (r.state === 'closed' && Date.now() - (r.checked || 0) < 7 * 24 * 3600 * 1000) continue;
      try {
        const res = await net.fetch(`${REPORTS_URL}/replies?n=${r.n}&key=${encodeURIComponent(r.key)}`, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) continue;
        const j = await res.json();
        r.state = j.state === 'closed' ? 'closed' : 'open';
        r.replies = (Array.isArray(j.replies) ? j.replies : []).map(x => ({ body: String(x.body || '').slice(0, 8000), at: x.at }));
        r.checked = Date.now();
      } catch (e) { /* offline: try again later */ }
    }
    // (into the list as it is now: a report may have been sent, or replies read, while this waited)
    const fresh = readSettings();
    for (const r of Array.isArray(fresh.reports) ? fresh.reports : []) {
      const got = list.find(x => x.n === r.n);
      if (got && got.checked) Object.assign(r, { state: got.state, replies: got.replies, checked: got.checked });
    }
    writeSettings(fresh);
    return { reports: fresh.reports || [] };
  })().finally(() => { checkingReports = null; });
  return checkingReports;
}
const unread = list => list.reduce((n, r) => n + Math.max(0, (r.replies || []).length - (r.seen || 0)), 0);
function watchReports() {
  if (!REPORTS_URL) return;
  const tick = async () => { const { reports } = await checkReports(); if (win && !win.isDestroyed()) win.webContents.send('reports', unread(reports)); };
  setTimeout(tick, 20000);
  setInterval(tick, 30 * 60 * 1000);
}
ipcMain.handle('reports-list', wrap(async (_e, refresh) => {
  const list = refresh ? (await checkReports()).reports : (readSettings().reports || []);
  return { reports: list.map(r => ({ n: r.n, kind: r.kind, title: r.title, at: r.at, state: r.state, replies: r.replies || [], unread: Math.max(0, (r.replies || []).length - (r.seen || 0)) })), ready: !!REPORTS_URL, unread: unread(list) };
}));
ipcMain.handle('reports-seen', wrap(async () => {
  const s = readSettings();
  for (const r of s.reports || []) r.seen = (r.replies || []).length;
  writeSettings(s);
  return {};
}));
const RECORDERS = [
  [/steelseries|moments/i, 'SteelSeries Moments'], [/\bobs\b|obs[- ]studio/i, 'OBS Studio'], [/medal/i, 'Medal'],
  [/outplayed|overwolf/i, 'Outplayed (Overwolf)'], [/radeon|relive|\bamd\b/i, 'AMD Adrenalin'], [/captures/i, 'Xbox Game Bar'],
  [/shadowplay|nvidia/i, 'NVIDIA'], [/steam/i, 'Steam'], [/bandicam/i, 'Bandicam'], [/insights|plays\.tv/i, 'Insights Capture'],
];
function anonymize(text) {
  let t = String(text);
  const home = os.homedir(), user = (() => { try { return os.userInfo().username; } catch (e) { return ''; } })();
  const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (home) t = t.replace(new RegExp(esc(home), 'gi'), '%USERPROFILE%');
  // (web addresses of the app's files have it as "First%20Last")
  for (const u of new Set([user, encodeURIComponent(user), encodeURI(user)])) if (u.length >= 2) t = t.replace(new RegExp(esc(u), 'gi'), '%USERNAME%');
  // whatever else follows C:\\Users: another account, or the short form Windows' temp folder uses ("FIRSTL~1")
  return t.replace(/(\b[a-z]:[\\/]+users[\\/]+)(?!%USER|public\b)([^\\/:*?"<>|\r\n]+(?=[\\/])|[^\\/:*?"<>|\s]+)/gi, '$1%USERNAME%');
}
async function buildReport(dir) {
  if (!isDir(dir)) throw new Error("That folder isn't there.");
  const videos = [], others = new Set(), subdirsWithVideos = new Set();
  const walk = (d, depth) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < 3) walk(full, depth + 1); continue; }
      const ext = path.extname(e.name).slice(1).toLowerCase();
      if (VIDEO_EXT.includes(ext)) {
        let mtime = 0; try { mtime = fs.statSync(full).mtimeMs; } catch (er) { /* skip */ }
        videos.push({ full, rel: path.relative(dir, full), depth, mtime });
        if (depth > 0) subdirsWithVideos.add(path.relative(dir, full).split(path.sep)[0]);
      } else if (ext) others.add(ext);
    }
  };
  walk(dir, 0);
  if (!videos.length) throw new Error('There are no videos in that folder yet. Save a clip with it first.');
  videos.sort((a, b) => b.mtime - a.mtime);
  const atRoot = videos.filter(v => v.depth === 0).length;
  const layout = !subdirsWithVideos.size ? 'all videos directly in the folder'
    : atRoot ? 'some videos in subfolders, some directly in the folder' : `a subfolder per game (${subdirsWithVideos.size} subfolders)`;
  const lines = [
    `Folder: ${anonymize(dir)}`,
    `Layout: ${layout}`,
    `Videos: ${videos.length} (${[...new Set(videos.map(v => path.extname(v.full).slice(1).toLowerCase()))].join(', ')})`,
    'Example file names:',
    ...videos.slice(0, 3).map(v => '  ' + anonymize(v.rel)),
    `Other file types: ${others.size ? [...others].slice(0, 10).join(', ') : 'none'}`,
  ];
  try {
    const i = await ffInfo(videos[0].full);
    const v = i.video || '';
    const res = (v.match(/(\d{2,5}x\d{2,5})/) || [])[1] || '?', fps = (v.match(/([\d.]+) fps/) || [])[1];
    lines.push(`Newest video: ${(v.match(/^(\w+)/) || [])[1] || '?'}, ${res}${fps ? `, ${fps} fps` : ''}, ${Math.round(i.duration)} s`);
    lines.push(`Audio tracks: ${i.audio.length || 'none'}`);
    i.audio.forEach((t, n) => lines.push(`  ${n + 1}. ${[t.codec, t.channels, anonymize(t.title || t.handler || '')].filter(Boolean).join(', ')}`));
  } catch (e) { lines.push("Newest video: couldn't be read"); }
  const guess = (RECORDERS.find(([re]) => re.test(dir)) || [])[1] || '';
  return { recorder: guess, version: app.getVersion(), text: lines.join('\n') };
}
ipcMain.handle('report-build', wrap(async (_e, dir) => buildReport(cleanPath(dir))));
ipcMain.handle('report-send', wrap(async (_e, dir, recorder, text) => {
  // send exactly what was shown (re-anonymized in case it was edited)
  const name = anonymize(String(recorder || '').slice(0, 100)) || 'Unknown';
  await postReport({ kind: 'recorder', title: name, recorder: name, text: anonymize(String(text || '').slice(0, 20000)) });
  const s = readSettings();
  s.reportedFolders = [...new Set([...(s.reportedFolders || []), cleanPath(dir)])];
  writeSettings(s);
  return {};
}));
// the little "help add this" card: shown once per folder, until sent or closed
ipcMain.handle('report-card', wrap(async (_e, dir, action) => {
  const s = readSettings(), key = cleanPath(dir);
  const seen = [...(s.reportedFolders || []), ...(s.reportDismissed || [])].some(p => samePath(p, key));
  if (action === 'dismiss') { s.reportDismissed = [...new Set([...(s.reportDismissed || []), key])]; writeSettings(s); return {}; }
  return { show: !seen, reported: (s.reportedFolders || []).some(p => samePath(p, key)) };
}));
ipcMain.handle('report-folders', wrap(async () => {
  const s = readSettings();
  const list = (await libFolders()).filter(f => f.kind === 'folder' && !f.missing)
    .map(f => ({ path: f.path, reported: (s.reportedFolders || []).some(p => samePath(p, f.path)), guess: (RECORDERS.find(([re]) => re.test(f.path)) || [])[1] || '' }));
  return { folders: list };
}));

// ---------- window / lifecycle ----------

function argvFile(argv) {
  return argv.slice(app.isPackaged ? 1 : 2).find(a => !a.startsWith('--') && fs.existsSync(a) && fs.statSync(a).isFile());
}

// Tests on a PC someone is using (BACKSTAGE_QUIET = the desktop's window handle): the window stays
// below every other window, full screen too, and never takes focus; nothing is heard, the real clipboard
// is left alone (quietClip stands in for it) and no Explorer window opens.
const QUIET = app.isPackaged ? '' : process.env.BACKSTAGE_QUIET || '';
if (QUIET) app.commandLine.appendSwitch('mute-audio');
let quietClip = ''; // (the copied files, one per line, as on Linux; tests read and set it through global.quietClip)
if (QUIET) Object.defineProperty(global, 'quietClip', { get: () => quietClip, set: v => { quietClip = String(v); } });
// The window goes to the very bottom (SetWindowPos with HWND_BOTTOM). Putting it above the desktop's shell
// window isn't enough: on newer Windows 11 that window isn't at the bottom, and the test window stayed on top.
function showQuietly() {
  const bottom = done => {
    if (process.platform !== 'win32' || win.isDestroyed()) return done && done();
    const h = win.getNativeWindowHandle(), hwnd = h.length >= 8 ? h.readBigUInt64LE(0) : BigInt(h.readUInt32LE(0));
    execFile(sysTool('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command',
      `Add-Type -Name B -Namespace Q -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);'; [void][Q.B]::SetWindowPos([IntPtr]${hwnd}, [IntPtr]1, 0, 0, 0, 0, 0x13)`],
    { windowsHide: true, timeout: 15000 }, () => done && done());
  };
  win.setOpacity(0); // not seen until it's at the bottom
  win.showInactive();
  bottom(() => { if (!win.isDestroyed()) win.setOpacity(1); });
  const again = () => bottom();
  win.on('enter-full-screen', again); win.on('leave-full-screen', again); win.on('show', again);
}

function createWindow() {
  // size: last time's, else roomy enough for the library (sidebar + three cards a row), never
  // bigger than the screen
  const work = screen.getPrimaryDisplay().workAreaSize;
  const saved = readSettings().window || {};
  const onScreen = b => screen.getAllDisplays().some(d => {
    const a = d.workArea;
    return b.x < a.x + a.width - 100 && b.x + b.width > a.x + 100 && b.y >= a.y - 10 && b.y < a.y + a.height - 100;
  });
  const size = {
    width: Math.min(saved.width || 1500, work.width), height: Math.min(saved.height || 920, work.height),
  };
  if (Number.isFinite(saved.x) && Number.isFinite(saved.y) && onScreen({ ...size, x: saved.x, y: saved.y })) { size.x = saved.x; size.y = saved.y; }
  win = new BrowserWindow({
    ...size, minWidth: 980, minHeight: 640,
    ...(QUIET ? { show: false, focusable: false } : {}),
    backgroundColor: '#0a090c',
    title: APP_NAME,
    // the test build (run from source) gets an orange T badge so it stands out in the taskbar
    icon: path.join(__dirname, 'build', app.isPackaged ? 'icon.png' : 'icon-test.png'),
    autoHideMenuBar: true,
    // the app draws its own title bar (like Discord's); Windows still draws the window buttons
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0a090c', symbolColor: '#b5b4b9', height: TITLE_H },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // keep timers and playback running when the window is covered or in the background,
      // so the audio engine and video stay in sync (Chromium would otherwise throttle them)
      backgroundThrottling: false,
    },
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
  // mouse back/forward buttons (Windows sends them as app commands)
  win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward') win.webContents.send('nav', 'back');
    else if (cmd === 'browser-forward') win.webContents.send('nav', 'forward');
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (QUIET) showQuietly();
  else if (saved.maximized) win.maximize();
  // remember size, position and maximized for next time
  let saveTimer = null;
  const remember = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      // (full screen isn't the window's size: closed like that, it would open covering the screen from then on)
      if (!win || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
      const s = readSettings();
      const b = win.isMaximized() ? (s.window || {}) : win.getBounds();
      s.window = { x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() };
      writeSettings(s);
    }, 400);
  };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) win.on(ev, remember);
  win.webContents.on('console-message', e => {
    if (e.level === 'error') log('error (window):', String(e.message).slice(0, 1500));
  });
  win.webContents.on('render-process-gone', (_e, d) => { log('window crashed:', d && d.reason); if (!d || d.reason !== 'clean-exit') pageCrashed(); });
  // Windows is shutting down or signing out: quitting doesn't get to its last steps then
  win.on('session-end', saveAll);
  win.on('focus', lookForRecorders);
  log(`started ${APP_NAME} ${app.getVersion()} on Windows ${os.release()}${app.isPackaged ? '' : ' (test build)'}`);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // a video the app was started with (opened from Explorer)
  win.webContents.on('did-finish-load', () => { pageReady = true; if (pendingOpen) { openInWindow(pendingOpen); pendingOpen = null; } });
}
// The page went down (it was an empty window until the app was closed and opened by hand): it starts again by itself
// once. If that doesn't last, starting it over and over wouldn't help, so then it asks.
const CRASH_AGAIN = 10 * 60 * 1000;
let crashedAt = 0, restarted = false;
const leftExports = []; // exports that finished while there was no page to say so
let left = false, leftDone = null; // an export the page before was waiting for still runs; how it went, until a page is there to say it
function pageCrashed() {
  if (quitting || !win || win.isDestroyed()) return;
  pageReady = false;
  // what only that page could have closed or copied
  qtFiles.clear(); closeUnusedFds();
  if (fitJob) stopJob(fitJob);
  for (const j of going.values()) j.left = true;
  if (state.busy) left = true; else renamesLeft();
  const again = Date.now() - crashedAt < CRASH_AGAIN;
  crashedAt = Date.now();
  const start = () => { if (quitting || !win || win.isDestroyed()) return; restarted = true; win.webContents.reload(); };
  if (!again) { setTimeout(start, 200); return; }
  dialog.showMessageBox(win, {
    type: 'error', title: APP_NAME, message: `${APP_NAME} stopped working again.`,
    detail: 'Your clips and saved edits are safe. If this keeps happening, use Help > Report a Problem after starting again.',
    buttons: ['Start Again', `Close ${APP_NAME}`], defaultId: 0, cancelId: 1, noLink: true,
  }).then(r => { if (r.response === 0) start(); else app.quit(); });
}
const renamesLeft = () => { for (const j of [...pendingNames.values()]) renamePending(j.p); };
// asked by the page once it has started: was that after a crash, and is an export from before still running?
ipcMain.handle('restarted', () => { const r = { restarted, busy: left, done: leftDone, going: going.size, exports: leftExports.splice(0) }; restarted = false; leftDone = null; return r; });
const TITLE_H = 40;
let pendingOpen = null, pageReady = false;
async function openInWindow(f) {
  if (!pageReady) { pendingOpen = f; return; } // still starting: opened once it's ready
  try { const clip = await clipFor(f); if (win && !win.isDestroyed()) win.webContents.send('open', clip); } catch (e) { /* ignore */ }
}

// dev only: GPU engine test (tools/ isn't part of the installed app)
const engineTest = process.argv.includes('--engine-test');
if (engineTest) require('./tools/enginetest/main.js')();
const gotLock = engineTest || app.requestSingleInstanceLock();
if (engineTest) { /* the test sets up its own window */ } else if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', async (_e, argv) => {
    if (win && !QUIET) {
      if (win.isMinimized()) win.restore();
      // Windows often refuses to raise a window for another program's launch: pin it on top for a moment
      win.setAlwaysOnTop(true); win.show(); win.focus(); win.setAlwaysOnTop(false);
    }
    const f = argvFile(argv);
    if (f) openInWindow(f);
  });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    cleanCopies();
    // (some leave the app open for weeks)
    setInterval(() => { cleanCopies(); cleanLinks(); }, 6 * 3600 * 1000);
    setInterval(lookForDrives, 10000);
    setTimeout(cleanPictures, 20000);
    const f = argvFile(process.argv);
    if (f) pendingOpen = f;
    createWindow();
    setTimeout(cleanLinks, 8000);
    setupUpdates();
    watchReports();
  });
  // the graphics or sound process went down (a driver update, a crashed game): Windows' own event log is no help later
  app.on('child-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') log(`${d.type} process stopped: ${d.reason} (${d.exitCode})`); });
  app.on('window-all-closed', () => app.quit());
}
