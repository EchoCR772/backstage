// A drag that starts right after another change is an undo step of its own, in Trim, on Edit's timeline and on the picture, for
// one clip and for several; typing goes on while other clips change; Undo after clearing an exported combined video; a long
// part cut out (the export reads around it), alone and combined. ONLY=drag|typing|exported|long runs one part.
const { OUT, launch, checker, probe } = require('./helpers.js');
const { near, file, makeClips, ff, frames, flashes, beeps } = require('./colourclips.js');
const path = require('path');
const { check, done } = checker('thirdlook');

const part = process.env.ONLY || '', name = 'thirdlook' + part;
const settled = async w => { await w.waitForFunction(() => window.qtActivePath() && !window.qtFx.moving() && document.getElementById('qtstage').dataset.renderer); await w.waitForTimeout(400); };
const start = async (w, keys) => { await w.evaluate(async ps => { await window.startJoin(ps.map(p => L.data.clips.find(c => c.path === p))); }, keys.map(k => file[k])); await settled(w); };
const openOne = async (w, k) => { await w.evaluate(p => openQuickTrim(L.data.clips.find(c => c.path === p)), file[k]); await settled(w); };
const leave = async w => { await w.evaluate(() => window.qtHide()); await w.waitForTimeout(500); };
const press = async (w, k, ms = 500) => { await w.keyboard.press(k); await w.waitForTimeout(ms); };
const kept = w => w.evaluate(() => drafts().length);
// the drag takes long enough for a save that was still waiting to come in the middle of it
const drag = async (w, x, y, dx, dy = 0) => {
  await w.mouse.move(x, y); await w.mouse.down();
  for (let i = 1; i <= 8; i++) { await w.mouse.move(x + dx * i / 8, y + dy * i / 8); await w.waitForTimeout(60); }
  await w.mouse.up(); await w.waitForTimeout(500);
};
const mid = (w, sel) => w.$eval(sel, e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });

