// Change Game...: a clip or a selection goes under another game (or a new name) without its file moving, Undo and
// Automatic take it back, it's still so after a restart, a new name and a new file name, a trimmed copy carries it,
// and Edit's game picker is as it was.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { launch, checker, OUT, FF, FIX } = require('./helpers');
const tags = f => String(execFileSync(FF, ['-v', 'error', '-i', f, '-f', 'ffmetadata', '-']));

(async () => {
  const { check, done } = checker('changegame');
  // its own library (files are renamed and exports land next to the clips)
  const lib = path.join(OUT, 'gamelib'), nv = path.join(lib, 'nv'), dc = path.join(lib, 'dc');
  fs.rmSync(lib, { recursive: true, force: true });
  fs.cpSync(path.join(FIX, 'nv'), nv, { recursive: true }); fs.cpSync(path.join(FIX, 'dc'), dc, { recursive: true });
  const ud = path.join(OUT, 'profile-changegame');
  let { app, w, errs } = await launch({ name: 'changegame', library: [nv, dc], ownExports: false });
  const wait = ms => w.waitForTimeout(ms);
  const files = () => fs.readdirSync(lib, { recursive: true }).filter(f => /\.mp4$/.test(f)).sort().join();
  const clips = () => w.evaluate(() => L.data.clips.map(c => ({ path: c.path, name: c.name, game: c.gameName, key: c.game, picked: !!c.picked, date: c.date })));
  const of = async p => (await clips()).find(c => c.path === p);
  const games = () => w.$$eval('#games .game .gname', e => e.map(x => x.textContent).sort());
  const card = p => w.evaluateHandle(q => [...document.querySelectorAll('#libgrid .clip')].find(e => e._clip.path === q), p);
  const menu = async p => { await (await card(p)).asElement().scrollIntoViewIfNeeded(); await wait(400); await (await card(p)).asElement().click({ button: 'right', position: { x: 60, y: 60 } }); await wait(200); await w.click('#ctxmenu >> text=Change Game...'); await w.waitForSelector('#gpicker'); await wait(150); };
  const rows = () => w.$$eval('#gpicker .gp-row .gname', e => e.map(x => x.textContent));
  try {
    const before = files(), all = await clips();
    const a = all.find(c => c.game === 'Destiny 2' && c.path.startsWith(dc)), b = all.find(c => c.game === 'Peak');
    check(a && b, 'the clips are there', all.map(c => c.game));

    // one clip to a game from the list
    await menu(a.path);
    let r = await rows();
    check(!r.includes('All clips') && !r.includes('Automatic') && r.includes('Peak') && r.includes('Destiny 2'), 'the picker lists the games', r);
    check(await w.$eval('#gpicker .gp-row.on .gname', e => e.textContent) === 'Destiny 2', 'the one it is in now is marked');
    check(await w.evaluate(() => { const b = document.getElementById('gpicker').getBoundingClientRect(); return b.top >= 40 && b.bottom <= innerHeight && b.right <= innerWidth; }), 'it fits in the window, clear of the title bar');
    await w.fill('#gpicker input', 'peak'); await wait(100);
    check((await rows()).join() === 'Peak', 'typing a game that is there offers only that', await rows());
    await w.keyboard.press('Enter'); await wait(900);
    let c = await of(a.path);
    check(c.game === 'Peak' && c.key === b.key && c.picked, 'it is under the other game', c);
    check(c.date === a.date && files() === before, 'nothing else about it changed, no file moved');
    check(/moved to Peak/.test(await w.$eval('#undotoast', e => e.textContent)), 'and it says so', await w.$eval('#undotoast', e => e.textContent));
    await w.click('#undotoast .toastbtn'); await wait(900);
    c = await of(a.path);
    check(c.game === 'Destiny 2' && !c.picked, 'Undo takes it back', c);

    // several, to a game that isn't there yet
    await w.evaluate(p => { L.sel.clear(); for (const x of p) L.sel.add(x); showSel(); }, [a.path, b.path]);
    await menu(a.path);
    check(!(await w.$('#gpicker .gp-row.on')), 'clips from two games: none is marked');
    await w.fill('#gpicker input', '  Some   Indie Game '); await wait(100);
    check((await rows()).join() === 'Use "Some Indie Game"', 'a new name can be used', await rows());
    await w.keyboard.press('Enter'); await wait(900);
    check((await of(a.path)).game === 'Some Indie Game' && (await of(b.path)).game === 'Some Indie Game' && (await games()).includes('Some Indie Game'), 'both are under it, and it is in the sidebar', await games());

    // the file is renamed with the clip, then the app starts again
    await w.evaluate(async p => { L.sel.clear(); await T.settingsSet({ renameFiles: true }); await setClipTitle(L.data.clips.find(c => c.path === p), 'My best one'); }, a.path);
    await wait(800);
    let moved = (await clips()).find(x => /My best one/.test(x.name));
    check(moved && moved.game === 'Some Indie Game', 'still so after a rename', moved);
    await app.close();
    ({ app, w } = await launch({ name: 'changegame', library: [nv, dc], ownExports: false, keepProfile: true }));
    moved = await of(moved.path);
    check(moved && moved.game === 'Some Indie Game' && moved.picked, 'and after a restart', moved);

    // what's made from it carries the game; the original's own facts are kept
    const out = await w.evaluate(p => T.qtOpen(p).then(() => T.qtExport({ path: p, start: 0, end: 1, as: 'video', dest: 'temp', audio: {}, fx: null, speed: 1 })), moved.path);
    check(out.ok && /backstage_game=Some Indie Game/.test(tags(out.out)), 'a copy says which game it is', out);
    const kept = JSON.parse(fs.readFileSync(path.join(ud, 'kept.json'), 'utf8'));
    check(!JSON.stringify(kept).includes('Some Indie Game'), "the rename kept the game it came with, not the picked one", kept);

    // back to its own
    await w.evaluate(p => T.qtClose(p), moved.path);
    await menu(moved.path);
    check((await rows())[0] === 'Automatic', 'Automatic is offered first', await rows());
    await w.click('#gpicker .gp-row >> nth=0'); await wait(900);
    c = await of(moved.path);
    check(c.game === 'Destiny 2' && !c.picked, 'Automatic goes back to the game it came with', c);
    await menu(moved.path); await w.keyboard.press('Escape'); await wait(150);
    check(!(await w.$('#gpicker')), 'Esc closes it');

    // the open clip in the editor: its line under the title follows
    await (await card(moved.path)).asElement().click({ position: { x: 60, y: 60 } }); await w.waitForSelector('#qt.on'); await wait(1200);
    await w.click('#qtcliplist .clip.on', { button: 'right' }); await wait(200); await w.click('#ctxmenu >> text=Change Game...'); await wait(200);
    await w.fill('#gpicker input', 'deadl'); await w.keyboard.press('Enter'); await wait(900);
    check(/^Deadlock/.test(await w.$eval('#qtsub', e => e.textContent)), 'the open clip shows its new game', await w.$eval('#qtsub', e => e.textContent));

    // Replace original: the shorter clip stays under the picked game, and still knows its own
    const rep = await w.evaluate(p => T.qtReplace({ path: p, start: 0, end: 1.2 }), moved.path);
    check(rep.ok && !/backstage_game=Deadlock/.test(tags(rep.path)), 'a replaced original keeps the game it came with inside', rep);
    await w.evaluate(async () => { L.dirty = true; await loadLibrary(); }); await wait(500);
    c = await of(rep.path);
    check(c && c.game === 'Deadlock' && c.picked, 'and stays under the picked one', c);
    check(!errs.length, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e.stack || e).slice(0, 600)); }
  await app.close();
  done();
})();
