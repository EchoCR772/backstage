// The hover previews' sound on Home: the slider and speaker beside Sort, muted at every start (the level is
// remembered), the sound coming up over a moment, and the wait before a card plays.
const { launch, checker, bigLibrary } = require('./helpers');
const { check, done } = checker('cardsound');

(async () => {
  let run = await launch({ name: 'cardsound', library: bigLibrary() });
  let w = run.w;
  try {
    const st = () => w.evaluate(() => ({ sound: L.sound, vol: L.cardVol, slider: Number(document.getElementById('cardvol').value), off: document.getElementById('cardsound').classList.contains('off') }));
    const slide = v => w.evaluate(x => { const s = document.getElementById('cardvol'); s.value = x; s.dispatchEvent(new Event('input')); }, v);
    const first = '#libgrid .clip >> nth=0', second = '#libgrid .clip >> nth=1';
    const at = { position: { x: 120, y: 60 } };
    const playing = () => w.evaluate(() => preview.video && { muted: preview.video.muted, vol: preview.video.volume, playing: !preview.video.paused });
    const away = async () => { await w.hover('#libsearch'); await w.waitForTimeout(150); };

    let s = await st();
    check(!s.sound && s.off && s.slider === 30, 'a first start is muted, at 30 %', s);
    const place = await w.evaluate(() => { const r = q => document.querySelector(q).getBoundingClientRect(); const a = r('#cardsound'), b = r('#libsort'); return { gap: b.left - a.right, dy: Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) }; });
    check(place.gap >= 0 && place.gap < 20 && place.dy < 2, 'the slider sits beside Sort', place);

    // crossing cards starts nothing; resting on one plays it
    await w.evaluate(() => { window._starts = 0; const o = startPreview; startPreview = (...a) => { window._starts++; return o(...a); }; }); // eslint-disable-line no-global-assign
    await w.evaluate(async () => {
      for (const el of [...document.querySelectorAll('#libgrid .clip')].slice(0, 6)) {
        el.dispatchEvent(new MouseEvent('mouseenter')); await new Promise(r => setTimeout(r, 120)); el.dispatchEvent(new MouseEvent('mouseleave'));
      }
      await new Promise(r => setTimeout(r, 500));
    });
    check(await w.evaluate(() => window._starts) === 0, 'crossing six cards plays none of them', await w.evaluate(() => window._starts));
    await w.hover(first, at); await w.waitForFunction(() => preview.video && !preview.video.paused, null, { timeout: 5000 });
    check((await playing()).muted === true, 'resting on a card plays it, muted');

    // the slider unmutes, and the card's speaker follows
    await slide(50); await w.waitForTimeout(700);
    let p = await playing(); s = await st();
    check(s.sound && !s.off && p && !p.muted && Math.abs(p.vol - 0.25) < 0.01, 'moving the slider up unmutes the card that is playing, at that level', { s, p });
    check(await w.$eval(`${first} >> .csnd`, e => e.getAttribute('aria-pressed')) === 'true', "the card's speaker says so too");
    await slide(80);
    check(Math.abs((await playing()).vol - 0.64) < 0.01, 'the level changes while it plays', await playing());

    // the next card's sound comes up instead of starting at full strength
    await away();
    const rise = await w.evaluate(async () => {
      const el = document.querySelectorAll('#libgrid .clip')[1], v = [];
      el.dispatchEvent(new MouseEvent('mouseenter'));
      for (let i = 0; i < 300 && v[v.length - 1] !== 0.8 * 0.8; i++) { if (preview.video && !preview.video.paused) v.push(preview.video.volume); await new Promise(r => setTimeout(r, 10)); }
      el.dispatchEvent(new MouseEvent('mouseleave'));
      return v;
    });
    check(rise[0] < 0.2 && Math.abs(rise[rise.length - 1] - 0.64) < 0.001 && rise.every((x, i) => !i || x >= rise[i - 1]) && new Set(rise).size > 5, 'the sound rises to its level', rise.map(x => +x.toFixed(2)));

    // let go of the seek bar: the card plays on with its sound
    await away();
    const bar = await w.$eval(second, e => { const r = e.querySelector('.hbar .trk').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await w.mouse.move(bar.x, bar.y); await w.waitForFunction(() => document.querySelector('#libgrid .clip.canseek') && performance.now() - barAt > 400, null, { timeout: 5000 });
    await w.mouse.down();
    check(await w.evaluate(() => !!preview.dragging), 'the seek bar is held');
    await w.waitForTimeout(100); await w.mouse.up(); await w.waitForTimeout(700);
    check(Math.abs(((await playing()) || {}).vol - 0.64) < 0.01, 'let go of the seek bar, the card plays on at its level', await playing());

    // dragging the slider with the mouse leaves the keys alone
    const sl = await w.$eval('#cardvol', e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width }; });
    await w.mouse.move(sl.x + sl.w * 0.5, sl.y); await w.mouse.down(); await w.mouse.move(sl.x + sl.w * 0.2, sl.y, { steps: 3 }); await w.mouse.up();
    s = await st();
    check(s.slider > 10 && s.slider < 30 && await w.evaluate(() => document.activeElement.id !== 'cardvol'), 'the slider follows the mouse and lets go of the keys after', s);
    await slide(80);

    // the editor's own volume has nothing to do with it
    await w.evaluate(() => { listenVol = 0.1; listenMute = true; });
    await w.hover(second, at); await w.waitForFunction(() => preview.video && !preview.video.paused && !preview.video._rise, null, { timeout: 5000 });
    check(Math.abs((await playing()).vol - 0.64) < 0.01, "the editor's volume doesn't change it", await playing());

    // down to nothing mutes; the speaker brings back the last level that could be heard
    await slide(0); s = await st();
    check(!s.sound && s.vol > 0 && s.slider === 0 && (await playing()).muted, 'all the way down mutes', s);
    await w.click('#cardmute'); s = await st();
    check(s.sound && s.slider === 80, 'the speaker beside it brings the level back', s);
    await w.hover('#cardsound'); await w.mouse.wheel(0, 100); await w.waitForTimeout(100);
    check((await st()).slider === 75, 'the wheel over it turns it down', await st());

    // hover previews off: nothing to turn up
    const shown = () => w.$eval('#cardsound', e => e.offsetParent !== null);
    await w.evaluate(async () => { await T.settingsSet({ hoverPlay: false }); useSettings({ ...(await T.settingsGet()) }); });
    check(!(await shown()), 'gone with hover previews off');
    await w.evaluate(async () => { await T.settingsSet({ hoverPlay: true }); useSettings({ ...(await T.settingsGet()) }); });
    check(await shown(), 'back with them on');

    // the smallest window: still on the bar, nothing cut off
    await w.setViewportSize({ width: 980, height: 640 }); await w.waitForTimeout(300);
    const small = await w.evaluate(() => { const r = document.querySelector('#cardsound').getBoundingClientRect(), b = document.querySelector('#libsort').getBoundingClientRect(), t = document.querySelector('#libtools').getBoundingClientRect(); return { right: b.right <= t.right + 1, left: r.left >= t.left, row: Math.abs(r.top + r.height / 2 - b.top - b.height / 2) < 2, h: t.height }; });
    check(small.right && small.left && small.row, 'fits in the smallest window', small);
    const wide = await w.evaluate(() => { document.getElementById('libkinds').append(...['Recordings', 'Edited', 'Favorites', 'Clips'].map(t => h('button', 'chip', t))); const r = q => document.querySelector(q).getBoundingClientRect(); const a = r('#cardsound'), b = r('#libsort'), t = r('#libtools'); return { row: Math.abs(a.top + a.height / 2 - b.top - b.height / 2) < 2, right: Math.abs(b.right - t.right) < 2, gap: b.left - a.right }; });
    check(wide.row && wide.right && wide.gap < 20, 'with every filter there, the slider and Sort move to the next line together, on the right', wide);

    check(!run.errs.length, 'no page errors', run.errs);
    await run.app.close();

    // closed and opened again: muted, the level kept
    run = await launch({ name: 'cardsound', library: bigLibrary(), keepProfile: true }); w = run.w;
    s = await st();
    check(!s.sound && s.off && s.slider === 75, 'the next start is muted again, with the level kept', s);
    check(!run.errs.length, 'no page errors after reopening', run.errs);
  } finally { await run.app.close(); done(); }
})().catch(e => { console.log('FAIL cardsound', e); process.exit(1); });
