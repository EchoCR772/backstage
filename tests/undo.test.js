// Deleting one clip: no question, the message has Undo, and the file is only moved to the Recycle Bin once the
// message is gone. On a library made in tests/out. (Del in Trim: keys.test.js. Several clips: delete.test.js.)
const path = require('path');
const fs = require('fs');
const { launch, checker, gopLibrary, OUT } = require('./helpers');
const { check, done } = checker('undo');

(async () => {
  const root = path.join(OUT, 'undolib', 'nv'), dir = path.join(root, 'Peak');
  fs.rmSync(path.dirname(root), { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const src = path.join(gopLibrary()[0], 'Deadlock', 'Deadlock 2026.10.20 - 20.10.10.01.DVR.mp4');
  const f = [0, 1, 2, 3, 4].map(i => { const p = path.join(dir, `Peak 2026.12.${20 - i} - 20.10.10.0${i}.DVR.mp4`); fs.copyFileSync(src, p); return p; });
  let run = await launch({ name: 'undo', library: [root] });
  let { app, w } = run;
  const shown = () => w.evaluate(() => L.list.map(c => c.path));
  const say = () => w.$eval('#libtoast', e => (e.classList.contains('show') ? e.textContent : ''));
  const here = i => fs.existsSync(f[i]);
  const bin = how => app.evaluate(({ shell }, h) => { shell.trashItem = p => (h === 'fails' ? Promise.reject(new Error('the bin is full')) : new Promise((ok, no) => process.getBuiltinModule('fs').unlink(p, e => (e ? no(e) : ok())))); }, how);
  try {
    await bin();
    await w.click('.clip >> nth=0', { button: 'right' }); await w.waitForTimeout(200);
    await w.click('#ctxmenu >> text=Delete'); await w.waitForTimeout(400);
    check(!(await w.$('.modal-ov')) && !(await shown()).includes(f[0]) && here(0), 'one clip: no question, gone from the library, the file still there', [await shown(), here(0)]);
    check(/^Deleted Peak .*Undo$/.test(await say()), 'the message names it and has Undo', await say());
    // something else changes in the folder meanwhile: the library reads it again
    fs.copyFileSync(src, path.join(dir, 'Peak 2026.12.01 - 10.10.10.09.DVR.mp4'));
    await w.waitForFunction(() => L.list.length === 5, null, { timeout: 12000 }).catch(() => {});
    check((await shown()).length === 5 && !(await shown()).includes(f[0]), 'it stays away when the library is read again', await shown());
    if (await say()) await w.click('#libtoast .toastbtn');
    await w.waitForTimeout(400);
    check((await shown())[0] === f[0] && here(0) && await say() === '', 'Undo puts it back where it was', await shown());
    await w.waitForTimeout(500);
    check(here(0), 'and the file is never touched');

    // Del over a card; the time runs out
    await w.hover(`#libgrid .clip:has(.cfile:text-is("${path.basename(f[1])}"))`); await w.waitForTimeout(100); await w.keyboard.press('Delete'); await w.waitForTimeout(300);
    check(!(await shown()).includes(f[1]) && here(1), 'Del over a card does the same');
    await w.waitForTimeout(8300);
    check(!here(1) && await say() === '', 'once the message is gone the file goes to the bin', [here(1), await say()]);
    await w.evaluate(() => { L.dirty = true; return loadLibrary(); });
    check(!(await shown()).includes(f[1]), 'it stays gone');

    // another message ends it too
    await w.evaluate(() => { trashClips([L.list[1]]); }); await w.waitForTimeout(300);
    await w.evaluate(() => libToast('Something else')); await w.waitForTimeout(500);
    check(!here(2), 'another message ends the time for Undo', here(2));

    // it can't be deleted: it comes back, and says so
    await bin('fails');
    await w.evaluate(() => { trashClips([L.list[1]]); }); await w.waitForTimeout(300);
    await w.evaluate(() => libToast('x')); await w.waitForTimeout(900);
    check((await shown()).includes(f[3]) && /Couldn't delete: .*the bin is full/.test(await say()), 'a clip that can\'t be deleted comes back with the reason', [await shown(), await say()]);

    // the setting changed to permanent while Undo is showing: still the bin
    await bin();
    await w.evaluate(() => { trashClips([L.list[1]]); }); await w.waitForTimeout(200);
    const r = await w.evaluate(async () => { await T.settingsSet({ deleteMode: 'delete' }); L.deleteMode = 'delete'; return T.libTrash([L.list[0].path], false); });
    check(r.cancelled, 'nothing is deleted without a yes', r);
    await app.evaluate(({ shell }) => { global.binned = []; const t = shell.trashItem; shell.trashItem = p => { global.binned.push(p); return t(p); }; });
    await w.evaluate(() => libToast('x')); await w.waitForTimeout(500);
    check((await app.evaluate(() => global.binned)).join() === f[3], 'a clip deleted before the setting changed still goes to the bin');
    // Delete permanently: the question stays
    await w.evaluate(() => { trashClips([L.list[0]]); }); await w.waitForSelector('.modal-ov.on .mbtn.danger');
    check(/permanently deleted/.test(await w.$eval('.modal-ov.on', e => e.textContent)) && here(0), 'with Delete permanently one clip still asks');
    await w.click('.modal-ov.on .mbtn:not(.danger)'); await w.waitForTimeout(300);
    await w.evaluate(async () => { await T.settingsSet({ deleteMode: 'recycle' }); L.deleteMode = 'recycle'; });

    // renamed in the editor and deleted from there: its file gets the new name on the way, Undo and all
    await w.evaluate(async () => { await T.settingsSet({ renameFiles: true }); L.renameFiles = true; });
    await w.evaluate(() => openQuickTrim(L.list[1])); await w.waitForTimeout(1500);
    const last = await w.evaluate(() => window.qtActivePath()), named = path.join(dir, 'Bye.mp4');
    await w.evaluate(() => setClipTitle(L.data.clips.find(c => c.path === window.qtActivePath()), 'Bye')); await w.waitForTimeout(300);
    await w.keyboard.press('Delete'); await w.waitForTimeout(1200);
    check(!fs.existsSync(last) && fs.existsSync(named) && !(await shown()).includes(named) && /^Deleted Bye\./.test(await say()), 'a clip renamed while open can be deleted', [fs.readdirSync(dir), await say()]);
    await w.click('#libtoast .toastbtn'); await w.waitForTimeout(1200);
    check(await w.evaluate(p => window.qtActivePath() === p, named), 'and Undo opens it under its new name', await w.evaluate(() => window.qtActivePath()));
    await w.evaluate(() => window.qtHide()); await w.waitForTimeout(500);

    // Backstage closed while Undo is showing: the clip goes to the bin then
    w.on('dialog', () => {}); // (Electron itself answers the page's beforeunload)
    await w.evaluate(p => { trashClips([L.data.clips.find(c => c.path === p)]); }, f[0]); await w.waitForTimeout(300);
    check(!run.errs.length, 'no errors', run.errs);
    const shut = app.waitForEvent('close', { timeout: 10000 }).then(() => true, () => false);
    await w.evaluate(() => { setTimeout(() => window.close(), 0); });
    check(await shut && !here(0), 'closing Backstage before that deletes the clip', here(0));
    run = await launch({ name: 'undo', library: [root], keepProfile: true }); ({ app, w } = run);
    check(!(await shown()).includes(f[0]), 'and it is gone the next time', await shown());
  } catch (e) { check(false, 'ran to the end: ' + e.message.split('\n')[0]); }
  await app.close();
  done();
})();
