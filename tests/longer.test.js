// I and O make a trim longer too: paused, the playhead can leave the trim (frame keys, J and L, clicking the
// timeline), and I or O puts that end where it is. Playing and full screen stay inside the trim.
const { launch, checker, gopLibrary } = require('./helpers');
const { check, done } = checker('longer');

(async () => {
  const { app, w, errs } = await launch({ name: 'longer', library: gopLibrary() });
  const t = () => w.evaluate(() => Math.round(window.qtApi.t() * 100) / 100);
  const trim = async () => { await w.waitForTimeout(400); return w.evaluate(() => { const e = L.data.clips[0].edit; return e ? [e.in, e.out].map(x => Math.round(x * 100) / 100).join() : ''; }); };
  const go = x => w.evaluate(v => window.qtApi.seekTo(v), x);
  const opacity = () => w.$eval('#qtview', e => e.style.opacity);
  try {
    await w.click('.clip >> nth=0'); await w.waitForSelector('#qt.on'); await w.waitForTimeout(1500);
    await go(4); await w.keyboard.press('i'); await go(7); await w.keyboard.press('o');
    check(await trim() === '4,7', 'a trim of 4 to 7 seconds', await trim());

    await w.keyboard.press('Home'); for (let n = 0; n < 2; n++) await w.keyboard.press('Shift+ArrowLeft');
    check(await t() === 2, 'paused, Shift+Left goes on past the start', await t());
    check(await trim() === '4,7', 'and leaves the trim alone', await trim());
    await w.keyboard.press('i');
    check(await trim() === '2,7', 'I there makes the trim start earlier', await trim());
    await w.keyboard.press('End'); for (let n = 0; n < 2; n++) await w.keyboard.press('Shift+ArrowRight');
    await w.keyboard.press('o');
    check(await trim() === '2,8.97', 'O past the end makes it end later', await trim());
    await w.keyboard.press('Control+z');
    check(await trim() === '2,7', 'Ctrl+Z takes it back', await trim());

    // past the other end
    await go(9); await w.keyboard.press('i');
    check(await trim() === '9,12', 'I after the end starts there and runs to the end of the clip', await trim());
    await go(5); await w.keyboard.press('o');
    check(await trim() === '0,5', 'O before the start ends there and runs from the start of the clip', await trim());
    await go(0); await w.keyboard.press('o'); check((await trim()).startsWith('0,0.1'), 'O at the very start keeps a sliver', await trim());
    await go(11.9); await go(12); await w.keyboard.press('i'); check((await trim()) === '11.9,12', 'I at the very end keeps a sliver', await trim());

    // the buttons, and clicking the timeline
    await w.click('#qtreset'); await go(4); await w.click('#qtmarkin'); await go(7); await w.click('#qtmarkout');
    check(await trim() === '4,7', 'the buttons set it too', await trim());
    const lane = await w.$eval('#qtlane', e => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width }; });
    await w.mouse.click(lane.x + lane.w * 10 / 12, lane.y + 85); await w.waitForTimeout(200);
    check(Math.abs(await t() - 10) < 0.05 && await trim() === '4,7', 'a click outside the trim takes the playhead there', [await t(), await trim()]);

    // playing stays inside
    await w.keyboard.press(' '); await w.waitForTimeout(500);
    const p = await t();
    check(p >= 4 && p < 6, 'play from outside starts at the trim', p);
    await w.keyboard.press('j'); await w.waitForTimeout(200);
    check(await t() >= 4 && await t() < 5, 'J while playing stops at the start', await t());
    await w.keyboard.press(' '); await w.waitForTimeout(200);

    // full screen shows the trim only
    await go(1); await w.keyboard.press('f'); await w.waitForTimeout(400);
    check(await t() === 4, 'full screen starts inside the trim', await t());
    await w.keyboard.press('Shift+ArrowLeft'); check(await t() === 4, 'and stays inside', await t());
    await w.keyboard.press('Escape'); await w.waitForTimeout(300);

    // Edit: a fade in doesn't black out the picture before the trim
    await w.keyboard.press('e'); await w.waitForTimeout(400);
    await w.evaluate(() => window.qtFx.useAsset('fade:vin')); await go(4); await w.waitForTimeout(150);
    check(await opacity() === '0', 'the fade starts from black', await opacity());
    await go(3); await w.waitForTimeout(150);
    check(await opacity() === '1', 'before the trim the picture shows', await opacity());
    await w.evaluate(() => window.qtFx.select(null)); await w.keyboard.press('i'); await w.waitForTimeout(300);
    check(await w.$eval('#qtin', e => e.value) === '0:03.00', 'I in Edit does the same', await w.$eval('#qtin', e => e.value));
    check(!errs.length, 'no errors', errs);
  } catch (e) { check(false, 'ran to the end: ' + e.message.split('\n')[0]); }
  await app.close();
  done();
})();
