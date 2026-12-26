// The app keeps working, and keeps what was done, when things around it go wrong: a drive that's unplugged or full,
// internet that hangs, ffmpeg that never answers, a damaged clip, updates that fail, Windows shutting down.
const fs = require('fs');
const path = require('path');
const net = require('net');
const http = require('http');
const { spawn, spawnSync, execFileSync } = require('child_process');
const { launch, checker, ROOT, OUT, FIX, FF } = require('./helpers');

const { check, done } = checker('stability');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const v = await fn(); if (v) return v; } return fn(); };
const json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const only = process.env.ONLY; // one part by its name

const src = path.join(FIX, 'nv', 'Desktop', 'Desktop 2026.10.27 - 15.36.33.06.DVR.mp4');
const home = path.join(OUT, 'stablelib');
fs.rmSync(home, { recursive: true, force: true });
let made = 0;
const put = (dir, name) => {
  const f = path.join(home, dir, name), t = Date.now() / 1000 - 3 * 86400 + made++ * 60;
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(src, f); fs.utimesSync(f, t, t);
  return f;
};
const tools = r => ({
  T: (fn, ...a) => r.w.evaluate(([fn, a]) => window.trimmer[fn](...a), [fn, a]),
  count: () => r.w.evaluate(() => (L.data ? L.data.clips.length : -1)),
  toast: () => r.w.evaluate(() => { const t = document.getElementById('libtoast'); return t.classList.contains('show') ? t.textContent : ''; }),
  saved: p => (json(path.join(r.ud, 'edits.json')) || {})[path.resolve(p).toLowerCase()],
});

