// A card dragged before its file is made: a picture of it follows the mouse, and the real drag takes over once
// the file is there. (What the other program gets can't be checked here: startDrag is caught.)
const fs = require('fs');
const { launch, checker, gopLibrary } = require('./helpers');
const { check, done } = checker('carddrag');

(async () => {
  const { app, w, errs } = await launch({ name: 'carddrag', library: gopLibrary() });
  try {
    // startDrag is written down, and making the file waits until the test lets it go on
    await app.evaluate(({ BrowserWindow, ipcMain }) => {
      global.__drags = []; global.__gate = null; global.__asked = 0;
      BrowserWindow.getAllWindows()[0].webContents.startDrag = o => global.__drags.push(o.file);
      const real = ipcMain._invokeHandlers.get('drag-prepare');
      ipcMain.removeHandler('drag-prepare');
      ipcMain.handle('drag-prepare', async (...a) => { global.__asked++; if (global.__gate) await global.__gate; return real(...a); });
    });
    const hold = () => app.evaluate(() => { global.__gate = new Promise(r => { global.__open = r; }); });
    const release = () => app.evaluate(() => { global.__open(); global.__gate = null; });
    const drags = () => app.evaluate(() => global.__drags);
    // a new trim each time, so its file isn't there yet
    const trim = async (a, b) => {
      await w.evaluate(async ([a, b]) => { const c = L.data.clips[0]; await T.qtEdit(c.path, { in: a, out: b, dur: 12, audio: {} }); L.dirty = true; await loadLibrary(); }, [a, b]);
      await w.waitForFunction(a => { const el = document.querySelector('#libgrid .clip'); return el && el._clip.edit && el._clip.edit.in === a; }, a, { timeout: 5000 });
    };
    const card = await w.$eval('#libgrid .clip', e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y }; });
    const grab = async () => {
      await w.mouse.move(700, 15); await w.waitForTimeout(100);
      await w.mouse.move(card.x + 120, card.y + 60); await w.mouse.down();
      await w.mouse.move(card.x + 130, card.y + 66); await w.mouse.move(card.x + 200, card.y + 120, { steps: 4 });
      await w.waitForTimeout(150);
    };
    const state = () => w.evaluate(() => { const g = document.querySelector('.dragghost'), r = g && g.getBoundingClientRect(); return { ghost: !!g, x: r && r.x, y: r && r.y, pic: !!(g && g.querySelector('img')), early: !!earlyDrag, body: document.body.className, toast: document.getElementById('libtoast').textContent, lifted: !!document.querySelector('.clip.lifted'), open: !!document.querySelector('#qt.on') }; });

    // held until it's ready
    await trim(1.2, 7.3); await hold(); await grab();
    let s = await state();
    check(s.ghost && s.pic && s.lifted, 'the card comes along before its file is made', s);
    check(!(await drags()).length, 'nothing is handed over yet');
    await w.mouse.move(600, 500, { steps: 3 }); s = await state();
    check(Math.abs(s.x - 610) < 2 && Math.abs(s.y - 510) < 2, 'its picture follows the mouse', s);
    await w.waitForTimeout(500);
    check(await w.evaluate(() => !preview.video), 'nothing plays meanwhile');
    await release();
    for (let i = 0; i < 100 && !(await drags()).length; i++) await w.waitForTimeout(100);
    let d = await drags(); s = await state();
    check(d.length === 1 && /_trim\.mp4$/.test(d[0]) && fs.existsSync(d[0]) && fs.statSync(d[0]).size > 1000, 'once made, the real drag starts by itself with the whole file', d);
    check(!s.ghost && !s.early && !/dragearly/.test(s.body), 'and the picture goes', s);
    await w.mouse.up(); await w.waitForTimeout(400);

    // let go too soon, over the card itself
    await trim(1.4, 7.1); await hold(); await grab(); await w.mouse.up(); await w.waitForTimeout(200);
    s = await state();
    check(!s.ghost && !s.lifted && !s.open && !/dragearly/.test(s.body), 'let go too soon: it goes back, and the clip does not open', s);
    check(/too soon/.test(s.toast), 'and says so', s.toast);
    await release();
    await w.waitForFunction(() => /Ready/.test(document.getElementById('libtoast').textContent), null, { timeout: 10000 }).catch(() => {});
    check(/Ready/.test((await state()).toast), "then says when it's ready", (await state()).toast);
    check((await drags()).length === 1, 'no drag without the button down');
    await grab(); d = await drags();
    check(d.length === 2 && !(await state()).ghost, 'dragged again, it goes at once', d);
    await w.mouse.move(700, 15); await w.mouse.up(); // (a real drag keeps the release to itself; here it would be a click) await w.waitForTimeout(400);

    // Escape
    await trim(1.6, 6.9); await hold(); await grab(); await w.keyboard.press('Escape');
    s = await state();
    check(!s.ghost && !s.lifted, 'Escape stops it', s);
    await w.mouse.up(); await release(); await w.waitForTimeout(2500);
    s = await state();
    check((await drags()).length === 2 && !s.open && !s.early, 'and nothing is dragged or opened after', s);

    // the seek bar only comes up, and takes the mouse, once the video shows
    const spot = await w.$eval('#libgrid .clip', e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: e.querySelector('.cbottom').getBoundingClientRect().top - 12 }; });
    const bar = () => w.$eval('#libgrid .clip', e => ({ up: e.querySelector('.trk').getBoundingClientRect().left - e.getBoundingClientRect().left > 8, pic: !!e.querySelector('.pv'), scrub: e.classList.contains('scrubbing'), on: !!e.querySelector(':scope > video.on') }));
    const onto = async () => { await w.mouse.move(700, 15); await w.waitForTimeout(200); await w.mouse.move(spot.x, spot.y); };
    const pull = async () => { await w.mouse.move(spot.x + 12, spot.y - 6); await w.mouse.move(spot.x + 80, spot.y - 60, { steps: 4 }); await w.waitForTimeout(200); };
    const letGo = async () => { await w.mouse.move(700, 15); await w.mouse.up(); await w.waitForTimeout(200); };
    await w.evaluate(() => T.dragPrepare(L.data.clips[0].path)); // (made, so the drags below start at once)
    const n = async () => (await drags()).length;
    let had = await n();
    await onto(); let b = await bar();
    check(!b.up && !b.pic && !b.on, 'the bar stays down until the video plays', b);
    await w.mouse.down(); await pull(); b = await bar();
    check(await n() === had + 1 && !b.scrub, 'a drag from there before it plays takes the clip', { b, drags: await n() - had });
    await letGo(); had = await n();

    await onto(); await w.mouse.down();
    const played = await w.waitForFunction(() => document.querySelector('#libgrid .clip > video.on'), null, { timeout: 5000 }).then(() => true, () => false);
    await w.waitForTimeout(200); b = await bar();
    check(played && !b.up, 'pressed before it plays: the bar does not come up under the press', b);
    await pull(); b = await bar();
    check(await n() === had + 1 && !b.scrub, 'and the drag still takes the clip', { b, drags: await n() - had });
    await letGo(); had = await n();

    await onto(); await w.waitForSelector('#libgrid .clip.canseek', { timeout: 5000 }); await w.waitForTimeout(150);
    b = await bar();
    check(b.up && b.pic, 'once it plays the bar comes up under a waiting mouse, with its picture', b);
    await w.evaluate(() => { barAt = performance.now(); }); // as if it had only just come up, however slow this machine is
    await w.mouse.down(); await pull(); b = await bar();
    check(await n() === had + 1 && !b.scrub, 'pressed just as it comes up, the clip is dragged', { b, drags: await n() - had });
    await letGo(); had = await n();

    await onto(); await w.waitForSelector('#libgrid .clip.canseek', { timeout: 5000 }); await w.waitForTimeout(500);
    await w.mouse.down(); await pull(); b = await bar();
    check(await n() === had && b.scrub, 'after that it seeks, and drags nothing', { b, drags: await n() - had });
    await w.mouse.up(); await w.waitForTimeout(200);
    check(!(await state()).open, 'letting go of the bar opens nothing');

    // the page still works as before
    await w.mouse.move(700, 15); await w.mouse.move(card.x + 120, card.y + 60);
    check(await w.waitForFunction(() => preview.video && !preview.video.paused, null, { timeout: 5000 }).then(() => true, () => false), 'cards play again');
    await w.mouse.click(card.x + 120, card.y + 60);
    check(await w.waitForSelector('#qt.on', { timeout: 5000 }).then(() => true, () => false), 'and open with a click');
    check(!errs.length, 'no page errors', errs);
  } finally { await app.close(); done(); }
})().catch(e => { console.log('FAIL carddrag', e); process.exit(1); });
