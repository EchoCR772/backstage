// Exports against what the editor shows, on clips made in tests/out whose frames carry their own number:
// first and last frames, uneven frame times, clips stored on their side, tracks that start late, many speed
// parts and volume points, blur sizes, colours, fades, sizes, and Replace original on a damaged clip.
const { OUT, FF, probe, launch, checker } = require('./helpers.js');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { check, done } = checker('exports');

const LIB = path.join(OUT, 'exportslib');
const G = path.join(LIB, 'Deadlock');
const ff = (args, o = {}) => execFileSync(FF, ['-v', 'fatal', '-y', ...args], { maxBuffer: 1 << 29, ...o });
const near = (a, b, d) => Math.abs(a - b) <= d;

// 60 fps, a keyframe a second, 440 and 880 Hz tracks. Each frame has its number in 10 black or white blocks.
const SW = 160, SH = 90;
function numbered(secs) {
  const n = 60 * secs, raw = Buffer.alloc(n * SW * SH, 110);
  for (let i = 0; i < n; i++) for (let y = 0; y < 20; y++) for (let b = 0; b < 10; b++) raw.fill((i >> b) & 1 ? 235 : 20, i * SW * SH + y * SW + b * 16, i * SW * SH + y * SW + b * 16 + 16);
  return raw;
}
const VIDEO = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-bf', '0', '-pix_fmt', 'yuv420p'];
const TAGS = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv'];
const NAMES = ['-metadata:s:a:0', 'handler_name=SoundHandle', '-metadata:s:a:1', 'handler_name=SoundHandle'];
const clip = n => path.join(G, n + '.mp4');
function makeClips() {
  fs.rmSync(LIB, { recursive: true, force: true });
  fs.mkdirSync(G, { recursive: true });
  const raw = numbered(8);
  const from = ['-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${SW}x${SH}`, '-r', '60', '-i', '-'];
  const two = late => ['-f', 'lavfi', '-i', 'sine=f=440:d=8', ...(late ? ['-itsoffset', String(late)] : []), '-f', 'lavfi', '-i', `sine=f=880:d=${8 - late}`, '-map', '0', '-map', '1', '-map', '2'];
  const big = ['-vf', 'scale=640:360:flags=neighbor'];
  ff([...from, ...two(0), ...big, ...VIDEO, '-g', '60', ...TAGS, '-c:a', 'aac', ...NAMES, clip('even')], { input: raw });
  ff([...from, ...two(3), ...big, ...VIDEO, '-g', '60', ...TAGS, '-c:a', 'aac', ...NAMES, clip('late')], { input: raw });
  // as a screen recorder leaves it: frames up to 6 ms off, some missing, keyframes every half a second
  ff([...from, ...two(0), '-vf', "scale=640:360:flags=neighbor,select='eq(n,0)+gte(random(1),0.08)',settb=1/90000,setpts='if(eq(N,0),0,PTS+(random(2)-0.5)*2*6*90)'", '-fps_mode', 'passthrough', '-enc_time_base', '1:90000',
    ...VIDEO, '-force_key_frames', 'expr:gte(t,n_forced*0.5)', '-c:a', 'aac', ...NAMES, clip('uneven')], { input: raw });
  // the same kind of clip, too big for Discord: 6 of its 8 seconds are over 20 MB
  ff(['-f', 'lavfi', '-i', "testsrc2=s=640x360:r=60:d=8,noise=alls=60:allf=t,settb=1/90000,setpts='if(eq(N,0),0,PTS+(random(2)-0.5)*2*6*90)'", '-fps_mode', 'passthrough', '-enc_time_base', '1:90000',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '45M', '-bf', '0', '-pix_fmt', 'yuv420p', '-force_key_frames', 'expr:gte(t,n_forced*0.5)', clip('heavy')]);
  // stored on its side with a note to turn it, as phones do
  ff(['-display_rotation', '90', '-i', clip('even'), '-map', '0', '-c', 'copy', clip('turned')]);
  // damaged: the second half of its picture and sound is gone, its index says it's all there
  const b = fs.readFileSync(clip('even')), end = b.lastIndexOf('moov') - 4;
  b.fill(0, Math.round(end * 0.5), end);
  fs.writeFileSync(clip('damaged'), b);
}
// [time, number] of every frame
function frames(f) {
  const rows = String(ff(['-i', f, '-map', '0:v:0', '-fps_mode', 'passthrough', '-enc_time_base', '1:90000', '-vf', 'scale=16:16', '-f', 'framecrc', '-'])).split(/\r?\n/).filter(l => /^0,/.test(l)).map(l => +l.split(',')[2] / 90000);
  const raw = ff(['-i', f, '-map', '0:v:0', '-fps_mode', 'passthrough', '-vf', `scale=${SW}:${SH},format=gray`, '-f', 'rawvideo', '-']);
  return rows.map((t, i) => { let c = 0; for (let b = 0; b < 10; b++) if (raw[i * SW * SH + 10 * SW + b * 16 + 8] > 128) c |= 1 << b; return [t, c]; });
}
// the colour (or with fmt 'gray' the brightness) at a place in every frame
function spot(f, x, y, fmt = 'gray') {
  const raw = ff(['-i', f, '-map', '0:v:0', '-fps_mode', 'passthrough', '-vf', `${fmt === 'gray' ? '' : 'scale=in_color_matrix=bt709:out_range=pc,'}format=${fmt},crop=2:2:${x}:${y}`, '-f', 'rawvideo', '-']);
  const step = raw.length && (fmt === 'gray' ? 4 : 12), out = [];
  for (let i = 0; i < raw.length; i += step) out.push(fmt === 'gray' ? raw[i] : [raw[i], raw[i + 1], raw[i + 2]]);
  return out;
}
// how loud one tone is, per tenth of a second
function tone(f, hz) {
  const raw = ff(['-i', f, '-map', '0:a:0', '-af', 'aresample=8000:async=1:first_pts=0', '-ac', '1', '-f', 's16le', '-']), out = [];
  for (let s = 0; s + 800 <= raw.length / 2; s += 800) {
    let re = 0, im = 0;
    for (let i = 0; i < 800; i++) { const v = raw.readInt16LE((s + i) * 2) / 32768, a = 2 * Math.PI * hz * i / 8000; re += v * Math.cos(a); im += v * Math.sin(a); }
    out.push(2 * Math.hypot(re, im) / 800);
  }
  return out;
}
const lineOf = f => (String(spawnSync(FF, ['-hide_banner', '-i', f]).stderr).match(/Stream #0:0.*Video: .*/) || [''])[0];

(async () => {
  makeClips();
  const { app, w, ex } = await launch({ name: 'exports', library: [LIB] });
  const exp = (n, o) => w.evaluate(o => T.qtExport({ as: 'video', dest: 'temp', audio: {}, ...o }), { path: clip(n), ...o });
  const fx = o => ({ crop: null, layers: [], sounds: [], vpts: {}, fades: {}, cuts: {}, ...o });
  const err = r => (r.ok ? undefined : String(r.error).slice(0, 160));
  let r, f;
  try {
    // the first frame is the one at the start, on every frame boundary, and none is missing or extra
    for (const [n, o] of [['effects', { fx: fx({ fades: { ain: 0.1 } }) }], ['a size limit', { target: 5e6 }]]) {
      const got = [];
      for (const k of [60, 61, 62]) { r = await exp('even', { start: Math.round(k / 60 * 1000) / 1000, end: Math.round((k + 60) / 60 * 1000) / 1000, ...o }); f = r.ok ? frames(r.out) : []; got.push([f.length && f[0][1] - k, f.length]); }
      check(got.every(g => g[0] === 0 && g[1] === 60), `an export with ${n} starts on the right frame and has them all`, got);
    }

    // blur boxes of any size
    for (const [bw, bh, s] of [[0.05, 0.08, 10], [0.5, 0.05, 8], [0.01, 0.01, 1]]) {
      r = await exp('even', { start: 0, end: 1, fx: fx({ layers: [{ id: 'b', type: 'blur', track: 0, start: 0, end: 1, box: { x: 0.4, y: 0.4, w: bw, h: bh }, strength: s }] }) });
      check(r.ok, `a ${bw} x ${bh} blur box exports`, err(r));
    }
    // many parts and points
    r = await exp('even', { start: 0, end: 8, fx: fx({ layers: Array.from({ length: 12 }, (_, i) => ({ id: 's' + i, type: 'speed', start: i * 0.6 + 0.1, end: i * 0.6 + 0.5, rate: 2, ease: true })) }) });
    check(r.ok, '12 speed parts export', err(r));
    r = await exp('even', { start: 0, end: 8, fx: fx({ vpts: { game: Array.from({ length: 120 }, (_, i) => [i * 7.9 / 120, i % 2]) } }) });
    check(r.ok, '120 volume points export', err(r));

    // a sound track that starts 3 s in
    const from = f => tone(f, 880).findIndex(v => v > 0.02) / 10;
    r = await exp('late', { start: 0, end: 8, audio: { game: { vol: 0.9 } } });
    check(r.ok && near(from(r.out), 3, 0.11), 'a track that starts late stays late when mixed', r.ok ? from(r.out) : err(r));
    r = await exp('late', { start: 0, end: 8, speed: 2 });
    check(r.ok && near(from(r.out), 1.5, 0.11), 'and at 2x speed', r.ok ? from(r.out) : err(r));
    const wave = await w.evaluate(async p => { await T.qtOpen(p); return (await T.qtWave(p, 8, 80, [1])).peaks.findIndex(v => v > 0.1) / 10; }, clip('late'));
    check(near(wave, 3, 0.11), "and in its row's picture", wave);
    // a row's volume all the way down, on a clip that isn't trimmed
    r = await exp('even', { audio: { game: { vol: 0, mute: false } } });
    check(r.ok && Math.max(...tone(r.out, 440)) < 0.005, 'a volume of 0 % is silent in a copy of the whole clip', r.ok ? Math.max(...tone(r.out, 440)) : err(r));

    // clips stored on their side
    const size = f => { const v = probe(f).streams.find(s => s.codec_type === 'video'); return `${v.width}x${v.height}`; };
    r = await exp('turned', { start: 0.5, end: 4.5 });
    check(r.ok && size(r.out) === '360x640' && !/rotation/.test(String(spawnSync(FF, ['-hide_banner', '-i', r.out]).stderr)), "a phone clip's trim is upright", r.ok ? size(r.out) : err(r));
    r = await exp('turned', { start: 0, end: 1, fx: fx({ crop: { x: 0, y: 0, w: 1, h: 0.5 } }) });
    check(r.ok && size(r.out) === '360x320', 'and its crop has the right shape', r.ok ? size(r.out) : err(r));

    // zoom and speed keep every frame of a clip with uneven frame times
    const had = frames(clip('uneven')).filter(x => x[0] < 4).length;
    for (const [n, l] of [['zoom', { type: 'zoom', box: { x: 0, y: 0, w: 0.5, h: 0.5 }, ein: 0.3, eout: 0.3 }], ['speed part', { type: 'speed', rate: 2 }]]) {
      r = await exp('uneven', { start: 0, end: 8, fx: fx({ layers: [{ id: 'z', start: 7, end: 8, ...l }] }) });
      const kept = r.ok ? new Set(frames(r.out).filter(x => x[0] < 4).map(x => x[1])).size : 0;
      check(kept >= had * 0.97, `a ${n} keeps the frames of an uneven clip`, r.ok ? [kept, had] : err(r));
    }

    // trims of uneven clips keep the original quality, and every frame its own time
    const src = new Map(frames(clip('uneven')).map(([t, c]) => [c, t]));
    for (const [a, b] of [[1.234, 5.678], [2.5, 7.1], [0.3, 8]]) {
      r = await exp('uneven', { start: a, end: b, dest: 'save' });
      f = r.ok ? frames(r.out) : [];
      const want = [...src.values()].filter(t => t >= a && t < b).length, off = Math.max(...f.slice(1).map(([t, c]) => Math.abs(src.get(c) - a - t)));
      check(r.ok && r.smart, `an uneven clip's trim (${a} to ${b}) isn't encoded again`, r.ok ? r.smart : err(r));
      // (a trim that starts right on a keyframe can be off by the little that keyframe comes after the start)
      check(near(f.length, want, 1) && off < 0.009, 'and its frames are all there, at their own times', [f.length, want, off]);
    }
    // ...unless that wouldn't fit in Discord and an encode might
    const card = () => w.evaluate(async p => { await T.qtOpen(p); await T.qtEdit(p, { in: 1.2, out: 7.4, dur: 8, audio: {} }); return T.qtExport({ path: p, start: 1.2, end: 7.4, as: 'video', dest: 'save', audio: {} }); }, clip('heavy'));
    r = await card();
    check(r.ok && !r.smart, 'an uneven trim over the Discord limit is encoded', r.ok ? [r.smart, r.size] : err(r));
    await w.evaluate(() => T.settingsSet({ discordLimit: 1024 }));
    r = await card();
    check(r.ok && r.smart && r.size > 20 * 1048576, 'and kept as it is with a higher limit', r.ok ? [r.smart, r.size] : err(r));
    await w.evaluate(() => T.settingsSet({ discordLimit: 20 }));

    // drawn layers: their colours, and exactly their frames
    const png = await w.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 360;
      const g = c.getContext('2d');
      ['#f23f43', '#5865f2', '#23a55a'].forEach((k, i) => { g.fillStyle = k; g.fillRect(i * 200, 200, 190, 100); });
      return (await T.fxPng(c.toDataURL())).name;
    });
    for (const [a, b] of [[30, 60], [31, 62], [32, 61]]) {
      r = await exp('even', { start: 0, end: 2, fx: fx({ layers: [{ id: 'a', type: 'image', track: 0, start: a / 60, end: b / 60, png }] }) });
      const on = r.ok ? spot(r.out, 100, 250, 'rgb24').map((c, i) => (c[0] > 180 ? i : -1)).filter(i => i >= 0) : [];
      check(on[0] === a && on[on.length - 1] === b - 1 && on.length === b - a, `a picture shows on frames ${a} to ${b - 1}`, r.ok ? [on[0], on[on.length - 1]] : err(r));
    }
    const cols = r.ok ? [100, 300, 500].map(x => spot(r.out, x, 250, 'rgb24')[45]) : [];
    check([[242, 63, 67], [88, 101, 242], [35, 165, 90]].every((k, i) => cols[i] && k.every((v, j) => near(v, cols[i][j], 8))), 'drawn colours come out as drawn', cols);
    r = await exp('even', { start: 0, end: 1, fx: fx({ layers: [{ id: 'z', type: 'zoom', start: 0, end: 1, box: { x: 0.4, y: 0.4, w: 0.5, h: 0.5 }, ein: 0, eout: 0 }] }) });
    check(r.ok && /bt709/.test(lineOf(r.out)), "a zoom keeps the clip's colour information", r.ok ? lineOf(r.out) : err(r));

    // a fade out longer than half the trim ends with it
    r = await exp('even', { start: 0, end: 3, fx: fx({ fades: { vout: 2, aout: 2 } }) });
    const y = r.ok ? spot(r.out, 600, 340) : [], s = r.ok ? tone(r.out, 440) : [];
    check(y[150] > 25 && y[150] < 60 && y[179] < 22, 'a 2 s fade out of a 3 s trim is still showing at 2.5 s', [y[150], y[179]]);
    check(s[25] > s[5] * 0.12 && s[29] < s[5] * 0.1, 'and its sound too', [s[5], s[25], s[29]]);

    // a .ts starts its clock at 1.4 s and has no index: the trim is what the editor shows
    const ts = path.join(LIB, 'stream.ts');
    ff(['-i', clip('even'), '-map', '0', '-c', 'copy', ts]);
    const { clip: tsClip } = await w.evaluate(p => T.openPath(p), ts);
    for (const [n, o] of [['copy', {}], ['export with effects', { fx: fx({ fades: { ain: 0.1 } }) }]]) {
      r = await w.evaluate(o => T.qtExport({ as: 'video', dest: 'temp', audio: {}, start: 2.2, end: 6.2, ...o }), { path: ts, ...o });
      f = r.ok ? frames(r.out) : [[0, 0]];
      check(r.ok && near(f[0][1], 131, 2) && near(f.length, 240, 2), `a .ts trim (${n}) has the right frames`, r.ok ? [f[0], f.length] : err(r));
    }
    await w.evaluate(c => window.openQuickTrim(c), tsClip);
    await w.waitForFunction(p => window.qtActivePath() === p && document.getElementById('qtstage').dataset.renderer, ts); await w.waitForTimeout(800);
    await w.evaluate(() => window.qtApi.seekTo(3)); await w.waitForTimeout(700);
    // (from a picture of the screen: drawImage gives black for a WebGPU canvas on a real graphics card)
    const shot = await (await w.evaluateHandle(() => [...document.querySelectorAll('#qtstage canvas')].find(e => e.offsetWidth > 100))).asElement().screenshot();
    const px = ff(['-f', 'png_pipe', '-i', '-', '-vf', 'scale=640:360,format=gray', '-f', 'rawvideo', '-'], { input: shot });
    let seen = 0;
    for (let b = 0; b < 10; b++) if (px[40 * 640 + b * 64 + 32] > 128) seen |= 1 << b;
    check(near(seen, 179, 2), 'and the editor shows the same moments', seen);
    await w.evaluate(() => window.qtHide());

    // a size that takes more than one try
    r = await exp('heavy', { start: 0, end: 1.5, target: 1.2e6 });
    check(r.ok && r.size <= 1.2e6, 'a noisy clip fits the size asked for', r.ok ? r.size : err(r));

    // Export as: a name with a dot in it
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, path.join(ex, 'clip v1.5'));
    r = await exp('even', { start: 1, end: 2.5, dest: 'saveas' });
    check(r.ok && path.basename(r.out) === 'clip v1.5.mp4', 'Export as "clip v1.5" makes clip v1.5.mp4', r.ok ? r.out : err(r));

    // Replace original keeps the original quality even over the Discord limit; copies don't change
    fs.copyFileSync(clip('heavy'), clip('heavy2')); fs.copyFileSync(clip('heavy'), clip('heavy3'));
    await w.evaluate(async () => { L.dirty = true; await loadLibrary(); });
    r = await w.evaluate(p => T.qtReplace({ path: p, start: 1.2, end: 7.4 }), clip('heavy2'));
    check(r.ok && r.smart && r.size > 20 * 1048576, 'replacing an uneven clip with a trim over the Discord limit keeps its quality', r.ok ? [r.smart, r.size] : err(r));
    r = await w.evaluate(async p => { await T.qtEdit(p, { in: 1.2, out: 7.4, dur: 8, audio: {} }); return T.spaceKeep([p]); }, clip('heavy3'));
    check(r.ok && r.done.length === 1 && r.done[0].newSize > 20 * 1048576, 'and so does keeping only its trimmed part (Free Up Space)', r);
    r = await exp('heavy', { start: 1.2, end: 7.4, dest: 'save' });
    check(r.ok && !r.smart, 'while a copy of the same trim is still encoded', r.ok ? [r.smart, r.size] : err(r));

    // Replace original
    const before = fs.readFileSync(clip('damaged'));
    r = await w.evaluate(p => T.qtReplace({ path: p, start: 0.5, end: 7.5 }), clip('damaged'));
    check(!r.ok && /left as it was/.test(r.error), "Replace original stops when part of the new file is missing", r.ok ? r : err(r));
    check(before.equals(fs.readFileSync(clip('damaged'))), 'and the original is untouched');
    check(!fs.readdirSync(G).some(n => /replacing/.test(n)), 'and nothing is left beside it', fs.readdirSync(G));
    r = await w.evaluate(p => T.qtReplace({ path: p, start: 0.5, end: 7.5 }), clip('uneven'));
    const p = probe(clip('uneven'));
    check(r.ok && near(+p.format.duration, 7, 0.1) && p.streams.length === 3, 'a good uneven clip is replaced, with both tracks', r.ok ? p : err(r));
  } catch (e) { check(false, 'ran to the end', String(e.stack).slice(0, 400)); }
  await app.close();
  done();
})();