// ---- the everyday window ----
async function main() {
  const sent = [];
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => { if (req.method === 'POST') sent.push(b); res.setHeader('content-type', 'application/json'); res.end('{"number":1,"key":"k","replies":[]}'); }); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const usb = path.join(home, 'usb'), away = path.join(home, 'usb-away');
  put('nv', 'Peak/Peak 2026.12.01 - 10.10.10.01.DVR.mp4');
  const A = put('nv', 'Ark/Ark 2026.12.01 - 10.11.10.01.DVR.mp4');
  put('usb', 'Halo/Halo 2026.12.01 - 10.12.10.01.DVR.mp4');
  const run = await launch({ name: 'stability', library: [path.join(home, 'nv'), usb], env: { BACKSTAGE_REPORT_URL: `http://127.0.0.1:${srv.address().port}` } });
  const { app, w, ud } = run, { T, count, toast, saved } = tools(run);
  try {
    // a drive that's unplugged, and plugged in again
    check(await count() === 3, 'three clips to start with', await count());
    fs.renameSync(usb, away);
    check(await until(async () => await count() === 2, 14000), "an unplugged drive's clips go", await count());
    fs.renameSync(away, usb);
    check(await until(async () => await count() === 3, 14000), 'plugged in again: they come back by themselves', await count());
    put('usb', 'Halo/Halo 2026.12.01 - 10.13.10.01.DVR.mp4');
    check(await until(async () => await count() === 4, 8000), 'and new clips on it show up', await count());

    // a recording in progress: read once it's done (or every 30 s), not every 2 s
    await app.evaluate(({ ipcMain }) => { const h = ipcMain._invokeHandlers.get('lib-scan'); global.scans = 0; ipcMain.removeHandler('lib-scan'); ipcMain.handle('lib-scan', (...a) => { global.scans++; return h(...a); }); });
    const rec = path.join(home, 'nv', 'Peak', 'Peak 2026.12.24 - 10.10.10.10.DVR.mp4'), fd = fs.openSync(rec, 'w');
    for (const end = Date.now() + 9000; Date.now() < end; await sleep(100)) fs.writeSync(fd, Buffer.alloc(20000, 1));
    const during = await app.evaluate(() => global.scans);
    fs.closeSync(fd);
    check(during <= 2, 'recording for 9 seconds: the library is read once or twice, not over and over', during);
    const size = fs.statSync(rec).size;
    check(await until(() => w.evaluate(([p, n]) => L.data.clips.some(c => c.path === p && c.size === n), [rec, size]), 8000), 'and once more when it stops, for its full size');

    // a full drive: nothing done meanwhile is lost
    await T('qtEdit', A, { in: 0.2, out: 1, dur: 3, audio: {} }); await until(() => saved(A));
    await app.evaluate((_e, ud) => {
      const fs = process.getBuiltinModule('fs'), was = fs.openSync;
      global.space = () => { fs.openSync = was; };
      fs.openSync = (f, mode, ...a) => { if (/^w/.test(String(mode)) && String(f).startsWith(ud)) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); return was(f, mode, ...a); };
    }, ud);
    await T('qtEdit', A, { in: 0.5, out: 1.5, dur: 3, audio: {} });
    await T('settingsSet', { skip: 15 });
    const told = await until(toast, 3000);
    check(/drive is full/.test(told), "a full drive: it says changes aren't saved yet", told);
    check((await T('settingsGet')).skip === 15, 'a setting changed on a full drive holds');
    await app.evaluate(() => global.space());
    check(await until(() => { const e = saved(A); return e && (e.in || (e.edit && e.edit.in)) === 0.5; }, 8000), 'saved by itself once there is space again', saved(A));
    check(await until(() => (json(path.join(ud, 'settings.json')) || {}).skip === 15, 8000), 'the setting too');

    // a picture that was only half written once
    const png = 'data:image/png;base64,' + Buffer.alloc(3000, 7).toString('base64');
    const { name } = await T('fxPng', png), pic = path.join(ud, 'fx', name);
    fs.writeFileSync(pic, '');
    await T('fxPng', png);
    check(fs.statSync(pic).size === 3000, 'an empty picture file left by a full drive is written again', fs.statSync(pic).size);

    // updates
    const upd = (u) => app.evaluate(({ BrowserWindow }, u) => BrowserWindow.getAllWindows()[0].webContents.send('update', u), u);
    await w.evaluate(() => { document.getElementById('libtoast').className = ''; });
    await upd({ state: 'downloading', version: '9.9.9', progress: 3, mode: 'ask' }); await sleep(100);
    await upd({ state: 'available', version: '9.9.9', progress: 3, mode: 'ask', failed: true, error: "The connection didn't work." });
    check(/Couldn't download the update/.test(await until(toast, 2000)), 'a download that fails says so', await toast());
    await app.evaluate(({ ipcMain }) => { global.installs = 0; global.answer = {}; ipcMain.removeHandler('update-install'); ipcMain.handle('update-install', () => { global.installs++; return global.answer; }); });
    await upd({ state: 'ready', version: '9.9.9', mode: 'ask' });
    await w.evaluate(() => { window.leaveWas = window.qtCanClose; window.qtCanClose = async () => false; });
    await w.click('#updbtn'); await sleep(300);
    check(await app.evaluate(() => global.installs) === 0, "Restart to update waits while there's an unsaved edit to decide on");
    await w.evaluate(() => { window.qtCanClose = window.leaveWas; });
    await app.evaluate(() => { global.answer = { busy: true }; });
    await w.click('#updbtn');
    check(/export is still running/.test(await until(async () => /export/.test(await toast()) && toast(), 2000)), "and doesn't cut off an export", await toast());
    await upd({ state: 'none', mode: 'ask' });

    // other people's names in a report
    const what = String.raw`It broke at file:///C:/Users/John%20Smith/Videos/a.mp4 and C:\Users\JOHNSM~1\AppData\x and C:\\Users\\John Smith\\y`;
    await T('problemSend', { what, doing: '', details: false });
    check(sent.length === 1 && !/john/i.test(sent[0]) && /Videos\/a\.mp4/.test(sent[0]), 'Windows user names are taken out of a report however they are written', sent[0]);

    // full screen isn't the window's size
    const before = json(path.join(ud, 'settings.json')).window;
    await app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]; b.isFullScreen = () => true; b.setBounds({ x: 0, y: 0, width: 1420, height: 890 }); });
    await sleep(1500);
    const after = json(path.join(ud, 'settings.json')).window;
    check(JSON.stringify(before) === JSON.stringify(after), "the size of a full screen window isn't remembered", { before, after });

    // Windows shuts down: only a moment is left to save
    await T('qtEdit', A, { in: 0.7, out: 1.7, dur: 3, audio: {} });
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].emit('session-end'); });
    check(saved(A) && JSON.stringify(saved(A)).includes('0.7'), 'Windows shutting down: the last edit is saved at once', saved(A));

    check(!run.errs.length, 'no errors on the page', run.errs);
  } finally { await app.close(); srv.close(); }
}

