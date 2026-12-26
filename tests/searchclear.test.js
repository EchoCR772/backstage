// The clear button in the search box above the cards: there once something is typed, one click empties it.
const { launch, checker } = require('./helpers');

(async () => {
  const { check, done } = checker('searchclear');
  const { app, w, errs } = await launch({ name: 'searchclear' });
  const wait = ms => w.waitForTimeout(ms);
  const seen = () => w.$eval('#libsearchx', e => e.checkVisibility());
  const state = () => w.evaluate(() => ({ text: document.getElementById('libsearch').value, q: L.q, n: L.list.length, on: document.activeElement.id }));
  try {
    const all = (await state()).n;
    check(!(await seen()), 'nothing typed: no button');
    const w0 = await w.$eval('.search:has(#libsearch)', e => { const r = e.getBoundingClientRect(); return [r.width, r.height]; });
    await w.click('#libsearch'); await w.keyboard.type('peak'); await wait(350);
    check(await seen() && (await state()).n < all, 'it shows with the first letters', await state());
    const w1 = await w.$eval('.search:has(#libsearch)', e => { const r = e.getBoundingClientRect(); return [r.width, r.height]; });
    check(w0.join() === w1.join(), "the box doesn't change size", { w0, w1 });
    await w.click('#libsearchx'); await wait(250);
    let s = await state();
    check(!s.text && !s.q && s.n === all && !(await seen()), 'one click shows every clip again', s);
    check(s.on === 'libsearch', 'and you can type on', s);
    // cleared before the search has run: the old words don't come back
    await w.keyboard.type('zzz'); await w.click('#libsearchx'); await wait(400);
    s = await state();
    check(!s.q && s.n === all, 'cleared right after typing stays cleared', s);
    // no match, then the keyboard
    await w.keyboard.type('zzz'); await wait(300);
    check((await state()).n === 0 && await seen(), 'also there when nothing matches');
    await w.keyboard.press('Tab');
    check((await state()).on === 'libsearchx', 'Tab reaches it');
    await w.keyboard.press('Enter'); await wait(250); s = await state();
    check(!s.text && s.n === all && s.on === 'libsearch', 'Enter on it clears too', s);
    // the games' own search box still has its button
    await w.click('#gsearchin'); await w.keyboard.type('de'); await wait(200);
    check(await w.$eval('#gsearchx', e => e.checkVisibility()) && !(await seen()), "the games' search keeps its own");
    check(errs.length === 0, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e.stack || e).slice(0, 600)); }
  await app.close();
  done();
})();