const parts = {
  async drag({ w }) {
    await w.evaluate(() => { T.settingsSet({ editSave: 'auto' }); L.editSave = 'auto'; });
    for (const many of [false, true]) {
      const as = many ? 'several clips: ' : 'one clip: ';
      if (many) await start(w, ['red', 'green']); else await openOne(w, 'gold');
      const ends = () => w.evaluate(() => [document.getElementById('qtin').value, document.getElementById('qtout').value].map(s => s.split(':').reduce((a, b) => a * 60 + +b, 0)));
      await w.evaluate(() => window.qtApi.seekTo(1)); await w.waitForTimeout(200);
      const [gx, gy] = await mid(w, '#qtgout'), before = await ends();
      await w.keyboard.press('i'); await drag(w, gx - 1, gy, -150);
      const after = await ends(); await press(w, 'Control+z'); const back = await ends();
      check(near(after[0], 1, 0.05) && after[1] < before[1] - 0.5 && near(back[0], 1, 0.05) && near(back[1], before[1], 0.02), as + 'the end dragged right after the start was set: Undo takes back the drag only', [before, after, back]);
      await press(w, 'Control+z'); check(near((await ends())[0], 0, 0.02), as + 'and the next Undo the start', await ends());

      await press(w, 'e', 900); await w.evaluate(() => window.qtApi.seekTo(1)); await w.waitForTimeout(300);
      const one = () => w.evaluate(() => { const l = (window.qtFx.state() || { layers: [] }).layers.find(l => l.type === 'shape'); return l ? [l.start, l.end, l.box.x, l.box.y].map(x => +x.toFixed(3)) : null; });
      const where = () => w.evaluate(() => { const l = window.qtFx.state().layers.find(l => l.type === 'shape'), r = document.querySelector(`#qttracks .trk-b[data-id="${l.id}"]`).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
      await w.evaluate(() => window.qtFx.useAsset('shape:rect')); let was = await one(), [x, y] = await where();
      await drag(w, x, y, -120); let now = await one(); await press(w, 'Control+z');
      check(now[0] < was[0] - 0.1 && (await one() || []).join() === was.join(), as + 'a block dragged on the timeline right after it was added', [was, now, await one()]);
      await press(w, 'Control+z'); check(await one() === null, as + 'the next Undo takes the block away', await one());

      await w.evaluate(() => window.qtFx.useAsset('shape:rect')); was = await one();
      await w.waitForSelector('.fx-h.se'); const hit = await mid(w, '.fx-h.se'), width = () => w.evaluate(() => { const l = (window.qtFx.state() || { layers: [] }).layers.find(l => l.type === 'shape'); return l ? +l.box.w.toFixed(3) : 0; }), w0 = await width();
      await drag(w, ...hit, -60, -30); now = await width(); await press(w, 'Control+z');
      check(now < w0 - 0.01 && await width() === w0, as + 'resized on the picture right after it was added', [w0, now, await width()]);
      await leave(w);
    }
  },

  async typing({ w }) {
    await w.evaluate(() => { T.settingsSet({ editSave: 'auto' }); L.editSave = 'auto'; });
    await start(w, ['red', 'green', 'gold']); await press(w, 'e', 800);
    await press(w, 't'); await w.click('#fxtext'); await w.keyboard.press('Control+a'); await w.keyboard.type('well');
    await w.evaluate(p => setClipTitle(L.data.clips.find(c => c.path === p), 'Another name'), file.gold); await w.waitForTimeout(600);
    await w.keyboard.type(' cvx played');
    const r = await w.evaluate(() => ({ on: document.activeElement.id, text: window.qtFx.state().layers.find(l => l.type === 'text').text, n: window.qtFx.state().layers.length }));
    check(r.on === 'fxtext' && r.text === 'well cvx played' && r.n === 1, 'typing a text goes on while another clip gets a new name', r);
    await w.keyboard.press('Escape'); await w.waitForTimeout(500);
    check(await w.evaluate(() => window.qtFx.state().layers[0].text) === 'well cvx played', 'and it is kept');
    await w.evaluate(() => window.qtFx.select('clip')); await press(w, 'Backspace', 900);
    check(await w.evaluate(() => window.qtJoin.count()) === 2, 'Backspace takes the selected clip out, as Delete does');
    await leave(w);
  },

  async exported({ w }) {
    await start(w, ['red', 'green']);
    await w.click('#qtsave'); await w.waitForFunction(() => /Exported/.test(document.querySelector('.qt-foot').textContent), null, { timeout: 40000 }); await w.waitForTimeout(800);
    check(await kept(w) === 0, 'exported: no draft any more', await kept(w));
    await w.click('.qj-link:has-text("Clear")'); await w.waitForTimeout(500);
    await w.click('.toastbtn'); await settled(w); await w.waitForTimeout(900);
    check(await w.evaluate(() => window.qtJoin.count()) === 2 && await kept(w) === 0, 'cleared and undone: the clips are back, and it is still the exported one', await kept(w));
    await w.evaluate(() => window.qtApi.seekTo(1)); await press(w, 'i', 900);
    check(await kept(w) === 1, 'a change after that makes a draft', await kept(w));
    await leave(w);
  },

  // a flash and a beep every second: what's left of 40 s with 29 s cut out of it
  async long({ w }) {
    const cut = { id: 'c1', type: 'cut', track: 0, start: 3.5, end: 32.5 }, edit = { in: 1, out: 36, dur: 40, audio: {}, fx: { layers: [cut] } };
    const r = await w.evaluate(async ([p, cut]) => T.qtExport({ path: p, start: 1, end: 36, as: 'video', dest: 'temp', audio: {}, fx: { layers: [cut] } }), [file.long, cut]);
    const good = (l, want) => l.length === want.length && l.every((t, i) => near(t, want[i], 0.035));
    check(r.ok, 'made', r.error);
    const fr = frames(r.out), fl = flashes(fr), b = beeps(r.out);
    check(fr.length === 180 && good(fl, [0, 1, 2, 3, 4, 5]) && good(b, [0, 1, 2, 3, 4, 5]), 'every frame, flash and beep is where it belongs', [fr.length, fl, b]);
    const j = await w.evaluate(async ([ps, e]) => T.qtJoin({ paths: ps, edits: [e, null], as: 'video', dest: 'temp' }), [[file.long, file.gold], edit]);
    check(j.ok, 'combined', j.error);
    const g = flashes(frames(j.out)), d = +probe(j.out).format.duration;
    check(good(g, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) && near(d, 10, 0.1), 'also in a combined video', [g, d]);
  },
};

(async () => {
  for (const [k, run] of Object.entries(parts)) {
    if (part && part !== k) continue;
    const LIB = makeClips(name + 'lib');
    if (k === 'long') ff(['-f', 'lavfi', '-i', "color=0xb02020:s=320x180:r=30:d=40,drawbox=t=fill:c=white:enable='lt(mod(t+0.0001,1),0.1)'", '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*500*t)*lt(mod(t,1),0.1)':s=48000:d=40",
      '-c:v', 'libx264', '-preset', 'veryfast', '-g', '120', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file.long = path.join(OUT, name + 'lib', 'Peak', 'Peak 2026.10.26 - 20.10.16.01.DVR.mp4')]);
    const o = await launch({ name, library: [LIB] });
    o.w.setDefaultTimeout(8000);
    try { await run(o); } catch (e) { check(false, k + ' ran to the end', String(e.stack || e).slice(0, 900)); }
    check(!o.errs.length, k + ': no page errors', o.errs);
    await o.app.close().catch(() => {});
  }
  done();
})();
