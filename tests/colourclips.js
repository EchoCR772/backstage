// The clips the combining tests use: each has its own colour, and a white flash with a beep at the start of every second,
// so a made file shows which clip is where and whether sound and picture belong together.
const { OUT, FF } = require('./helpers.js');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

let LIB;
const near = (a, b, d) => Math.abs(a - b) <= d;
const ff = args => execFileSync(FF, ['-v', 'fatal', '-y', ...args], { maxBuffer: 1 << 29 });

// Every clip has its own colour, a white flash and a beep (its own pitch) in the first 0.1 s of every second.
const CLIPS = {
  red: { s: '640x360', r: 60, d: 6, c: '0xb02020', f: 500, tracks: 2 },
  green: { s: '640x360', r: 30, d: 5, c: '0x20a030', f: 700, uneven: true },
  blue: { s: '360x640', r: 30, d: 4, c: '0x2030c0', f: 0 },
  gold: { s: '320x180', r: 30, d: 4, c: '0xb09020', f: 900, mono: true },
};
const file = {};
function makeClips(lib) {
  LIB = path.join(OUT, lib);
  fs.rmSync(LIB, { recursive: true, force: true });
  let n = 0;
  for (const [k, c] of Object.entries(CLIPS)) {
    const game = k === 'gold' ? 'Destiny 2' : 'Peak', dir = path.join(LIB, game);
    fs.mkdirSync(dir, { recursive: true });
    file[k] = path.join(dir, `${game} 2026.10.2${n} - 20.10.1${n++}.01.DVR.mp4`);
    const beep = `aevalsrc='0.5*sin(2*PI*${c.f}*t)*lt(mod(t,1),0.1)':s=${c.mono ? 44100 : 48000}:d=${c.d}`;
    ff(['-f', 'lavfi', '-i', `color=${c.c}:s=${c.s}:r=${c.r}:d=${c.d},drawbox=t=fill:c=white:enable='lt(mod(t+0.0001,1),0.1)'${c.uneven ? ",select='not(eq(mod(n,7),3))'" : ''}`,
      ...(c.f ? ['-f', 'lavfi', '-i', beep] : []), ...(c.tracks === 2 ? ['-f', 'lavfi', '-i', `anullsrc=r=48000:cl=stereo:d=${c.d}`] : []),
      ...['0', ...(c.f ? ['1'] : []), ...(c.tracks === 2 ? ['2'] : [])].flatMap(x => ['-map', x]),
      '-fps_mode', 'passthrough', '-c:v', 'libx264', '-preset', 'veryfast', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', c.mono ? '1' : '2', '-t', String(c.d), file[k]]);
  }
  fs.writeFileSync(path.join(LIB, 'Peak', 'Peak 2026.10.27 - 20.10.17.01.DVR.mp4'), Buffer.alloc(60000, 7)); // not a video
  file.broken = path.join(LIB, 'Peak', 'Peak 2026.10.27 - 20.10.17.01.DVR.mp4');
  return LIB;
}

// a file's frames as [{ t, r, g, b, side }] (the middle, and the brightness of the left edge)
function frames(f) {
  const W = 32, H = 18, raw = execFileSync(FF, ['-v', 'error', '-i', f, '-map', '0:v:0', '-vf', `scale=${W}:${H}:flags=area,format=rgb24`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 29 });
  const times = String(execFileSync(FF, ['-v', 'error', '-i', f, '-map', '0:v:0', '-c', 'copy', '-f', 'framecrc', '-'], { maxBuffer: 1 << 28 })), tb = times.match(/#tb 0: (\d+)\/(\d+)/);
  const ts = times.split(/\r?\n/).filter(l => /^0,/.test(l)).map(l => +l.split(',')[2] * tb[1] / tb[2]).sort((a, b) => a - b);
  const size = W * H * 3, mid = (H / 2 * W + W / 2) * 3, edge = H / 2 * W * 3;
  return ts.map((t, i) => ({ t, r: raw[i * size + mid], g: raw[i * size + mid + 1], b: raw[i * size + mid + 2], side: raw[i * size + edge] + raw[i * size + edge + 1] + raw[i * size + edge + 2] }));
}
const white = x => x.r > 200 && x.g > 200 && x.b > 200;
const colour = x => (white(x) ? 'white' : x.r > 120 && x.g > 100 ? 'gold' : x.r > 120 ? 'red' : x.g > 110 ? 'green' : x.b > 130 ? 'blue' : '?');
const flashes = fr => fr.filter((x, i) => white(x) && (!i || !white(fr[i - 1]))).map(x => x.t);
// where the sound starts after a silence
function beeps(f) {
  const rate = 8000, b = execFileSync(FF, ['-v', 'error', '-i', f, '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-f', 's16le', '-'], { maxBuffer: 1 << 28 });
  const out = [];
  let quiet = rate;
  for (let i = 0; i < b.length / 2; i++) { if (Math.abs(b.readInt16LE(i * 2)) > 1500) { if (quiet > rate * 0.2) out.push(i / rate); quiet = 0; } else quiet++; }
  return out;
}

module.exports = { near, ff, CLIPS, file, makeClips, frames, white, colour, flashes, beeps };