// ---- nothing answers: the internet, or ffmpeg ----
async function stuck() {
  if (process.platform === 'win32') return; // the stand-in for ffmpeg is a shell script
  const lib = path.join(home, 'slow'), fake = path.join(home, 'ffmpeg-stuck'), secs = 86400 + process.pid;
  for (let i = 0; i < 8; i++) put('slow', `Peak/${i > 4 ? 'stuck' : 'good'}${i}.mp4`); // the newest first in line
  fs.writeFileSync(fake, `#!/bin/sh\ncase "$*" in *stuck*) exec sleep ${secs};; esac\nexec ${FF} "$@"\n`, { mode: 0o755 });
  const alive = () => spawnSync('pgrep', ['-f', `sleep ${secs}`]).status === 0;
  const ud = path.join(OUT, 'profile-stability-slow');
  fs.rmSync(ud, { recursive: true, force: true }); fs.mkdirSync(path.join(ud, 'fx'), { recursive: true });
  fs.writeFileSync(path.join(ud, '.migrated'), '');
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ renameFiles: false }));
  // last week's list of games, and pictures from edits: two old ones, one of them still used
  const list = path.join(ud, 'games.json'), long = Date.now() / 1000 - 40 * 86400;
  fs.writeFileSync(list, JSON.stringify({ v: 2, games: [['1', 'a', 'peak.exe', 'PEAK']] })); fs.utimesSync(list, long, long);
  const [used, unused, fresh] = ['a', 'b', 'c'].map(c => path.join(ud, 'fx', c.repeat(40) + '.png'));
  for (const f of [used, unused, fresh]) fs.writeFileSync(f, 'x');
  for (const f of [used, unused]) fs.utimesSync(f, long, long);
  fs.writeFileSync(path.join(ud, 'edits.json'), JSON.stringify({ '/x.mp4': { in: 0, out: 1, fx: { layers: [{ file: path.basename(used) }] } } }));
  const conns = new Set(), hole = net.createServer(s => { conns.add(s); s.on('error', () => {}); });
  await new Promise(r => hole.listen(0, '127.0.0.1', r));
  const t0 = Date.now();
  const run = await launch({ name: 'stability-slow', library: [lib], keepProfile: true, env: { BACKSTAGE_FFMPEG: fake },
    args: [`--host-resolver-rules=MAP * 127.0.0.1:${hole.address().port}`, '--no-proxy-server'] });
  const { app, w } = run;
  try {
    const at = await w.evaluate(() => performance.now()); // (launch waits 1.2 s after the first card)
    check(at < 1200 + 3300, "internet that hangs doesn't hold up the library when there's last week's list", Math.round(at));
    check(await w.evaluate(() => L.data.games.some(g => g.key === 'app:1')), 'and the list is used', await w.evaluate(() => L.data.games.map(g => g.key)));
    const pictures = () => w.evaluate(() => [...document.querySelectorAll('#libgrid .clip')].filter(c => /good/.test(c.textContent) && c.querySelector(':scope > img[src*="thumbs"]')).length);
    check(await until(async () => await pictures() === 5, 45000), 'ffmpeg stuck on three clips: the others get their pictures', await pictures());
    await until(() => !fs.existsSync(unused), Math.max(0, 26000 - (Date.now() - t0)));
    check(!fs.existsSync(unused) && fs.existsSync(used) && fs.existsSync(fresh), "pictures no edit has used for a month are cleaned up, others stay", [used, unused, fresh].map(f => fs.existsSync(f)));
    put('slow', 'Peak/stuck9.mp4');
    await until(() => w.evaluate(() => L.data.clips.length === 9), 8000);
    w.evaluate(p => { window.trimmer.libThumb(p); }, path.join(lib, 'Peak', 'stuck9.mp4')).catch(() => {});
    check(await until(alive, 5000), '(one is running)');
  } finally { await app.close(); hole.close(); for (const s of conns) s.destroy(); }
  await sleep(500);
  check(!alive(), 'closing the app ends ffmpeg too');
  spawnSync('pkill', ['-f', `sleep ${secs}`]);
}

