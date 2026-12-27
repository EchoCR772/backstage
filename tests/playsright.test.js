// What went wrong without a word (the research of Dec 26): clips missing from a draft left out of what's made, a
// combined video of different frame rates read back at a wrong one, gunshots heard several times in slow motion, and
// the picture standing still when the sound device or the video decoder fails while it plays.
const { OUT, FF, launch, checker, gopLibrary } = require('./helpers.js');
const { near, ff, file, makeClips, frames, colour } = require('./colourclips.js');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { check, done } = checker('playsright');
const part = process.env.ONLY || '';

const settled = async w => { await w.waitForFunction(() => window.qtActivePath() && !window.qtFx.moving() && document.getElementById('qtstage').dataset.renderer); await w.waitForTimeout(400); };
const open = async (w, paths) => { await w.evaluate(async ps => { await window.startJoin(ps.map(p => L.data.clips.find(c => c.path === p))); }, paths); await settled(w); };
const noErrors = (errs, what) => check(!errs.length, 'no errors: ' + what, errs);
const made = ex => fs.readdirSync(ex).filter(f => /\.mp4$/.test(f)).map(f => path.join(ex, f));
const fresh = name => { const d = path.join(OUT, name); fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(path.join(d, 'Peak'), { recursive: true }); return d; };

async function missing() {
  const lib = makeClips('missinglib');
  const { app, w, errs, ex } = await launch({ name: 'missing', library: [lib] });
  w.setDefaultTimeout(8000);
  await open(w, [file.red, file.green, file.gold]);
  await w.evaluate(() => window.qtHide()); await w.waitForTimeout(400);
  fs.renameSync(file.green, path.join(OUT, 'missing-away.mp4'));
  await w.evaluate(async () => { L.dirty = true; await loadLibrary(); }); await w.waitForTimeout(400);
  await w.click('#draftsbtn'); await w.waitForTimeout(300); await w.click('.clip.draft'); await settled(w);
  const box = () => w.$eval('.modal', e => e.innerText.replace(/\s+/g, ' ')).catch(() => '');
  for (const [button, word] of [['#qtcopy', 'Copy'], ['#qtsave', 'Export']]) {
    await w.click(button); await w.waitForTimeout(400);
    const t = await box();
    check(/A clip is missing/.test(t) && /other 2\?/.test(t) && await w.$eval('.modal .mbtn.primary', e => e.textContent) === word, word + ' asks before it leaves a missing clip out', t);
    await w.click('.modal .mbtn >> text=Cancel'); await w.waitForTimeout(500);
    check(!(await w.$('.modal')) && !(await w.evaluate(() => document.getElementById('qt').classList.contains('busy'))) && !made(ex).length && await w.evaluate(() => window.qtJoin.items().length) === 2, 'Cancel makes nothing', made(ex));
  }
  await w.click('#qtsave'); await w.click('.modal .mbtn.primary');
  await w.waitForFunction(() => !document.getElementById('qt').classList.contains('busy') && /_combined/.test(document.querySelector('.qt-foot').textContent), null, { timeout: 40000 });
  const seen = made(ex).length === 1 ? frames(made(ex)[0]).map(colour) : [];
  check(seen.includes('red') && seen.includes('gold') && !seen.includes('green'), 'Export goes on with the other two', made(ex));
  noErrors(errs, 'missing clips');
  await app.close();
}

