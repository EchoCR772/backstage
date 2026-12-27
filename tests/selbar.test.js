// The bar for selected clips: Make Them Fit when one is over Discord's limit, the favorites star, and that it stays on
// one line in the smallest window. (What Make Them Fit does: fit.test.js.)
const path = require('path');
const { launch, checker, bigLibrary, OUT } = require('./helpers');

(async () => {
  const { check, done } = checker('selbar');
  const { app, w, errs } = await launch({ name: 'selbar', library: bigLibrary(24) });
  const wait = ms => w.waitForTimeout(ms);
  const pick = async n => { await w.evaluate(n => { L.sel = new Set(L.list.slice(0, n).map(c => c.path)); showSel(); }, n); await wait(100); };
  const see = id => w.$eval(id, e => ({ on: !!e.offsetParent, text: e.textContent.trim(), tip: e.title || e.dataset.tip || '', star: e.classList.contains('on') }));
  const stars = () => w.evaluate(() => L.data.clips.filter(c => c.fav).length);
  try {
    await pick(2);
    check(!(await see('#selfit')).on, 'nothing over the limit: no Make Them Fit', await see('#selfit'));
    await w.evaluate(() => { DISCORD_TIERS.push([0.5, 'Test', 'too big']); L.discordLimit = 0.5; });
    await pick(1);
    check((await see('#selfit')).on && (await see('#selfit')).text === 'Make It Fit', 'one clip over it: Make It Fit', await see('#selfit'));
    await pick(3);
    check((await see('#selfit')).text === 'Make Them Fit' && /Copy under .* \(Discord\)/.test((await see('#selfit')).tip), 'several: Make Them Fit', await see('#selfit'));
    await w.evaluate(() => { const f = window.fitClips; window.fitClips = l => { window.fitted = l.length; }; window.wasFit = f; });
    await w.click('#selfit'); await wait(200);
    check(await w.evaluate(() => window.fitted) === 3, 'it is about the selected clips', await w.evaluate(() => window.fitted));
    await w.evaluate(() => { window.fitClips = window.wasFit; });

    // the star: on when all of them have one
    check((await see('#selfav')).tip === 'Add to Favorites' && !(await see('#selfav')).star, 'the star is off', await see('#selfav'));
    await w.evaluate(() => setFav([L.list[0]], true)); await wait(400);
    check(!(await see('#selfav')).star, 'one of three starred: still off');
    await w.click('#selfav'); await wait(500);
    check(await stars() === 3 && (await see('#selfav')).star && (await see('#selfav')).tip === 'Remove from Favorites', 'it stars all of them', [await stars(), await see('#selfav')]);
    check(/^3 selected/.test(await w.$eval('#seltext', e => e.textContent)), 'they stay selected');
    await w.click('#selfav'); await wait(500);
    check(await stars() === 0 && !(await see('#selfav')).star, 'and takes the stars off again', await stars());

    // one line, also in the smallest window and with a lot selected
    for (const [W, H] of [[1500, 920], [1280, 632], [980, 600]]) {
      await w.setViewportSize({ width: W, height: H }); await wait(300);
      await pick(24); await w.evaluate(() => { $('seltext').textContent = '1234 selected  ·  123.45 GB'; });
      const r = await w.evaluate(() => { const b = $('selbar'); return { h: b.offsetHeight, over: b.scrollWidth - b.clientWidth, right: $('selclear').getBoundingClientRect().right, win: innerWidth }; });
      await w.screenshot({ path: path.join(OUT, `selbar-${W}.png`) });
      check(r.h === 36 && r.over <= 0 && r.right <= r.win, `everything fits on one line at ${W} x ${H}`, r);
    }
    check(!errs.length, 'no errors', errs);
  } catch (e) { check(false, 'ran to the end: ' + e.message.split('\n')[0]); }
  await app.close();
  done();
})();
