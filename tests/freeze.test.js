// Dec 26, 2026: Freeze in Edit's Effects tab: the picture stands still for a moment, with text or an arrow on it. How it
// plays and each frame of the file are checked in timeparts.test.js.
const { spawnSync } = require('child_process');
const { launch, checker, gopLibrary, FF, probe, OUT } = require('./helpers');
const fs = require('fs'), path = require('path');
const near = (a, b, d = 0.03) => Math.abs(a - b) <= d;

(async () => {
  const { check, done } = checker('freeze');
  // its own library: the same 12 s clip at 30 fps twice
  const src0 = path.join(gopLibrary()[0], 'Deadlock', 'Deadlock 2026.10.20 - 20.10.10.01.DVR.mp4'), lib = [path.join(OUT, 'freezelib')];
  fs.rmSync(lib[0], { recursive: true, force: true }); fs.mkdirSync(path.join(lib[0], 'Deadlock'), { recursive: true });
  for (const f of ['20 - 20', '21 - 10']) fs.copyFileSync(src0, path.join(lib[0], 'Deadlock', `Deadlock 2026.10.${f}.10.10.01.DVR.mp4`));
  const { app, w, errs } = await launch({ name: 'freeze', library: lib });
  try {
    await w.evaluate(() => { T.settingsSet({ editSave: 'auto' }); L.editSave = 'auto'; });
    const open = async n => { await w.click(`#libgrid .clip >> nth=${n}`); await w.waitForSelector('#qt.on'); await w.waitForTimeout(1500); };
    await open(1);
    const src = await w.evaluate(() => window.qtActivePath());
    const layers = type => w.evaluate(t => ((window.qtFx.state() || {}).layers || []).filter(l => l.type === t), type);
    const fz = async () => (await layers('freeze'))[0];
    const len = () => w.$eval('#qtlen', e => e.textContent), t = () => w.evaluate(() => window.qtApi.t());
    const seek = async s => { await w.evaluate(x => window.qtApi.seekTo(x), s); await w.waitForTimeout(150); };
    const inFrame = x => x && x.end > x.start && Math.floor(x.start * 30) === Math.floor(x.end * 30); // (30 fps: both ends inside one frame)
    const xAt = s => w.$eval('#qttracks .trow.v1 .trk-l', (e, x) => { const r = e.getBoundingClientRect(), v = window.qtFx.view(); return r.left + (x - v.t0) / (v.t1 - v.t0) * r.width; }, s); // (timeline time)
    const box = sel => w.$eval(sel, e => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, w: r.width, y: r.top + r.height / 2 }; });
    const block = async () => box(`#qttracks .trk-b[data-id="${(await fz()).id}"]`);
    const drag = async (x, y, to) => { await w.mouse.move(x, y); await w.mouse.down(); await w.mouse.move(x + 6, y); await w.mouse.move(to, y, { steps: 8 }); await w.mouse.up(); await w.waitForTimeout(450); };

    await w.keyboard.press('e'); await w.waitForTimeout(700);
    await w.evaluate(() => window.qtFx.pickTab('effects')); await w.waitForTimeout(200);
    await seek(4.01);
    await w.click('#qtassets .as-tile >> text=Freeze'); await w.waitForTimeout(500);
    let x = await fz();
    check(x && x.len === 1 && inFrame(x) && near(x.start, 4.01, 0.02), 'the tile freezes the frame at the playhead for 1 s', x);
    check(await len() === '0:13.00', 'the video is 1 s longer', await len());
    check(await w.$eval('#qtfxpropsh', e => e.textContent) === 'Freeze', 'and its settings show');
    await w.evaluate(() => window.qtFx.setView(0, 13)); await w.waitForTimeout(200);
    let b = await block();
    check(near(b.l, await xAt(4.01), 3) && near(b.r, await xAt(5.01), 4), 'its block is as wide as it lasts', [b, await xAt(4), await xAt(5)]);
    await w.click('#qtfxprops .chip >> text="3 s"'); await w.waitForTimeout(300);
    x = await fz();
    check(x.len === 3 && await len() === '0:15.00', 'the Length chips', [x, await len()]);
    await w.keyboard.press('Control+z'); await w.waitForTimeout(400);
    check((await fz()).len === 1, 'Undo', await fz());
    await w.evaluate(() => window.qtFx.setView(0, 13)); await w.waitForTimeout(200);

    // text on it lasts as long, and goes along
    await seek((await fz()).start + 0.0005);
    await w.evaluate(() => window.qtFx.useAsset('text:title')); await w.waitForTimeout(500);
    await w.keyboard.press('Escape'); await w.waitForTimeout(150);
    let tx = (await layers('text'))[0];
    check(tx && near(tx.start, 4.01, 0.02) && near(tx.end - tx.start, 1, 0.002), 'text added there is on the freeze from start to end', tx);
    await seek((await fz()).start + 0.0005);
    await w.evaluate(() => window.qtFx.useAsset('shape:arrow')); await w.waitForTimeout(400);
    const ar = (await layers('shape'))[0];
    check(ar && near(ar.start, tx.start, 0.002) && near(ar.end, tx.end, 0.002), 'an arrow too', ar);
    b = await block();
    await drag(b.r - 2, b.y, await xAt(6.51));
    x = await fz(); tx = (await layers('text'))[0];
    check(near(x.len, 2.5, 0.1), 'dragging its end makes it longer', x);
    check(near(tx.end - tx.start, x.len, 0.002) && near((await layers('shape'))[0].end, tx.end, 0.002), 'and what is on it', tx);
    b = await block();
    await drag(b.l + 20, b.y, await xAt(8) + 20);
    x = await fz(); tx = (await layers('text'))[0];
    check(inFrame(x) && near(x.start, 8, 0.12) && near(x.len, 2.5, 0.1), 'dragged to another moment it stands on a frame there', x);
    check(near(tx.start, x.start, 0.002) && near(tx.end - tx.start, x.len, 0.002), 'with the text', tx);
    check(near(await t(), x.start, 0.005), 'the playhead is on it', await t());
    b = await block();
    await w.mouse.click(b.l + 15, b.y, { button: 'right' }); await w.waitForTimeout(250);
    check(await w.$$eval('#ctxmenu .ctxitem, #ctxmenu button', e => e.map(i => i.textContent).join('|')).then(s => /Delete/.test(s) && !/Split|Duplicate|Copy/.test(s)), 'its menu has what it can do');
    await w.keyboard.press('Escape'); await w.waitForTimeout(150);

    // a second one on the same frame comes after it; a speed part over it leaves its length alone
    await w.evaluate(() => window.qtFx.pickTab('effects'));
    await seek(x.start + 0.0005); await w.evaluate(() => window.qtFx.useAsset('fx:freeze')); await w.waitForTimeout(500);
    const two = (await layers('freeze')).sort((p, q) => p.start - q.start);
    check(two.length === 2 && two[1].start >= two[0].end && near(two[1].start, two[0].end, 0.005), 'another one on the same frame comes right after it', two);
    await w.keyboard.press('Delete'); await w.waitForTimeout(400);
    check((await layers('freeze')).length === 1, 'Delete takes the selected one away', await layers('freeze'));
    x = await fz();
    await seek(7.5); await w.evaluate(() => window.qtFx.useAsset('fx:speed')); await w.waitForTimeout(500);
    const sp = (await layers('speed'))[0], dur = await w.evaluate(() => { const m = window.qtFx.map(), z = window.qtFx.state().layers.find(l => l.type === 'freeze'); return m.toOut(z.end) - m.toOut(z.start); });
    check(sp && sp.start < x.start && sp.end > x.end && near(dur, x.len, 0.002), 'inside a slowed part it lasts as long as it says', [sp, dur]);
    await w.keyboard.press('Delete'); await w.waitForTimeout(400);

    // kept with the clip, and in the file
    await w.click('.game.home'); await w.waitForTimeout(900); await open(1);
    const y = await fz();
    check(y && y.start === x.start && y.end === x.end && y.len === x.len, 'opened again: the same', [x, y]);
    const file = await w.evaluate(p => T.qtExport({ path: p, start: 0, end: 12, as: 'video', dest: 'temp', audio: {}, fx: window.qtFx.state() }), src);
    check(file.ok && near(+probe(file.out).format.duration, 12 + x.len, 0.1), 'the file is as much longer', file.ok ? probe(file.out).format.duration : file.error);
    // the text is only there while it stands still: compare with the same file without it
    const bare = await w.evaluate(p => { const s = window.qtFx.state(); return T.qtExport({ path: p, start: 0, end: 12, as: 'video', dest: 'temp', audio: {}, fx: { ...s, layers: s.layers.filter(l => l.type === 'freeze') } }); }, src);
    const psnr = at => { const r = spawnSync(FF, ['-hide_banner', '-ss', String(at), '-i', file.out, '-ss', String(at), '-i', bare.out, '-frames:v', '1', '-lavfi', '[0:v][1:v]psnr', '-f', 'null', '-'], { encoding: 'utf8' }); const m = String(r.stderr).match(/average:(inf|[\d.]+)/); return m ? (m[1] === 'inf' ? 99 : +m[1]) : null; };
    const q = [psnr(x.start - 0.3), psnr(x.start + 0.2), psnr(x.start + x.len - 0.2), psnr(x.start + x.len + 0.3)];
    check(q[1] < 30 && q[2] < 30 && q[0] > q[1] + 5 && q[3] > q[2] + 5, 'text and arrow show from the start of the freeze to its end, and not outside', q);

    // a sound that was added plays on while the clip stands still (the clip's own is silent then)
    const wav = path.join(OUT, 'freeze-tone.wav');
    spawnSync(FF, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=16', wav]);
    await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, wav);
    await seek(0); await w.evaluate(() => window.qtFx.useAsset('file:audio')); await w.waitForTimeout(1500);
    const loud = await w.evaluate(async p => { const s = window.qtFx.state(), one = async fx => (await T.qtExport({ path: p, start: 0, end: 12, as: 'video', dest: 'temp', audio: {}, fx })).out; return [s.sounds.length, await one(s), await one({ ...s, sounds: [] })]; }, src);
    const level = f => { const r = spawnSync(FF, ['-hide_banner', '-ss', String(x.start + 0.2), '-t', String(x.len - 0.4), '-i', f, '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }); const m = String(r.stderr).match(/mean_volume: (-?[\d.]+) dB/); return m ? +m[1] : -99; };
    check(loud[0] === 1 && level(loud[1]) > -35 && level(loud[2]) < -60, 'an added sound plays on over the freeze', [loud[0], level(loud[1]), level(loud[2])]);
    await w.evaluate(() => window.qtFx.setState({ ...window.qtFx.state(), sounds: [] })); await w.waitForTimeout(400);

    // ---------- one of several clips ----------
    await w.click('.game.home'); await w.waitForTimeout(700);
    await w.evaluate(() => window.startJoin([...L.data.clips].reverse())); await w.waitForTimeout(1800);
    if (!await w.evaluate(() => document.body.classList.contains('editlevel'))) { await w.keyboard.press('e'); await w.waitForTimeout(1200); }
    const total = () => w.evaluate(() => window.qtJoin.layout().total), was = await total(), had = (await layers('freeze')).length;
    await seek(3); await w.evaluate(() => window.qtFx.useAsset('fx:freeze')); await w.waitForTimeout(700);
    check((await layers('freeze')).length === had + 1 && near(await total(), was + 1, 0.01), 'a freeze in one of the combined clips', [had, await layers('freeze'), was, await total()]);
    const r = await w.evaluate(async () => { const paths = window.qtJoin.items(); return T.qtJoin({ paths, edits: await window.qtJoin.forExport(), as: 'video', dest: 'temp', target: 0 }); });
    check(r.ok && near(+probe(r.out).format.duration, await total(), 0.12), 'the combined video is as long as the timeline', r.ok ? [probe(r.out).format.duration, await total()] : r.error);
    check(!errs.length, 'no page errors', errs);
  } catch (e) { check(false, 'test crashed', e.stack); }
  await app.close();
  done();
})();
