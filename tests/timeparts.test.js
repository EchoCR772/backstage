// Dec 26, 2026: parts of a clip that are cut out, and freezes (renderer/timemap.js). What both features stand on: the
// map itself, the export and the preview. The buttons have their own tests (cutout, freeze).
const { spawnSync } = require('child_process');
const { launch, checker, gopLibrary, FF, probe } = require('./helpers');
const TimeMap = require('../renderer/timemap.js');

const dur = f => +probe(f).format.duration;
const level = (file, from, len) => {
  const r = spawnSync(FF, ['-hide_banner', '-ss', String(from), '-t', String(len), '-i', file, '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = String(r.stderr).match(/mean_volume: (-?[\d.]+) dB/);
  return m ? +m[1] : -99;
};
const grey = f => {
  const b = spawnSync(FF, ['-v', 'error', '-i', f, '-map', '0:v:0', '-vf', 'scale=64:36,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 }).stdout;
  const n = 64 * 36, out = [];
  for (let o = 0; o + n <= b.length; o += n) out.push(b.subarray(o, o + n));
  return out;
};
const bestMatch = (fr, src) => {
  let best = -1, bd = Infinity;
  src.forEach((s, i) => { let d = 0; for (let k = 0; k < fr.length; k++) { const x = fr[k] - s[k]; d += x * x; } if (d < bd) { bd = d; best = i; } });
  return best;
};
const near = (a, b, d = 0.002) => Math.abs(a - b) <= d;

(async () => {
  const { check, done } = checker('timeparts');
  // ---------- the map ----------
  const cut = { type: 'cut', start: 3, end: 7 }, hold = { type: 'freeze', start: 8.01, end: 8.02, len: 1.5 };
  let m = TimeMap.build([cut], 1, 12);
  check(near(m.outDur, 8) && !m.identity, 'a cut takes its length off', m.outDur);
  check(near(m.toOut(5), 3) && near(m.toOut(7), 3) && near(m.toClip(3), 7) && near(m.toClip(2.9), 2.9) && near(m.toClip(4), 8), 'on the timeline 3 s is where the clip goes on at 7 s');
  check(m.between(2, 8).length === 2 && m.between(4, 6).length === 0, 'nothing of it is left to play');
  m = TimeMap.build([cut, hold], 1, 12);
  check(near(m.outDur, 9.49) && near(m.toOut(8.02) - m.toOut(8.01), 1.5), 'a freeze adds its length', m.outDur);
  check([4.2, 4.7, 5.4].every(o => near(m.toOut(m.toClip(o)), o)) && m.holdAt(m.toClip(4.7)), 'every moment of a freeze has its own time');
  m = TimeMap.build([{ type: 'speed', start: 2, end: 10, rate: 0.5, ease: false }, cut, hold], 2, 12);
  check(near(m.outDur, 1 + 1 + 0 + (8.01 - 7) + 1.5 + (10 - 8.02) + 1) && near(m.toOut(8.02) - m.toOut(8.01), 1.5), 'inside a slowed part of a sped up clip too: a freeze stays as long as it says', m.outDur);
  m = TimeMap.build([{ type: 'cut', start: 8, end: 12 }], 1, 12);
  check(near(m.outDur, 8) && near(m.toClip(8), 12) && near(m.toOut(12), 8), 'a cut that reaches the end');
  check(TimeMap.build([{ type: 'cut', start: 5, end: 5 }], 1, 12).identity, 'one with no length changes nothing');
  m = TimeMap.build([{ type: 'cut', start: 2, end: 5 }, { type: 'cut', start: 4, end: 6 }, hold, { type: 'cut', start: 7, end: 9 }], 1, 12);
  check(near(m.outDur, 6) && m.gaps.length === 2 && near(m.gaps[0].c1, 6), 'overlapping cuts count once, and a freeze inside one goes with it', m.gaps);

  // ---------- the file it makes ----------
  const lib = gopLibrary();
  const { app, w, errs } = await launch({ name: 'timeparts', library: lib });
  try {
    await w.evaluate(() => { T.settingsSet({ editSave: 'auto' }); L.editSave = 'auto'; });
    // how loud it is, on the way to the speakers
    await w.evaluate(() => { const was = AudioNode.prototype.connect; AudioNode.prototype.connect = function (to, ...a) {
      if (to === this.context.destination) { const an = this.context.createAnalyser(); an.fftSize = 1024; was.call(this, an); const d = new Float32Array(1024); window.loud = () => { an.getFloatTimeDomainData(d); return Math.sqrt(d.reduce((n, x) => n + x * x, 0) / 1024); }; }
      return was.call(this, to, ...a);
    }; });
    await w.click('#libgrid .clip >> nth=0'); await w.waitForSelector('#qt.on'); await w.waitForTimeout(1500);
    const src = await w.evaluate(() => window.qtActivePath()), S = grey(src);
    const make = (layers, o = {}) => w.evaluate(([p, l, x]) => T.qtExport({ path: p, start: 0, end: 12, as: 'video', dest: 'temp', audio: {}, fx: { layers: l }, ...x }), [src, layers, o]);
    const follows = (file, layers, o = {}) => {
      const map = TimeMap.build(layers, o.speed || 1, 12), O0 = map.toOut(o.start || 0), E = grey(file);
      const bad = E.map((f, n) => [n, bestMatch(f, S), Math.floor(map.toClip(n / 30 + 0.017 + O0) * 30)]).filter(([, a, b]) => Math.abs(a - Math.min(b, S.length - 1)) > 1);
      return { n: E.length, bad: bad.slice(0, 8) };
    };
    const c = { type: 'cut', start: 3.21, end: 7.48 }, f = { type: 'freeze', start: 9.01, end: 9.02, len: 1.5 };
    let r = await make([c]);
    check(r.ok && near(dur(r.out), 12 - 4.27, 0.1), 'a cut: the file is that much shorter', r.ok ? dur(r.out) : r.error);
    let got = follows(r.out, [c]);
    check(!got.bad.length && Math.abs(got.n - 232) <= 2, 'every frame is the right one, the first after the cut too', got);
    r = await make([f]);
    check(r.ok && near(dur(r.out), 13.5, 0.1), 'a freeze: that much longer', r.ok ? dur(r.out) : r.error);
    got = follows(r.out, [f]);
    check(!got.bad.length && Math.abs(got.n - 405) <= 2, 'every frame is the right one: one of them stands still', got);
    const db = [level(r.out, 9.1, 1.3), level(r.out, 8, 0.9), level(r.out, 10.6, 1)];
    check(db[0] < -60 && db[1] > -30 && db[2] > -30, "the clip's sound stops while it stands still", db);
    r = await make([c, f, { type: 'speed', start: 6, end: 8, rate: 0.5, ease: true, mute: false }], { start: 2, end: 11, speed: 1.5 });
    const all = [c, f, { type: 'speed', start: 6, end: 8, rate: 0.5, ease: true, mute: false }], am = TimeMap.build(all, 1.5, 12), want = am.toOut(11) - am.toOut(2);
    check(r.ok && near(dur(r.out), want, 0.1), 'with a speed part, a speed and a trim', r.ok ? [dur(r.out), want] : r.error);
    got = follows(r.out, all, { speed: 1.5, start: 2 });
    check(got.bad.length <= 2, 'the frames follow that too', got);
    r = await make([{ type: 'freeze', start: 11.975, end: 11.985, len: 1 }]);
    check(r.ok && grey(r.out).length >= 388, 'a freeze on the last frame lasts to the end of the file', r.ok ? [dur(r.out), grey(r.out).length] : r.error);
    r = await make([{ type: 'cut', start: 0, end: 4 }, { type: 'cut', start: 9, end: 12 }]);
    check(r.ok && near(dur(r.out), 5, 0.1) && !follows(r.out, [{ type: 'cut', start: 0, end: 4 }, { type: 'cut', start: 9, end: 12 }]).bad.length, 'cuts at the start and the end', r.ok ? dur(r.out) : r.error);
    r = await make([c, f], { as: 'audio' });
    check(r.ok && near(dur(r.out), 12 - 4.27 + 1.5, 0.15), 'only the sound: as long', r.ok ? dur(r.out) : r.error);

    // ---------- watching it ----------
    const play = async (layers, from, ms) => {
      await w.evaluate(([l, t]) => { window.qtFx.setState({ layers: l }); window.qtApi.seekTo(t); }, [layers, from]); await w.waitForTimeout(500);
      return w.evaluate(async ms => {
        const out = []; window.qtApi.toggle();
        const t0 = performance.now();
        while (performance.now() - t0 < ms) { await new Promise(requestAnimationFrame); out.push([Math.round(performance.now() - t0), +window.qtApi.t().toFixed(4), window.qtShown(), window.loud ? +window.loud().toFixed(3) : null]); }
        window.qtApi.toggle();
        return out;
      }, ms);
    };
    let seen = await play([{ ...c, id: 'c' }], 2.6, 1600);
    check(!seen.some(x => x[1] > 3.25 && x[1] < 7.45), 'playing never goes into the part that is cut out', seen.filter(x => x[1] > 3.25 && x[1] < 7.45).slice(0, 5));
    const end = seen[seen.length - 1];
    check(end[1] > 8 && end[1] < 8.6, 'and goes on right after it, on time', end);
    const jump = seen.findIndex(x => x[1] > 7.4), late = seen.slice(jump).find(x => x[2] != null && x[2] > 7.4);
    check(late && late[0] - seen[jump][0] < 250, 'the picture is there within a moment', late ? late[0] - seen[jump][0] : seen.slice(-3));
    const heard = seen.slice(jump + 6);
    check(heard.filter(x => x[3] > 0.01).length > heard.length * 0.85, 'with its sound', heard.map(x => x[3]).slice(0, 12));
    seen = await play([{ ...f, id: 'f' }], 8.5, 2800);
    const still = seen.filter(x => x[1] >= 9.0099 && x[1] <= 9.0201);
    check(still.length > 5 && still[still.length - 1][0] - still[0][0] > 1300 && still[still.length - 1][0] - still[0][0] < 1650, 'a freeze stands still for its length', still.length ? still[still.length - 1][0] - still[0][0] : seen.slice(-3));
    const inside = still.slice(12, -8), on = seen.filter(x => x[1] > 9.15);
    check(inside.every(x => x[3] < 0.005) && on.filter(x => x[3] > 0.01).length > on.length * 0.85, 'silent meanwhile, and the sound comes back', [inside.filter(x => x[3] >= 0.005).length, on.map(x => x[3]).slice(0, 8)]);
    check(seen[seen.length - 1][1] > 9.4 && seen[seen.length - 1][1] < 9.95, 'and plays on from there', seen[seen.length - 1]);
    check(!errs.length, 'no page errors', errs);
  } catch (e) { check(false, 'test crashed', e.stack); }
  await app.close();
  done();
})();
