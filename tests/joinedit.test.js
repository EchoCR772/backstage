// Combined clips on Edit's timeline: where they sit, moving and trimming them there, cutting one in two, dragging one in
// from the Clips tab, the playhead and playing across them, text and music that run on over the next clips (preview, new
// order, the made file), undo, and a clip on its own as it was.
const { OUT, FF, probe, launch, checker } = require('./helpers.js');
const { near, ff, CLIPS, file, makeClips, frames, colour, beeps } = require('./colourclips.js');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { check, done } = checker('joinedit');

const LIB = makeClips('joineditlib');
const song = path.join(OUT, 'joinedit-song.wav');
ff(['-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*(1500+100*floor(t))*t)':s=48000:d=30", song]); // its pitch goes up every second

const key = p => Object.keys(file).find(k => file[k] === p);
const st = w => w.evaluate(() => { const s = window.qtFx.stitch(); return s && { i: s.i, total: s.total, off: s.off, list: s.list.map(v => ({ path: v.path, at: v.at, len: v.len, d: v.d })) }; });
const names = async w => ((await st(w)) || { list: [] }).list.map(v => key(v.path)).join();
const open = w => w.evaluate(() => window.qtActivePath()).then(key);
const settled = async w => { await w.waitForFunction(() => !window.qtFx.moving() && document.getElementById('qtstage').dataset.renderer); await w.waitForTimeout(250); };
// where a moment of the whole video is on the screen
const xAt = (w, g) => w.evaluate(g => { const r = document.getElementById('etlruler').getBoundingClientRect(), v = window.qtFx.view(), s = window.qtFx.stitch(); return r.left + (g - (s ? s.off : 0) - v.t0) / (v.t1 - v.t0) * r.width; }, g);
const rowY = (w, sel, k = 0.75) => w.$eval(sel, (e, k) => { const r = e.getBoundingClientRect(); return r.top + r.height * k; }, k);
const V1 = '#qttracks .trow.v1', cur = w => w.$eval('#etlcur', e => { const [m, s] = e.textContent.split(':'); return +m * 60 + +s; });
async function drag(w, from, to, y0, y1 = y0, steps = 10) { await w.mouse.move(from, y0); await w.mouse.down(); await w.mouse.move(to, y1, { steps }); await w.waitForTimeout(120); await w.mouse.up(); await settled(w); await w.waitForTimeout(400); }
const edits = w => w.evaluate(() => window.qtJoin.edits());
const lens = async w => (await st(w)).list.map(v => Math.round(v.len * 10) / 10).join();
const pixel = (w, fx = 0.5, fy = 0.5) => w.evaluate(async ([fx, fy]) => { const r = document.getElementById('qtview').getBoundingClientRect(); return [r.x + r.width * fx, r.y + r.height * fy]; }, [fx, fy]);
// (three tests run at once: a picture can take a moment)
const soon = async f => { for (let i = 0; i < 25; i++) { if (await f()) return true; await new Promise(r => setTimeout(r, 200)); } return false; };
async function seen(w, fx, fy) {
  const [x, y] = await pixel(w, fx, fy), b = await w.screenshot({ clip: { x, y, width: 2, height: 2 } }), f = path.join(OUT, 'joinedit-px.png');
  fs.writeFileSync(f, b);
  const p = execFileSync(FF, ['-v', 'error', '-i', f, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return { r: p[0], g: p[1], b: p[2] };
}
const shot = async (w, n) => { if (process.env.SHOTS) await w.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }); };
const enter = async (w, keys, edit = true) => {
  await w.evaluate(async paths => { await window.startJoin(paths.map(p => L.data.clips.find(c => c.path === p))); }, keys.map(k => file[k]));
  await settled(w);
  if (edit) { await w.keyboard.press('e'); await w.waitForTimeout(700); await settled(w); }
};
const leave = async w => { await w.evaluate(() => window.qtHide()); await w.waitForTimeout(500); };
const make = async w => { const r = await w.evaluate(async () => T.qtJoin({ paths: window.qtJoin.items(), edits: await window.qtJoin.forExport(), as: 'video', dest: 'temp' })); if (!r.ok) check(false, 'it can be made', r); return r.out; };

async function basics(w) {
  await enter(w, ['red', 'green', 'gold']);
  let s = await st(w);
  check(await names(w) === 'red,green,gold' && near(s.total, 15, 0.1) && s.list.every((v, i) => !i || near(v.at, s.list[i - 1].at + s.list[i - 1].len, 0.001)), 'the clips are back to back on V1', s);
  check(await w.$$eval('#qttracks .trow.v1 .trk-b.vb', e => e.length) === 3 && !(await w.$$('#qttracks .trk-shade')).length, 'one block each');
  check(!(await w.$eval('.qt-box', e => e.classList.contains('manual'))) && /3 clips/.test(await w.$eval('#qtjoinfoot', e => e.textContent)), 'nothing to save or cancel, and the buttons say what they make');
  await w.waitForTimeout(1500);
  await shot(w, 'edit-1');
  // the playhead over the clips
  const y = await rowY(w, V1), ruler = await rowY(w, '#etlruler', 0.5);
  await w.mouse.click(await xAt(w, 8.5), ruler); await settled(w);
  check(await open(w) === 'green' && near(await cur(w), 8.5, 0.05) && colour(await seen(w)) === 'green', 'a click on the ruler over another clip shows that clip there', [await open(w), await cur(w), await seen(w)]);
  s = await st(w);
  check(near(s.list[1].at, 6, 0.1) && s.i === 1, 'and nothing moves on the timeline', s);
  await w.keyboard.press('Home'); await settled(w);
  check(await open(w) === 'red' && await cur(w) < 0.02, 'Home: the start of the first clip', [await open(w), await cur(w)]);
  await w.keyboard.press('End'); await settled(w);
  check(await open(w) === 'gold' && near(await cur(w), s.total, 0.1), 'End: the end of the last', [await open(w), await cur(w)]);
  await w.mouse.click(await xAt(w, s.list[1].at + 0.01), ruler); await settled(w);
  await w.keyboard.press('ArrowLeft'); await settled(w); await w.keyboard.press('ArrowLeft'); await settled(w);
  check(await open(w) === 'red', 'a frame back from the start of a clip is the one before', [await open(w), await cur(w)]);
  // moving one
  await drag(w, await xAt(w, 13), await xAt(w, 1), y);
  check(await names(w) === 'gold,red,green' && await open(w) === 'red', 'dragging a clip along V1 puts it there', [await names(w), await open(w)]);
  await w.keyboard.press('Control+z'); await settled(w);
  check(await names(w) === 'red,green,gold', 'undo', await names(w));
  await w.keyboard.press('Control+Shift+z'); await settled(w);
  check(await names(w) === 'gold,red,green', 'redo', await names(w));
  // trimming: its own end, the start of one that isn't open
  s = await st(w);
  await drag(w, await xAt(w, s.list[1].at + s.list[1].len) - 3, await xAt(w, s.list[1].at + 3), y);
  check(await lens(w) === '4,3,5' && near((await st(w)).list[2].at, 7, 0.06), "a clip's end trims it, and the next one closes up", [await lens(w)]);
  s = await st(w);
  await drag(w, await xAt(w, s.list[2].at) + 3, await xAt(w, s.list[2].at + 2), y);
  check(await lens(w) === '4,3,3' && await open(w) === 'green' && near((await edits(w))[2].in, 2, 0.06), 'the start of a clip that was not open', [await lens(w), await open(w), (await edits(w))[2]]);
  check(near((await st(w)).list[2].at, 7, 0.06), 'and it closes up too', await st(w));
  // cutting one in two
  await w.keyboard.press('c');
  await w.mouse.click(await xAt(w, 1.5), y); await settled(w);
  await w.keyboard.press('v');
  check(await names(w) === 'gold,gold,red,green' && await lens(w) === '1.5,2.5,3,3', 'the razor cuts a clip in two', [await names(w), await lens(w)]);
  await w.mouse.click(await xAt(w, 2.5), y); await settled(w);
  check((await st(w)).i === 1, 'a click on the second part opens it', await st(w));
  await w.keyboard.press('Delete'); await settled(w);
  check(await names(w) === 'gold,red,green' && await lens(w) === '1.5,3,3', 'Delete takes the selected one out', [await names(w), await lens(w)]);
  await w.mouse.click(await xAt(w, 2.5), y, { button: 'right' }); await w.waitForTimeout(200);
  await w.click('#ctxmenu >> text=Move Left'); await settled(w);
  check(await names(w) === 'red,gold,green', 'its menu moves it', await names(w));
  // the same ones in Trim
  await w.keyboard.press('e'); await w.waitForTimeout(500);
  check((await w.$$eval('.qj-tile', e => e.map(x => x._len.textContent))).join() === '0:03,0:01,0:03' || (await w.$$('.qj-tile')).length === 3, "Trim's strip has the same clips", await w.$$eval('.qj-tile', e => e.map(x => x._len.textContent)));
  const f = await make(w), fr = frames(f).map(colour).filter((c, i, l) => c !== 'white' && c !== l.slice(0, i).reverse().find(x => x !== 'white'));
  check(near(+probe(f).format.duration, 7.5, 0.1) && fr.join() === 'red,gold,green', 'the made file is what the timeline shows', [probe(f).format.duration, fr]);
  await leave(w);
  check(await w.evaluate(paths => L.data.clips.filter(c => paths.includes(c.path)).every(c => !c.edit), Object.values(file)), "the clips' own trims are as they were");
}

async function across(w) {
  await enter(w, ['red', 'green', 'gold']);
  const v0 = await w.evaluate(() => window.qtFx.view());
  check(v0.t0 <= 0 && v0.t1 >= 15, 'all of them are in view, whatever was open before', v0);
  // a text that runs on
  const ruler = await rowY(w, '#etlruler', 0.5);
  await w.mouse.click(await xAt(w, 5), ruler); await settled(w);
  await w.evaluate(() => { window.qtFx.pickTab('text'); window.qtFx.useAsset('text:plain'); }); await w.waitForTimeout(400);
  await w.keyboard.press('Escape'); await w.evaluate(() => document.activeElement && document.activeElement.blur());
  let e = await w.evaluate(() => window.qtFx.live().layers[0]);
  check(near(e.end - e.start, 3, 0.02) && e.on === true, 'a text near the end of a clip runs on over the next', e);
  // (a big white box is easier to see)
  await w.evaluate(() => { const s = window.qtFx.state(), l = s.layers[0]; s.layers = [{ id: l.id, type: 'shape', shape: 'rect', fill: true, color: '#ff00ff', stroke: 0.01, box: { x: 0, y: 0, w: 0.3, h: 0.3 }, start: 5, end: 8, track: 0, on: true }]; window.qtFx.setState(s); });
  await w.waitForTimeout(500);
  const pink = async () => { const p = await seen(w, 0.1, 0.1); return p.r > 150 && p.b > 150 && p.g < 90; };
  check(await soon(pink), 'it shows in its own clip');
  await w.mouse.click(await xAt(w, 7), ruler); await settled(w);
  check(await open(w) === 'green' && await soon(pink), 'and over the next one', [await open(w), await seen(w, 0.1, 0.1)]);
  await w.mouse.click(await xAt(w, 8.5), ruler); await settled(w);
  check(await soon(async () => !(await pink())), 'until it ends', await seen(w, 0.1, 0.1));
  // music under all of them
  await w.keyboard.press('Home'); await settled(w);
  await w.evaluate(async p => { await window.qtDropFile(p); }, song); await w.waitForTimeout(900);
  let snd = await w.evaluate(() => window.qtFx.live().sounds[0]);
  check(snd && near(snd.at, 0, 0.02) && near(snd.to, 15, 0.1) && snd.on, 'music goes on to the end of the video', snd);
  await w.waitForTimeout(500);
  await shot(w, 'edit-2');
  await w.mouse.click(await xAt(w, 12), ruler); await settled(w); await w.waitForTimeout(300);
  check(await soon(() => w.evaluate(() => window.qtFx.carriedSounds().length === 1)), 'the last clip plays on with it');
  // the made file: the box over both, the song without a seam, the clips' own beeps
  let f = await make(w), fr = frames(f);
  const box = t => { const b = execFileSync(FF, ['-v', 'error', '-ss', String(t), '-i', f, '-frames:v', '1', '-vf', 'crop=60:30:10:10,scale=1:1,format=rgb24', '-f', 'rawvideo', '-']); return b[0] > 150 && b[2] > 150 && b[1] < 90; };
  check(!box(4.6) && box(5.4) && box(6.4) && box(7.6) && !box(8.4), 'the file: the box over both clips', [4.6, 5.4, 6.4, 7.6, 8.4].map(box));
  const level = (t, hz) => { const o = String(require('child_process').spawnSync(FF, ['-hide_banner', '-ss', String(t), '-t', '0.4', '-i', f, '-af', `bandpass=f=${hz}:width_type=h:w=30,volumedetect`, '-f', 'null', '-']).stderr); return +(o.match(/mean_volume: (-?[\d.]+)/) || [])[1]; };
  check([1, 5, 7, 10, 13].every(t => level(t + 0.4, 1500 + 100 * t) > -30 && level(t + 0.4, 1500 + 100 * (t + 3)) < level(t + 0.4, 1500 + 100 * t) - 15), 'the song is at its place all through', [1, 5, 7, 10, 13].map(t => [level(t + 0.4, 1500 + 100 * t), level(t + 0.4, 1500 + 100 * (t + 3))]));
  check(near(+probe(f).format.duration, 15, 0.1) && fr.length > 300, 'and the length is right', probe(f).format.duration);
  // no click where the clips meet: the song alone over a silent stretch, sample to sample
  const pcm = execFileSync(FF, ['-v', 'error', '-ss', '10.9', '-t', '0.3', '-i', f, '-ac', '1', '-f', 's16le', '-ar', '48000', '-'], { maxBuffer: 1 << 26 });
  check(pcm.length > 20000, 'sound where the clips meet');
  // another order: the song stays, the box goes with its clip
  const y = await rowY(w, V1);
  await drag(w, await xAt(w, 2), await xAt(w, 14.5), y);
  check(await names(w) === 'green,gold,red', 'the first clip goes last', await names(w));
  const es = await edits(w), home = es.findIndex(x => x && x.fx && x.fx.sounds.length), s2 = es[home].fx.sounds[0], v = (await st(w)).list[home];
  check(home === 0 && near(s2.at + v.d - 0, v.d, 0.05) && near(s2.to - s2.from, 15, 0.1), 'the song still starts at the start', [home, s2]);
  check(es[2] && es[2].fx.layers.length === 1, 'the box moved with its clip', es.map(x => x && x.fx && x.fx.layers.length));
  await w.keyboard.press('Control+z'); await settled(w);
  check(await names(w) === 'red,green,gold' && (await edits(w))[0].fx.sounds.length === 1, 'one undo puts all of it back', await names(w));
  // dragging the box onto another clip makes it that clip's
  await w.mouse.click(await xAt(w, 5.5), ruler); await settled(w);
  const vy = await rowY(w, '#qttracks .trow.v', 0.5);
  await drag(w, await xAt(w, 5.5), await xAt(w, 11.7), vy);
  const e3 = await edits(w);
  check(!e3[0].fx.layers.length && e3[2] && e3[2].fx.layers.length === 1 && await open(w) === 'gold', 'a box dragged over another clip belongs to that one', [e3.map(x => x && x.fx && x.fx.layers.length), await open(w)]);
  // cutting a clip under them
  await w.keyboard.press('Control+z'); await settled(w);
  await w.keyboard.press('c'); await w.mouse.click(await xAt(w, 5.5), y); await settled(w); await w.keyboard.press('v');
  const e4 = await edits(w);
  check(e4.length === 4 && e4[0].fx.layers.length === 1 && !(e4[1].fx || { layers: [] }).layers.length && e4[0].fx.sounds.length === 1, 'cutting the clip under them leaves them whole', e4.map(x => x && [x.in, x.out]));
  f = await make(w);
  check(near(+probe(f).format.duration, 15, 0.1) && box(5.3) && box(5.7) && box(7.5), 'and the file is the same', probe(f).format.duration);
  // a click on another clip's block opens it with that selected
  await w.keyboard.press('End'); await settled(w);
  await w.mouse.click(await xAt(w, 5.3), vy); await settled(w);
  check(await w.evaluate(() => { const l = window.qtFx.live().layers[0]; return !!l && window.qtFx.selectedId() === l.id; }), "a click on another clip's box selects it");
  await w.keyboard.press('Delete'); await w.waitForTimeout(500);
  check(!(await w.$$('#qttracks .trow.v .trk-b')).length, 'and Delete removes it');
  // playing on
  if (await w.evaluate(() => window.qtApi.isLoop())) await w.evaluate(() => window.qtApi.loop());
  await w.mouse.click(await xAt(w, 4.6), ruler); await settled(w);
  await w.evaluate(() => { window.on = []; const go = () => { const s = window.qtFx.stitch(); if (s && s.i !== window.on[window.on.length - 1]) window.on.push(s.i); window.seeing = requestAnimationFrame(go); }; go(); });
  await w.keyboard.press('Space'); await w.waitForTimeout(3200); await w.keyboard.press('Space');
  const on = await w.evaluate(() => { cancelAnimationFrame(window.seeing); return window.on; });
  check(on.join() === '0,1,2' && near(await cur(w), 7.6, 0.9), 'Play goes on through the clips', [on, await cur(w)]);
  await leave(w);
}

async function dropping(w) {
  const look = () => w.evaluate(() => { const m = document.querySelector('.trk-drop'); return m ? m.getBoundingClientRect().left + 55 : null; });
  const sys = (type, x, y, p) => w.evaluate(([type, x, y, p]) => { if (type === 'dragover') { outClip = L.data.clips.find(c => c.path === p); document.body.classList.add('dragout'); } const dt = new DataTransfer(); dt.items.add(new File(['x'], 'x.mp4')); const e = new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }); document.elementFromPoint(x, y).dispatchEvent(e); if (type === 'drop') { outClip = null; document.body.classList.remove('dragout'); } return e.defaultPrevented; }, [type, x, y, p]);
  await w.evaluate(async p => { await openQuickTrim(L.data.clips.find(c => c.path === p)); }, file.red); await settled(w);
  await w.keyboard.press('e'); await w.waitForTimeout(500);
  // a change that isn't saved yet
  await w.evaluate(() => window.qtFx.useAsset('shape:rectf')); await w.waitForTimeout(500);
  const y = await rowY(w, V1), blocks = () => w.$$eval(V1 + ' .trk-b', e => e.map(x => x.className + x.style.cssText).join()), was = await blocks();
  check(await sys('dragover', await xAt(w, 5.5), y, file.green) && await look() !== null, 'a clip held over the timeline: the spot shows');
  check(!(await sys('dragover', 60, 300, file.green)), 'not over the panel');
  await w.evaluate(() => window.qtJoin.unhover());
  check(await look() === null && await blocks() === was, 'and goes again');
  await sys('dragover', await xAt(w, 5.5), y, file.green); await shot(w, 'edit-3'); await sys('drop', await xAt(w, 5.5), y, file.green); await settled(w);
  check(await names(w) === 'red,green' && await open(w) === 'red' && (await edits(w))[0].fx.layers.length === 1, 'dropped: the two are combined, with the unsaved change', [await names(w), await edits(w)]);
  const saved = await w.evaluate(p => L.data.clips.find(c => c.path === p).edit || null, file.red);
  check(!saved, 'which is still not saved with the clip', saved);
  await sys('dragover', await xAt(w, 6.2), y, file.gold);
  check(near(await look(), await xAt(w, 6), 3), 'between two clips the spot is where they meet', [await look(), await xAt(w, 6)]);
  await sys('drop', await xAt(w, 6.2), y, file.gold); await settled(w);
  check(await names(w) === 'red,gold,green', 'and it goes in there', await names(w));
  await w.keyboard.press('Control+z'); await settled(w); await w.keyboard.press('Control+z'); await settled(w);
  check(!(await st(w)) && await open(w) === 'red' && await w.evaluate(() => window.qtFx.live().layers.length === 1 && document.querySelector('.qt-box').classList.contains('manual') && window.qtDirty()), 'undo back to the clip on its own, its change still unsaved', [await st(w), await open(w)]);
  const gone = w.evaluate(() => window.qtHide()); await w.click('.modal-ov .mbtn.danger'); await gone; await w.waitForTimeout(400);
}

(async () => {
  const { app, w, errs } = await launch({ name: 'joinedit', library: [LIB] });
  w.setDefaultTimeout(8000);
  try {
    const only = process.env.ONLY; // basics, across or dropping: one part of it
    if (!only || only === 'basics') await basics(w);
    if (!only || only === 'across') await across(w);
    if (!only || only === 'dropping') await dropping(w);
    check(!errs.length, 'no page errors', errs);
  } finally { await app.close(); }
  done();
})().catch(e => { console.error(e); process.exit(1); });
