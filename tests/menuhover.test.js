// Card previews and the right-click menu (Dec 20, his report): hovering a card plays it; right-clicking
// it leaves it playing while its menu is open, also with the mouse on the menu or elsewhere, and no
// other card starts meanwhile. Once the menu is dismissed, the card under the mouse is the one that plays.
const { launch, checker } = require('./helpers');

(async () => {
  const { check, done } = checker('menuhover');
  const run = await launch({ name: 'menuhover' });
  try {
    const { w } = run;
    const mid = n => w.$eval(`#libgrid .clip >> nth=${n}`, e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 3 }; });
    const playing = () => w.$$eval('#libgrid .clip', els => els.map((e, i) => (e.querySelector('video') ? i : -1)).filter(i => i >= 0).join()); // the cards with a preview
    const mark = () => w.$eval('#libgrid .clip video', v => { v.dataset.same = '1'; });
    const same = () => w.$eval('#libgrid .clip video', v => v.dataset.same === '1').catch(() => false);
    const menuOpen = () => w.$eval('#ctxmenu', e => !e.hidden);
    const a = await mid(0), b = await mid(1);
    const a2 = { x: a.x - 20, y: a.y - 10 }, b2 = { x: b.x + 60, y: b.y - 20 }; // clear of a menu opened at a (it opens down and to the right)
    const off = { x: a.x, y: 60 }; // above the cards
    const go = async p => { await w.mouse.move(p.x, p.y, { steps: 4 }); await w.waitForTimeout(400); };

    await go(a);
    check(await playing() === '0', 'hovering a card plays it', await playing());
    await mark();
    await w.mouse.click(a.x, a.y, { button: 'right' }); await w.waitForTimeout(400);
    check(await menuOpen() && await playing() === '0' && await same(), 'right-clicking it opens the menu and it plays on', await playing());
    await w.hover('#ctxmenu >> text=Rename'); await w.waitForTimeout(300);
    check(await playing() === '0' && await same(), 'also with the mouse on the menu', await playing());
    await go(off); await go(b2);
    check(await menuOpen() && await playing() === '0' && await same(), 'another card does not start while the menu is open', await playing());
    await go(a2);
    check(await playing() === '0' && await same(), 'coming back to the first card does not start it over', await playing());

    // dismissing the menu with a click: the card under the mouse takes over, and the clip doesn't open
    await go(b2);
    await w.mouse.click(b2.x, b2.y); await w.waitForTimeout(400);
    check(!(await menuOpen()) && await playing() === '1', 'a click outside closes the menu and the card under the mouse plays', await playing());
    check(!(await w.evaluate(() => window.qtIsOpen())), 'that click does not open the clip');

    // right-clicking another card with a menu open: the menu and the preview move to it
    await w.mouse.click(a2.x, a2.y, { button: 'right' }); await w.waitForTimeout(400);
    check(await menuOpen() && await playing() === '0', 'right-clicking a card plays that card', await playing());
    await w.mouse.click(b2.x, b2.y, { button: 'right' }); await w.waitForTimeout(400);
    check(await menuOpen() && await playing() === '1', 'right-clicking another one moves the menu and the preview to it', await playing());
    await go(off);
    await w.keyboard.press('Escape'); await w.waitForTimeout(300);
    check(!(await menuOpen()) && await playing() === '', 'Esc with the mouse off the cards closes the menu and stops it', await playing());

    // picking an item lets go of the file before the item runs
    await go(a); await w.mouse.click(a.x, a.y, { button: 'right' }); await w.waitForTimeout(300);
    await w.click('#ctxmenu >> text=Rename'); await w.waitForTimeout(300);
    check(await playing() === '', 'picking a menu item stops the preview', await playing());
    await w.keyboard.press('Escape'); await w.waitForTimeout(300);

    // other menus still stop it, and normal hovering works afterwards
    await go(off); await go(a);
    check(await playing() === '0', 'hovering plays again', await playing());
    await w.click('#appmenu'); await w.waitForTimeout(200);
    await go(b2);
    check(await playing() === '', 'nothing plays while the \u2630 menu is open', await playing());
    await w.keyboard.press('Escape'); await w.waitForTimeout(400);
    check(await playing() === '1', 'and the card under the mouse plays once it closes', await playing());
    await go(off);
    check(await playing() === '', 'leaving a card stops it', await playing());
  } catch (e) { check(false, 'test crashed: ' + (e.stack || e.message).slice(0, 500)); } finally {
    await run.app.close();
  }
  check(!run.errs.length, 'no page errors', run.errs);
  done();
})();
