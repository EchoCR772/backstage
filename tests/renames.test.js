// The one-time question after the update: files renamed to the names their clips were given before. Everything
// here runs on a library made in tests/out, never on real clips. Checks what is renamed and what is left alone
// (copies, files in use, names a file can't have), that nothing is overwritten, that trims, favorites, dates,
// games and kinds stay with each clip, a failure halfway, a crash halfway, and putting the old names back.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFileSync, spawn } = require('child_process');
const { launch, checker, gopLibrary, OUT, FIX, ROOT } = require('./helpers');
const { check, done } = checker('renames');

const WIN = process.platform === 'win32';
const FF = fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : require(path.join(ROOT, 'node_modules', 'ffmpeg-static'));
const md5 = f => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
const secs = f => Math.round(fs.statSync(f).mtimeMs / 1000);

(async () => {
  const root = path.join(OUT, 'renameslib');
  fs.rmSync(root, { recursive: true, force: true });
  const gop = path.join(gopLibrary()[0], 'Deadlock', 'Deadlock 2026.10.20 - 20.10.10.01.DVR.mp4');
  let n = 0;
  const at = f => { const t = new Date(2026, 9, 1 + n++, 12, 0, n); fs.utimesSync(f, t, t); return f; }; // its own date: names are kept by size and date
  const put = (rel, from = gop) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(from, f); return at(f); };
  const D = 'nv/Deadlock/', day = i => `Deadlock 2026.11.${String(i).padStart(2, '0')} - 20.10.10.01.DVR.mp4`;
  const key = f => `s:${fs.statSync(f).size}:${secs(f)}`;
  const names = {}, named = (f, t) => { names[key(f)] = t; return f; };

  const F = {
    plain: named(put(D + day(1)), 'Big play'),
    odd: named(put(D + day(2)), 'what?! 1v3: "clutch" <3 / \\ | *.'),
    curly: named(put(D + day(3)), "it’s Ana's ‘best’ $env:TEMP `n 😀 日本"),
    same1: named(put(D + day(4)), 'Ace'),
    same2: named(put(D + day(5)), 'ace'),
    taken: named(put(D + day(6)), 'Already here'),
    con: named(put(D + day(7)), 'con'),
    none: named(put(D + day(8)), '???'),
    long: named(put(D + day(9)), 'x'.repeat(79) + '😀 and more'),
    ext: named(put(D + day(10)), 'holiday.mp4'),
    caps: named(put(D + 'caps test.mp4'), 'Caps Test'),
    fine: named(put(D + 'Same already.mp4'), 'Same already'),
    second: named(put(D + 'Twice (2).mp4'), 'Twice'),
    open: named(put(D + day(11)), 'In a player'),
    rec: named(put(D + 'Deadlock 2026.11.12 - 20.10.10.01.mp4'), 'Long session'),
    noname: put(D + day(13)),
    // an older Discord clip: its game is only in its name, cut short; the full one comes from a clip with Discord's info
    cut: named(put('dc/Warhammer_40000_Da_5916cfe4-dc17-48d2-ba64-19c619e6e837.mp4'), 'Purge'),
  };
  const bystander = put(D + 'Already here.mp4'), bystanderSum = md5(bystander);
  const srt = path.join(root, D, day(1).replace(/mp4$/, 'srt')); fs.writeFileSync(srt, 'subtitles');
  // a copy has the same size and date as its original, so a name is on both
  const copied = named(put(D + day(14)), 'Copied'), copy = path.join(root, D, 'a copy.mp4');
  fs.copyFileSync(copied, copy); fs.utimesSync(copy, fs.statSync(copied).atime, fs.statSync(copied).mtime);
  // Discord's own info, and Encore's tags
  const meta = put('dc/Destiny_2_d62c0819-d443-4b69-9822-439a547bba0e.mp4', path.join(FIX, 'dc', 'Destiny_2_d62c0819-d443-4b69-9822-439a547bba0e.mp4'));
  const war = path.join(FIX, 'dc', 'Warhammer_40000_Da_ab859065-b3d2-4d03-9ad8-f710a5d19fb2.mp4');
  put('dc/' + path.basename(war), war);
  const enc = path.join(root, 'enc/Valorant/Valorant 2026.11.02 - 15.59.43.mp4');
  fs.mkdirSync(path.dirname(enc), { recursive: true });
  execFileSync(FF, ['-v', 'error', '-y', '-i', gop, '-map', '0', '-c', 'copy', '-metadata', 'comment=rec-format:2', '-metadata', 'encore_kind=replay', '-metadata', 'encore_game=Valorant',
    '-metadata', 'encore_id=0f8c2b9e-41d3-4a7e-9c1b-5e2d7f9a3c10', '-movflags', '+faststart+use_metadata_tags', enc]);
  at(enc);
  names['e:0f8c2b9e-41d3-4a7e-9c1b-5e2d7f9a3c10'] = 'Encore ace';

  const library = ['nv', 'enc', 'dc'].map(x => path.join(root, x)), ud = path.join(OUT, 'profile-renames');
  const read = f => JSON.parse(fs.readFileSync(path.join(ud, f), 'utf8'));
  const write = (f, x) => fs.writeFileSync(path.join(ud, f), JSON.stringify(x));
  const edit = { in: 1, out: 5, dur: 12, audio: {}, at: 123 };
  fs.rmSync(ud, { recursive: true, force: true }); fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, '.migrated'), '');
  write('names.json', names);
  write('edits.json', { [path.resolve(F.plain).toLowerCase()]: edit, [path.resolve(F.caps).toLowerCase()]: { ...edit, in: 2 }, [path.resolve(F.cut).toLowerCase()]: edit });
  write('favorites.json', { [key(F.plain)]: 5, [key(F.cut)]: 6 });

  let { app, w, errs } = await launch({ name: 'renames', library, ownExports: false, keepProfile: true });
  const facts = () => w.evaluate(() => Object.fromEntries(L.data.clips.map(c => [c.size + ':' + Math.round(c.mtime / 1000), { path: c.path, name: c.name, title: c.title, kind: c.kind, type: c.type, origin: c.origin, game: c.gameName, date: c.date, fav: c.fav, edit: c.edit && { in: c.edit.in, at: c.edit.at } }])));
  const reload = async () => { await w.evaluate(() => { L.dirty = true; return loadLibrary(); }); await w.waitForTimeout(400); };
  const k = f => `${fs.statSync(f).size}:${secs(f)}`;
  const rest = x => { const { path: _p, name: _n, ...r } = x; return JSON.stringify(r); };
  const tree = () => library.flatMap(d => fs.readdirSync(d, { recursive: true }).map(x => path.join(d, x)).filter(x => !x.includes('.clip-links') && fs.statSync(x).isFile()));
  const sums = () => tree().map(md5).sort().join();
  let holder = null;
  try {
    const before = tree().sort(), sumsBefore = sums(), K = Object.fromEntries(Object.entries({ ...F, meta, enc, copied }).map(([a, f]) => [a, k(f)]));
    // ---- a Discord clip with Discord's info gets its name through the app (its key comes from that info)
    await w.evaluate(() => T.settingsSet({ renameFiles: false }));
    await w.evaluate(p => T.renameClip(p, 'Raid'), meta);
    check(fs.existsSync(meta), 'with Keep the original file names, naming a clip leaves its file alone');
    await w.evaluate(() => T.settingsSet({ renameFiles: true }));
    await reload();
    const was = await facts();
    // the app asks by itself, perhaps before that name was given: closed without an answer, it asks again with the full list
    await w.waitForSelector('.modal .nameslist', { timeout: 15000 });
    await w.keyboard.press('Escape'); await w.waitForSelector('.modal-ov', { state: 'detached' });
    await w.evaluate(() => { namesQuestion(); });

    // ---- the question
    await w.waitForSelector('.modal .nameslist', { timeout: 15000 });
    const q = await w.$eval('.modal', e => ({ title: e.querySelector('h2').textContent, rows: [...e.querySelectorAll('.namesitem')].map(x => [...x.children].map(y => y.textContent)), focus: document.activeElement.textContent, btns: [...e.querySelectorAll('.mbtn')].map(b => b.textContent) }));
    const plan = await w.evaluate(() => T.namesPlan());
    const to = f => { const x = plan.list.find(y => path.resolve(y.from) === path.resolve(f)); return x && x.toName; };
    check(q.title === `Rename ${plan.list.length} files to match the names you gave them?` && q.btns.join() === 'Skip,Rename' && q.focus === 'Skip', 'the question, with Skip focused', q);
    check(tree().sort().join() === before.join(), 'asking changes nothing');
    check(to(F.plain) === 'Big play.mp4', 'a plain name', to(F.plain));
    check(to(F.odd) === 'what! 1v3 clutch 3.mp4', 'characters Windows does not take are left out', to(F.odd));
    check(to(F.curly) === "it’s Ana's ‘best’ $envTEMP `n 😀 日本.mp4", 'quotes, $, backticks, emoji and other scripts stay', to(F.curly));
    check([to(F.same1), to(F.same2)].sort().join() === (WIN ? 'Ace.mp4,ace (2).mp4' : [to(F.same1), to(F.same2)].sort().join()), 'two clips with one name: the second gets (2)', [to(F.same1), to(F.same2)]);
    check(to(F.taken) === 'Already here (2).mp4', 'a taken name gets (2)', to(F.taken));
    check(to(F.con) === '_con.mp4', "Windows' reserved names are avoided", to(F.con));
    check(to(F.long) === 'x'.repeat(79) + '😀.mp4', 'long names are cut at 80 characters, never through an emoji', to(F.long));
    check(to(F.ext) === 'holiday.mp4', 'a name ending in .mp4 does not get it twice', to(F.ext));
    check(to(F.caps) === 'Caps Test.mp4', 'only the capitals differ', to(F.caps));
    check(!to(F.fine) && !to(F.second) && !to(F.noname), 'files that have the name already, and clips without one, are not in it');
    check(!to(F.none) && !to(copied) && !to(copy), 'left out: a name a file cannot have, and copies that share one');
    check(plan.left.length === 3, 'and says which were left out', plan.left);
    check(to(meta) === 'Raid.mp4' && to(enc) === 'Encore ace.mp4' && to(F.cut) === 'Purge.mp4', 'Discord and Encore clips');
    check(q.rows.length === plan.list.length && q.rows.every(r => plan.list.some(x => x.name === r[0] && x.toName === r[1])), 'the question lists every old and new name');
    await w.screenshot({ path: path.join(OUT, 'renames-question.png') });

    // ---- one file is open in another program
    if (WIN) {
      holder = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${F.open.replace(/'/g, "''")}','Open','Read','Read'); 'open'; Start-Sleep 60`], { windowsHide: true });
      await new Promise(r => holder.stdout.once('data', r));
    }
    await w.click('.modal .mbtn >> text=Rename');
    await w.waitForFunction(() => document.querySelector('.modal-body') || [...document.querySelectorAll('*')].some(e => !e.children.length && /^Renamed \d+ file/.test(e.textContent)), null, { timeout: 60000 });
    await w.waitForTimeout(500);
    if (WIN) {
      const said = await w.$eval('.modal-body', e => e.textContent);
      check(fs.existsSync(F.open) && said.includes(path.basename(F.open)) && said.includes('open in another program'), 'a file in use keeps its name, and it says so', said);
      holder.kill(); holder = null;
      await w.keyboard.press('Escape'); await w.waitForTimeout(300);
    }
    const did = plan.list.filter(x => !(WIN && x.from === F.open));
    check(did.every(x => fs.existsSync(x.to) && fs.readdirSync(path.dirname(x.to)).includes(x.toName)) && did.every(x => !fs.readdirSync(path.dirname(x.from)).includes(x.name)), 'every other file has its new name', tree());
    check(sums() === sumsBefore && tree().length === before.length, 'no file lost, changed or overwritten');
    check(md5(bystander) === bystanderSum && fs.existsSync(srt), 'the file that had the name, and the subtitles beside a clip, are as they were');
    await reload();
    const now = await facts();
    const diff = Object.keys(was).filter(x => !now[x] || rest(now[x]) !== rest(was[x]));
    check(Object.keys(now).length === Object.keys(was).length && !diff.length, 'every clip has the same name, kind, recorder, game, date, favorite and trim as before', diff.map(x => [was[x], now[x]]));
    check(now[K.plain].fav && now[K.plain].edit.in === 1 && now[K.caps].edit && now[K.caps].edit.in === 2, 'trims and favorites came along (also when only capitals changed)', [now[K.plain], now[K.caps]]);
    check(now[K.cut].game === was[K.cut].game && /^Warhammer 40,?000/i.test(now[K.cut].game) && !/ Da$/.test(now[K.cut].game), "a clip that only had its game in its name keeps the game's full name", now[K.cut]);
    const log = fs.readFileSync(path.join(ud, 'renames.log'), 'utf8').split('\n').filter(Boolean).map(x => JSON.parse(x));
    check(log.filter(x => x.state === 'done').length === did.length && log.every(x => x.state !== 'done' || log.find(y => y.id === x.id).state === 'plan'), 'the undo log has every rename, written before it happened');
    check(!(await w.evaluate(() => T.namesPlan())).ask, 'it is asked once');

    // renaming a renamed Discord clip again keeps its game too
    const purge = now[K.cut].path;
    const again = await w.evaluate(p => T.renameClip(p, 'Purge again'), purge);
    await reload();
    check(again.ok && (await facts())[K.cut].game === was[K.cut].game, 'renamed a second time it still has its game', again);
    await w.evaluate(p => T.renameClip(p, 'Purge'), again.path); await reload();

    // ---- putting them back, with one old name taken meanwhile
    const block = F.ext; fs.writeFileSync(block, 'someone else');
    const back = await w.evaluate(() => T.namesBack());
    check(back.ok && back.done === did.length - 1 && back.left.length === 1 && /old name/.test(back.left[0].why), 'Put Back puts all but one back', back);
    check(fs.readFileSync(block, 'utf8') === 'someone else' && fs.existsSync(path.join(root, D, 'holiday.mp4')), 'the one whose old name was taken stays, and nothing is overwritten');
    fs.rmSync(block);
    const back2 = await w.evaluate(() => T.namesBack());
    check(back2.done === 1 && tree().sort().join() === before.join() && sums() === sumsBefore, 'then every file has its old name again', back2);
    await reload();
    const old = await facts(), diff2 = Object.keys(was).filter(x => !old[x] || rest(old[x]) !== rest(was[x]));
    check(!diff2.length && old[K.plain].edit.in === 1, 'and every clip is as it was', diff2.map(x => [was[x], old[x]]));

    // ---- a real problem halfway: it stops there. (The undo log can't be written: nothing may be renamed without it)
    const lf = path.join(ud, 'renames.log'), keepLog = fs.readFileSync(lf);
    fs.rmSync(lf); fs.mkdirSync(lf);
    const bad = await w.evaluate(async () => T.namesApply((await T.namesPlan()).list.map(x => x.from)));
    check(bad.ok && bad.done === 0 && bad.stopped && bad.stopped.rest === plan.list.length - 1 && tree().sort().join() === before.join(), 'no undo log, no renames', bad);
    fs.rmdirSync(lf); fs.writeFileSync(lf, keepLog);
    if (WIN) {
      // a folder the files can't be changed in: the rest stops at its first file
      const dir = path.dirname(enc), who = process.env.USERNAME;
      execFileSync('icacls', [dir, '/deny', `${who}:(DE,DC,WD,AD)`]); execFileSync('icacls', [enc, '/deny', `${who}:(DE)`]);
      const order = await w.evaluate(async () => (await T.namesPlan()).list.map(x => x.from));
      const part = await w.evaluate(async () => T.namesApply((await T.namesPlan()).list.map(x => x.from)));
      execFileSync('icacls', [enc, '/remove:d', who]); execFileSync('icacls', [dir, '/remove:d', who]);
      const i = order.indexOf(enc);
      check(part.ok && part.stopped && part.stopped.name === path.basename(enc) && part.done === i && part.stopped.rest === order.length - i - 1, 'a file that cannot be renamed stops it, and says where', { part, i, n: order.length });
      check(fs.existsSync(enc) && order.slice(i + 1).every(f => fs.existsSync(f)) && sums() === sumsBefore, 'the rest is left alone');
      const b3 = await w.evaluate(() => T.namesBack());
      check(b3.done === i && tree().sort().join() === before.join(), 'and what was renamed can go back', b3);
    }

    // ---- a clip renamed on its own while another program has it open
    if (WIN) {
      holder = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${F.noname.replace(/'/g, "''")}','Open','Read','Read'); 'open'; Start-Sleep 60`], { windowsHide: true });
      await new Promise(r => holder.stdout.once('data', r));
      const one = await w.evaluate(p => T.renameClip(p, 'Busy'), F.noname);
      check(one.ok && one.title === 'Busy' && /another program/.test(one.kept) && fs.existsSync(F.noname), 'one clip renamed while in use: the name is saved, the file waits', one);
      holder.kill(); holder = null;
      await w.evaluate(p => T.renameClip(p, ''), F.noname);
    }
    check(!errs.length, 'no page errors', errs);
    await app.close(); app = null;

    // ---- it crashed right after a rename, before noting it: the next start finishes it
    const big = path.join(path.dirname(F.plain), 'Big play.mp4'), st = fs.statSync(F.plain);
    fs.appendFileSync(path.join(ud, 'renames.log'), '\n' + JSON.stringify({ id: 'crash', state: 'plan', at: 1, from: F.plain, to: big, size: st.size, mtime: Math.round(st.mtimeMs) }) + '\n{"id":"cra');
    fs.renameSync(F.plain, big);
    ({ app, w, errs } = await launch({ name: 'renames', library, ownExports: false, keepProfile: true }));
    await w.waitForFunction(() => L.data, null, { timeout: 20000 });
    const after = (await facts())[K.plain];
    check(after.name === 'Big play.mp4' && after.edit && after.edit.in === 1 && after.fav && after.kind === was[K.plain].kind, 'after a crash the trim and favorite are still with the file', after);
    const b4 = await w.evaluate(() => T.namesBack());
    check(b4.done === 1 && fs.existsSync(F.plain), 'and it can still go back', b4);

    // ---- Settings > File names offers both, without the question
    await w.evaluate(() => openSettings()); await w.waitForSelector('.namesrow');
    const rows = await w.$$eval('.namesrow', e => e.map(x => x.textContent));
    check(rows.length === 1 && /files don't have their clip's name/.test(rows[0]), 'Settings has Rename... for later', rows);
    await w.click('.namesrow .btn'); await w.waitForSelector('.nameslist');
    await w.click('.modal .mbtn >> text=Cancel'); await w.waitForTimeout(300);
    check(tree().sort().join() === before.join(), 'Cancel changes nothing');
    check(!errs.length, 'no page errors after the restart', errs);
  } catch (err) { check(false, 'test crashed: ' + err.stack); } finally { if (holder) holder.kill(); if (app) await app.close(); done(); }
})();
