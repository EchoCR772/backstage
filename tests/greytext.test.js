// The small grey text can be read: at least 4.5 to 1 against what's behind it, in Settings, both levels of the
// editor, the shortcuts and the app menu.
const { launch, checker, openDiscordClip } = require('./helpers');

(async () => {
  const { check, done } = checker('greytext');
  const { app, w, errs } = await launch({ name: 'greytext' });
  const wait = ms => w.waitForTimeout(ms);
  // every text on screen (cards aside: theirs is over a picture; greyed-out buttons too) that's too faint
  const faint = () => w.evaluate(() => {
    const rgb = c => { const m = c.match(/[\d.]+/g).map(Number); return { c: m.slice(0, 3), a: m[3] === undefined ? 1 : m[3] }; };
    const over = (f, b) => ({ c: f.c.map((x, i) => x * f.a + b.c[i] * (1 - f.a)), a: 1 });
    const lum = c => c.map(x => x / 255).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
    const low = {}; let seen = 0;
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const e = n.parentElement;
      if (!n.textContent.trim() || e.closest('.clip, :disabled') || !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const r = e.getBoundingClientRect(), at = document.elementFromPoint(Math.max(0, r.left + 3), r.top + r.height / 2);
      if (r.width < 2 || !at || !(e.contains(at) || at.contains(e))) continue; // off the page, or something's over it
      let op = 1; const back = [];
      for (let p = e; p; p = p.parentElement) { const s = getComputedStyle(p); op *= +s.opacity; back.unshift(rgb(s.backgroundColor)); }
      const bg = back.reduce((b, f) => over(f, b), { c: [0, 0, 0], a: 1 }), fg = rgb(getComputedStyle(e).color); fg.a *= op;
      const a = lum(over(fg, bg).c), b = lum(bg.c), k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      seen++;
      if (k < 4.5) low[(e.className || e.id || e.tagName) + ' ' + k.toFixed(1)] = n.textContent.trim().slice(0, 40);
    }
    return { seen, low };
  });
  const look = async what => { const r = await faint(); check(r.seen > 5 && !Object.keys(r.low).length, `${what}: nothing too faint`, r); };
  try {
    await look('Home');
    await w.click('#appmenu'); await wait(200); await w.hover('#ctxmenu >> text=Edit'); await wait(300); await look('the app menu'); await w.keyboard.press('Escape'); await wait(200);
    await w.keyboard.press('Control+Comma'); await wait(500);
    const end = await w.$eval('#setscroll', e => e.scrollHeight - e.clientHeight);
    for (let y = 0, i = 1; ; y += 500, i++) { await w.$eval('#setscroll', (e, y) => { e.scrollTop = y; }, y); await wait(150); await look('Settings, screen ' + i); if (y >= end) break; }
    await w.keyboard.press('Escape'); await wait(300);
    await w.keyboard.press('Control+/'); await wait(300); await look('the shortcuts'); await w.keyboard.press('Escape'); await wait(300);
    await openDiscordClip(w); await look('Trim');
    await w.click('#qtmore'); await wait(300); await look('the clip menu'); await w.keyboard.press('Escape'); await wait(200);
    await w.keyboard.press('e'); await wait(600); await look('Edit');
    for (const t of ['text', 'shapes', 'audio', 'effects']) { await w.click(`#edittabs [data-tab="${t}"]`); await wait(300); await look('Edit, ' + t); }
    // still quieter than the notes above it
    check(await w.evaluate(() => { const v = n => parseInt(getComputedStyle(document.documentElement).getPropertyValue(n).trim().slice(1, 3), 16); return v('--dim') < v('--mute'); }), 'it stays a step quieter than normal grey text');
    check(errs.length === 0, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e.stack || e).slice(0, 600)); }
  await app.close();
  done();
})();