// ---- a Videos folder that's gone (moved to a drive that isn't there) ----
async function videos() {
  // (on Windows the PC's own NVIDIA, Discord and Encore folders would join this library: the list would hold more than this clip)
  if (process.platform === 'win32') return;
  put('own', 'Peak/Peak 2026.12.01 - 10.10.10.01.DVR.mp4');
  const ud = path.join(OUT, 'profile-stability-videos');
  fs.rmSync(ud, { recursive: true, force: true }); fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, '.migrated'), '');
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ renameFiles: false, renameAsked: true, folders: [path.join(home, 'own')] }));
  const run = await launch({ name: 'stability-videos', library: [], keepProfile: true, ownExports: false }), { T } = tools(run);
  try {
    await run.app.evaluate(({ app }) => { const was = app.getPath.bind(app); app.getPath = n => { if (n === 'videos') throw new Error("Failed to get 'videos' path"); return was(n); }; });
    const s = await T('settingsGet'), l = await T('libScan');
    check(s.ok && l.ok && l.clips.length === 1, 'without a Videos folder the library and Settings still open', { settings: s.error, library: l.error });
  } finally { await run.app.close(); }
}

// ---- a clip opened from Windows while the app is still starting ----
async function second() {
  put('two', 'Peak/Peak 2026.12.01 - 10.10.10.01.DVR.mp4');
  const file = put('outside', 'side.mp4'), ud = path.join(OUT, 'profile-stability-two');
  const starting = launch({ name: 'stability-two', library: [path.join(home, 'two')] });
  if (process.platform === 'win32') { await (await starting).app.close(); return; } // (the lock below is a file only on Linux)
  await until(() => { try { fs.lstatSync(path.join(ud, 'SingletonLock')); return true; } catch (e) { return false; } });
  spawn(require(path.join(ROOT, 'node_modules', 'electron')), [ROOT, '--user-data-dir=' + ud, file], { env: { ...process.env, ELECTRON_DISABLE_SANDBOX: '1' }, stdio: 'ignore' });
  const { app, w } = await starting;
  const open = () => w.evaluate(() => window.qtActivePath());
  check(await until(async () => await open() === file, 5000), 'a clip opened while the app is starting opens once it has', await open());
  await app.close();
}

