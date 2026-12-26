// Dec 26, 2026: leaving out a part in the middle of a clip. In Trim the scissors (X) make a striped part of the
// timeline that isn't in the video; in Edit the clip on V1 is cut with the razor and a part deleted. How it plays and
// what's in the file is checked in timeparts.test.js.
const { launch, checker, gopLibrary, probe, OUT } = require('./helpers');
const fs = require('fs'), path = require('path');
const near = (a, b, d = 0.03) => Math.abs(a - b) <= d;

(async () => {
  const { check, done } = checker('cutout');
  // its own library: the same 12 s clip at 30 fps twice
  const src0 = path.join(gopLibrary()[0], 'Deadlock', 'Deadlock 2026.10.20 - 20.10.10.01.DVR.mp4'), lib = [path.join(OUT, 'cutoutlib')];
  fs.rmSync(lib[0], { recursive: true, force: true }); fs.mkdirSync(path.join(lib[0], 'Deadlock'), { recursive: true });
  for (const f of ['20 - 20', '21 - 10']) fs.copyFileSync(src0, path.join(lib[0], 'Deadlock', `Deadlock 2026.10.${f}.10.10.01.DVR.mp4`));
  const { app, w, errs } = await launch({ name: 'cutout', library: lib });
  try {
    await w.evaluate(() => { T.settingsSet({ editSave: 'auto' }); L.editSave = 'auto'; });
    const open = async n => { await w.click(`#libgrid .clip >> nth=${n}`); await w.waitForSelector('#qt.on'); await w.waitForTimeout(1500); };
    await open(1);
    const src = await w.evaluate(() => window.qtActivePath());
    const cuts = () => w.evaluate(() => ((window.qtFx.state() || {}).layers || []).filter(l => l.type === 'cut').map(l => [l.start, l.end]).sort((a, b) => a[0] - b[0]));
    const len = () => w.$eval('#qtlen', e => e.textContent), t = () => w.evaluate(() => window.qtApi.t());
    const seek = s => w.evaluate(x => window.qtApi.seekTo(x), s);
    const grip = (n, g) => w.$$eval('.qt-cut', (es, [n, g]) => { const r = es.sort((a, b) => a.offsetLeft - b.offsetLeft)[n].querySelector('.qt-cutg.' + g).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 30 }; }, [n, g]);
    const drag = async (n, g, to) => {
      const p = await grip(n, g), lane = await w.$eval('#qtlane', e => { const r = e.getBoundingClientRect(); return { l: r.left, w: r.width }; });
      await w.mouse.move(p.x, p.y); await w.mouse.down(); await w.mouse.move(p.x + 5, p.y); await w.mouse.move(lane.l + to / 12 * lane.w, p.y, { steps: 6 });
      const at = await t(); await w.mouse.up(); await w.waitForTimeout(350);
      return at;
    };

    // ---------- Trim ----------
    await w.click('#qtcut'); await w.waitForTimeout(350);
    let c = await cuts();
    check(c.length === 1 && near(c[0][0], 4.8) && near(c[0][1], 7.2), 'just opened: the scissors take a part out of the middle', c);
    check(await len() === '0:09.60', 'the length is without it', await len());
    check(await w.$$eval('.qt-cut', e => e.length) === 1 && await w.$eval('.qt-cutl', e => e.textContent) === '-2.4 s', 'it shows on the timeline', await w.$$eval('.qt-cutl', e => e.map(x => x.textContent)));
    const shown = await drag(0, 'e', 8);
    c = await cuts();
    check(near(c[0][1], 8, 0.06) && near(shown, 8, 0.06), 'its end can be dragged, and the picture follows', { c, shown });
    await drag(0, 's', 3);
    c = await cuts();
    check(near(c[0][0], 3, 0.06), 'and its start', c);
    // Del is about this one now, not the clip
    await w.keyboard.press('Delete'); await w.waitForTimeout(400);
    check(!(await cuts()).length && await w.evaluate(() => window.qtActivePath()) === src && !(await w.$$('.qt-cut')).length, 'Del puts it back; the clip is still there', await cuts());
    await w.keyboard.press('Control+z'); await w.waitForTimeout(400);
    check((await cuts()).length === 1, 'Undo takes it out again');
    await w.keyboard.press('Control+Shift+z'); await w.waitForTimeout(400);
    check(!(await cuts()).length, 'and Redo puts it back');
    await seek(5); await w.keyboard.press('x'); await w.waitForTimeout(350);
    c = await cuts();
    check(c.length === 1 && near(c[0][0], 5) && near(c[0][1], 7.4), 'X starts it at the playhead', c);
    await seek(1); await w.keyboard.press('x'); await w.waitForTimeout(350);
    c = await cuts();
    check(c.length === 2 && near(c[0][0], 1) && near(c[0][1], 3.4), 'and there can be more than one', c);
    await drag(0, 'e', 6);
    c = await cuts();
    check(c.length === 1 && near(c[0][0], 1) && near(c[0][1], 7.4), 'dragged up to the next one they are one', c);
    await drag(0, 's', 0);
    c = await cuts();
    check(!c.length && await w.$eval('#qtin', e => e.value) === '0:07.40', "dragged to the start of the trim it's the trim that starts later", [c, await w.$eval('#qtin', e => e.value)]);
    await w.keyboard.press('Control+z'); await w.waitForTimeout(400);
    c = await cuts();
    check(c.length === 1 && near(c[0][0], 1) && await w.$eval('#qtin', e => e.value) === '0:00.00', 'Undo brings that back', c);
    await w.click('.qt-cut .qt-cutx'); await w.waitForTimeout(350);
    check(!(await cuts()).length, 'its x puts it back too');
    await seek(4); await w.keyboard.press('x'); await w.waitForTimeout(300);
    await w.click('.qt-cut', { button: 'right', position: { x: 20, y: 30 } }); await w.waitForTimeout(250);
    check(await w.$('#ctxmenu >> text=Put Back') !== null, 'so does its menu');
    await w.keyboard.press('Escape'); await w.waitForTimeout(200);
    await w.keyboard.press('Escape');
    await w.click('#qtreset'); await w.waitForTimeout(350);
    check(!(await cuts()).length && await len() === '0:12.00' && await w.$eval('#qtreset', b => b.disabled), 'and Reset');

    // while it plays
    await seek(4); await w.keyboard.press('x'); await w.waitForTimeout(300); // 4 to 6.4
    await seek(3.6); await w.evaluate(() => window.qtApi.toggle()); await w.waitForTimeout(1200);
    const on = await t();
    await w.evaluate(() => window.qtApi.toggle());
    check(on > 6.7 && on < 7.6, 'playing goes over it', on);

    // kept with the clip, which still opens in Trim
    await w.click('.game.home'); await w.waitForTimeout(800);
    const card = p => w.evaluate(x => { const el = [...document.querySelectorAll('#libgrid .clip')].find(e => e._clip.path === x); return el && el.querySelector('.cdur').textContent; }, p);
    check(await card(src) === '0:10', 'the card shows the new length', await card(src));
    // the preview on the card
    const el = (await w.evaluateHandle(x => [...document.querySelectorAll('#libgrid .clip')].find(e => e._clip.path === x), src)).asElement();
    await el.hover(); await w.waitForTimeout(1500);
    const seen = await w.evaluate(async () => { const v = document.querySelector('#libgrid .clip > video'), out = []; if (!v) return null; v.currentTime = 3.5; const t0 = performance.now(); while (performance.now() - t0 < 1800) { await new Promise(requestAnimationFrame); out.push(v.currentTime); } return out; });
    check(seen && seen.some(x => x > 6.4) && seen.filter(x => x > 4.2 && x < 6.3).length < 4, 'playing on the card leaves it out', seen && [seen.length, seen.filter(x => x > 4.2 && x < 6.3).length, seen[seen.length - 1]]);
    await w.mouse.move(5, 300);
    await open(1);
    check((await cuts()).length === 1 && !(await w.evaluate(() => document.body.classList.contains('editlevel'))), 'opened again: it is there, in Trim', await cuts());
    const saved = await w.evaluate(p => T.qtExport({ path: p, start: 0, end: 12, as: 'video', dest: 'temp', audio: {}, fx: window.qtFx.state() }), src);
    check(saved.ok && near(+probe(saved.out).format.duration, 9.6, 0.1), 'and the file is without it', saved.ok ? probe(saved.out).format.duration : saved.error);

    // ---------- Edit ----------
    await w.keyboard.press('e'); await w.waitForTimeout(700);
    await w.evaluate(() => window.qtFx.setView(0, 12));
    const v1 = s => w.$eval('#qttracks .trow.v1 .trk-l', (e, x) => { const r = e.getBoundingClientRect(), v = window.qtFx.view(); return [r.left + (x - v.t0) / (v.t1 - v.t0) * r.width, r.top + r.height * 0.7]; }, s); // (timeline time)
    const click = async (s, o) => { await w.mouse.click(...await v1(s), o); await w.waitForTimeout(250); };
    check(await w.$$eval('.trk-cut.out', e => e.length) === 1, 'a line on V1 where it was');
    // steps don't go into it
    await seek(3.98); await w.keyboard.press('.'); await w.waitForTimeout(200);
    let a = await t(); await w.keyboard.press(','); await w.waitForTimeout(200);
    check(a > 6.39 && a < 6.5 && near(await t(), 3.98, 0.04), 'a frame on is after it, a frame back before it', [a, await t()]);
    await w.keyboard.press('c'); await click(1); await click(2.5); await w.keyboard.press('v');
    c = await cuts();
    check(c.length === 3 && near(c[0][0], 1, 0.05) && c[0][0] === c[0][1] && near(c[1][0], 2.5, 0.05), 'the razor cuts the clip on V1', c);
    check(await len() === '0:09.60', 'which takes nothing out', await len());
    await click(1.8);
    check(await w.$eval('#qtfxpropsh', e => e.textContent) === 'Part of the clip' && await w.$('.trk-part') !== null, 'a click selects the part between the cuts');
    await w.keyboard.press('Delete'); await w.waitForTimeout(400);
    c = await cuts();
    check(c.length === 2 && near(c[0][0], 1, 0.05) && near(c[0][1], 2.5, 0.05) && near(parseFloat((await len()).slice(2)), 8.1, 0.1), 'Delete leaves it out', [c, await len()]);
    await w.keyboard.press('Control+z'); await w.waitForTimeout(400);
    check((await cuts()).length === 3, 'Undo', await cuts());
    await w.keyboard.press('Control+Shift+z'); await w.waitForTimeout(400);
    // the first part: that's the trim
    await click(0.5); await w.keyboard.press('Delete'); await w.waitForTimeout(400);
    check((await cuts()).length === 1 && near(parseFloat((await w.$eval('#qtin', e => e.value)).slice(2)), 2.5, 0.05), 'the first part deleted: the trim starts there', [await cuts(), await w.$eval('#qtin', e => e.value)]);
    // the line's settings
    await w.click('.trk-cut.out'); await w.waitForTimeout(250);
    check(await w.$eval('#qtfxpropsh', e => e.textContent) === 'Cut', 'the line has settings');
    await w.click('#qtfxprops >> text=Put Back'); await w.waitForTimeout(350);
    check(!(await cuts()).length, 'with Put Back', await cuts());
    await seek(6); await click(4, {}); await seek(6); await w.keyboard.press('Control+k'); await w.waitForTimeout(300);
    c = await cuts();
    check(c.length === 1 && near(c[0][0], 6) && c[0][0] === c[0][1], 'Ctrl+K with the clip selected cuts it at the playhead', c);
    await click(8.5, { button: 'right' });
    await w.click('#ctxmenu >> text=Cut Out This Part'); await w.waitForTimeout(400);
    check(!(await cuts()).length && await w.$eval('#qtout', e => e.value) === '0:06.00', 'the last part, from the menu: the trim ends there', [await cuts(), await w.$eval('#qtout', e => e.value)]);

    // ---------- one of several clips ----------
    await w.click('.game.home'); await w.waitForTimeout(700);
    await w.evaluate(() => window.startJoin([...L.data.clips])); await w.waitForTimeout(1800);
    await w.evaluate(() => { if (document.body.classList.contains('editlevel')) window.qtApi.seekTo(1); });
    const total = () => w.$eval('#qtjointext', e => e.textContent);
    const first = await w.evaluate(() => window.qtActivePath()), was = await total();
    if (await w.evaluate(() => document.body.classList.contains('editlevel'))) { await w.keyboard.press('e'); await w.waitForTimeout(500); }
    await seek(3); await w.keyboard.press('x'); await w.waitForTimeout(500);
    check((await cuts()).length === 1 && await total() !== was, 'cut out of one of the combined clips', [await cuts(), was, await total()]);
    await w.keyboard.press('e'); await w.waitForTimeout(1200);
    check(await w.$$eval('.trk-cut.out', e => e.length) === 1, 'its line is on the timeline of all of them');
    const r = await w.evaluate(async () => { const paths = window.qtJoin.items(); return T.qtJoin({ paths, edits: await window.qtJoin.forExport(), as: 'video', dest: 'temp', target: 0 }); });
    const want = await w.evaluate(() => window.qtJoin.layout().total);
    check(r.ok && near(+probe(r.out).format.duration, want, 0.12), 'the combined video is as long as the timeline', r.ok ? [probe(r.out).format.duration, want] : r.error);
    check(await w.evaluate(p => { const c = L.data.clips.find(x => x.path === p); return !((c.edit && c.edit.fx && c.edit.fx.layers) || []).some(l => l.type === 'cut' && l.end > l.start); }, first), "the clip itself doesn't change");
    check(!errs.length, 'no page errors', errs);
  } catch (e) { check(false, 'test crashed', e.stack); }
  await app.close();
  done();
})();
