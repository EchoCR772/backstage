// Menus and popups fade in and out very briefly (Dec 15, his rule: "like milliseconds"): the card
// menu, the ☰ menu and its submenus, the game picker and the shortcuts box. Opening one runs a short
// opacity animation on it; closing one hides it at once and leaves a copy (.popghost) that fades and
// goes within a few tenths of a second, takes no clicks, and never hides the real menu from lookups.
const { launch, checker, openDiscordClip } = require('./helpers');

(async () => {
  const { check, done } = checker('popfade');
  const run = await launch({ name: 'popfade' });
  try {
    const { w } = run;
    // the page's own animations on an element (opacity ones only), and the fading copies
    const anims = sel => w.$eval(sel, e => e.getAnimations().map(a => ({ d: a.effect.getTiming().duration, k: a.effect.getKeyframes().map(f => +f.opacity) })));
    const ghosts = () => w.$$eval('.popghost', els => els.length);
    const short = list => list.length === 1 && list[0].d > 0 && list[0].d <= 100;

    // card menu: fades in, closes at once leaving one copy that goes by itself
    const b = await w.$eval('#libgrid .clip >> nth=0', e => { const x = e.getBoundingClientRect(); return { x: x.x + x.width / 2, y: x.y + x.height / 2 }; });
    await w.mouse.click(b.x, b.y, { button: 'right' });
    const inA = await anims('#ctxmenu');
    check(short(inA) && inA[0].k[0] === 0 && inA[0].k[1] === 1, 'the card menu fades in, in under 100 ms', inA);
    await w.waitForTimeout(300);
    await w.keyboard.press('Escape');
    const now = await w.evaluate(() => ({ hidden: document.getElementById('ctxmenu').hidden, ghosts: document.querySelectorAll('.popghost').length, first: document.querySelector('#ctxmenu') === document.getElementById('ctxmenu') }));
    if (!now.hidden) { await w.mouse.click(5, 300); } // Esc may not reach the library's menu: close it with a click outside
    const after = await w.evaluate(() => ({ hidden: document.getElementById('ctxmenu').hidden, ghost: !!document.querySelector('.popghost'), pe: document.querySelector('.popghost') ? getComputedStyle(document.querySelector('.popghost button') || document.querySelector('.popghost')).pointerEvents : '' }));
    check(after.hidden, 'the menu itself is closed at once (its hidden flag is set)', after);
    check(after.ghost && after.pe === 'none', 'a copy fades where it was and takes no clicks', after);
    check(now.first, 'lookups by id still find the real menu');
    await w.waitForTimeout(300);
    check(await ghosts() === 0, 'the copy is gone after a few tenths of a second');

    // ☰ menu and a submenu: hovering between items of the same submenu doesn't fade it again
    await w.click('#appmenu'); await w.waitForTimeout(200);
    await w.hover('#ctxmenu >> text=Help'); await w.waitForTimeout(200);
    check(short(await anims('#ctxsub').catch(() => [])) || (await w.$eval('#ctxsub', e => !e.hidden)), 'the submenu opens');
    await w.waitForTimeout(150);
    await w.hover('#ctxmenu >> text=Help'); // the same item again: no new fade
    check((await anims('#ctxsub')).length === 0, 'hovering the same item again does not fade the submenu again');
    await w.hover('#ctxmenu >> text=File');
    const sw = await anims('#ctxsub');
    check(short(sw), 'switching to another submenu fades the new one in', sw);
    check(await ghosts() >= 1, 'and the old one out');
    await w.click('#appmenu'); await w.waitForTimeout(300);
    check(await w.$eval('#ctxmenu', e => e.hidden) && await w.$eval('#ctxsub', e => e.hidden) && await ghosts() === 0, 'clicking ☰ again closes both, and their copies go');

    // the editor: game picker and shortcuts box
    await openDiscordClip(w);
    await w.click('#qthelp'); await w.waitForSelector('#qthelpbox');
    check(short(await anims('#qthelpbox')), 'the shortcuts box fades in');
    await w.click('#qthelp');
    check(!(await w.$('#qthelpbox')) && await ghosts() === 1, 'it closes at once and its copy fades');
    await w.waitForTimeout(300);
    check(await ghosts() === 0, 'the shortcuts copy goes');
    await w.keyboard.press('e'); await w.waitForTimeout(500);
    await w.click('#edittabs [data-tab="clips"]'); await w.waitForTimeout(500);
    await w.click('#qtgamepick'); await w.waitForSelector('#gpicker');
    check(short(await anims('#gpicker')), 'the game picker fades in');
    await w.keyboard.press('Escape');
    check(!(await w.$('#gpicker')) && await w.$$eval('.gpicker.popghost', e => e.length) === 1, 'Esc removes the picker at once, a copy without its id fades');
    await w.waitForTimeout(300);
    check(await ghosts() === 0, 'the picker copy goes');
    check(await w.evaluate(() => window.qtIsOpen()), 'still in the editor');
  } catch (e) { check(false, 'test crashed: ' + (e.stack || e.message).slice(0, 500)); } finally {
    await run.app.close();
  }
  check(!run.errs.length, 'no page errors', run.errs);
  done();
})();
