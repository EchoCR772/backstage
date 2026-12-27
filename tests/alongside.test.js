// Exports in the background next to deleting several clips with Undo, the messages of both, Free Up Space, and slowed
// sound that's being made when an export is stopped. (Each on its own: background, undo, space, playsright.)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { launch, checker, OUT, FF, probe } = require('./helpers');

(async () => {
  const { check, done } = checker('alongside');
  fs.mkdirSync(OUT, { recursive: true });
  const lib = fs.mkdtempSync(path.join(OUT, 'alongsidelib-')), dir = path.join(lib, 'nv', 'Peak');
  fs.mkdirSync(dir, { recursive: true });
  const day = d => path.join(dir, `Peak 2026.10.${d} - 20.10.10.01.DVR.mp4`);
  const make = (d, size, secs) => execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30:duration=${secs}`, '-f', 'lavfi', '-i', `sine=f=440:d=${secs}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', day(d)]);
  make(20, '1920x1080', 60);
  make(19, '640x360', 6);
  for (const d of [18, 17, 16]) fs.copyFileSync(day(19), day(d));
  const { app, w, errs, ex } = await launch({ name: 'alongside', library: [path.join(lib, 'nv')] });
  await app.evaluate(({ shell }) => { shell.trashItem = p => process.getBuiltinModule('fs').promises.unlink(p); });
  const wait = ms => w.waitForTimeout(ms);
  const until = (f, a, ms = 30000) => w.waitForFunction(f, a, { timeout: ms, polling: 50 }).then(() => true, () => false);
  const say = id => w.$eval(id, e => (e.classList.contains('show') ? e.textContent : ''));
  const box = () => w.evaluate(() => { const m = [...document.querySelectorAll('.modal-ov.on .modal')].pop(); return m ? [m.querySelector('h2').textContent, ...[...m.querySelectorAll('.mbtn')].map(b => b.textContent)].join('|') : null; });
  const days = () => w.evaluate(() => L.list.filter(c => !/_trim/.test(c.path)).map(c => c.path.match(/10\.(\d\d) - /)[1]).join());
  const start = (d, end, speed) => w.evaluate(([p, end, speed]) => { exportFile({ path: p, start: 0, end, as: 'video', dest: 'save', audio: {}, speed }, { path: p, draft: null, clips: 1 }).then(r => { window.last = r; exportEnded(r, 'it'); }); }, [day(d), end, speed]);
  const del = async ds => { await w.evaluate(ps => { L.sel = new Set(ps); showSel(); }, ds.map(day)); await w.click('#seldel'); await w.waitForSelector('.modal-ov.on .mbtn.danger'); await w.click('.modal-ov.on .mbtn.danger'); await wait(900); };
  const files = () => fs.readdirSync(ex);
  try {
    // ---- several clips, one of them being exported ----
    await start(20, 60, 0.25); await until(() => X.list.length && !X.list[0].waiting && X.list[0].name);
    await del([20, 18]);
    check(await box() === 'Stop the export?|Keep Exporting|Stop and Delete', 'deleting several asks about the one being exported', await box());
    await w.keyboard.press('Escape'); await wait(300);
    check(await days() === '20,19,18,17,16' && await w.evaluate(() => X.list.length) === 1 && !(await say('#undotoast')), 'Keep Exporting deletes none of them', await days());
    // Free Up Space leaves it alone too
    const e = { in: 5, out: 20, dur: 60, audio: {} };
    const kept = await w.evaluate(async ([p, e]) => { await T.qtEdit(p, e); return T.spaceKeep([p]); }, [day(20), e]);
    check(!(kept.done || []).length && /still being exported/.test(JSON.stringify(kept)) && Math.abs(probe(day(20)).format.duration - 60) < 0.2, 'Free Up Space leaves it as it is and says why', kept);
    await del([20, 18]); await w.click('.modal-ov.on .mbtn.danger'); await until(() => !X.list.length); await wait(500);
    check(await days() === '19,17,16' && await say('#undotoast') === 'Deleted 2 clips.Undo' && !files().length, 'Stop and Delete: the export stops, both go, with Undo', [await days(), await say('#undotoast'), files()]);
    await w.keyboard.press('Control+z'); await wait(400);
    check(await days() === '20,19,18,17,16' && [20, 18].every(d => fs.existsSync(day(d))), 'Ctrl+Z brings both back', await days());

    // ---- an export done while Undo shows ----
    await start(19, 6, 0.5); await wait(50); await del([18, 17]);
    await until(() => document.getElementById('libtoast').classList.contains('show') && /^Exported/.test(document.getElementById('libtoast').textContent)); await wait(400);
    const [u, o] = await w.evaluate(() => ['undotoast', 'libtoast'].map(i => { const r = document.getElementById(i).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }));
    check(/^Exported .*Show in Folder$/.test(await say('#libtoast')) && await say('#undotoast') === 'Deleted 2 clips.Undo' && o.bottom <= u.top, 'the message of the export is above the one with Undo', [await say('#libtoast'), await say('#undotoast'), o, u]);
    await w.screenshot({ path: path.join(OUT, 'alongside.png') });
    await w.click('#undotoast .toastbtn'); await wait(400);
    check(await days() === '20,19,18,17,16' && /^Exported/.test(await say('#libtoast')), 'Undo works, and the other message stays', [await days(), await say('#libtoast')]);
    const made = probe(await w.evaluate(() => window.last.out));
    check(Math.abs(made.format.duration - 12) < 0.15 && made.streams.some(s => s.codec_type === 'audio'), 'the slowed file has its length and its sound', made.format.duration);

    // ---- a clip deleted while the next export waits: that export goes on without it ----
    await start(20, 60, 0.25); await until(() => X.list.length && !X.list[0].waiting); await start(16, 6, 0.5); await until(() => X.list.length === 2 && X.list[1].waiting);
    await del([18, 17]); await w.evaluate(() => endUndos()); await wait(700);
    check(!fs.existsSync(day(18)) && !fs.existsSync(day(17)) && await w.evaluate(() => X.list.length) === 2, 'other clips can be deleted while two are in line', [[18, 17].map(d => fs.existsSync(day(d))), await w.evaluate(() => [X.list, X.failed, window.last, document.querySelector('.modal-ov.on')?.textContent])]);

    // ---- stopped while its slowed sound is made ----
    await w.evaluate(() => T.exportsStop()); await until(() => !exportsRunning()); await wait(600);
    const temp = fs.readdirSync(os.tmpdir()).filter(f => /^backstage.*sound/i.test(f));
    for (const ms of [30, 120, 250, 500]) { await start(20, 60, 0.5); await wait(ms); await w.evaluate(() => T.exportsStop()); await until(() => !exportsRunning()); }
    await wait(800);
    const left = fs.readdirSync(os.tmpdir()).filter(f => /^backstage.*sound/i.test(f) && !temp.includes(f));
    check(!files().some(f => f.startsWith('.')) && files().length === 1 && !left.length, 'nothing half made stays, also not in the temp folder', [files(), left]);
    check(await w.evaluate(() => window.last.cancelled === true && !X.failed.length), 'and stopping is no failure', await w.evaluate(() => [window.last, X.failed]));
    check(!errs.length, 'no errors', errs);
  } catch (e) { check(false, 'ran to the end: ' + String(e.stack || e).slice(0, 500)); }
  await app.close().catch(() => {});
  fs.rmSync(lib, { recursive: true, force: true });
  done();
})();
