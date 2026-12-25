// Saved trims follow a clip that's moved or renamed outside Backstage (File Explorer), and never end up on another
// clip: copies, two files that could be it, another clip taking the old name, a clip moved while it's open.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { launch, checker, gopLibrary, OUT, FIX, FF } = require('./helpers');
const { check, done } = checker('moved');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const root = path.join(OUT, 'movedlib'), a = path.join(root, 'a'), b = path.join(root, 'b'), away = path.join(root, 'away');
const ud = path.join(OUT, 'profile-moved'), file = path.join(ud, 'edits.json');
const json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return {}; } };
const gop = path.join(gopLibrary()[0], 'Deadlock', 'Deadlock 2026.10.20 - 20.10.10.01.DVR.mp4');
const discord = path.join(FIX, 'dc', 'Destiny_2_d62c0819-d443-4b69-9822-439a547bba0e.mp4');
fs.rmSync(root, { recursive: true, force: true });
for (const d of [a, b, away]) fs.mkdirSync(d, { recursive: true });
let n = 0;
const put = (rel, from = gop) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(from, f); const t = new Date(2026, 10, 1, 12, n++, 0); fs.utimesSync(f, t, t); return f; };
// (on Windows a file ffmpeg is still reading in the background, a picture or the sound's waveform, can't be moved for a
// moment, as File Explorer would say: tried again for a few seconds)
const move = (f, rel) => {
  const to = path.join(root, rel); fs.mkdirSync(path.dirname(to), { recursive: true });
  for (let n = 0; ; n++) {
    try { fs.renameSync(f, to); return to; } catch (e) { if (!['EBUSY', 'EPERM'].includes(e.code) || n >= 50) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); }
  }
};
const copy = (f, rel) => { const to = path.join(root, rel), st = fs.statSync(f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(f, to); fs.utimesSync(to, st.atime, st.mtime); return to; };
const day = i => `Peak 2026.11.${String(i).padStart(2, '0')} - 20.10.10.01.DVR.mp4`;

(async () => {
  const F = Object.fromEntries(['plain', 'closed', 'renamed', 'old', 'twin', 'kept', 'two', 'swap', 'slow', 'open', 'drive', 'first'].map((k, i) => [k, put('a/Peak/' + day(i + 1))]));
  F.dc = put('a/Mixed/' + path.basename(discord), discord);
  F.dcTrap = put('a/Mixed/ace.mp4', path.join(FIX, 'dc', 'Warhammer_40000_Da_ab859065-b3d2-4d03-9ad8-f710a5d19fb2.mp4')); // (the one with Discord's info: the other Warhammer has none, and folders list in another order on each system)
  // an Encore clip (encore_id) and another version of it with another size
  const enc = (rel, ...more) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); execFileSync(FF, ['-v', 'error', '-y', '-i', gop, ...more, '-map', '0', '-c', 'copy', '-metadata', 'encore_id=0f8c2b9e-41d3-4a7e-9c1b-5e2d7f9a3c10', '-movflags', '+faststart+use_metadata_tags', f]); return f; };
  F.enc = enc('a/Valorant/Valorant 2026.11.02 - 15.59.43.mp4');
  const kept1 = copy(F.kept, 'b/Backup/kept copy.mp4');
  fs.rmSync(ud, { recursive: true, force: true }); fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, '.migrated'), ''); fs.writeFileSync(path.join(ud, 'settings.json'), '{"renameFiles":false}');
  const key = f => path.resolve(f).toLowerCase();
  const edit = i => ({ in: i, out: 11, dur: 12, audio: {}, at: Date.now() });
  // one saved by an earlier version: it doesn't say which clip it was for
  fs.writeFileSync(file, JSON.stringify({ [key(F.old)]: edit(3) }));

  let run = await launch({ name: 'moved', library: [a, b], ownExports: false, keepProfile: true });
  try {
    let w = run.w;
    const setup = () => w.evaluate(() => { window.look = async () => { L.dirty = true; L.sig = null; await loadLibrary(); while (L.scanning) await new Promise(r => setTimeout(r, 20)); return L.data.clips.map(c => ({ path: c.path, in: c.edit ? c.edit.in : null })); }; });
    await setup();
    const trims = async () => new Map((await w.evaluate(() => look())).map(c => [c.path, c.in]));
    const trim = (f, i) => w.evaluate(([f, e]) => T.qtEdit(f, e), [f, edit(i)]);
    let t = await trims();
    for (const [k, f] of Object.entries(F)) if (k !== 'old') await trim(f, 2);
    t = await trims();
    check(t.get(F.old) === 3 && Object.entries(F).every(([k, f]) => k === 'old' || t.get(f) === 2) && t.get(kept1) === null, 'before: every clip has its trim, the copy has none', [...t]);

    // ---- moved to another folder, renamed, and a trim from before
    let m = move(F.plain, 'b/Best of/' + path.basename(F.plain)), r = move(F.renamed, 'a/Peak/what a round.mp4'), o = move(F.old, 'b/' + path.basename(F.old));
    let d = move(F.dc, 'b/Destiny/raid.mp4'), e = move(F.enc, 'b/Valorant/ace.mp4');
    t = await trims();
    check(t.get(m) === 2, 'a clip moved to another folder keeps its trim', t.get(m));
    check(t.get(r) === 2, 'a clip renamed in File Explorer keeps its trim', t.get(r));
    check(t.get(o) === 3, 'also when the trim was saved by an earlier version', t.get(o));
    check(t.get(d) === 2 && t.get(e) === 2, 'Discord and Encore clips too', [t.get(d), t.get(e)]);
    await sleep(500);
    check(json(file)[key(m)] && !json(file)[key(F.plain)], 'and it is saved for the new place', Object.keys(json(file)));
    m = move(m, 'a/Peak/' + path.basename(F.plain)); t = await trims();
    check(t.get(m) === 2, 'moved back, it still has it', t.get(m));

    // ---- copies
    // (the copy has been there since long before)
    await sleep(500);
    const c1 = move(F.twin, 'b/Peak/' + path.basename(F.twin)), c2 = copy(c1, 'b/Peak/a new copy.mp4');
    t = await trims();
    check(t.get(c1) === null && t.get(c2) === null && json(file)[key(F.twin)], 'two files that could be it: neither gets it, and the trim is not lost', [t.get(c1), t.get(c2)]);
    fs.rmSync(c2); t = await trims();
    check(t.get(c1) === 2, 'with one left, that one has it', t.get(c1));
    // from one drive to another: the copy is there before the original goes
    const s = copy(F.slow, 'b/Peak/slow.mp4'); t = await trims();
    check(t.get(F.slow) === 2 && t.get(s) === null, 'a copy next to its original has no trim', [t.get(F.slow), t.get(s)]);
    fs.rmSync(F.slow); t = await trims();
    check(t.get(s) === 2, 'a move to another drive (copied, then deleted) keeps the trim', t.get(s));

    // ---- another clip with the old name
    const sw = move(F.swap, 'b/Peak/swapped.mp4'); const other = copy(put('away/other.mp4'), 'a/Peak/' + path.basename(F.swap));
    t = await trims();
    check(t.get(sw) === 2 && t.get(other) === null, 'another file with the old name does not take the trim: the moved one has it', [t.get(sw), t.get(other)]);
    const gone = move(F.dcTrap, 'away/ace.mp4'); const ace = put('a/Mixed/ace.mp4', discord);
    t = await trims();
    check(t.get(ace) === null, 'another Discord clip with the old name does not take the trim of one that is gone', t.get(ace));
    const back = move(gone, 'b/Mixed/ace again.mp4'); t = await trims();
    check(t.get(back) === 2, 'and when that one comes back it has its trim', t.get(back));
    const enc2 = enc('b/Valorant/longer.mp4', '-i', path.join(FIX, 'nv', 'Desktop', 'Desktop 2026.10.27 - 15.36.33.06.DVR.mp4'), '-map', '1:a?');
    fs.rmSync(e); t = await trims();
    check(t.has(enc2) && t.get(enc2) === null, 'the same clip in another version (another size) does not get it', t.get(enc2));

    // ---- moved while it's open in the editor, then closed
    await w.evaluate(p => { window.openQuickTrim(L.data.clips.find(c => c.path === p)); }, F.open);
    await w.waitForFunction(p => window.qtActivePath() === p && document.getElementById('qtstage').dataset.renderer, F.open);
    await sleep(700);
    const op = move(F.open, 'b/Peak/opened.mp4'); await trims();
    await trim(F.open, 5); // (the editor saves under the path it knows)
    t = await trims();
    check(t.get(op) === null, 'moved while it is open: the editor keeps it until it is closed', t.get(op));
    await w.click('.game.home'); await w.waitForFunction(() => !window.qtActivePath());
    await w.waitForFunction(p => (L.data.clips.find(c => c.path === p) || {}).edit, op, { timeout: 8000 }).catch(() => {});
    t = await trims();
    check(t.get(op) === 5, 'closed, its trim (with what changed meanwhile) goes with the file', t.get(op));
    // the very first trim made after the move
    await w.evaluate(p => T.qtEdit(p, null), F.first); await trims();
    await w.evaluate(p => T.qtOpen(p), F.first);
    const fi = move(F.first, 'b/Peak/first.mp4');
    await trim(F.first, 6); await w.evaluate(p => T.qtClose(p), F.first); t = await trims();
    check(t.get(fi) === 6, 'a first trim made after the file was moved', t.get(fi));

    // ---- its drive isn't connected
    await run.app.evaluate((_e, root) => { const fs = process.mainModule.require('fs'), was = global.wasThere = fs.existsSync; fs.existsSync = p => (String(p).toLowerCase() === root ? false : was(p)); }, path.parse(F.drive).root.toLowerCase());
    const dr = move(F.drive, 'b/Peak/drive.mp4'); t = await trims();
    check(t.get(dr) === null && json(file)[key(F.drive)], "a clip whose drive isn't connected isn't gone: its trim stays with it", t.get(dr));
    await run.app.evaluate(() => { process.mainModule.require('fs').existsSync = global.wasThere; });
    t = await trims();
    check(t.get(dr) === 2, 'with the drive there and the file moved, it follows', t.get(dr));

    // ---- moved while Backstage is closed; and a copy that has been there for long is not the clip that was moved
    const errs = run.errs.filter(e => !/ERR_FILE_NOT_FOUND/.test(e)); // (a picture asked for just as its file moved)
    check(!errs.length, 'no page errors', errs);
    await sleep(500); await run.app.close(); run = null;
    const saved = json(file), k = saved[key(F.kept)];
    check(k && k.twins && k.twins[key(kept1)], 'it knows about the copy', k);
    if (k && k.twins) { k.twins[key(kept1)] -= 2 * 3600 * 1000; fs.writeFileSync(file, JSON.stringify(saved)); }
    const cl = move(F.closed, 'b/New folder/clip.mp4');
    const two = move(F.two, 'b/New folder/two.mp4');
    fs.rmSync(F.kept);
    run = await launch({ name: 'moved', library: [a, b], ownExports: false, keepProfile: true }); w = run.w; await setup();
    t = await trims();
    check(t.get(cl) === 2 && t.get(two) === 2, 'moved while Backstage was closed', [t.get(cl), t.get(two)]);
    check(t.get(kept1) === null, 'deleting a trimmed clip leaves its old untrimmed copy as it was', t.get(kept1));
    check(!run.errs.length, 'no page errors after the restart', run.errs);
  } catch (err) { check(false, 'test crashed: ' + err.stack); } finally { if (run) await run.app.close(); done(); }
})();
