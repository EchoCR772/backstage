// Deleting clips: the message has Undo (Ctrl+Z on Home does the same), other messages leave it alone, and the files are
// only moved to the Recycle Bin once it's gone. One clip goes without a question. On a library made in tests/out.
// (Del in Trim: keys.test.js. The question for several clips: delete.test.js.)
const path = require('path');
const fs = require('fs');
const { launch, checker, gopLibrary, OUT } = require('./helpers');
const { check, done } = checker('undo');

(async () => {
  const root = path.join(OUT, 'undolib', 'nv'), dir = path.join(root, 'Peak');
  fs.rmSync(path.dirname(root), { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const src = path.join(gopLibrary()[0], 'Deadlock', 'Deadlock 2026.10.20 - 20.10.10.01.DVR.mp4');
  // each copy its own date: Windows keeps the original's, and a name follows a clip by its size and date
  const own = (p, i) => { const t = new Date(Date.UTC(2026, 10, 1, 12, 0, i)); fs.utimesSync(p, t, t); return p; };
  const f = [0, 1, 2, 3, 4].map(i => { const p = path.join(dir, `Peak 2026.12.${20 - i} - 20.10.10.0${i}.DVR.mp4`); fs.copyFileSync(src, p); return own(p, i); });
  let run = await launch({ name: 'undo', library: [root] });
  let { app, w } = run;
  const shown = () => w.evaluate(() => L.list.map(c => c.path));
  const say = () => w.$eval('#undotoast', e => (e.classList.contains('show') ? e.textContent : '')), other = () => w.$eval('#libtoast', e => (e.classList.contains('show') ? e.textContent : ''));
  const over = () => w.evaluate(() => endUndos()); // as when its time is up
  const here = i => fs.existsSync(f[i]);
  const bin = how => app.evaluate(({ shell }, h) => { shell.trashItem = p => (h === 'fails' ? Promise.reject(new Error('the bin is full')) : new Promise((ok, no) => process.getBuiltinModule('fs').unlink(p, e => (e ? no(e) : ok())))); }, how);
  try {
    await bin();
    await w.click('.clip >> nth=0', { button: 'right' }); await w.waitForTimeout(200);
    await w.click('#ctxmenu >> text=Delete'); await w.waitForTimeout(400);
    check(!(await w.$('.modal-ov')) && !(await shown()).includes(f[0]) && here(0), 'one clip: no question, gone from the library, the file still there', [await shown(), here(0)]);
    check(/^Deleted Peak .*Undo$/.test(await say()), 'the message names it and has Undo', await say());
    // something else changes in the folder meanwhile: the library reads it again
    own(path.join(dir, 'Peak 2026.12.01 - 10.10.10.09.DVR.mp4'), 9, fs.copyFileSync(src, path.join(dir, 'Peak 2026.12.01 - 10.10.10.09.DVR.mp4')));
    await w.waitForFunction(() => L.list.length === 5, null, { timeout: 12000 }).catch(() => {});
    check((await shown()).length === 5 && !(await shown()).includes(f[0]), 'it stays away when the library is read again', await shown());
    if (await say()) await w.click('#undotoast .toastbtn');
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

    // another message shows above it and leaves the Undo alone
    await w.evaluate(() => { trashClips([L.list[1]]); }); await w.waitForTimeout(300);
    await w.evaluate(() => libToast('Something else')); await w.waitForTimeout(500);
    const [u, o] = await w.evaluate(() => ['undotoast', 'libtoast'].map(i => { const r = document.getElementById(i).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }));
    check(here(2) && /Undo$/.test(await say()) && await other() === 'Something else' && o.bottom < u.top, 'another message shows above it, and Undo stays', [await say(), await other(), u, o]);
    await w.screenshot({ path: path.join(OUT, 'undo-two-messages.png') });
    await over(); await w.waitForTimeout(500);
    check(!here(2), 'when its time is up the file goes', here(2));

    // it can't be deleted: it comes back, and says so
    await bin('fails');
    await w.evaluate(() => { trashClips([L.list[1]]); }); await w.waitForTimeout(300);
    await over(); await w.waitForTimeout(900);
    check((await shown()).includes(f[3]) && /Couldn't delete: .*the bin is full/.test(await other()), 'a clip that can\'t be deleted comes back with the reason', [await shown(), await other()]);

    // the setting changed to permanent while Undo is showing: still the bin
    await bin();
    await w.evaluate(() => { trashClips([L.list[1]]); }); await w.waitForTimeout(200);
    const r = await w.evaluate(async () => { await T.settingsSet({ deleteMode: 'delete' }); L.deleteMode = 'delete'; return T.libTrash([L.list[0].path], false); });
    check(r.cancelled, 'nothing is deleted without a yes', r);
    await app.evaluate(({ shell }) => { global.binned = []; const t = shell.trashItem; shell.trashItem = p => { global.binned.push(p); return t(p); }; });
    await over(); await w.waitForTimeout(500);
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
    await w.keyboard.press('Control+z'); await w.waitForTimeout(1200);
    check(await w.evaluate(p => window.qtActivePath() === p, named), 'and Ctrl+Z in the editor opens it under its new name', await w.evaluate(() => window.qtActivePath()));
    await w.evaluate(() => window.qtHide()); await w.waitForTimeout(500);

    // several clips, then one more: Ctrl+Z brings back the last delete, then the one before it
    const many = [3, 4, 5, 6].map(i => { const p = path.join(dir, `Peak 2026.11.${20 - i} - 20.10.10.0${i}.DVR.mp4`); fs.copyFileSync(src, p); return own(p, 10 + i); });
    await w.evaluate(() => { L.dirty = true; return loadLibrary(); });
    const all = await shown(), there = () => many.map(p => fs.existsSync(p)).join();
    await w.evaluate(ps => { L.sel = new Set(ps); showSel(); }, many.slice(0, 3)); await w.keyboard.press('Delete');
    await w.waitForSelector('.modal-ov.on .mbtn.danger'); await w.click('.modal-ov.on .mbtn.danger'); await w.waitForTimeout(400);
    check(await say() === 'Deleted 3 clips.Undo' && (await shown()).length === all.length - 3 && there() === 'true,true,true,true' && await w.$eval('#selbar', e => e.hidden), 'several clips: gone from the library with Undo, the files still there', [await say(), there()]);
    await w.evaluate(p => { trashClips([L.data.clips.find(c => c.path === p)]); }, many[3]); await w.waitForTimeout(300);
    check(/^Deleted Peak/.test(await say()) && (await shown()).length === all.length - 4 && there() === 'true,true,true,true', 'another delete leaves the first one\'s Undo alone', [await say(), there()]);
    await w.keyboard.press('Control+z'); await w.waitForTimeout(300);
    check((await shown()).includes(many[3]) && await say() === 'Deleted 3 clips.Undo', 'Ctrl+Z on Home brings back the last one, then offers the one before', await say());
    await w.keyboard.press('Control+Shift+z'); await w.waitForTimeout(200);
    check(await say() === 'Deleted 3 clips.Undo', 'Ctrl+Shift+Z does nothing here');
    // while typing in the search box, unless the delete came after the last letter
    await w.evaluate(() => { undos[0].t = 0; }); await w.click('#libsearch'); await w.keyboard.type('Pe'); await w.keyboard.press('Control+z'); await w.waitForTimeout(300);
    check(await say() === 'Deleted 3 clips.Undo', 'in the search box Ctrl+Z is about the text', await say());
    await w.evaluate(() => { $('libsearch').value = L.q = ''; renderGrid(true); undos[0].t = Date.now(); }); await w.keyboard.press('Control+z'); await w.waitForTimeout(400);
    check((await shown()).join() === all.join() && await say() === '', 'all of them back where they were', [await shown(), all]);
    await over(); await w.waitForTimeout(400);
    check(there() === 'true,true,true,true', 'and none of the files is touched', there());

    // one can't go to the bin, the others do; and one opened again meanwhile stays
    await app.evaluate(({ shell }) => { const t = global.wasTrash = shell.trashItem; shell.trashItem = p => (p.includes('2026.11.17') ? Promise.reject(new Error('the bin is full')) : t(p)); });
    const del = async ps => { await w.evaluate(ps => { trashClips(L.data.clips.filter(c => ps.includes(c.path))); }, ps); await w.waitForSelector('.modal-ov.on .mbtn.danger'); await w.click('.modal-ov.on .mbtn.danger'); await w.waitForTimeout(400); };
    await del(many.slice(0, 2)); await over(); await w.waitForTimeout(900);
    check(there() === 'true,false,true,true' && (await shown()).includes(many[0]) && !(await shown()).includes(many[1]) && /Couldn't delete: Peak 2026\.11\.17.*the bin is full/.test(await other()), 'only the one that can\'t be deleted comes back', [there(), await other()]);
    await app.evaluate(({ shell }) => { shell.trashItem = global.wasTrash; });
    await del(many.slice(2)); await w.evaluate(p => T.qtOpen(p), many[2]); await over(); await w.waitForTimeout(900);
    check(there() === 'true,false,true,false' && /it is open/.test(await other()), 'one that was opened again stays', [there(), await other()]);
    await w.evaluate(p => T.qtClose(p), many[2]);
    await w.evaluate(() => { L.dirty = true; return loadLibrary(); }); await w.evaluate(() => $('libsearch').blur()); await w.keyboard.press('Control+z'); await w.waitForTimeout(300);
    check(/Recycle Bin/.test(await other()), 'too late: Ctrl+Z says where they are', await other());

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
