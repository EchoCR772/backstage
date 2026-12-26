// Joining clips: the joined file (order, trims, lengths, sound against picture at every clip, mixed sizes and frame
// rates, silent clips, one kind of video throughout, under a size, sound only, stopping, a clip that can't be read),
// then the way there: numbered ticks on Home, the strip in Trim (open, order, add, remove, end), playing through
// the clips, and single clips left as they were.
const { OUT, FF, probe, launch, checker } = require('./helpers.js');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { check, done } = checker('join');

const LIB = path.join(OUT, 'joinlib');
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
function makeClips() {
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
const settingsBlocks = f => { // how many different H.264 settings (SPS and PPS) the file holds
  const b = execFileSync(FF, ['-v', 'error', '-i', f, '-map', '0:v:0', '-c', 'copy', '-bsf:v', 'h264_mp4toannexb', '-f', 'h264', '-'], { maxBuffer: 1 << 29 }), set = { 7: new Set(), 8: new Set() };
  for (let i = b.indexOf('\0\0\x01', 0, 'latin1'); i >= 0;) { const n = b.indexOf('\0\0\x01', i + 3, 'latin1'), type = b[i + 3] & 31; if (set[type]) set[type].add(b.subarray(i + 3, n < 0 ? undefined : n).toString('hex').replace(/(00)+$/, '')); i = n; }
  return [set[7].size, set[8].size];
};
const tags = f => Object.fromEntries([...String(spawnSync(FF, ['-hide_banner', '-i', f]).stderr).matchAll(/^\s+(backstage\w*)\s*: (.*)$/gm)].map(m => [m[1], m[2].trim()]));
const tempLeft = () => fs.readdirSync(path.join(require('os').tmpdir())).filter(d => /backstage/i.test(d)).flatMap(d => { try { return fs.readdirSync(path.join(require('os').tmpdir(), d)).filter(x => x.startsWith('join-')); } catch (e) { return []; } });

async function files(w, ex) {
  const join = o => w.evaluate(o => T.qtJoin(o), { dest: 'temp', as: 'video', ...o });
  const edit = (k, e) => w.evaluate(([p, e]) => T.qtEdit(p, e), [file[k], e && { audio: {}, dur: CLIPS[k].d, ...e }]);
  await edit('red', { in: 1.5, out: 4.25 }); // 2.75 s, flashes at 0.5 and 1.5
  await edit('green', { in: 0.5, out: 3.5 }); // 3 s
  let r = await join({ paths: [file.red, file.green, file.blue, file.gold] });
  check(r.ok, 'four different clips join', r);
  if (!r.ok) return;
  const total = 2.75 + 3 + 4 + 4, i = probe(r.out), v = i.streams.find(s => s.codec_type === 'video');
  check(near(+i.format.duration, total, 0.05), 'the joined length is the trims together', i.format.duration);
  check(v.width === 640 && v.height === 360, 'the size is the one most clips share', [v.width, v.height]);
  check(i.streams.filter(s => s.codec_type === 'audio').length === 1, 'one sound track');
  check(/_joined\.mp4$/.test(r.out) && r.clips === 4, 'named after the first clip', r.out);
  const fr = frames(r.out), at = t => fr.filter(x => x.t <= t + 0.001).pop();
  check(['red', 'green', 'blue', 'gold'].every((c, n) => colour(at([1.2, 4.2, 7.2, 11.2][n])) === c), 'the clips come in the order given', [1.2, 4.2, 7.2, 11.2].map(t => colour(at(t))));
  check(colour(at(2.72)) === 'red' && colour(at(2.77)) === 'green' && colour(at(5.73)) !== 'blue', 'each clip starts where the one before ends', [colour(at(2.72)), colour(at(2.77))]);
  check(at(7.2).side < 30 && at(1.2).side > 100 && at(11.2).side > 100, 'a clip of another shape gets black beside it, the same shape is scaled up', [at(7.2).side, at(1.2).side, at(11.2).side]);
  const gaps = fr.slice(1).map((x, n) => x.t - fr[n].t);
  check(Math.max(...gaps) < 0.05 && Math.min(...gaps) > 0.01, 'no missing or doubled frames at the joins', [Math.min(...gaps), Math.max(...gaps)]);
  const fl = flashes(fr), bp = beeps(r.out);
  const want = [0.5, 1.5, 2.5, 2.75 + 0.5, 2.75 + 1.5, 2.75 + 2.5, 5.75, 6.75, 7.75, 8.75, 9.75, 10.75, 11.75, 12.75];
  check(fl.length === want.length && fl.every((t, n) => near(t, want[n], 0.04)), 'every flash is where it belongs', fl);
  const heard = want.filter(t => t < 5.7 || t > 9.7);
  check(bp.length === heard.length && bp.every((t, n) => near(t, heard[n], 0.012)), 'every beep is with its flash, and the silent clip is silent', bp);
  check(String(settingsBlocks(r.out)) === '1,1', 'one block of video settings in the whole file', settingsBlocks(r.out));
  const tg = tags(r.out);
  check(tg.backstage === 'export' && !tg.backstage_game && tg.backstage_kind === 'clip', 'marked as an export, of no one game', tg);
  check(!tempLeft().length, 'the pieces are gone afterwards', tempLeft());

  // effects and speed as saved with the clip
  await edit('red', { in: 1, out: 5, speed: 2, fx: { crop: { x: 0, y: 0, w: 0.5, h: 0.5 }, layers: [], sounds: [], vpts: {}, fades: {}, cuts: {} } });
  await edit('gold', { in: 0, out: 2, audio: { 'x': { mute: true, vol: 1 } } });
  r = await join({ paths: [file.gold, file.red, file.gold], dest: 'save' });
  check(r.ok && near(+probe(r.out).format.duration, 6, 0.05), 'speed counts in the length, and the same clip can come twice', r.ok ? probe(r.out).format.duration : r);
  if (r.ok) {
    const v2 = probe(r.out).streams[0];
    check(path.dirname(r.out) === ex && v2.width === 320 && v2.height === 180, 'exports go to the exports folder; a cropped clip counts with its crop', [r.out, v2.width]);
    check(near(beeps(r.out)[2], 2, 0.03) && near(beeps(r.out)[3], 2.5, 0.03), 'the sound is sped up with its picture', beeps(r.out));
    const again = await join({ paths: [file.gold, file.red], dest: 'save' });
    check(again.ok && / \(2\)\.mp4$/.test(again.out), 'an earlier export stays', again.out);
  }
  await edit('red', null); await edit('green', null); await edit('gold', null);

  // two clips of one game
  r = await join({ paths: [file.red, file.green] });
  check(r.ok && tags(r.out).backstage_game === 'Peak' && tags(r.out).backstage_kind === 'clip', 'clips of one game keep their game', r.ok && tags(r.out));
  // sound only
  r = await join({ paths: [file.gold, file.blue, file.red], as: 'audio' });
  check(r.ok && /\.mp3$/.test(r.out) && near(+probe(r.out).format.duration, 14, 0.1) && beeps(r.out).length === 10, 'joined sound only', r.ok ? [probe(r.out).format.duration, beeps(r.out)] : r);
  r = await join({ paths: [file.blue, file.blue], as: 'audio' });
  check(!r.ok && /no sound/.test(r.error), 'no sound anywhere says so', r);

  // under a size
  r = await join({ paths: [file.red, file.green, file.gold], target: 800000 });
  check(r.ok && r.size <= 800000 && near(+probe(r.out).format.duration, 15, 0.05), 'under a size', r);
  r = await join({ paths: [file.red, file.green, file.gold], target: 100000 });
  check(!r.ok && /too long to fit/.test(r.error), 'too much for the size says so', r);
  // what can't be joined
  r = await join({ paths: [file.red] });
  check(!r.ok && /two clips/.test(r.error), 'one clip is no join', r);
  r = await join({ paths: [file.red, file.broken], dest: 'save' });
  check(!r.ok && r.error.includes('20.10.17.01'), "a clip that can't be read is named", r);
  r = await join({ paths: [file.red, path.join(LIB, 'gone.mp4')] });
  check(!r.ok && /gone\.mp4 isn't there/.test(r.error), 'a clip that is gone is named', r);
  // stopping
  const before = fs.readdirSync(ex).length;
  const p = join({ paths: Array(12).fill(file.red), dest: 'save' });
  await w.waitForTimeout(900);
  await w.evaluate(() => T.cancel());
  r = await p;
  check(r.ok && r.cancelled && fs.readdirSync(ex).length === before, 'stopping leaves nothing behind', [r, fs.readdirSync(ex)]);
  await w.waitForTimeout(300);
  check(!tempLeft().length, 'and no pieces', tempLeft());
}

// ---------- the way there ----------
const items = w => w.evaluate(() => window.qtJoin.items().map(p => (/Destiny/.test(p) ? 'gold' : ['red', 'green', 'blue'][+p.match(/2026\.10\.2(\d)/)[1]])));
const open = w => w.evaluate(() => window.qtActivePath());
const tick = async (w, k) => { await w.hover(`.clip[data-k="${k}"]`); await w.click(`.clip[data-k="${k}"] .cchk`); };
const name = w => w.evaluate(files => { for (const el of document.querySelectorAll('#libgrid .clip')) { const k = Object.keys(files).find(x => files[x] === el._clip.path); if (k) el.dataset.k = k; } }, file);
const ready = async (w, k) => { await w.waitForFunction(p => window.qtActivePath() === p && document.getElementById('qtstage').dataset.renderer, file[k], { timeout: 10000 }); await w.waitForTimeout(500); };
const numbers = w => w.$$eval('#libgrid .clip', els => Object.fromEntries(els.filter(e => e.dataset.k).map(e => [e.dataset.k, e.querySelector('.cchk').dataset.n || ''])));
const foot = w => w.$eval('#qtjoinfoot', e => (e.hidden ? null : e.textContent));
const shown = (w, sel) => w.$eval(sel, e => e.offsetParent !== null);

async function strip(w, ex) {
  for (const f of fs.readdirSync(ex)) fs.rmSync(path.join(ex, f), { recursive: true }); // (only the four clips in the lists)
  await w.evaluate(async () => { L.dirty = true; await loadLibrary(); }); await w.waitForTimeout(600);
  await name(w);
  // a single clip: nothing about joining anywhere
  await w.click('.clip[data-k="green"]', { position: { x: 120, y: 90 } }); await ready(w, 'green');
  check(!(await shown(w, '#qtjoin')) && !(await foot(w)), 'one clip opens as always, with no strip');
  await w.click('#qtsavemenu'); await w.waitForTimeout(250);
  check(/replace original/i.test(await w.$eval('#ctxmenu', e => e.textContent)), 'and its menu has Replace original');
  await w.keyboard.press('Escape');
  await w.evaluate(() => window.qtHide()); await w.waitForTimeout(500);
  check(!(await w.$$('#libgrid .clip.sel')).length, 'closing it ticks nothing');

  // Home
  await tick(w, 'gold');
  check(!(await shown(w, '#seljoin')) && (await numbers(w)).gold === '', 'one ticked clip: no Join, no number');
  await tick(w, 'red'); await tick(w, 'blue');
  let n = await numbers(w);
  check(await shown(w, '#seljoin') && n.gold === '1' && n.red === '2' && n.blue === '3', 'the ticks show the order', n);
  await tick(w, 'red');
  n = await numbers(w);
  check(n.gold === '1' && n.blue === '2' && n.red === '', 'taking one out closes the gap', n);
  await tick(w, 'red');
  await w.click('.clip[data-k="blue"]', { button: 'right', position: { x: 120, y: 90 } }); await w.waitForTimeout(250);
  check(await w.$eval('#ctxmenu', e => /Join 3 Clips/.test(e.textContent)), 'Join in the right-click menu of several clips');
  await w.keyboard.press('Escape'); await w.waitForTimeout(200);
  await w.click('#seljoin'); await ready(w, 'gold');
  check(String(await items(w)) === 'gold,blue,red', 'Join opens the first clip with the strip in the ticked order', await items(w));
  check(/^3 clips joined.*0:14/.test(await foot(w)), 'the buttons say what they make', await foot(w));
  check(String(await w.$$eval('.qj-tile', e => e.map(x => x.classList.contains('on')))) === 'true,false,false', 'the open clip is marked');

  // trims are the clip's own
  await w.click('.qj-tile >> nth=2'); await ready(w, 'red');
  await w.evaluate(() => window.qtApi.seekTo(2)); await w.waitForTimeout(150); await w.keyboard.press('i'); await w.waitForTimeout(500);
  check(/0:12/.test(await foot(w)) && (await w.$eval('.qj-tile >> nth=2', e => e._len.textContent)) === '0:04', 'a trim counts at once', await foot(w));
  await w.click('.qj-tile >> nth=0'); await ready(w, 'gold');
  check(/0:12/.test(await foot(w)), 'and stays when another clip is opened', await foot(w));

  // order
  const box = async i => (await w.$(`.qj-tile >> nth=${i}`)).boundingBox();
  const a = await box(2), b = await box(0);
  await w.mouse.move(a.x + 40, a.y + 30); await w.mouse.down(); await w.mouse.move(b.x + 10, a.y + 30, { steps: 12 }); await w.mouse.up(); await w.waitForTimeout(200);
  check(String(await items(w)) === 'red,gold,blue' && await open(w) === file.gold, 'dragging a tile reorders and opens nothing', await items(w));
  await w.click('.qj-tile >> nth=2', { button: 'right' }); await w.waitForTimeout(200); await w.click('#ctxmenu >> text=Move Left'); await w.waitForTimeout(200);
  check(String(await items(w)) === 'red,blue,gold', 'Move Left', await items(w));

  // adding from the list, taking out
  await w.click('.qj-add'); await w.evaluate(p => [...document.querySelectorAll('#qtcliplist .clip')].find(e => e._clip.path === p).click(), file.green); await w.waitForTimeout(300);
  await w.keyboard.press('Escape'); await w.waitForTimeout(150);
  const its = await items(w);
  check(String(its) === 'red,blue,gold,green' && await open(w) === file.gold && !(await w.evaluate(() => window.qtJoin.adding())), 'Add takes clips from the list, Esc ends it', its);
  await w.hover('.qj-tile >> nth=2'); await w.click('.qj-tile >> nth=2 >> .qj-x'); await ready(w, 'green');
  check(String(await items(w)) === 'red,blue,green', 'taking out the open clip moves on to the next', await items(w));

  // Copy and Export make the joined file
  await w.click('#qtsavemenu'); await w.waitForTimeout(250);
  check(!/replace original/i.test(await w.$eval('#ctxmenu', e => e.textContent)), 'no Replace original for a join');
  await w.keyboard.press('Escape'); await w.waitForTimeout(150);
  const was = new Set(fs.readdirSync(ex));
  await w.click('#qtsave');
  await w.waitForFunction(() => !document.getElementById('qt').classList.contains('busy') && /_joined/.test(document.querySelector('.qt-foot').textContent), null, { timeout: 30000 });
  const made = fs.readdirSync(ex).filter(f => !was.has(f) && /_joined.*\.mp4$/.test(f));
  const order = made.length ? frames(path.join(ex, made[0])).map(colour).filter((c, i, l) => c !== 'white' && c !== l.slice(0, i).reverse().find(x => x !== 'white')) : [];
  check(made.length === 1 && String(order) === 'red,blue,green' && near(+probe(path.join(ex, made[0])).format.duration, 13, 0.06), 'Export makes one video of the strip', [made, order]);

  // Edit is for the open clip alone
  await w.click('#qtedit-btn'); await w.waitForTimeout(500);
  check(!(await shown(w, '#qtjoin')) && !/clips joined/.test(await foot(w)) && /only for the joined video/.test(await foot(w)) && !(await w.evaluate(() => window.qtJoin.on())), 'in Edit it is one clip again, still as it is in the join', await foot(w));
  await w.keyboard.press('e'); await w.waitForTimeout(500);
  check(await shown(w, '#qtjoin') && !!(await foot(w)), 'and the strip is there again in Trim');

  // a clip outside the strip is that clip
  await w.evaluate(p => { const el = [...document.querySelectorAll('#qtcliplist .clip')].find(e => e._clip.path === p); el.click(); }, file.gold); await ready(w, 'gold');
  check(!(await foot(w)) && /Add this/.test(await w.$eval('.qj-add', e => e.textContent)), 'another clip from the list is only itself, with Add this');
  await w.click('.qj-add'); await w.waitForTimeout(200);
  check((await items(w)).length === 4 && /^4 clips/.test(await foot(w)), 'Add this puts it in', await items(w));

  // leaving with a join that wasn't made yet: the clips are still ticked, in order
  const last = await items(w);
  await w.evaluate(() => window.qtHide()); await w.waitForTimeout(700); await name(w);
  n = await numbers(w);
  check(last.every((k, i) => n[k] === String(i + 1)), 'back on Home they are still ticked in that order', [last, n]);
  await w.click('#selclear'); await w.waitForTimeout(200);
}

// what's changed while joining stays in the join
async function own(w, ex, ud) {
  for (const f of fs.readdirSync(ex)) fs.rmSync(path.join(ex, f), { recursive: true });
  w.setDefaultTimeout(6000);
  const set = (k, e) => w.evaluate(([p, e, d]) => T.qtEdit(p, e && { dur: d, audio: {}, ...e }), [file[k], e, CLIPS[k].d]);
  const saved = async k => { await w.waitForTimeout(900); const all = JSON.parse(fs.readFileSync(path.join(ud, 'edits.json'), 'utf8')), e = Object.entries(all).find(([p]) => p.toLowerCase() === file[k].toLowerCase()); return e ? [e[1].in, e[1].out, e[1].speed || 1, !!e[1].fx].join() : ''; };
  const reload = async () => { await w.evaluate(async () => { L.dirty = true; await loadLibrary(); }); await w.waitForTimeout(400); await name(w); };
  const span = () => w.evaluate(() => [document.getElementById('qtin').value, document.getElementById('qtout').value].map(x => +x.split(':').pop()).join());
  const cutAt = async (t, key) => { await w.evaluate(t => window.qtApi.seekTo(t), t); await w.waitForTimeout(120); await w.keyboard.press(key); await w.waitForTimeout(400); };
  const lens = () => w.$$eval('.qj-tile', e => e.map(x => x._len.textContent).join());
  for (const k of ['green', 'gold', 'blue']) await set(k, null);
  await set('red', { in: 1, out: 5 }); await reload();
  for (const k of ['red', 'gold']) await tick(w, k);
  await w.click('#seljoin'); await ready(w, 'red');
  check(await span() === '1,5' && /0:08/.test(await foot(w)) && await shown(w, '#qtjoinnote'), 'a trimmed clip goes in trimmed', [await span(), await foot(w)]);
  await cutAt(2, 'i');
  await w.click('#qtspeed >> text=2×').catch(() => w.click('#qtspeed button >> nth=4')); await w.waitForTimeout(400);
  check(await span() === '2,5' && await saved('red') === '1,5,1,false', "trim and speed in the join: the clip's own trim stays", [await span(), await saved('red')]);
  check(await w.evaluate(p => L.data.clips.find(c => c.path === p).edit.in, file.red) === 1, 'and its card too');
  await w.keyboard.press('Control+z'); await w.waitForTimeout(400);
  check(await w.evaluate(() => window.qtJoin.edits()[0].speed) === undefined && await span() === '2,5', 'undo works in the join', await span());

  // the same clip twice, with another part
  await w.click('.qj-tile >> nth=0', { button: 'right' }); await w.waitForTimeout(200); await w.click('#ctxmenu >> text=Add Again'); await w.waitForTimeout(200);
  check(String(await items(w)) === 'red,red,gold' && await lens() === '0:03,0:03,0:04', 'Add Again: the same clip once more', [await items(w), await lens()]);
  await w.click('.qj-tile >> nth=1'); await w.waitForTimeout(400);
  await cutAt(3, 'o');
  check(await span() === '2,3' && await lens() === '0:03,0:01,0:04', 'it has its own trim', [await span(), await lens()]);
  await w.click('.qj-tile >> nth=0'); await w.waitForTimeout(400);
  check(await span() === '2,5' && String(await w.$$eval('.qj-tile', e => e.map(x => x.classList.contains('on')))) === 'true,false,false', 'and the first one kept its own', await span());
  await w.click('#qtsave');
  await w.waitForFunction(() => !document.getElementById('qt').classList.contains('busy') && /_joined/.test(document.querySelector('.qt-foot').textContent), null, { timeout: 30000 });
  const made = fs.readdirSync(ex).filter(f => /_joined.*\.mp4$/.test(f)), fl = made.length ? flashes(frames(path.join(ex, made[0]))) : [];
  check(made.length === 1 && near(+probe(path.join(ex, made[0])).format.duration, 8, 0.06) && near(fl[3], 3, 0.03) && near(fl[4], 4, 0.03), 'the export has both parts', [made, fl]);

  // Play all goes from one part to the other
  if (await w.evaluate(() => window.qtApi.isLoop())) await w.evaluate(() => window.qtApi.loop());
  await w.click('.qj-tile >> nth=1'); await w.waitForTimeout(300); await w.click('.qj-tile >> nth=0'); await w.waitForTimeout(300);
  await w.evaluate(() => window.qtApi.seekTo(4.4)); await w.click('.qj-link:has-text("Play all")');
  const on = [];
  for (let t = Date.now(); Date.now() - t < 2600;) { const x = await w.$$eval('.qj-tile', e => e.findIndex(x => x.classList.contains('on'))); if (x !== on[on.length - 1]) on.push(x); await w.waitForTimeout(60); }
  check(String(on) === '0,1,2', 'Play all goes through both parts', on);
  await w.keyboard.press('Space'); await w.waitForTimeout(200);

  // effects in Edit
  await w.click('.qj-tile >> nth=0'); await ready(w, 'red');
  await w.keyboard.press('e'); await w.waitForTimeout(400);
  await w.evaluate(() => { const s = window.qtFx.state() || {}; window.qtFx.setState({ ...s, crop: { x: 0, y: 0, w: 0.5, h: 0.5 } }); }); await w.waitForTimeout(500);
  await w.click('#qtsavemenu'); await w.waitForTimeout(250);
  check(!(await w.$eval('#ctxmenu', e => e.textContent)).includes('Replace Original'), 'no Replace Original in Edit either');
  await w.keyboard.press('Escape'); await w.waitForTimeout(200);
  await w.click('#qtsave-btn'); await w.waitForTimeout(600);
  check(await w.evaluate(() => !!(window.qtJoin.edits()[0].fx || {}).crop && !(window.qtJoin.edits()[1].fx || {}).crop) && await saved('red') === '1,5,1,false', 'effects stay in the join too', await saved('red'));

  // leaving and joining again
  await w.evaluate(() => window.qtHide()); await w.waitForTimeout(700); await name(w);
  const again = async () => { await w.click('#selclear').catch(() => {}); for (const k of ['red', 'gold']) await tick(w, k); await w.click('#seljoin'); await ready(w, 'red'); };
  await again();
  check(await lens() === '0:03,0:01,0:04' && await span() === '2,5', 'joining the same clips again: their trims are still there', [await lens(), await span()]);

  // Clear, and Undo
  await w.click('.qj-link:has-text("Clear")'); await w.waitForTimeout(500);
  check(await span() === '1,5' && !(await foot(w)) && !(await shown(w, '#qtjoinnote')) && !(await w.evaluate(() => window.qtFx.state())), 'Clear: the open clip is as it was saved', await span());
  await w.click('.toastbtn'); await w.waitForTimeout(500);
  check(await span() === '2,5' && await lens() === '0:03,0:01,0:04', 'Undo brings the join back', [await span(), await lens()]);
  await w.click('.qj-link:has-text("Clear")'); await w.waitForTimeout(400);
  await cutAt(4, 'o');
  check(await saved('red') === '1,4,1,false', "after that a trim is the clip's own again", await saved('red'));
  await w.evaluate(() => window.qtHide()); await w.waitForTimeout(600); await name(w);
  await again();
  check(await span() === '1,4' && await lens() === '0:03,0:04', 'a cleared join starts afresh', [await span(), await lens()]);
  // the clip itself was changed since: its new trim counts
  await w.evaluate(() => window.qtApi.seekTo(2)); await w.waitForTimeout(120); await w.keyboard.press('i');
  await w.evaluate(() => window.dispatchEvent(new Event('beforeunload'))); // the window closes before the trim was saved
  check(await saved('red') === '1,4,1,false' && await span() === '2,4', 'closing the window leaves the clip alone too', [await saved('red'), await span()]);
  await w.evaluate(() => window.qtHide()); await w.waitForTimeout(500);
  await set('red', { in: 0, out: 6, speed: 2 }); await reload(); await again();
  check(await span() === '0,6' && await lens() === '0:03,0:04', "a clip that was changed since comes in with its new trim", [await span(), await lens()]);
  await w.click('.qj-tile >> nth=0 >> .qj-x', { force: true }); await ready(w, 'gold');
  check(!(await shown(w, '#qtjoin')) && await saved('red') === '0,6,2,false', 'down to one clip the join ends', await saved('red'));
  await w.evaluate(() => window.qtHide()); await w.waitForTimeout(400);
  for (const k of ['red', 'gold']) await set(k, null);
  await reload();
}

// clips dragged in from the list beside the editor
async function dragIn(app, w) {
  w.setDefaultTimeout(6000);
  const trims = async t => { for (const k of ['red', 'green']) await w.evaluate(([p, e]) => T.qtEdit(p, e), [file[k], t && { in: 1, out: 4, dur: CLIPS[k].d, audio: {} }]); await w.evaluate(async () => { L.dirty = true; await loadLibrary(); }); await w.waitForTimeout(400); await name(w); };
  await trims(true); // (a trimmed clip's file has to be made before the system can drag it; gold goes as it is)
  await app.evaluate(({ BrowserWindow, ipcMain }) => {
    global.__drags = []; global.__gate = null;
    BrowserWindow.getAllWindows()[0].webContents.startDrag = o => global.__drags.push(o.file);
    const real = ipcMain._invokeHandlers.get('drag-prepare');
    ipcMain.removeHandler('drag-prepare');
    ipcMain.handle('drag-prepare', async (...a) => { if (global.__gate) await global.__gate; return real(...a); });
  });
  const drags = () => app.evaluate(() => global.__drags.length);
  const at = async (sel, fx = 0.5, fy = 0.5) => { const b = await (await w.$(sel)).boundingBox(); return [b.x + b.width * fx, b.y + b.height * fy]; };
  const look = () => w.evaluate(() => { const b = document.getElementById('qtjoin'); return { strip: !b.hidden, peek: b.classList.contains('peek'), gap: [...document.querySelectorAll('.qj-tiles > *')].findIndex(e => e.className === 'qj-slot'), ghost: !!document.querySelector('.dragghost') }; });
  const pic = () => w.$eval('#qtstage', e => e.getBoundingClientRect().height);
  // the system's drag, as the page sees it (startDrag is caught above)
  const sys = (type, [x, y]) => w.evaluate(([type, x, y]) => {
    const dt = new DataTransfer(); dt.items.add(new File(['x'], 'x.mp4'));
    const e = new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt });
    document.elementFromPoint(x, y).dispatchEvent(e);
    return e.defaultPrevented;
  }, [type, x, y]);
  const lift = async k => { await w.evaluate(p => [...document.querySelectorAll('#qtcliplist .clip')].find(e => e._clip.path === p).scrollIntoView({ block: 'nearest' }), file[k]); await w.waitForTimeout(150); const p = await w.evaluate(p => { const r = [...document.querySelectorAll('#qtcliplist .clip')].find(e => e._clip.path === p).getBoundingClientRect(); return [r.x + 40, r.y + 40]; }, file[k]); await w.mouse.move(...p); await w.mouse.down(); await w.mouse.move(p[0] + 12, p[1] + 5, { steps: 3 }); await w.waitForTimeout(200); };
  const drop = async () => { await w.mouse.up(); await w.waitForTimeout(400); };
  await w.click('.clip[data-k="red"]'); await ready(w, 'red');

  // before its file is made
  const h0 = await pic(), stage = await at('#qtstage'), list = await at('#qtcliplist');
  await app.evaluate(() => { global.__gate = new Promise(r => { global.__open = r; }); });
  await lift('green');
  let l = await look();
  check(l.ghost && !l.strip, 'a clip lifted from the list: nothing changes in the editor yet', l);
  await w.mouse.move(...stage, { steps: 4 }); l = await look();
  const lies = await w.evaluate(() => { const a = document.getElementById('qtjoin').getBoundingClientRect(), b = document.getElementById('qttl').getBoundingClientRect(); return Math.abs(a.y - b.y) < 2 && Math.abs(a.width - b.width) < 3; });
  check(l.strip && l.peek && l.gap === 1 && lies && await pic() === h0, 'over the editor the strip comes up with a gap in it, and nothing moves', l);
  await w.mouse.move(...list, { steps: 4 }); l = await look();
  check(!l.strip && l.ghost, 'off it again: the strip goes', l);
  await w.mouse.move(...stage, { steps: 4 }); await w.keyboard.press('Escape'); await w.waitForTimeout(100); l = await look(); await drop();
  check(!l.strip && !l.ghost && !(await shown(w, '#qtjoin')) && await open(w) === file.red, 'Escape: nothing is joined', l);
  await lift('green'); await w.mouse.move(...stage, { steps: 4 }); await drop();
  check(String(await items(w)) === 'red,green' && await shown(w, '#qtjoin') && /2 clips joined/.test(await foot(w)) && await open(w) === file.red && !(await look()).ghost, 'dropped before its file is made: joined to the open clip, which stays open', [await items(w), await foot(w)]);
  await app.evaluate(() => { global.__open(); global.__gate = null; }); await w.waitForTimeout(1500);
  check(await drags() === 0 && !/Let go|Ready/.test(await w.$eval('#libtoast', e => (e.classList.contains('on') || e.classList.contains('show') ? e.textContent : ''))), 'and no drag or message comes after');

  // the system's drag: into the middle, the front and the end
  await lift('gold');
  for (let i = 0; i < 80 && !(await drags()); i++) await w.waitForTimeout(100);
  check(await drags() === 1, 'one that is ready is dragged by the system, as before');
  let p = await at('.qj-tile >> nth=1', 0.3);
  check(await sys('dragover', p) && (await look()).gap === 1 && !(await look()).peek, 'between two clips: the gap opens there', await look());
  await sys('dragover', p); await sys('dragover', p);
  check((await look()).gap === 1, 'and stays put');
  await w.evaluate(() => window.qtJoin.render());
  check((await look()).gap === 1, 'also when the strip is drawn again meanwhile');
  p = await at('.qj-tile >> nth=0', 0.2); await sys('dragover', p);
  check((await look()).gap === 0, 'before the first one', await look());
  p = await at('#qttl', 0.5, 0.9); await sys('dragover', p);
  check((await look()).gap === 2, 'anywhere else over the editor: at the end', await look());
  check(!(await sys('dragover', list)), 'the list does not take it');
  p = [(await at('.qj-tile >> nth=1', 0.3))[0], (await at('.qj-tile >> nth=1'))[1]];
  await sys('dragover', p); await sys('drop', p); await w.waitForTimeout(300);
  check(String(await items(w)) === 'red,gold,green' && (await look()).gap < 0 && await open(w) === file.red, 'dropped: it goes in where the gap was', await items(w));
  await drop();
  await w.mouse.move(...stage); await w.waitForTimeout(400); await w.mouse.move(stage[0] + 9, stage[1]); await w.waitForTimeout(100);
  await sys('dragover', stage);
  check((await look()).gap < 0, 'after the drag nothing is left to drop');

  // the same clip once more, and in Edit
  await lift('red');
  for (let i = 0; i < 80 && await drags() < 2; i++) await w.waitForTimeout(100);
  p = await at('.qj-tile >> nth=2', 0.9); await sys('dragover', p); await sys('drop', p); await w.waitForTimeout(300); await drop();
  check(String(await items(w)) === 'red,gold,green,red', 'the same clip can go in once more', await items(w));
  await w.mouse.move(...stage); await w.waitForTimeout(400); await w.mouse.move(stage[0] + 9, stage[1]);
  await w.click('.qj-link:has-text("Clear")'); await w.waitForTimeout(300);
  await w.keyboard.press('e'); await w.waitForTimeout(500); await w.evaluate(() => { if (window.qtFx.tab() !== 'clips') window.qtFx.pickTab('clips'); }); await w.waitForTimeout(400);
  await lift('gold');
  for (let i = 0; i < 80 && await drags() < 3; i++) await w.waitForTimeout(100);
  check(await drags() === 3 && !(await sys('dragover', stage)) && !(await shown(w, '#qtjoin')), 'in Edit a clip is dragged out as before, and the editor does not take it', await drags());
  await drop();
  await w.mouse.move(...stage); await w.waitForTimeout(400); await w.mouse.move(stage[0] + 9, stage[1]);
  await w.evaluate(() => window.qtHide()); await w.waitForTimeout(500);
  check(!(await w.$$('.dragghost, .clip.lifted')).length, 'nothing is left over');
  await trims(false);
}

