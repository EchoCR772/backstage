// The page crashes: it starts again by itself once, says so, and an export that was running goes on. A second crash soon after asks.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { launch, checker, OUT, FF } = require('./helpers');

(async () => {
  const { check, done } = checker('crash');
  fs.mkdirSync(OUT, { recursive: true });
  const lib = fs.mkdtempSync(path.join(OUT, 'crashlib-')), dir = path.join(lib, 'nv', 'Peak');
  fs.mkdirSync(dir, { recursive: true });
  const clip = path.join(dir, 'Peak 2026.10.20 - 20.10.10.01.DVR.mp4');
  execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=60', '-f', 'lavfi', '-i', 'sine=f=440:d=60', // (60 s: a graphics card's encoder finished 20 s too soon)
   
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
  const { app, w, ud, ex } = await launch({ name: 'crash', library: [path.join(lib, 'nv')] });
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // (Playwright's own page is no use after a crash, so everything goes through the app)
  const page = code => app.evaluate(({ BrowserWindow }, code) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(code, true), code).catch(() => undefined);
  const until = async (code, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const v = await page(code); if (v) return v; } return page(code); };
  const crash = () => app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer(); });
  const toast = "document.getElementById('libtoast').classList.contains('show') ? document.getElementById('libtoast').textContent : ''";
  const files = () => fs.readdirSync(ex).filter(f => /\.mp4$/i.test(f));
  const listed = "typeof L !== 'undefined' && !!L.data && !!document.querySelector('#libgrid .clip')";
  const open = async () => {
    await page('openQuickTrim(L.data.clips.find(c => /10\\.20 - /.test(c.name)))');
    await until("window.qtIsOpen() && !!document.getElementById('qtstage').dataset.renderer && document.getElementById('qttot').textContent !== '0:00.00'"); await sleep(700);
  };
  try {
    await app.evaluate(({ dialog }) => { global.asked = []; dialog.showMessageBox = async (_w, o) => { global.asked.push(o); return { response: global.pick || 0 }; }; });

    // ---- while an export runs ----
    await open();
    await page(`window.trimmer.qtEdit(${JSON.stringify(clip)}, { in: 1, out: 59, dur: 60, audio: {} })`); await sleep(500);
    await page("[...document.querySelectorAll('.qt-speed .chip')].find(c => c.textContent.includes('0.25')).click()"); await sleep(300);
    await page("document.getElementById('qtsave').click()"); await sleep(1200);
    await crash();
    const said = await until(`${listed} && (${toast})`);
    check(/ran into a problem and started again.*Your export goes on/.test(said), 'the page starts again by itself and says so', said);
    check(await app.evaluate(() => global.asked.length) === 0, 'without a question');
    check((await page('L.data.clips.length')) >= 1, 'with the library');
    check(/window crashed/.test(fs.readFileSync(path.join(ud, 'logs', 'app.log'), 'utf8')), 'and it is in the log');
    await open();
    // (a fast graphics card can be done by now: then a second export may start, and there's nothing to check)
    if (await page('X.list.length')) {
      check(/^Exporting/.test(await page("document.getElementById('qtstatus').textContent")), 'and the clip shows it when it is opened again');
      await page("T.qtExport({ path: window.qtActivePath(), start: 1, end: 3, as: 'audio', dest: 'save', audio: {}, fx: null, speed: 1 }).then(r => { window.second = r; })"); await sleep(600);
      check(!(await page('X.list.length')) || (await page('!window.second && X.list.map(j => j.waiting).join()')) === 'false,true', 'another export waits for it', await page('X.list'));
    } else console.log('  (the export was done before the editor opened: the check that a second one waits was skipped)');
    const end = await until(`/^Exported|^Couldn/.test(${toast}) && (${toast})`, 240000);
    check(/^Exported .*\.mp4/.test(end), 'the export finishes, and the new page says so', end);
    check(files().length === 1 && fs.statSync(path.join(ex, files()[0])).size > 100000, 'its file is there', files());
    check(await until('!X.list.length') && await page('window.exportLeft') === false, 'then nothing is left');
    check(await page("window.trimmer.settingsGet().then(r => r.ok)"), 'the new page can talk to the app');

    // ---- again soon after ----
    await crash();
    check(await (async () => { for (let i = 0; i < 50; i++) { if (await app.evaluate(() => global.asked.length)) return true; await sleep(100); } return false; })(), 'a second crash soon after asks first');
    const q = await app.evaluate(() => global.asked[0]);
    check(q && /stopped working again/.test(q.message) && q.buttons[0] === 'Start Again', 'with Start Again', q);
    check(await until(listed), 'Start Again brings it back');
    check(/started again/.test(await until(toast)) && !/export/.test(await page(toast)), 'and no word about an export when there was none', await page(toast));

    // ---- and closing from the question closes the app ----
    const gone = new Promise(r => app.process().once('exit', () => r(true)));
    await app.evaluate(() => { global.pick = 1; });
    await crash();
    check(await Promise.race([gone, sleep(8000)]), 'Close closes the app');
  } catch (e) { check(false, 'ran to the end', String(e && e.stack || e).slice(0, 500)); }
  await Promise.race([app.close().catch(() => {}), sleep(5000)]);
  fs.rmSync(lib, { recursive: true, force: true });
  done();
  process.exit(process.exitCode || 0);
})();
