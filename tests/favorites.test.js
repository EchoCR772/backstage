// Favorites (Dec 2026): a star at the top right of each card (always showing on a starred clip, on
// hover otherwise), Add to / Remove from Favorites in the right-click menu (several clips at once too)
// and the editor's ⋯ menu, a Favorites filter above the cards once something is starred, and stars
// kept in favorites.json keyed like names.json: they survive a restart, the file being renamed
// (Settings > File names) and Replace original.
const path = require('path');
const fs = require('fs');
const { launch, checker, gopLibrary, OUT, FIX } = require('./helpers');
const { check, done } = checker('favorites');

(async () => {
  // a library of its own (renames and Replace original change the files, so never the fixtures)
  const root = path.join(OUT, 'favlib');
  fs.rmSync(root, { recursive: true, force: true });
  const gop = path.join(gopLibrary()[0], 'Deadlock', 'Deadlock 2026.10.20 - 20.10.10.01.DVR.mp4');
  const put = (rel, from = gop) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(from, f); return f; };
  const a = put('nv/Deadlock/Deadlock 2026.10.20 - 20.10.10.01.DVR.mp4');
  const b = put('nv/Deadlock/Deadlock 2026.10.21 - 21.00.00.02.DVR.mp4');
  const c = put('nv/Peak/Peak 2026.10.22 - 22.00.00.03.DVR.mp4');
  fs.utimesSync(b, new Date(Date.now() - 7200e3), new Date(Date.now() - 7200e3)); // different sizes or dates: different keys
  fs.utimesSync(c, new Date(Date.now() - 9000e3), new Date(Date.now() - 9000e3));
  const dc = put('dc/Destiny_2_d62c0819-d443-4b69-9822-439a547bba0e.mp4', path.join(FIX, 'dc', 'Destiny_2_d62c0819-d443-4b69-9822-439a547bba0e.mp4'));
  const library = ['nv', 'dc'].map(x => path.join(root, x));

  let { app, w, errs, ud } = await launch({ name: 'favorites', library, ownExports: false });
  const cardOf = f => `#libgrid .clip:has(.cfile:text-is("${path.basename(f)}"))`;
  const chips = () => w.$$eval('#libkinds .chip', e => e.map(x => x.textContent + (x.classList.contains('on') ? '*' : '')).join());
  const favs = () => w.evaluate(() => L.data.clips.filter(c => c.fav).map(c => c.name).sort());
  const starShown = f => w.$eval(cardOf(f) + ' .cfav', e => getComputedStyle(e).opacity === '1');
  const reload = async () => { await w.evaluate(() => { L.dirty = true; return loadLibrary(); }); await w.waitForTimeout(500); };
  try {
    await w.click('.game.allclips').catch(() => {}); await w.waitForTimeout(300);
    check(!(await chips()).includes('Favorites'), 'no Favorites filter before anything is starred', await chips());
    await w.mouse.move(5, 500); await w.waitForTimeout(300);
    check(!(await starShown(a)), 'the star is hidden on a card that is not starred');
    await w.hover(cardOf(a)); await w.waitForTimeout(350);
    check(await starShown(a), 'hovering the card shows its star');
    const pos = await w.$eval(cardOf(a), el => { const r = el.getBoundingClientRect(), s = el.querySelector('.cfav').getBoundingClientRect(), m = el.querySelector('.cact').getBoundingClientRect();
      return { right: r.right - s.right, top: s.top - r.top, under: m.top >= s.bottom }; });
    check(pos.right < 16 && pos.top < 16 && pos.under, 'the star sits top right, the ⋯ and Delete buttons under it', pos);

    // star from the card
    await w.click(cardOf(a) + ' .cfav'); await w.waitForTimeout(500);
    check(!(await w.$eval('#qt', e => e.classList.contains('on'))), 'clicking the star does not open the clip');
    check(JSON.stringify(await favs()) === JSON.stringify([path.basename(a)]), 'the clip is starred', await favs());
    check(await w.$eval(cardOf(a), e => e.classList.contains('fav') && e.querySelector('.cfav .ico').dataset.ico === 'starOn'), 'its card shows a filled star');
    await w.mouse.move(5, 500); await w.waitForTimeout(300);
    check(await starShown(a), 'a starred clip keeps its star showing without hovering');
    check((await chips()).includes('Favorites'), 'the Favorites filter shows up', await chips());

    // the filter
    await w.click('#libkinds .chip >> text=Favorites'); await w.waitForTimeout(500);
    let list = await w.evaluate(() => L.list.map(c => c.name));
    check(list.length === 1 && list[0] === path.basename(a), 'Favorites shows only starred clips', list);
    check(await w.evaluate(() => [...document.querySelectorAll('#games .game')].length) >= 1, 'the sidebar follows the filter');

    // right-click menu: several at once, then remove
    await w.click('#libkinds .chip >> text=All'); await w.waitForTimeout(500);
    await w.click(cardOf(b), { modifiers: ['Control'] }); await w.click(cardOf(c), { modifiers: ['Control'] }); await w.waitForTimeout(200);
    await w.click(cardOf(b), { button: 'right' }); await w.waitForTimeout(250);
    check(await w.$eval('#ctxmenu', m => m.innerText.includes('Add 2 to Favorites')), 'the menu for two clips offers Add 2 to Favorites', await w.$eval('#ctxmenu', m => m.innerText));
    await w.click('#ctxmenu >> text=Add 2 to Favorites'); await w.waitForTimeout(500);
    check((await favs()).length === 3, 'both are starred', await favs());
    await w.keyboard.press('Escape'); await w.waitForTimeout(200);
    await w.click('#libkinds .chip >> text=Favorites'); await w.waitForTimeout(500);
    await w.click(cardOf(c), { button: 'right' }); await w.waitForTimeout(250);
    check(await w.$eval('#ctxmenu', m => m.innerText.includes('Remove from Favorites')), 'a starred clip offers Remove from Favorites');
    await w.click('#ctxmenu >> text=Remove from Favorites'); await w.waitForTimeout(500);
    list = await w.evaluate(() => L.list.map(c => c.name));
    check(!list.includes(path.basename(c)) && list.length === 2, 'unstarring takes it out of Favorites at once', list);
    check(await chips() === 'All,Favorites*' || (await chips()).includes('Favorites*'), 'still on Favorites', await chips());
    // unstar the rest from the stars: the filter turns itself off once nothing is left
    await w.click(cardOf(a) + ' .cfav'); await w.waitForTimeout(400);
    await w.click(cardOf(b) + ' .cfav'); await w.waitForTimeout(500);
    check(!(await chips()).includes('Favorites') && await w.evaluate(() => L.kind) === 'all', 'with no favorites left the filter goes back to All', await chips());

    // the editor's ⋯ menu and its clip list
    await w.click(cardOf(dc)); await w.waitForSelector('#qt.on');
    await w.waitForFunction(() => document.getElementById('qtstage').dataset.renderer, null, { timeout: 15000 });
    await w.waitForTimeout(600);
    await w.click('#qtmore'); await w.waitForTimeout(250);
    check(await w.$eval('#ctxmenu', m => m.innerText.includes('Add to Favorites')), "the editor's ⋯ menu has Add to Favorites");
    await w.click('#ctxmenu >> text=Add to Favorites'); await w.waitForTimeout(500);
    check((await favs()).includes(path.basename(dc)), 'starred from the editor');
    check(await w.$eval('#qtcliplist .clip.on', e => e.classList.contains('fav')), "the editor's list card shows the star");
    await w.click('#qtmore'); await w.waitForTimeout(250);
    check(await w.$eval('#ctxmenu', m => m.innerText.includes('Remove from Favorites')), 'then it offers Remove from Favorites');
    await w.keyboard.press('Escape'); await w.waitForTimeout(200);
    await w.keyboard.press('Control+w'); await w.waitForTimeout(600);

    // stars follow the file: renamed (Settings > File names) and replaced
    check(await w.evaluate(() => L.sel.size) === 0, 'nothing selected after the editor', await w.evaluate(() => [...L.sel]));
    await w.hover(cardOf(a)); await w.waitForTimeout(300);
    await w.click(cardOf(a) + ' .cfav'); await w.waitForTimeout(400);
    await w.evaluate(() => T.settingsSet({ renameFiles: true })); await w.evaluate(() => { L.renameFiles = true; });
    await w.evaluate(async p => { const c = L.data.clips.find(x => x.path === p); await setClipTitle(c, 'Starred play'); }, a);
    const named = path.join(path.dirname(a), 'Starred play.mp4');
    check(fs.existsSync(named), 'the starred clip was renamed', fs.readdirSync(path.dirname(a)));
    await reload();
    check((await favs()).includes('Starred play.mp4'), 'the star follows a renamed file', await favs());
    const rp = await w.evaluate(p => T.qtReplace({ path: p, start: 2, end: 6 }), named);
    check(rp.ok, 'Replace original worked', rp);
    await reload();
    check((await favs()).includes('Starred play.mp4'), 'the star stays after Replace original (new size)', await favs());

    // a restart keeps them
    check(errs.length === 0, 'no page errors', errs);
    await app.close();
    const saved = JSON.parse(fs.readFileSync(path.join(ud, 'favorites.json'), 'utf8'));
    check(Object.keys(saved).length === 2, 'favorites.json holds the two stars', saved);
    ({ app, w, errs } = await launch({ name: 'favorites', library, ownExports: false, keepProfile: true }));
    check(JSON.stringify(await favs()) === JSON.stringify(['Destiny_2_d62c0819-d443-4b69-9822-439a547bba0e.mp4', 'Starred play.mp4']), 'stars are still there after a restart', await favs());
    check(errs.length === 0, 'no page errors after the restart', errs);
  } catch (e) {
    check(false, 'threw: ' + (e.stack || e));
  }
  await app.close();
  done();
})();
