// Stopping a copy that's being made: Cancel beside the percentage, and the question when leaving the clip meanwhile.
// (An export goes on by itself: background.test.js.)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { launch, checker, OUT, FF } = require('./helpers');

(async () => {
  const { check, done } = checker('stopexport');
  fs.mkdirSync(OUT, { recursive: true });
  const lib = fs.mkdtempSync(path.join(OUT, 'stoplib-')), dir = path.join(lib, 'nv', 'Peak');
  fs.mkdirSync(dir, { recursive: true });
  const make = (name, size, secs) => {
    const f = path.join(dir, name);
    execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30:duration=${secs}`, '-f', 'lavfi', '-i', `sine=f=440:d=${secs}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f]);
    return f;
  };
  make('Peak 2026.10.20 - 20.10.10.01.DVR.mp4', '1920x1080', 60); // slowed down to 0.25x, this takes long enough (20 s was done too soon with a graphics card's encoder)
  make('Peak 2026.10.19 - 20.10.10.01.DVR.mp4', '640x360', 6);

  const { app, w, errs, ex } = await launch({ name: 'stopexport', library: [path.join(lib, 'nv')] });
  w.on('dialog', () => {}); // (Electron itself answers the page's beforeunload)
  const wait = ms => w.waitForTimeout(ms);
  const long = () => w.evaluate(() => openQuickTrim(L.data.clips.find(c => /10\.20 - /.test(c.name))));
  const small = () => w.evaluate(() => openQuickTrim(L.data.clips.find(c => /10\.19 - /.test(c.name))));
  const ready = async p => { await w.waitForFunction(p => window.qtIsOpen() && window.qtActivePath().includes(p) && document.getElementById('qttot').textContent !== '0:00.00' && document.getElementById('qtstage').dataset.renderer, p, { timeout: 15000 }); await wait(700); };
  const status = () => w.$eval('#qtstatus', e => e.innerText.replace(/\s+/g, ' ').trim());
  const busy = () => w.$eval('#qt', e => e.classList.contains('busy'));
  const box = () => w.evaluate(() => { const m = document.querySelector('.modal-ov.on .modal'); return m ? { title: m.querySelector('h2').textContent, buttons: [...m.querySelectorAll('.mbtn')].map(b => b.textContent).join('|'), on: document.activeElement.textContent } : null; });
  const files = () => fs.readdirSync(ex).filter(f => /\.mp4$/i.test(f));
  const start = async () => { await w.click('.qt-speed .chip:has-text("0.25")'); await wait(250); await w.click('#qtcopy'); await w.waitForSelector('.qt-working .btn', { timeout: 5000 }); await wait(300); };
  const isOpen = () => w.evaluate(() => window.qtIsOpen());
  try {
    await long(); await ready('10.20'); await start();
    check(/^Making the clip\.\.\. (\d+% )?Cancel$/.test(await status()), 'Cancel sits beside the percentage', await status());
    const [bar, btn] = await w.evaluate(() => ['.qt-foot', '.qt-working .btn'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.right]; }));
    check(btn[1] <= bar[1] && btn[1] > bar[1] - 40, 'at the right end of the panel', { bar, btn });
    await w.click('.qt-working .btn'); await w.waitForFunction(() => !document.getElementById('qt').classList.contains('busy'), null, { timeout: 8000 });
    check(/^Stopped\. Nothing was copied/.test(await status()) && await isOpen() && !files().length, 'Cancel stops it, and no half file stays', { s: await status(), f: files() });

    // ---- leaving asks; each way of keeping on changes nothing ----
    await start();
    const ways = {
      Home: () => w.click('.game.home'),
      'the X': () => w.click('#qtclose'),
      Back: () => w.click('#navback'),
      'another clip': () => w.click('#qtcliplist .clip:not(.on) >> nth=0'),
      'closing the window': () => w.evaluate(() => window.close()),
    };
    for (const [name, go] of Object.entries(ways)) {
      await go(); await wait(800);
      const b = await box();
      check(b && b.title === 'Stop copying?' && b.buttons === 'Keep Copying|Stop and Leave', `${name} asks first`, b);
      check(b && b.on === 'Keep Copying', `${name}: Enter would keep it going`, b);
      if (name === 'Home') await w.click('.mbtn:has-text("Keep Copying")'); else await w.keyboard.press(name === 'Back' ? 'Enter' : 'Escape');
      await wait(300);
      check(!(await box()) && await busy() && await isOpen() && await w.evaluate(() => /10\.20/.test(window.qtActivePath())), `${name}: still copying, same clip`, await status());
    }
    // twice in a row is one question
    await w.evaluate(() => { window.qtHide(); window.qtHide(); }); await wait(800);
    check(await w.$$eval('.modal-ov.on', e => e.length) === 1, 'leaving twice asks once');
    await w.click('.mbtn.danger'); await w.waitForFunction(() => !window.qtIsOpen(), null, { timeout: 8000 });
    check(!files().length, 'Stop and Leave leaves, and no half file stays', files());
    await wait(500);

    // ---- on to another clip ----
    await long(); await ready('10.20'); await start();
    await w.click('#qtcliplist .clip:not(.on) >> nth=0'); await wait(800); await w.click('.mbtn.danger'); await ready('10.19');
    check(!(await busy()) && !/[Ss]topped|Making/.test(await status()), 'the next clip opens clean', await status());

    // ---- one that finishes while the question is open ----
    await w.click('.qt-speed .chip:has-text("0.25")'); await wait(250);
    await w.click('#qtcopy'); await wait(100); await w.click('.game.home'); await wait(700);
    if (await box()) { await w.click('.mbtn:has-text("Keep Copying")'); await wait(200); check(await isOpen(), 'Keep Copying stays in the editor'); }
    if (await isOpen()) check(await w.waitForFunction(() => /^Copied/.test(document.getElementById('qtstatus').innerText.trim()), null, { timeout: 30000 }).then(() => true, () => false), 'a copy left alone finishes', await status());

    // ---- a clip that's deleted while it's copied ----
    await long(); await ready('10.20'); await start();
    await w.evaluate(() => { window.gone = window.qtCloseTabsFor([window.qtActivePath()], []).then(() => 'closed'); });
    check(await w.evaluate(() => Promise.race([window.gone, new Promise(r => setTimeout(() => r('late'), 6000))])) === 'closed' && !(await isOpen()), 'deleting the clip stops its copy and lets go of the file');

    // ---- closing the window for real ----
    await small(); await ready('10.19'); await wait(300);
    await long(); await ready('10.20'); await start();
    await w.evaluate(() => window.close()); await wait(800);
    const shut = app.waitForEvent('close', { timeout: 10000 }).then(() => true, () => false);
    await w.click('.mbtn.danger').catch(() => {});
    check(await shut, 'Stop and Leave closes the app when that was asked');
    check(files().length === 0, 'and leaves no half file', files());
    check(errs.length === 0, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e.stack || e).slice(0, 600)); await app.close().catch(() => {}); }
  done();
})();