async function rates() {
  const lib = fresh('rateslib'), clip = {};
  let n = 0;
  for (const [k, r] of [['a30', 30], ['b30', 30], ['c30', 30], ['a60', 60], ['a165', 165]]) {
    clip[k] = path.join(lib, 'Peak', `Peak 2026.10.2${n} - 20.10.1${n++}.01.DVR.mp4`);
    ff(['-f', 'lavfi', '-i', `testsrc2=s=320x180:r=${r}:d=2`, '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=2', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', clip[k]]);
  }
  const { app, w, errs, ex } = await launch({ name: 'rates', library: [lib] });
  w.setDefaultTimeout(8000);
  for (const [keys, want] of [[['a30', 'b30', 'c30', 'a60'], 60], [['a60', 'a165'], 165], [['a30', 'b30'], 30]]) {
    const had = made(ex);
    await open(w, keys.map(k => clip[k]));
    await w.click('#qtsave');
    await w.waitForFunction(() => !document.getElementById('qt').classList.contains('busy') && /_combined/.test(document.querySelector('.qt-foot').textContent), null, { timeout: 40000 });
    await w.evaluate(() => window.qtHide()); await w.waitForTimeout(400);
    const f = made(ex).find(x => !had.includes(x)), secs = keys.length * 2;
    // the fast part, with something cut out so that it's made again
    const r = await w.evaluate(async ([p, s]) => { const i = await T.qtOpen(p); return { fps: i.info.topFps, out: await T.qtExport({ path: p, start: s - 2, end: s, as: 'video', dest: 'temp', audio: {}, fx: { layers: [{ id: 'cc1', type: 'cut', track: 0, start: s - 1.5, end: s - 1 }] } }) }; }, [f, secs]);
    check(r.fps === want, `${keys.join(' + ')} is read as ${want} fps`, r.fps);
    const times = r.out.ok ? frames(r.out.out).map(x => x.t) : [];
    check(near(times.length, want * 1.5, 3), 'and editing it keeps every frame of the fast one', [r.out.ok, times.length]);
  }
  noErrors(errs, 'frame rates');
  await app.close();
}

async function shots() {
  // eight shots, then a tone
  const SR = 48000, lib = fresh('shotslib'), at = [], x = new Float32Array(8 * SR);
  let s = 7919;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 31 - 1; };
  for (let k = 0; k < 8; k++) {
    const a = Math.round((0.2 + 0.45 * k + 0.05 * Math.abs(rnd())) * SR);
    at.push(a / SR);
    for (let j = 0, lp = 0; j < 0.3 * SR; j++) { lp += 0.5 * (rnd() - lp); x[a + j] += 0.9 * lp * Math.exp(-j / (0.015 * SR)); }
  }
  for (let i = 4 * SR; i < 8 * SR; i++) x[i] = 0.3 * Math.sin(2 * Math.PI * 440 * i / SR);
  const raw = path.join(OUT, 'shots.f32'), clip = path.join(lib, 'Peak', 'Peak 2026.10.20 - 20.10.10.01.DVR.mp4');
  fs.writeFileSync(raw, Buffer.from(x.buffer));
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=60:d=8', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', raw, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '320k', '-ac', '2', clip]);
  const sound = f => { const b = execFileSync(FF, ['-v', 'error', '-i', f, '-map', '0:a:0', '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 29 }); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3))); };
  // where something loud starts, in 2 ms steps
  const starts = y => {
    const h = 96, E = [], out = [];
    for (let i = 0; i + h <= y.length; i += h) { let e = 0; for (let j = 0; j < h; j++) e += y[i + j] ** 2; E.push(10 * Math.log10(e / h + 1e-12)); }
    const top = E.reduce((a, b) => Math.max(a, b));
    let last = -9;
    for (let i = 4; i < E.length; i++) if (E[i] > top - 25 && E[i] - Math.min(...E.slice(i - 4, i)) > 10 && i - last > 3) { out.push(i * h / SR); last = i; }
    return out;
  };
  const { app, w, errs } = await launch({ name: 'shots', library: [lib] });
  const exp = o => w.evaluate(([p, o]) => T.qtOpen(p).then(() => T.qtExport({ path: p, as: 'video', dest: 'temp', audio: {}, start: 0, end: 4, ...o })), [clip, o]);
  const heard = starts(sound(clip).subarray(0, 4 * SR));
  check(near(heard.length, 8, 1), 'eight shots in the clip', heard);
  for (const speed of [0.5, 0.25]) {
    const r = await exp({ speed }), y = r.ok ? sound(r.out) : new Float32Array(0), got = starts(y);
    const off = at.map(a => Math.min(...got.map(g => Math.abs(g - a / speed))));
    if (speed === 0.5) check(got.length >= 8 && got.length <= 10, 'the same eight at half speed, not repeated', got.length);
    check(near(y.length / SR, 4 / speed, 0.05) && off.every(d => d < 0.02 / speed), `each where it belongs at ${speed}x`, [y.length / SR, off]);
  }
  // a tone that slows down and speeds up again: no click where the parts meet, the same pitch, the right length
  const r = await exp({ start: 4.5, end: 7.5, fx: { layers: [{ id: 's1', type: 'speed', track: 0, start: 5.5, end: 6.5, rate: 0.5, ease: false }] } });
  const y = r.ok ? sound(r.out) : new Float32Array(SR), mid = y.subarray(0.1 * SR, y.length - 0.1 * SR);
  let step = 0, ups = 0;
  for (let i = 1; i < mid.length; i++) { step = Math.max(step, Math.abs(mid[i] - mid[i - 1])); if (mid[i - 1] < 0 && mid[i] >= 0) ups++; }
  check(near(y.length / SR, 4, 0.05) && step < 0.026 && near(ups / (mid.length / SR), 440, 3), 'a slow part in a tone: no click, the pitch stays', [y.length / SR, step, ups / (mid.length / SR)]);
  noErrors(errs, 'slow motion');
  await app.close();
}

async function failing() {
  const lib = path.join(OUT, 'failinglib');
  fs.rmSync(lib, { recursive: true, force: true }); fs.mkdirSync(path.join(lib, 'Deadlock'), { recursive: true });
  const clip = path.join(lib, 'Deadlock', 'Deadlock 2026.10.20 - 20.10.10.01.DVR.mp4');
  fs.copyFileSync(path.join(gopLibrary()[0], 'Deadlock', 'Deadlock 2026.10.20 - 20.10.10.01.DVR.mp4'), clip);
  const { app, w, errs } = await launch({ name: 'failing', library: [lib] });
  w.setDefaultTimeout(8000);
  const wait = ms => w.waitForTimeout(ms), t = () => w.evaluate(() => window.qtApi.t());
  await w.waitForFunction(() => window.ClipAudio);
  await w.evaluate(async () => {
    const P = window.ClipAudio.Session.prototype, play = P.play; P.play = function (...a) { window._session = this; return play.apply(this, a); };
    const G = (await import('./gpuplayer.mjs')).GpuPlayer.prototype, go = G.play; G.play = function (...a) { window._player = this; return go.apply(this, a); };
    // a decoder that fails at the frames of a moment (bad: { from, to, times }), as a real one does
    window.VideoDecoder = class extends VideoDecoder {
      constructor(i) { super(i); this.fail = i.error; }
      decode(c) {
        const b = window._bad, at = c.timestamp / 1e6;
        if (!b || !b.times || at < b.from || at >= b.to) return super.decode(c);
        b.times--; b.hit = (b.hit || 0) + 1;
        super.close();
        queueMicrotask(() => this.fail(new DOMException('Decoding error.', 'EncodingError')));
      }
    };
  });
  await w.click('#libgrid .clip'); await settled(w);
  const press = () => w.click('#qtplay');
  const from = async s => { if (await w.evaluate(() => !!(window._player && window._player.playing))) await press(); await w.evaluate(s => window.qtApi.seekTo(s), s); await wait(150); await press(); };

  // the sound device stops, and comes back
  const breakSound = () => w.evaluate(() => { const c = window._session.ctx; c.resume = () => new Promise(() => {}); return c.suspend(); });
  const mendSound = () => w.evaluate(() => { delete window._session.ctx.resume; });
  const sounding = () => w.evaluate(() => window._session.playing);
  await from(1); await wait(600);
  check(await sounding(), 'it plays');
  await breakSound(); const a = await t(); await wait(1500); const b = await t(); await wait(500); const c = await t();
  check(near(a, b, 1.2) && b - a > 0.2 && near(c - b, 0.5, 0.15) && !(await sounding()), 'without the sound device the picture goes on', [a, b, c]);
  check(/No sound/.test(await w.textContent('#qtstatus')), 'and it says so', await w.textContent('#qtstatus'));
  const pic = await w.evaluate(() => [window._player.lastShown, window.qtApi.t()]);
  check(near(pic[0], pic[1], 0.1), 'the picture is where the clock is', pic);
  await mendSound(); await wait(1000);
  const s = await w.evaluate(() => [window._session.playing, window._session.audible, window.qtApi.t()]);
  check(s[0] && near(s[1], s[2], 0.05) && s[2] > c + 0.7, 'the sound joins in when the device is back', s);
  // it never starts
  await press(); await breakSound(); await from(2); await wait(2300);
  const d = await t(); await wait(400);
  check(d > 2.3 && near(await t() - d, 0.4, 0.15) && !(await sounding()), "it plays without sound when the device won't start", [d, await t()]);
  await press(); await mendSound();
  await from(2); await wait(900);
  check(await sounding(), 'and with sound the next time');
  // paused while the device still starts
  await press();
  await w.evaluate(() => { const c = window._session.ctx, r = c.resume.bind(c); c.resume = () => new Promise(ok => setTimeout(() => r().then(ok), 700)); return c.suspend(); });
  await press(); await wait(200); await press(); await wait(1000);
  check(!(await sounding()), 'paused before the sound starts: it stays quiet');
  await mendSound();

  // the video decoder fails: once, and at a damaged spot
  for (const [what, bad] of [['once', { from: 3, to: 9, times: 1 }], ['at a damaged spot', { from: 3, to: 3.4, times: 99 }]]) {
    await from(2.2); await w.evaluate(b => { window._bad = b; }, bad);
    await w.evaluate(() => { const p = window._player, l = window._seen = []; const f = () => { l.push([p.lastShown, window.qtApi.t()]); if (window._seen === l) requestAnimationFrame(f); }; f(); });
    await wait(3800);
    const r = await w.evaluate(() => { const l = window._seen; window._seen = null; return { hit: window._bad.hit, last: l[l.length - 1], behind: Math.max(...l.map(x => x[1] - x[0])) }; });
    check(r.hit && near(r.last[0], r.last[1], 0.15) && r.behind < 2.5, `decoding fails ${what}: the picture goes on`, r);
    await w.evaluate(() => { window._bad = null; });
    await press();
  }

  // new decoders after the graphics restarted: what's cut out stays out
  await w.keyboard.press('e'); await wait(500);
  await w.evaluate(() => window.qtFx.setState({ layers: [{ id: 'cc1', type: 'cut', track: 0, start: 2, end: 5 }] })); await wait(300);
  await w.evaluate(() => window.qtApi.seekTo(1)); await wait(200); await w.click('#etlplay'); await wait(300);
  const shown = await w.evaluate(async () => { const p = window._player, l = []; p.again(); for (let k = 0; k < 120; k++) { await new Promise(r => requestAnimationFrame(r)); l.push(p.lastShown); } return l; });
  check(!shown.some(x => x > 2.05 && x < 4.95) && shown.some(x => x > 5), 'after the graphics restarted the cut out part stays out', shown.filter((x, i) => i % 10 === 0));
  noErrors(errs, 'failing devices');
  await app.close();
}

(async () => {
  for (const [k, f] of Object.entries({ missing, rates, shots, failing })) {
    if (part && part !== k) continue;
    try { await f(); } catch (e) { check(false, k + ' ran to the end', String(e.stack || e).slice(0, 600)); }
  }
  done();
  process.exit();
})();
