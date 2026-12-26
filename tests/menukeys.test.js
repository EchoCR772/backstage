// The keyboard in menus, in the sidebar's games and on Edit's tabs; and that the mouse's ways stay as they were.
const { launch, checker, openDiscordClip } = require('./helpers');

(async () => {
  const { check, done } = checker('menukeys');
  const { app, w, errs } = await launch({ name: 'menukeys' });
  const wait = ms => w.waitForTimeout(ms);
  const key = async (k, ms = 120) => { await w.keyboard.press(k); await wait(ms); };
  const on = () => w.evaluate(() => { const a = document.activeElement; const s = a.closest('#ctxmenu,#ctxsub') && a.querySelector('span:not(.ico):not(.mhint)'); return s ? s.textContent : a.dataset.row || a.id || a.className || a.tagName; });
  const open = () => w.evaluate(() => [!document.getElementById('ctxmenu').hidden, !!document.getElementById('ctxsub') && !document.getElementById('ctxsub').hidden].join());
  const lit = () => w.$$eval('#ctxmenu button:not(:disabled)', b => b.filter(x => getComputedStyle(x).backgroundColor !== 'rgba(0, 0, 0, 0)').map(x => x.textContent));
  const t = () => w.evaluate(() => window.qtApi.t());
  try {
    // ---- the app menu, opened with the keyboard ----
    await w.focus('#appmenu'); await key('Enter', 250);
    check(await open() === 'true,false' && await on() === 'Settings', 'opened with Enter, it starts on the first item', await on());
    await key('ArrowDown'); check(await on() === 'File', 'down goes to the next', await on());
    check((await lit()).length === 1, 'one item is lit', await lit());
    await key('ArrowUp'); await key('ArrowUp'); check(await on() === await w.$$eval('#ctxmenu button:not(:disabled) span:not(.ico):not(.mhint)', e => e[e.length - 1].textContent), 'up from the first goes to the last', await on());
    await key('Home'); await key('ArrowDown'); await key('ArrowRight', 200);
    check(await open() === 'true,true' && await on() === 'Open Video...', 'right opens the side menu on its first item', [await open(), await on()]);
    await key('ArrowDown'); check(await on() === 'Add Clips Folder...', 'down moves inside it', await on());
    await key('ArrowLeft', 200); check(await open() === 'true,false' && await on() === 'File', 'left goes back', [await open(), await on()]);
    await key('ArrowDown'); check(await on() === 'Edit', 'and on from there', await on());
    await key('Enter', 200); check(await open() === 'true,true', 'Enter opens a side menu too', await open());
    await key('Escape', 200); check(await open() === 'false,false' && await on() === 'appmenu', 'Esc closes it all, back on the button', [await open(), await on()]);
    await key('Enter', 200); await key('Enter', 400);
    check(await w.evaluate(() => settingsOpen()), 'Enter picks an item'); await key('Escape', 300);
    check(await on() === 'appmenu', 'closing what it opened comes back to the button', await on());

    // ---- opened with the mouse ----
    await w.click('#libsort'); await wait(200);
    check(await on() === 'libsort', 'opened with the mouse, nothing is picked yet', await on());
    await key('ArrowDown'); await key('ArrowDown'); check(await on() === 'Oldest', 'the arrows still work', await on());
    await key(' ', 300); check(await w.evaluate(() => L.sort) === 'old' && await open() === 'false,false', 'Space picks');
    await w.click('#libsort'); await wait(200); await w.click('#ctxmenu >> text=Newest'); await wait(300);
    const first = '#libgrid .clip >> nth=0';
    await w.click(first, { button: 'right' }); await wait(250);
    await w.hover('#ctxmenu >> text=Rename'); await key('ArrowUp');
    check(await on() === 'Edit' && (await lit()).join() === 'Edit', 'the arrows go on from the item under the mouse, and only one is lit', [await on(), await lit()]);
    const box = await w.$eval('#ctxmenu >> text=Copy Video', e => { const r = e.getBoundingClientRect(); return [r.left + 20, r.top + 8]; });
    await w.mouse.move(...box); await wait(100);
    check((await lit()).includes('Copy Video'), 'the mouse takes over again when it moves', await lit());
    await key('Tab', 200); check(await open() === 'false,false', 'Tab closes a menu');

    // ---- a card's menu from the keyboard ----
    await w.mouse.move(700, 20); await w.focus(first); await w.evaluate(() => { const a = document.activeElement, r = a.getBoundingClientRect(); a.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 30, clientY: r.top + 30 })); }); await wait(250);
    const mk = await on(); await key('ArrowDown'); await key('Escape', 200);
    check(mk === 'Copy Video' && await w.evaluate(() => document.activeElement === document.querySelector('#libgrid .clip')), "the menu key's menu starts on Copy Video, and Esc goes back to the card", [mk, await on()]);

    // ---- the games ----
    const games = await w.$$eval('#games .game', e => e.map(x => x.dataset.row));
    check(await w.$$eval('#games .game', e => e.filter(x => x.tabIndex === 0).length) === 1, 'the games are one Tab stop');
    await w.focus('#gsortbtn'); await key('Tab');
    check(await on() === games[0], 'Tab reaches them', await on());
    await key('ArrowDown'); check(await on() === games[1], 'down goes to the next game', await on());
    await key('Enter', 400); check(await w.evaluate(() => L.data.clips.filter(c => c.game === L.game)[0].gameName) === games[1] && await on() === games[1], 'Enter shows its clips and stays on it', await on());
    await w.evaluate(() => loadLibrary()); await wait(700); check(await on() === games[1], 'a refresh keeps the place', await on());
    await key('End'); check(await on() === games[games.length - 1], 'End goes to the last', await on());
    await w.focus('#sidefixed .allclips'); await key('Enter', 400);
    check(await w.evaluate(() => L.game) === 'all' && await on() === 'All clips', 'All clips too', await on());
    await key('ArrowUp'); check(await on() === 'Home', 'and Home', await on());

    // ---- in the editor the keys stay the editor's after a mouse click ----
    await openDiscordClip(w);
    await w.evaluate(() => window.qtApi.seekTo(1)); await wait(300);
    await w.click('#games .game >> nth=0'); await wait(400);
    const was = await w.evaluate(() => L.game), t0 = await t();
    await key('ArrowRight', 300);
    check(await t() > t0, 'after clicking a game, the arrows still move the playhead', [t0, await t()]);
    await key(' ', 400); const playing = await w.evaluate(() => document.querySelector('#qtplay').innerHTML); await key(' ', 300);
    check(playing !== await w.evaluate(() => document.querySelector('#qtplay').innerHTML) && await w.evaluate(() => L.game) === was, 'and Space still plays');
    // a menu that's open keeps the arrows to itself
    const t1 = await t(); await w.click('#qtmore'); await wait(200); await key('ArrowDown'); await key('ArrowDown', 200);
    check(await t() === t1 && await on() === 'Copy Audio', "with a menu open the arrows don't move the playhead", [t1, await t(), await on()]);
    await key('Escape', 200); check(await open() === 'false,false' && await w.evaluate(() => window.qtIsOpen()), 'Esc only closes the menu');

    // ---- Edit's tabs ----
    await w.evaluate(() => document.activeElement.blur()); await key('e', 600);
    const stop = await w.$$eval('#edittabs .game', e => e.filter(x => x.tabIndex === 0).map(x => x.dataset.tab));
    check(stop.length === 1, "Edit's tabs are one Tab stop", stop);
    await w.keyboard.press('Tab'); await w.focus('#edittabs .game[tabindex="0"]'); await key('Home'); await key('ArrowDown'); await key('ArrowDown');
    const tab = await on(); await key('Enter', 300);
    check(tab === 'shapes', 'the arrows go through the tabs', tab);
    check(await w.evaluate(() => window.qtFx.tab()) === tab && await on() === tab, 'Enter opens one and stays on it', [await w.evaluate(() => window.qtFx.tab()), await on()]);
    check(errs.length === 0, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e.stack || e).slice(0, 600)); }
  await app.close();
  done();
})();