// ---- the graphics process stops ----
async function graphics() {
  put('gpu', 'Peak/Peak 2026.12.01 - 10.10.10.01.DVR.mp4');
  const { app, w, ud } = await launch({ name: 'stability-gpu', library: [path.join(home, 'gpu')], gpu: true });
  try {
    await w.evaluate(() => window.openQuickTrim(L.data.clips[0]));
    await w.waitForFunction(() => document.getElementById('qtstage').dataset.renderer && !document.getElementById('qttot').textContent.startsWith('0:00'), null, { timeout: 15000 });
    await sleep(1200);
    const webgpu = await w.evaluate(() => document.getElementById('qtstage').dataset.renderer) === 'webgpu';
    // how light the picture is: 0 = black
    const light = async () => {
      const b64 = (await w.locator('#qtview').screenshot()).toString('base64');
      return w.evaluate(async b => {
        const i = await createImageBitmap(new Blob([Uint8Array.from(atob(b), c => c.charCodeAt(0))])), c = new OffscreenCanvas(32, 18), x = c.getContext('2d');
        x.drawImage(i, 0, 0, 32, 18);
        const d = x.getImageData(8, 4, 16, 10).data; let n = 0;
        for (let k = 0; k < d.length; k += 4) n += d[k] + d[k + 1] + d[k + 2];
        return n / (d.length / 4 * 3);
      }, b64).catch(() => -1);
    };
    const was = await light();
    process.kill(await app.evaluate(({ app }) => app.getAppMetrics().find(p => p.type === 'GPU').pid), 'SIGKILL');
    await sleep(1500);
    if (webgpu) check(await until(async () => Math.abs(await light() - was) < 3, 8000) && was > 5, "the clip's picture comes back after the graphics process stopped", { was, now: await light() });
    check(/GPU process stopped/.test(fs.readFileSync(path.join(ud, 'logs', 'app.log'), 'utf8')), 'and the log says it did');
  } finally { await app.close(); }
}

// ---- odd clips, without the app ----
async function clips() {
  // an audio frame said to be 3 GB long, in a process of its own (reading it ends the process)
  const b = fs.readFileSync(src), bad = path.join(home, 'damaged.mp4');
  const kids = (o, to) => { const r = []; while (o + 8 <= to) { const l = b.readUInt32BE(o); if (l < 8) break; r.push({ t: b.toString('latin1', o + 4, o + 8), o, e: o + l }); o += l; } return r; };
  const at = (box, t) => kids(box.o + 8, box.e).find(x => x.t === t);
  let changed = false;
  for (const trak of kids(kids(0, b.length).find(x => x.t === 'moov').o + 8, kids(0, b.length).find(x => x.t === 'moov').e).filter(x => x.t === 'trak')) {
    const mdia = at(trak, 'mdia');
    if (b.toString('latin1', at(mdia, 'hdlr').o + 16, at(mdia, 'hdlr').o + 20) !== 'soun') continue;
    b.writeUInt32BE(3e9, at(at(at(mdia, 'minf'), 'stbl'), 'stsz').o + 20 + 4 * 3); changed = true; break;
  }
  fs.mkdirSync(home, { recursive: true }); fs.writeFileSync(bad, b);
  const r = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(ROOT, 'silence.js'))}).provenSilent(${JSON.stringify(bad)}).then(x => console.log('answer', JSON.stringify(x)))`], { encoding: 'utf8' });
  check(changed && r.status === 0 && /^answer \[(null|true)/.test(r.stdout), "a clip whose index points outside the file doesn't bring the app down", { status: r.status, signal: r.signal, out: r.stdout });

  // planning a smart cut of a very long recording lets the rest of the app work in between
  const long = path.join(home, 'long.mp4');
  execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=s=64x64:r=60:d=600', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '120', '-bf', '0', '-pix_fmt', 'yuv420p', long]);
  const smart = require(path.join(ROOT, 'smartcut.js')), info = { codec: 'h264', fps: 60, duration: 600 };
  await smart.plan(long, info, 0.5, 10); // (loads the reader)
  let turns = 0, on = true;
  const spin = () => { turns++; if (on) setImmediate(spin); };
  setImmediate(spin);
  const p = await smart.plan(long, info, 0.5, 599.2); on = false;
  check(p && p.frames > 30000 && turns >= 10, 'planning a smart cut of a long recording takes breaks', { turns, frames: p && p.frames });
}

(async () => {
  const parts = { main, stuck, videos, second, graphics, clips };
  const go = async n => { if (only && only !== n) return; try { await parts[n](); } catch (e) { check(false, `${n} ran to the end`, String(e && e.stack || e).slice(0, 500)); } };
  const slow = go('stuck'); // mostly waiting
  for (const n of ['main', 'clips', 'videos', 'second', 'graphics']) await go(n);
  await slow;
  done();
  process.exit(process.exitCode || 0);
})();
