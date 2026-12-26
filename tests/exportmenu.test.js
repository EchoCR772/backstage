// The export menus: one way of writing the names, and Replace Original says why it's greyed out.
const { launch, checker, openDiscordClip } = require('./helpers');

(async () => {
  const { check, done } = checker('exportmenu');
  const { app, w, errs } = await launch({ name: 'exportmenu' });
  const wait = ms => w.waitForTimeout(ms);
  const menu = async id => {
    await w.click('#' + id); await wait(300);
    const m = await w.$$eval('#ctxmenu button', b => b.map(x => ({ text: x.querySelector('span:not(.ico):not(.mhint)').textContent, hint: (x.querySelector('.mhint') || { textContent: '' }).textContent, off: x.disabled,
      seen: x.querySelector('.mhint') ? +getComputedStyle(x).opacity * +getComputedStyle(x.querySelector('.mhint')).opacity : 1, dim: +getComputedStyle(x).opacity * +getComputedStyle(x.querySelector('span:not(.ico):not(.mhint)')).opacity })));
    await w.keyboard.press('Escape'); await wait(200);
    return m;
  };
  const same = t => t.split(' ').every(x => /^([A-Z\d(]|under$|from$|to$|for$)/.test(x));
  try {
    await openDiscordClip(w);
    let save = await menu('qtsavemenu'), more = await menu('qtmore'), copy = await menu('qtcopymenu');
    check(save.map(x => x.text).join('|') === 'Export As...|Export under 20 MB (Discord)|Export Audio As...|Export for Soundboard (Discord)|Replace Original', 'the names in the export menu', save.map(x => x.text));
    check([...save, ...more, ...copy].every(x => same(x.text)), 'capitals are the same in all three menus', [...save, ...more, ...copy].map(x => x.text).filter(t => !same(t)));
    for (const [n, m] of [['export menu', save], ['clip menu', more]]) {
      const r = m.find(x => x.text === 'Replace Original');
      check(r && r.off && r.hint === 'Trim first', `${n}: no trim yet, it's greyed out and says Trim first`, r);
      check(r && r.seen > 0.95 && r.dim < 0.5, `${n}: the reason isn't greyed out with it`, r);
    }
    await w.evaluate(() => window.qtApi.seekTo(1)); await wait(200); await w.keyboard.press('i'); await wait(400);
    save = await menu('qtsavemenu'); more = await menu('qtmore');
    check([save, more].every(m => { const r = m.find(x => x.text === 'Replace Original'); return r && !r.off && !r.hint; }), 'with a trim it can be used, without a hint', [save[save.length - 1], more[more.length - 1]]);
    check(errs.length === 0, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e.stack || e).slice(0, 600)); }
  await app.close();
  done();
})();