// playing on through the clips
async function through(w) {
  for (const k of ['red', 'green', 'gold']) await w.evaluate(async ([p, d]) => T.qtEdit(p, { in: 1, out: 2.5, dur: d, audio: {} }), [file[k], CLIPS[k].d]);
  await w.evaluate(async () => { L.dirty = true; await loadLibrary(); }); await w.waitForTimeout(500); await name(w);
  for (const k of ['red', 'green', 'gold']) await tick(w, k);
  await w.click('#seljoin'); await ready(w, 'red');
  await w.evaluate(() => {
    if (window.qtApi.isLoop()) window.qtApi.loop();
    window.seen = [];
    const go = () => { const p = window.qtActivePath(); window.seen.push([performance.now(), p, window.qtApi.t()]); window.seeing = requestAnimationFrame(go); };
    go();
  });
  await w.click('.qj-link:has-text("Play all")');
  await w.waitForTimeout(8500);
  const seen = await w.evaluate(() => { cancelAnimationFrame(window.seeing); return window.seen; });
  const parts = [];
  for (const [t, p, at] of seen) { let x = parts[parts.length - 1]; if (!x || x.p !== p) parts.push(x = { p, from: null, to: 0, a: at }); if (x.from === null && at > x.a + 0.001) x.from = t; if (at < 2.5 - 0.02) x.to = t; }
  check(String(parts.map(x => Object.keys(file).find(k => file[k] === x.p))) === 'red,green,gold', 'Play all goes through the clips in order and stops', parts.length);
  const gaps = parts.slice(1).map((x, i) => Math.round(x.from - parts[i].to));
  if (process.env.CT_TRACE) console.log('gaps between clips, ms:', gaps);
  check(gaps.every(g => g < 400), 'with hardly a pause between them', gaps);
  // Play stays with the open clip
  await w.click('.qj-tile >> nth=0'); await ready(w, 'red');
  await w.click('#qtplay'); await w.waitForTimeout(2600);
  check(await open(w) === file.red, 'Play is still only the open clip');
  await w.click('.qj-link:has-text("Clear")'); await w.waitForTimeout(200);
  check(!(await shown(w, '#qtjoin')) && !(await foot(w)) && await open(w) === file.red, 'Clear leaves the open clip');
  await w.evaluate(() => window.qtHide()); await w.waitForTimeout(400);
  check(!(await w.$$('#libgrid .clip.sel')).length, 'and no ticks');
}

(async () => {
  makeClips();
  const { app, w, errs, ex, ud } = await launch({ name: 'join', library: [LIB] });
  try {
    const only = process.env.ONLY; // files, strip, own, drag or through: one part of it
    if (!only || only === 'files') await files(w, ex);
    if (!only || only === 'strip') await strip(w, ex);
    if (!only || only === 'own') await own(w, ex, ud);
    if (!only || only === 'drag') await dragIn(app, w);
    if (!only || only === 'through') await through(w);
    check(!errs.length, 'no page errors', errs);
  } finally { await app.close(); }
  done();
})().catch(e => { console.error(e); process.exit(1); });
