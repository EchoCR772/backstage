// Joined clips, a copy being made or an export running, the clip keys and deleting with Undo, all at once. On a library made in tests/out.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { launch, checker, OUT, FF } = require('./helpers');

(async () => {
  const { check, done } = checker('together');
  fs.mkdirSync(OUT, { recursive: true });
  const lib = fs.mkdtempSync(path.join(OUT, 'togetherlib-')), dir = path.join(lib, 'nv', 'Peak');
  fs.mkdirSync(dir, { recursive: true });
  const day = d => path.join(dir, `Peak 2026.10.${d} - 20.10.10.01.DVR.mp4`);
  const make = (d, size, secs) => execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30:duration=${secs}`, '-f', 'lavfi', '-i', `sine=f=440:d=${secs}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', day(d)]);
  make(20, '1920x1080', 60); // slowed down to 0.25x, this takes long enough (20 s was done too soon with a graphics card's encoder)
  make(19, '1920x1080', 20);
  make(18, '640x360', 6);
  for (const d of [17, 16, 15, 14]) fs.copyFileSync(day(18), day(d));

  const { app, w, errs, ex } = await launch({ name: 'together', library: [path.join(lib, 'nv')] });
  const wait = ms => w.waitForTimeout(ms);
  const at = () => w.evaluate(() => +/10\.(\d+) - /.exec(window.qtActivePath())[1]);
  const ready = async d => { await w.waitForFunction(d => window.qtIsOpen() && window.qtActivePath().includes(`10.${d} - `) && document.getElementById('qttot').textContent !== '0:00.00' && document.getElementById('qtstage').dataset.renderer, d, { timeout: 15000 }); await wait(500); };
  const strip = () => w.evaluate(() => window.qtJoin.items().map(p => +/10\.(\d+) - /.exec(p)[1]).join());
  const list = () => w.evaluate(() => L.list.map(c => +/10\.(\d+) - /.exec(c.name)[1]).join());
  const join = ds => w.evaluate(ds => window.startJoin(ds.map(d => L.data.clips.find(c => c.name.includes(`10.${d} - `)))), ds);
  const box = () => w.evaluate(() => { const m = document.querySelector('.modal-ov.on .modal'); return m ? [m.querySelector('h2').textContent, ...[...m.querySelectorAll('.mbtn')].map(b => b.textContent)].join('|') : null; });
  const busy = () => w.$eval('#qt', e => e.classList.contains('busy'));
  const start = async (what = '#qtcopy') => { await w.click('.qt-speed .chip:has-text("0.25")'); await wait(250); await w.click(what); await w.waitForSelector('.qt-working .btn', { timeout: 5000 }); await wait(300); };
  const files = () => fs.readdirSync(ex).filter(f => /\.mp4$/i.test(f));
  const say = () => w.$eval('#undotoast', e => (e.classList.contains('show') ? e.textContent : ''));
  const menuDelete = async d => { await w.click(`#qtcliplist .clip:has-text("10.${d} - ")`, { button: 'right' }); await wait(200); await w.click('#ctxmenu >> text=Delete'); await wait(800); };
  const press = async (...keys) => { for (const k of keys) await w.keyboard.press(k); };
  try {
    // ---- a copy being made: up, down and Del ask as leaving does ----
    await w.evaluate(() => openQuickTrim(L.list[0])); await ready(20); await start();
    await press('ArrowDown', 'ArrowDown'); await wait(900);
    check(await box() === 'Stop copying?|Keep Copying|Stop and Leave' && await w.$$eval('.modal-ov.on', e => e.length) === 1, 'the down key asks about the copy, once', await box());
    await press('Escape'); await wait(300);
    check(await busy() && await at() === 20 && !(await box()), 'Keep Copying stays on the clip');
    await press('Delete'); await wait(800);
    check(await box() === 'Stop copying?|Keep Copying|Stop and Delete', 'so does Del', await box());
    await press('Escape'); await wait(300);
    check(await busy() && await at() === 20 && (await list()).startsWith('20,') && !(await say()), 'nothing is deleted then', [await list(), await say()]);
    await press('3', 'i', 'e', 'Space'); await wait(300);
    check(await busy() && await w.evaluate(() => window.qtApi.t() < 1) && !(await w.evaluate(() => document.body.classList.contains('editlevel'))), 'the other keys wait for the copy');
    await menuDelete(17);
    check(!(await box()) && await busy() && /^Deleted/.test(await say()) && !(await list()).includes('17'), 'another clip can be deleted meanwhile', [await box(), await list()]);
    await w.click('#undotoast .toastbtn'); await wait(300);
    check((await list()).includes('17') && await busy(), 'and brought back', await list());
    await press('ArrowDown'); await wait(800); await w.click('.mbtn.danger'); await ready(19);
    check(!(await busy()) && !files().length, 'Stop and Leave goes to the next clip, no half file stays', files());

    // ---- joined clips: Del and Undo ----
    await join([18, 16, 15]); await ready(18);
    await press('Delete'); await ready(16);
    check(await strip() === '16,15' && !(await list()).includes('18'), 'Del on a joined clip: it leaves the strip, and the next one in it opens', [await strip(), await list()]);
    await w.click('#undotoast .toastbtn'); await ready(18);
    check(await strip() === '18,16,15' && (await list()).includes('18'), 'Undo puts it back in its place in the strip', [await strip(), await list()]);
    await join([18, 16]); await ready(18); await press('Delete'); await ready(16);
    check(await strip() === '', 'one clip left is no join', await strip());
    await w.click('#undotoast .toastbtn'); await ready(18);
    check(await strip() === '18,16' && await w.isVisible('#qtjoin'), 'Undo brings the join back', await strip());
    await press('ArrowDown'); await ready(17); await wait(300);
    check(await strip() === '18,16', 'the down key goes on in the list, the strip stays', await strip());
    await w.click('#qtsavemenu'); await wait(200);
    const alone = await w.$eval('#ctxmenu', e => e.innerText); await press('Escape'); await wait(200);
    await press('ArrowUp'); await ready(18); await w.click('#qtsavemenu'); await wait(200);
    const joined = await w.$eval('#ctxmenu', e => e.innerText); await press('Escape'); await wait(200);
    check(/replace original/i.test(alone) && !/Replace/.test(joined) && /export as\.\.\./i.test(joined) && /export audio as\.\.\./i.test(joined), 'Replace Original only shows for a clip that is not joined', joined);

    // ---- a joined video being made ----
    await join([20, 19, 16]); await ready(20); await start('#qtsave');
    await press('ArrowDown'); await ready(19); await wait(300);
    check(!(await box()) && /Combining 3 clips/.test(await w.$eval('#qtstatus', e => e.innerText)), 'the next clip opens while they are being combined, and it still shows', [await box(), await w.$eval('#qtstatus', e => e.innerText)]);
    await press('ArrowUp'); await ready(20);
    await menuDelete(19);
    check(await box() === 'Stop the export?|Keep Exporting|Stop and Delete', 'and so does deleting one of its clips', await box());
    await press('Escape'); await wait(300);
    check(await w.evaluate(() => X.list.length) === 1 && await strip() === '20,19,16' && fs.existsSync(day(19)), 'it goes on with all of them', await strip());
    await menuDelete(19); await w.click('.mbtn.danger'); await w.waitForFunction(() => !exportsRunning(), null, { timeout: 9000 }); await wait(500);
    check(await strip() === '20,16' && !(await list()).includes('19') && !files().length, 'Stop and Delete ends it, and the clip is gone from both', [await strip(), await list(), files()]);
    await w.click('#undotoast .toastbtn'); await wait(400);
    check(await strip() === '20,19,16' && fs.existsSync(day(19)), 'Undo here too', await strip());
    check(errs.length === 0, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e.stack || e).slice(0, 700)); await w.screenshot({ path: path.join(OUT, 'together-fail.png') }).catch(() => {}); }
  await app.close().catch(() => {});
  done();
})();
