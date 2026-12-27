// Exports go on by themselves: the editor is free at once, other clips open without a question, the title bar shows them,
// they're made one after another, and nothing they need is renamed, replaced or deleted meanwhile. Closing the app asks.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { launch, checker, OUT, FF, probe } = require('./helpers');

(async () => {
  const { check, done } = checker('background');
  fs.mkdirSync(OUT, { recursive: true });
  const lib = fs.mkdtempSync(path.join(OUT, 'backgroundlib-')), dir = path.join(lib, 'nv', 'Peak');
  fs.mkdirSync(dir, { recursive: true });
  const day = d => path.join(dir, `Peak 2026.10.${d} - 20.10.10.01.DVR.mp4`);
  const make = (d, size, secs) => execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30:duration=${secs}`, '-f', 'lavfi', '-i', `sine=f=440:d=${secs}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', day(d)]);
  make(20, '1920x1080', 60); // at 0.25x this takes long enough, also with a graphics card's encoder
  make(19, '640x360', 6);
  for (const d of [18, 17]) fs.copyFileSync(day(19), day(d));

  const { app, w, errs, ex, ud } = await launch({ name: 'background', library: [path.join(lib, 'nv')] });
  w.on('dialog', () => {}); // (Electron itself answers the page's beforeunload)
  const wait = ms => w.waitForTimeout(ms);
  const until = (f, a, ms = 20000) => w.waitForFunction(f, a, { timeout: ms }).then(() => true, () => false);
  const open = async d => {
    await w.evaluate(d => openQuickTrim(L.data.clips.find(c => c.path.includes(`10.${d} - `) || c.name.includes(`10.${d} - `))), d);
    await until(d => window.qtIsOpen() && window.qtActivePath().includes(`10.${d} - `) && document.getElementById('qttot').textContent !== '0:00.00' && document.getElementById('qtstage').dataset.renderer, d); await wait(600);
  };
  const status = () => w.$eval('#qtstatus', e => e.innerText.replace(/\s+/g, ' ').trim());
  const pill = () => w.$eval('#expbtn', e => (e.hidden ? '' : e.innerText.replace(/\s+/g, ' ').trim()));
  const toast = () => w.$eval('#libtoast', e => (e.classList.contains('show') ? e.textContent : ''));
  const box = () => w.evaluate(() => { const m = document.querySelector('.modal-ov.on .modal'); return m ? [m.querySelector('h2').textContent, ...[...m.querySelectorAll('.mbtn')].map(b => b.textContent)].join('|') : null; });
  const files = () => fs.readdirSync(ex).filter(f => /\.mp4$/i.test(f) && !f.startsWith('.')), half = () => fs.readdirSync(ex).filter(f => f.startsWith('.'));
  const jobs = () => w.evaluate(() => X.list.map(j => (j.waiting ? 'waits' : 'goes')).join());
  const slow = async () => { await open(20); await w.click('.qt-speed .chip:has-text("0.25")'); await wait(250); await w.click('#qtsave'); await until(() => X.list.length && X.list[X.list.length - 1].name); await wait(500); };
  const stopAll = async () => { await w.evaluate(() => T.exportsStop()); await until(() => !exportsRunning()); await wait(200); };
  const shot = async n => { if (process.env.SHOTS) await w.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }); };
  try {
    // ---- the clip can be changed while it's exported ----
    await slow();
    check(!(await w.$eval('#qt', e => e.classList.contains('busy'))) && /^Exporting\.\.\. (\d+% )?Cancel$/.test(await status()), 'the editor is free at once, with the export beside its button', await status());
    check(await pill() === '', 'and not in the title bar as well', await pill());
    await shot('bg-1');
    await w.evaluate(() => window.qtApi.seekTo(5)); await wait(200); await w.keyboard.press('i'); await wait(600);
    check(await w.evaluate(() => L.data.clips.find(c => /10\.20/.test(c.name)).edit.in) > 4.5, 'a trim made meanwhile is saved');
    await w.keyboard.press('Escape'); await wait(300);
    check(await jobs() === 'goes', 'Esc leaves it alone', await jobs());
    for (const t = Date.now(); !half().length && Date.now() - t < 20000;) await wait(100); // (its slowed sound is made first)
    check(!files().length && half().length === 1, 'the unfinished file has a name the library skips', [files(), half()]);

    // ---- on to other clips, without a question ----
    await w.click('#qtcliplist .clip:not(.on) >> nth=0'); await until(() => /10\.19/.test(window.qtActivePath())); await wait(700);
    check(!(await box()) && await jobs() === 'goes', 'the next clip opens without a question', await box());
    check(/^Exporting \d+%$/.test(await pill()) && await status() === '', 'and the title bar shows it', [await pill(), await status()]);
    await w.keyboard.press(' '); await wait(700);
    check(await w.evaluate(() => window.qtApi.t()) > 0.2, 'that clip plays', await w.evaluate(() => window.qtApi.t()));
    await w.keyboard.press(' ');
    await w.click('#qtcopy'); await until(() => /^Copied/.test(document.getElementById('qtstatus').innerText.trim()));
    check(/^Copied/.test(await status()) && await jobs() === 'goes', 'Copy Video works next to it', await status());

    // ---- a second one waits, and a third ----
    await w.click('#qtsave'); await until(() => X.list.length === 2); await wait(300);
    check(await jobs() === 'goes,waits' && /\+1$/.test(await pill()), 'another export waits for it', [await jobs(), await pill()]);
    await w.click('.game.home'); await wait(800);
    check(!(await box()) && !(await w.evaluate(() => window.qtIsOpen())), 'Home without a question');
    await w.click('#expbtn'); await wait(300);
    const rows = await w.$$eval('.xp-row', e => e.map(r => r.innerText.replace(/\s+/g, ' ').trim()));
    check(rows.length === 2 && /\d+%$/.test(rows[0]) && /Waiting$/.test(rows[1]), 'the list says which goes and which waits', rows);
    await shot('bg-2');
    const at = await w.evaluate(() => { const r = document.getElementById('exppop').getBoundingClientRect(); return [r.top, innerWidth - r.right, r.width]; });
    check(at[0] >= 36 && at[1] >= 0 && at[2] >= 250, 'under its button, inside the window', at);
    await w.click('.xp-row >> nth=1 >> .ibtn'); await until(() => X.list.length === 1);
    check(await jobs() === 'goes' && !files().length, 'one that waits can be taken out, and the other goes on', await jobs());
    await w.keyboard.press('Escape'); await wait(200);
    check(!(await w.$('#exppop')), 'Esc closes the list');

    // ---- nothing it needs is taken away ----
    let r = await w.evaluate(p => T.libTrash([p], true), day(20));
    check(!r.ok && /still being exported/.test(r.error) && fs.existsSync(day(20)), "its clip isn't deleted under it", r);
    r = await w.evaluate(p => T.libTrash([p], true, 'recycle'), day(20));
    check(/still being exported/.test(r.failed) && fs.existsSync(day(20)), 'or a moment later', r);
    r = await w.evaluate(p => T.qtReplace({ path: p, start: 1, end: 5 }), day(20));
    check(!r.ok && /still being exported/.test(r.error), 'or replaced', r);
    await w.evaluate(() => T.settingsSet({ renameFiles: true }));
    r = await w.evaluate(p => T.renameClip(p, 'Long one'), day(20));
    check(r.ok && r.pending && fs.existsSync(day(20)), 'a new name waits for it', r);
    await w.evaluate(() => { trashClips([L.data.clips.find(c => /10\.20/.test(c.name))]); }); await wait(800);
    check(await box() === 'Stop the export?|Keep Exporting|Stop and Delete', 'deleting its card asks', await box());
    await w.keyboard.press('Enter'); await wait(300);
    check(await jobs() === 'goes' && await w.evaluate(() => L.data.clips.length >= 4), 'Keep Exporting keeps both');

    // ---- closing asks ----
    await w.evaluate(() => window.close()); await wait(900);
    check(await box() === 'Stop the export?|Keep Exporting|Stop and Close', 'closing Backstage asks', await box());
    await shot('bg-3');
    await w.keyboard.press('Enter'); await wait(300);
    check(!w.isClosed() && await jobs() === 'goes', 'and it goes on');
    check((await w.evaluate(() => T.updateInstall())).busy === true, 'an update waits for it');

    // ---- stopped ----
    await stopAll(); await wait(700);
    check(!files().length && !half().length, 'stopped, nothing half made stays', [files(), half()]);
    check(!fs.existsSync(day(20)) && fs.existsSync(path.join(dir, 'Long one.mp4')), 'and the clip has its new name now', fs.readdirSync(dir));
    check(await pill() === '', 'the title bar is as before', await pill());
    fs.renameSync(path.join(dir, 'Long one.mp4'), day(20)); await w.evaluate(() => T.settingsSet({ renameFiles: false })); await wait(2500);
    await w.evaluate(() => { L.dirty = true; return loadLibrary(); }); await wait(400);

    // ---- one after another, each with what it was when Export was pressed ----
    await open(19);
    await w.evaluate(() => { window.said = []; new MutationObserver(() => { const t = document.getElementById('libtoast'); if (t.classList.contains('show')) window.said.push(t.textContent); }).observe(document.getElementById('libtoast'), { childList: true, attributes: true }); });
    const trim = async (a, b) => { await w.keyboard.press('0'); await wait(150); await w.evaluate(t => window.qtApi.seekTo(t), a); await wait(150); await w.keyboard.press('i'); await w.evaluate(t => window.qtApi.seekTo(t), b); await wait(150); await w.keyboard.press('o'); await wait(150); };
    await trim(1, 3); await w.click('#qtsave'); await wait(60);
    await trim(2, 5.5); await w.click('#qtsave');
    await w.click('.game.home');
    check(await until(() => !exportsRunning(), null, 60000), 'both are made'); await wait(500);
    const lens = files().map(f => +(+probe(path.join(ex, f)).format.duration).toFixed(1)).sort();
    check(lens.length === 2 && Math.abs(lens[0] - 2) < 0.2 && Math.abs(lens[1] - 3.5) < 0.2, 'each with its own trim', [files(), lens]);
    check(/^Exported/.test(await toast()) && !half().length, 'and Home says so', await toast());

    // ---- the message about it leaves other messages alone ----
    await w.evaluate(p => { window.r1 = null; exportFile({ path: p, start: 0, end: 6, as: 'video', dest: 'save', audio: {}, speed: 0.5 }, { path: p, clips: 1 }).then(r => { window.r1 = r; exportEnded(r, 'x'); }); }, day(18));
    await w.evaluate(() => { trashClips([L.data.clips.find(c => /10\.17/.test(c.name))]); libToast('Something else.', null, { text: 'Cancel', run: () => {}, ms: 60e3 }); }); await wait(300);
    await until(() => window.r1, null, 30000); await wait(500);
    check(/^Something else/.test(await toast()), 'a message with a button stays', await toast());
    await w.click('#libtoast .toastbtn'); check(await until(() => /^Exported/.test(document.getElementById('libtoast').textContent), null, 3000), 'and the export is told after it', await toast());
    await w.click('#undotoast .toastbtn'); await wait(300);
    check(fs.existsSync(day(17)) && await w.evaluate(() => L.data.clips.some(c => /10\.17/.test(c.name))), 'Undo for a clip deleted meanwhile works');

    // ---- one that fails while he's somewhere else ----
    await w.evaluate(p => { exportFile({ path: p, start: 0, end: 5, as: 'video', dest: 'save', audio: {} }, { path: p, clips: 1 }).then(r => exportEnded(r, 'Gone')); }, path.join(dir, 'gone.mp4'));
    await until(() => X.failed.length); await wait(300);
    check(await pill() === 'Export failed', 'a failed one stays in the title bar', await pill());
    await w.click('#expbtn'); await wait(200);
    check(/isn't there anymore/.test(await w.$eval('#exppop', e => e.innerText)), 'with the reason', await w.$eval('#exppop', e => e.innerText));
    await shot('bg-4');
    await w.mouse.click(700, 500); await wait(300);
    check(await pill() === '' && !(await w.evaluate(() => window.qtIsOpen())), 'until it has been read; the click only closes the list', await pill());

    // ---- closing for real ----
    await slow();
    await w.evaluate(() => window.close()); await wait(900);
    const shut = app.waitForEvent('close', { timeout: 12000 }).then(() => true, () => false);
    await w.click('.mbtn.danger').catch(() => {});
    check(await shut, 'Stop and Close closes the app');
    check(!half().length && fs.existsSync(day(20)), 'and nothing half made stays', half());
    check(!/Error/.test(fs.readFileSync(path.join(ud, 'logs', 'app.log'), 'utf8').split('\n').filter(l => /error \(window\)/.test(l)).join()), 'no errors in the log');
    check(errs.length === 0, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e.stack || e).slice(0, 700)); await w.screenshot({ path: path.join(OUT, 'background-fail.png') }).catch(() => {}); await app.close().catch(() => {}); }
  done();
  process.exit(process.exitCode || 0);
})();
