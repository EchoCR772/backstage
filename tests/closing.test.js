// Closing the app while something started from the cards is still being made asks first: Copy Video, Copy Audio, Make It Fit,
// and an export left over from before a crash. (An export in the editor: stopexport.test.js.)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { launch, checker, OUT, FF } = require('./helpers');

(async () => {
  const { check, done } = checker('closing');
  fs.mkdirSync(OUT, { recursive: true });
  const lib = fs.mkdtempSync(path.join(OUT, 'closinglib-')), dir = path.join(lib, 'nv', 'Peak');
  fs.mkdirSync(dir, { recursive: true });
  const clip = path.join(dir, 'Peak 2026.10.20 - 20.10.10.01.DVR.mp4');
  execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=20', '-f', 'lavfi', '-i', 'sine=f=440:d=20',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
  fs.copyFileSync(clip, path.join(dir, 'Peak 2026.10.19 - 20.10.10.01.DVR.mp4'));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const run = await launch({ name: 'closing', library: [path.join(lib, 'nv')] });
  const { app, w, errs } = run;
  w.on('dialog', () => {}); // (Electron itself answers the page's beforeunload)
  const box = () => w.evaluate(() => { const m = document.querySelector('.modal-ov.on .modal'); return m ? { title: m.querySelector('h2').textContent, buttons: [...m.querySelectorAll('.mbtn')].map(b => b.textContent).join('|'), on: document.activeElement.textContent } : null; });
  const shut = () => w.evaluate(() => window.close()).then(() => sleep(900));
  const asks = async (what, title, keep) => {
    await shut();
    const b = await box();
    check(b && b.title === title && b.buttons === `${keep}|Stop and Close` && b.on === keep, `${what}: closing asks first`, b);
    if (b) await w.keyboard.press('Enter');
    await sleep(300);
    check(!(await box()) && !w.isClosed(), `${what}: ${keep} keeps the app open`);
  };
  try {
    // a trim that has to be made again from start to end (at a quarter of the speed)
    await w.evaluate(p => window.trimmer.qtEdit(p, { in: 1, out: 19, dur: 20, speed: 0.25, audio: {} }), clip);
    await w.evaluate(() => { L.dirty = true; return loadLibrary(); });
    const go = f => w.evaluate(f => { const c = L.data.clips.find(c => /10\.20 - /.test(c.name)); window.ended = false; Promise.resolve(f === 'fit' ? fitClips([c]) : copyClips([c])).then(() => { window.ended = true; }); }, f);

    await go('copy'); await sleep(300);
    await asks('a copy being made', 'Stop copying?', 'Keep Copying');
    // twice in a row is one question
    await w.evaluate(() => { window.close(); window.close(); }); await sleep(900);
    check(await w.$$eval('.modal-ov.on', e => e.length) === 1, 'closing twice asks once');
    await w.keyboard.press('Escape'); await sleep(300);
    // the editor can be opened and left meanwhile without being asked
    await w.evaluate(() => openQuickTrim(L.data.clips.find(c => /10\.19 - /.test(c.name))));
    await w.waitForFunction(() => window.qtIsOpen() && document.getElementById('qtstage').dataset.renderer, null, { timeout: 15000 }); await sleep(500);
    await w.click('.game.home'); await sleep(900);
    check(!(await box()) && !(await w.evaluate(() => window.qtIsOpen())), "leaving the editor doesn't ask about it", await box());
    check(await w.waitForFunction(() => window.ended && /^Copied/.test(document.getElementById('libtoast').textContent), null, { timeout: 120000 }).then(() => true, () => false), 'and the copy is made');
    check(!(await w.evaluate(() => window.qtDirty())), 'then there is nothing to ask');

    // an export from before a crash
    await w.evaluate(() => { window.exportLeft = true; });
    await asks('an export from before a crash', 'Stop the export?', 'Keep Exporting');
    await w.evaluate(() => { window.exportLeft = false; });

    // Make It Fit, and this time it's stopped
    await go('fit'); await sleep(500);
    await asks('Make It Fit', 'Stop copying?', 'Keep Copying');
    await shut();
    const closed = app.waitForEvent('close', { timeout: 10000 }).then(() => true, () => false);
    await w.click('.mbtn.danger').catch(() => {});
    check(await closed, 'Stop and Close closes the app');
    check(!errs.length, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e && e.stack || e).slice(0, 600)); await Promise.race([app.close().catch(() => {}), sleep(5000)]); }
  fs.rmSync(lib, { recursive: true, force: true });
  done();
  process.exit(process.exitCode || 0);
})();
