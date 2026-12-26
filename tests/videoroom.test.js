// How much of the editor the video gets at common window sizes: 1920 and 1366 wide screens at 100% scaling,
// and a 1080p one at 125% (1536) and 150% (1280).
const { launch, checker, openDiscordClip } = require('./helpers');

(async () => {
  const { check, done } = checker('videoroom');
  const { app, w, errs } = await launch({ name: 'videoroom' });
  const wait = ms => w.waitForTimeout(ms);
  const size = async (width, height) => { await w.setViewportSize({ width, height }); await wait(500); };
  const look = () => w.evaluate(() => {
    const r = s => { const b = document.querySelector(s).getBoundingClientRect(); return Math.round(b.width); };
    return { small: document.getElementById('libside').classList.contains('collapsed'), side: r('#libside'), list: r('#qtclips'), video: r('#qtstage') };
  });
  const saved = () => w.evaluate(() => { saveLibPrefs(); return !!JSON.parse(localStorage.getItem('library')).side.collapsed; });
  try {
    await size(1920, 1040); await openDiscordClip(w);
    for (const [wd, ht] of [[1920, 1040], [1536, 776], [1366, 728]]) {
      await size(wd, ht); const v = await look();
      check(!v.small && v.list > 200, `${wd} wide: the sidebar and the clip list stay open`, v);
    }
    await size(1280, 632);
    const v = await look();
    check(v.small && v.side < 110 && v.list < 110, '1280 wide: both go down to pictures', v);
    check(v.video > 640, '1280 wide: the video gets at least half the window', v);
    check(!(await saved()), "that isn't saved as your choice");
    await w.click('#sidetoggle'); await wait(400);
    const o = await look();
    check(!o.small && o.list > 200, 'one click opens them', o);
    // another clip in the same window doesn't take them away again
    await w.evaluate(() => openQuickTrim(L.data.clips.find(c => c.path !== window.qtActivePath()))); await wait(900);
    check(!(await look()).small, 'they stay open for the next clip');
    await size(1536, 776); await size(1280, 632);
    check((await look()).small, 'after resizing the window it starts over');
    await w.click('.game.home'); await wait(500);
    check(!(await w.$eval('#libside', e => e.classList.contains('collapsed'))), 'at home the sidebar is open at any size');
    // closed by you stays closed, wide or not
    await w.click('#sidetoggle'); await wait(300); await size(1536, 776);
    await w.evaluate(() => openQuickTrim(L.data.clips[0])); await wait(900);
    check((await look()).small && await saved(), 'a sidebar you closed stays closed in a wide window');
    check(errs.length === 0, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e.stack || e).slice(0, 600)); }
  await app.close();
  done();
})();
