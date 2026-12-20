// Full screen in the editor (Dec 6, 2026): the button in Trim's and Edit's bars and the F key fill the
// screen with the picture and a play bar (play, -10/+10, listening volume, time over the trim, loop,
// exit); the bar and pointer hide while playing; Esc / F / the button leave; only playback keys work
// there; closing the clip leaves it too.
const path = require('path');
const { launch, checker, gopLibrary, OUT } = require('./helpers');

(async () => {
  const { check, done } = checker('fullscreen');
  const gpu = process.argv.includes('--gpu');
  const { app, w, errs } = await launch({ name: 'fullscreen' + (gpu ? '-gpu' : ''), library: gopLibrary(), gpu });
  const full = () => w.evaluate(() => window.qtFull());
  const winFull = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen());
  const box = sel => w.$eval(sel, e => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  const shown = sel => w.$eval(sel, e => e.offsetParent !== null || getComputedStyle(e).position === 'fixed').catch(() => false);
  try {
    await w.click('.game:has-text("Deadlock")'); await w.waitForTimeout(400);
    await w.click('#libgrid .clip >> nth=0'); await w.waitForSelector('#qt.on');
    await w.waitForFunction(() => document.getElementById('qtstage').dataset.renderer, null, { timeout: 15000 });
    await w.waitForTimeout(800);
    check(await shown('#qtfull'), 'Trim has a full screen button');
    check(!(await shown('#qtfsbar')), 'the full screen bar is hidden normally');
    const small = await box('#qtview');

    // a trim, so the bar's time is the trim's
    await w.evaluate(() => window.qtApi.seekTo(2)); await w.keyboard.press('i');
    await w.evaluate(() => window.qtApi.seekTo(8)); await w.keyboard.press('o');
    await w.waitForTimeout(300);

    await w.click('#qtfull'); await w.waitForTimeout(700);
    check(await full(), 'the button turns full screen on');
    check(await winFull(), 'the window goes full screen');
    const vp = await w.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    const st = await box('#qtstage');
    check(st.x === 0 && st.y === 0 && Math.abs(st.w - vp.w) < 2 && Math.abs(st.h - vp.h) < 2, 'the stage covers the whole window', { st, vp });
    const big = await box('#qtview');
    check(big.w > small.w + 50, 'the picture grows', { small, big });
    check(await shown('#qtfsbar'), 'the play bar shows');
    check(await w.$eval('#qtedit', e => getComputedStyle(e).display === 'none'), 'no edit handles over the picture');
    const top = await w.evaluate(() => { const e = document.elementFromPoint(innerWidth / 2, 10); return e && e.closest('#qtstage') ? 'stage' : (e && e.id) || e && e.className; });
    check(top === 'stage', 'nothing (title bar) shows over the top of it', top);
    check(await w.$eval('#fslen', e => e.textContent).then(t => /^0:06/.test(t)), 'the bar shows the trim\'s length', await w.$eval('#fslen', e => e.textContent));
    check(await w.$eval('#fstitle', e => e.textContent.length > 0), 'and the clip\'s name');
    await w.screenshot({ path: path.join(OUT, 'fullscreen-trim.png') });

    // keys: Space plays, E does nothing here, the seek line seeks
    await w.keyboard.press(' '); await w.waitForTimeout(800);
    check(await w.$eval('#fscur', e => e.textContent).then(t => t !== '0:00.00'), 'Space plays and the time moves', await w.$eval('#fscur', e => e.textContent));
    await w.mouse.move(300, 300); await w.waitForTimeout(2900);
    check(await w.$eval('#qtstage', e => e.classList.contains('fsidle')), 'the bar hides while playing and the mouse is still');
    await w.mouse.move(320, 320); await w.waitForTimeout(100);
    check(!(await w.$eval('#qtstage', e => e.classList.contains('fsidle'))), 'moving the mouse brings it back');
    // the mouse leaving the player (another screen) hides it at once, not after the 2.5 s wait
    await w.$eval('#qtstage', e => e.dispatchEvent(new PointerEvent('pointerleave')));
    check(await w.$eval('#qtstage', e => e.classList.contains('fsidle')), 'leaving the player hides the bar at once');
    await w.mouse.move(300, 300); await w.waitForTimeout(100);
    check(!(await w.$eval('#qtstage', e => e.classList.contains('fsidle'))), 'coming back brings it back');
    const ico = () => w.$eval('#fsplay .ico', e => e.dataset.ico);
    check(await ico() === 'pause', 'still playing before the bar\'s pause', await ico());
    await w.click('#fsplay'); await w.waitForTimeout(200);
    check(await ico() === 'play', 'the bar\'s button pauses', await ico());
    const sk = await box('#fsseek');
    await w.mouse.click(sk.x + sk.w / 2, sk.y + sk.h / 2); await w.waitForTimeout(300);
    const t = await w.evaluate(() => window.qtApi.t());
    check(Math.abs(t - 5) < 0.3, 'clicking the middle of the seek line goes to the middle of the trim', t);
    await w.keyboard.press('e'); await w.waitForTimeout(300);
    check(await w.evaluate(() => !document.body.classList.contains('editlevel')) && await full(), 'E does nothing in full screen');
    // clicking the picture plays / pauses
    await w.mouse.click(vp.w / 2, vp.h / 3); await w.waitForTimeout(400);
    check(await w.$eval('#fsplay .ico', e => e.innerHTML.includes('M7 5h3.5')), 'clicking the picture plays');
    await w.mouse.click(vp.w / 2, vp.h / 3); await w.waitForTimeout(200);

    await w.keyboard.press('Escape'); await w.waitForTimeout(600);
    check(!(await full()), 'Esc leaves full screen');
    check(!(await winFull()), 'and the window too');
    check(await w.evaluate(() => window.qtIsOpen()), 'the clip stays open');
    const back = await box('#qtview');
    check(Math.abs(back.w - small.w) < 3, 'the picture goes back to its size', { small, back });

    // F in Edit, the Edit bar's button, F to leave
    await w.keyboard.press('e'); await w.waitForTimeout(600);
    check(await shown('#etlfull'), 'Edit has a full screen button');
    await w.click('#etlfull'); await w.waitForTimeout(600);
    check(await full(), 'Edit\'s button turns it on');
    await w.screenshot({ path: path.join(OUT, 'fullscreen-edit.png') });
    const outside = await w.evaluate(() => { const bad = []; for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) { const x = innerWidth * (i + 0.5) / 9, y = innerHeight * (j + 0.5) / 9, e = document.elementFromPoint(x, y); if (!e || !e.closest('#qtstage')) bad.push([Math.round(x), Math.round(y), e && (e.id || e.className)]); } return bad; });
    check(!outside.length, 'nothing from the Edit page shows over it', outside);
    await w.keyboard.press('f'); await w.waitForTimeout(500);
    check(!(await full()), 'F leaves it');
    await w.keyboard.press('f'); await w.waitForTimeout(500);
    check(await full(), 'F turns it on');
    await w.click('#fsexit'); await w.waitForTimeout(500);
    check(!(await full()), 'the exit button leaves it');

    // already full screen with F11: leaving the editor's full screen keeps the window full screen
    await w.keyboard.press('F11'); await w.waitForTimeout(500);
    await w.keyboard.press('f'); await w.waitForTimeout(500);
    await w.keyboard.press('Escape'); await w.waitForTimeout(500);
    check(await winFull(), 'a window that was full screen (F11) stays full screen');
    await w.keyboard.press('F11'); await w.waitForTimeout(500);

    // closing the clip in full screen leaves it
    await w.keyboard.press('f'); await w.waitForTimeout(500);
    await w.keyboard.press('Control+w'); await w.waitForTimeout(800);
    if (await w.$('.modal-ov.on')) { await w.click('.modal-ov.on button:has-text("Discard")').catch(() => {}); await w.waitForTimeout(500); }
    check(!(await w.evaluate(() => window.qtIsOpen())), 'Ctrl+W closes the clip');
    check(!(await full()) && !(await winFull()) && !(await w.evaluate(() => document.body.classList.contains('qtfull'))), 'and leaves full screen');
    check(!errs.length, 'no errors', errs);
  } catch (e) {
    check(false, 'threw', String(e.stack || e));
  } finally {
    await app.close();
    done();
  }
})();
