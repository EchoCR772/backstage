// Shared setup for the end-to-end tests: launches the app with Playwright against the fake clip
// library in tests/fixtures, with its own throwaway profile and exports folder in tests/out.
const { _electron } = require('playwright');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(__dirname, 'out');
// ffmpeg for making and checking files: the system one where there is one (Linux: ffmpeg-static's build
// crashes on MPEG-TS), else the app's own. No ffprobe is needed: probe() reads what ffmpeg prints.
const FF = process.env.BACKSTAGE_FFMPEG || (fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : require(path.join(ROOT, 'node_modules', 'ffmpeg-static')));
// the parts of ffprobe's JSON the tests use: format.duration, and per stream codec_type, width, height,
// tags.handler_name and (packets: true) nb_read_packets
function probe(f, { packets = false } = {}) {
  const { spawnSync } = require('child_process');
  const err = String(spawnSync(FF, ['-hide_banner', '-i', f], { maxBuffer: 1 << 26 }).stderr);
  if (!/Input #0/.test(err)) throw new Error('ffmpeg could not read ' + f + ': ' + err.trim().split(/\r?\n/).pop());
  const d = err.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const streams = [];
  let cur = null;
  for (const l of err.split(/\r?\n/)) {
    const m = l.match(/^\s*Stream #0:(\d+)\S*: (Video|Audio|Subtitle|Data|Attachment): (.*)$/);
    if (m) {
      const wh = m[2] === 'Video' && m[3].match(/, (\d{2,5})x(\d{2,5})\b/);
      cur = { index: +m[1], codec_type: m[2].toLowerCase(), tags: {} };
      if (wh) { cur.width = +wh[1]; cur.height = +wh[2]; }
      streams.push(cur);
      continue;
    }
    const t = cur && l.match(/^\s{6,}([A-Za-z_]+)\s*: (.*)$/);
    if (t) cur.tags[t[1]] = t[2];
    else if (/^\s{0,3}\S/.test(l)) cur = null;
  }
  if (packets) {
    const out = String(require('child_process').execFileSync(FF, ['-v', 'error', '-i', f, '-map', '0', '-c', 'copy', '-f', 'framecrc', '-'], { maxBuffer: 1 << 28 }));
    const n = {};
    for (const l of out.split(/\r?\n/)) { const m = l.match(/^\s*(\d+),/); if (m) n[m[1]] = (n[m[1]] || 0) + 1; }
    for (const s of streams) s.nb_read_packets = String(n[s.index] || 0);
  }
  return { streams, format: { duration: d ? String(+d[1] * 3600 + +d[2] * 60 + +d[3]) : 'N/A' } };
}
const FIX = path.join(__dirname, 'fixtures');
const LIB = [path.join(FIX, 'nv'), path.join(FIX, 'dc')];

// a big library for scrolling tests: copies of one small clip under many NVIDIA-style names
function bigLibrary(n = 64) {
  const dir = path.join(OUT, 'biglib', 'nv');
  const src = path.join(FIX, 'nv', 'Desktop', 'Desktop 2026.10.27 - 15.36.33.06.DVR.mp4');
  for (let i = 0; i < n; i++) {
    const game = ['Peak', 'Destiny 2', 'Deadlock', 'Desktop'][i % 4];
    const d = new Date(2026, 9, 28 - (i % 27), i % 24, i % 60, i % 60);
    const p2 = x => String(x).padStart(2, '0');
    const f = path.join(dir, game, `${game} ${d.getFullYear()}.${p2(d.getMonth() + 1)}.${p2(d.getDate())} - ${p2(d.getHours())}.${p2(d.getMinutes())}.${p2(d.getSeconds())}.${p2(i)}.DVR.mp4`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    if (!fs.existsSync(f)) fs.copyFileSync(src, f);
  }
  return [dir];
}

// a 12 s clip with a keyframe every second and two audio tracks (NVIDIA-style separate tracks)
function gopLibrary() {
  const dir = path.join(OUT, 'goplib', 'nv', 'Deadlock');
  const f = path.join(dir, 'Deadlock 2026.10.20 - 20.10.10.01.DVR.mp4');
  if (!fs.existsSync(f)) {
    fs.mkdirSync(dir, { recursive: true });
    require('child_process').execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=12',
      '-f', 'lavfi', '-i', 'sine=f=440:d=12', '-f', 'lavfi', '-i', 'sine=f=880:d=12', '-map', '0', '-map', '1', '-map', '2',
      '-c:v', 'libx264', '-g', '30', '-bf', '2', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-metadata:s:a:0', 'handler_name=SoundHandle', '-metadata:s:a:1', 'handler_name=SoundHandle', f]);
  }
  return [path.dirname(dir)];
}

// On a Windows PC someone is using, test windows open on the rightmost monitor that isn't the main one
//. The place is written into the profile before the app starts, so the window is never on
// the main monitor, not even for a moment. No other monitor: nothing changes. BACKSTAGE_QUIET (below)
// keeps it below every other window and from ever taking focus from a game or from typing. Returns the
// value for it.
let sideSpot, desktop = '1';
function placeWindow(ud) {
  if (process.platform !== 'win32') return '';
  if (sideSpot === undefined) {
    const out = require('child_process').execFileSync('powershell', ['-NoProfile', '-Command',
      'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens | ? { -not $_.Primary } | sort { $_.Bounds.X } | select -Last 1 | % { "$($_.WorkingArea.X),$($_.WorkingArea.Y)" }; (Add-Type -PassThru -Name Desk -Namespace W -MemberDefinition \'[DllImport("user32.dll")] public static extern IntPtr GetShellWindow();\')::GetShellWindow().ToInt64()'], { encoding: 'utf8', windowsHide: true }).trim();
    const lines = out.split(/\r?\n/), spot = lines.find(l => l.includes(',')), [x, y] = (spot || '').split(',').map(Number);
    desktop = lines[lines.length - 1];
    sideSpot = spot ? { x: x + 20, y: y + 20, width: 1500, height: 920, maximized: false } : null;
  }
  if (!sideSpot) return desktop;
  fs.mkdirSync(ud, { recursive: true });
  const f = path.join(ud, 'settings.json');
  const s = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
  fs.writeFileSync(f, JSON.stringify({ ...s, window: sideSpot }));
  if (!fs.existsSync(path.join(ud, '.migrated'))) fs.writeFileSync(path.join(ud, '.migrated'), ''); // or the old Clip Editor's settings would replace these
  return desktop;
}

// first: what shows once the library is there ('.libempty' for one without clips)
// args: more for Electron itself (['-r', script]); env: more for its environment
// ownExports false: exports go next to their clip, as in the real app (copy the library to tests/out first)
async function launch({ name = 'run', library = LIB, gpu = false, keepProfile = false, ownExports = true, first = '.clip', args = [], env = {} } = {}) {
  const ud = path.join(OUT, 'profile-' + name);
  const ex = path.join(OUT, 'exports-' + name);
  if (!keepProfile) fs.rmSync(ud, { recursive: true, force: true });
  fs.rmSync(ex, { recursive: true, force: true });
  fs.mkdirSync(ex, { recursive: true });
  // renaming a clip renames its file by default: never in the fixtures. Tests for it use their own library and turn it on
  if (!keepProfile) { fs.mkdirSync(ud, { recursive: true }); fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ renameFiles: false })); fs.writeFileSync(path.join(ud, '.migrated'), ''); }
  const quiet = placeWindow(ud);
  // software WebGPU in a headless container; without these flags the player uses its 2D fallback
  const gpuFlags = gpu ? ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-webgpu-adapter=swiftshader'] : [];
  const app = await _electron.launch({
    executablePath: require(path.join(ROOT, 'node_modules', 'electron')),
    // a window that's fully covered would stop drawing
    args: [...args, ROOT, '--user-data-dir=' + ud, ...(quiet ? ['--disable-features=CalculateNativeWinOcclusion'] : []), ...gpuFlags],
    env: { ...process.env, ELECTRON_DISABLE_SANDBOX: '1', BACKSTAGE_QUIET: quiet, BACKSTAGE_LIBRARY: library.join(path.delimiter), ...(ownExports ? { BACKSTAGE_EXPORTS: ex } : {}),
      // the Linux ffmpeg-static build crashes on MPEG-TS (smart cut); the system one is fine
      ...(process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg') ? { BACKSTAGE_FFMPEG: '/usr/bin/ffmpeg' } : {}), ...env },
  });
  const w = await app.firstWindow();
  const errs = [];
  w.on('pageerror', e => { errs.push(String(e.stack || e).slice(0, 400)); if (process.env.CT_TRACE) console.log('PAGEERROR', String(e.stack || e).slice(0, 800)); });
  w.on('console', m => { if (m.type() === 'error' && !/No available adapters/.test(m.text())) errs.push('console: ' + m.text()); });
  await w.setViewportSize({ width: 1500, height: 920 });
  // closing at the end never stops on the editor's unsaved-changes question
  const close = app.close.bind(app);
  app.close = async () => { await w.evaluate(() => { window.qtDirty = () => false; }).catch(() => {}); return close(); };
  await w.waitForSelector(first, { timeout: 20000 });
  await w.waitForTimeout(1200);
  return { app, w, errs, ud, ex };
}

// tiny assertion helper: collects failures instead of stopping at the first
function checker(testName) {
  const fails = [];
  const check = (ok, what, got) => { if (process.env.CT_TRACE) console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) fails.push(`${what}${got !== undefined ? ` (got ${JSON.stringify(got)})` : ''}`); };
  const done = () => {
    if (fails.length) { console.log(`FAIL ${testName}\n  - ` + fails.join('\n  - ')); process.exitCode = 1; }
    else console.log(`PASS ${testName}`);
  };
  return { check, done };
}

// open the Discord "Destiny 2" fixture clip (has Discord-style multi-track audio) in the editor
async function openDiscordClip(w) {
  await w.click('.game:has-text("Destiny 2")'); await w.waitForTimeout(500);
  await w.click('.clip:has(.csrc.discord) >> nth=0');
  await w.waitForSelector('#qt.on', { timeout: 5000 });
  await w.waitForFunction(() => document.getElementById('qtstage').dataset.renderer, null, { timeout: 15000 });
  await w.waitForTimeout(1200);
}

module.exports = { ROOT, OUT, FF, probe, FIX, LIB, bigLibrary, gopLibrary, launch, placeWindow, checker, openDiscordClip };
