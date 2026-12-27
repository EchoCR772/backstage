// Free Up Space (☰ > File), only ever on clips made here in tests/out: which clips each list shows, keeping only the
// trimmed part (picture, sound tracks, dates, name and star), the originals set aside, Put Back, Delete Originals,
// what happens when something goes wrong or Backstage is stopped in the middle, and that nothing is lost.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { launch, checker, probe, OUT, FF } = require('./helpers');
const { check, done } = checker('space');
const md5 = f => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
const DAY = 864e5;

(async () => {
  const root = path.join(OUT, 'spacelib'), lib = path.join(root, 'nv'), dir = path.join(lib, 'Peak');
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const make = (f, secs, v = ['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p']) => execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=640x360:r=30:d=${secs}`,
    '-f', 'lavfi', '-i', `sine=f=440:d=${secs}`, '-f', 'lavfi', '-i', `sine=f=880:d=${secs}`, '-map', '0', '-map', '1', '-map', '2', ...v, '-c:a', 'aac', '-metadata:s:a:0', 'handler_name=SoundHandle', '-metadata:s:a:1', 'handler_name=SoundHandle', f]);
  const src = path.join(root, 'src.mp4'), hevc = path.join(root, 'hevc.mp4'), long = path.join(root, 'long.mp4');
  make(src, 20); make(hevc, 6, ['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=none', '-pix_fmt', 'yuv420p']);
  execFileSync(FF, ['-v', 'error', '-y', '-stream_loop', '9', '-i', src, '-map', '0', '-c', 'copy', long]); // 200 s
  const put = (from, name, daysAgo) => { const f = path.join(dir, name); fs.copyFileSync(from, f); const t = new Date(Date.now() - daysAgo * DAY); fs.utimesSync(f, t, t); return f; };
  const now = new Date(), nv = n => { const d = new Date(now - n * DAY), p = x => String(x).padStart(2, '0'); return `Peak ${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} - 20.10.10.${p(n % 100)}.DVR.mp4`; };
  const F = { a: put(src, nv(1), 1), b: put(src, nv(2), 2), c: put(src, nv(3), 3), fx: put(src, nv(4), 4), star: put(src, nv(5), 5), hevc: put(hevc, nv(6), 6), plain: put(src, nv(7), 7), long: put(long, nv(8), 8), old: put(src, nv(300), 300), named: put(src, nv(301), 301) };
  const whole = md5(src), home = path.join(lib, '.backstage-originals');
  const held = () => { try { return fs.readdirSync(home).map(d => ({ dir: path.join(home, d), files: fs.readdirSync(path.join(home, d)) })); } catch (e) { return []; } };
  const parts = () => fs.readdirSync(dir).filter(f => f.startsWith('.'));
  let run = await launch({ name: 'space', library: [lib], ownExports: false }), { app, w } = run;
  const errs = [];
  const ready = async () => {
    errs.push(run.errs);
    await app.evaluate(({ shell }) => { global.binned = []; shell.trashItem = p => { global.binned.push(p); return process.getBuiltinModule('fs').promises.unlink(p); }; });
  };
  const trim = (f, e) => w.evaluate(async ([p, e]) => { const c = L.data.clips.find(x => x.path === p); await T.qtEdit(p, e); c.edit = e; }, [f, e]);
  const names = () => w.$$eval('.sp-row .sp-text b', b => b.map(x => x.textContent));
  const say = () => w.$eval('.sp-say b', e => e.textContent);
  const open = async (at = 'trimmed') => { await w.evaluate(t => { freeSpaceBox(t); }, at); await w.waitForSelector('.modal.space .sp-foot button'); await w.waitForTimeout(250); };
  const tab = async t => { await w.click(`.sp-tabs .chip:has-text("${t}")`); await w.waitForTimeout(150); };
  const pick = f => w.click(`.sp-row:has(b:text-is("${path.basename(f, '.mp4')}"))`);
  const go = async re => { await w.click('.sp-foot .mbtn'); await w.waitForFunction(s => { const b = document.querySelector('.sp-say b'); return b && new RegExp(s).test(b.textContent); }, re, { timeout: 60000 }).catch(() => {}); await w.waitForTimeout(200); };
  const shut = async () => { await w.keyboard.press('Escape'); await w.waitForTimeout(350); };
  const clip = f => w.evaluate(p => { const c = L.data.clips.find(x => x.path === p); return c && { size: c.size, title: c.title, fav: c.fav, date: c.date, dur: c.duration, edit: c.edit }; }, f);
  const base = f => path.basename(f, '.mp4');
  try {
    await ready();
    const T1 = { in: 5, out: 9, dur: 20, audio: {} };
    for (const k of ['a', 'b', 'c', 'star']) await trim(F[k], T1);
    await trim(F.hevc, { in: 1, out: 3, dur: 6, audio: {} });
    await trim(F.fx, { ...T1, fx: { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, layers: [], sounds: [] } });
    await w.evaluate(async ([s, n, a]) => { const f = p => L.data.clips.find(c => c.path === p); await setFav([f(s)], true); await setClipTitle(f(n), 'Kept'); await setClipTitle(f(a), 'Ace'); }, [F.star, F.named, F.a]);
    await w.waitForTimeout(400);

    // from the menu
    await w.click('#appmenu'); await w.hover('#ctxmenu >> text=File'); await w.waitForTimeout(250);
    await w.click('#ctxsub >> text=Free Up Space...'); await w.waitForSelector('.sp-row'); await w.waitForTimeout(300);
    check(JSON.stringify(await names()) === JSON.stringify(['Ace', base(F.b), base(F.c)]), 'trimmed clips: not the starred one, the one with effects or the HEVC one', await names());
    check(await w.$$eval('.sp-row.on', e => e.length) === 0 && await w.$eval('.sp-foot .mbtn', b => b.disabled), 'nothing is picked at first');
    await w.screenshot({ path: path.join(OUT, 'space-trimmed.png') });
    await tab('Longest recordings');
    check(JSON.stringify(await names()) === JSON.stringify([base(F.long)]), 'longest recordings', await names());
    await tab('Old and untouched');
    check(JSON.stringify(await names()) === JSON.stringify([base(F.old)]), 'old and untouched: not the one that has a name', await names());

    // Ctrl+Z works in here too
    await pick(F.old); await w.click('.sp-foot .mbtn'); await w.waitForTimeout(300);
    const none = (await names()).length; await w.keyboard.press('Control+z'); await w.waitForTimeout(300);
    check(none === 0 && (await names()).length === 1 && fs.existsSync(F.old), 'a clip deleted here comes back with Ctrl+Z', [none, await names()]);

    // Esc in the question on top closes only the question
    await pick(F.old); await w.evaluate(() => { L.deleteMode = 'delete'; });
    await w.click('.sp-foot .mbtn'); await w.waitForSelector('.modal .mbtn.danger >> nth=1'); await w.waitForTimeout(250);
    await w.keyboard.press('Escape'); await w.waitForTimeout(400);
    check((await names()).length === 1 && await w.$$eval('.modal-ov', e => e.length) === 1 && fs.existsSync(F.old), 'Esc in the question goes back to the list', await names());
    await w.evaluate(() => { L.deleteMode = 'recycle'; });

    // keep the trimmed part of two
    await tab('Trimmed clips');
    const before = await clip(F.a);
    await pick(F.a.replace(base(F.a), 'Ace')); await pick(F.b);
    check(/^2 selected, about /.test(await say()), 'the total follows what is picked', await say());
    const est = await w.evaluate(p => { const c = L.data.clips.find(x => x.path === p); return c.size * 4 / 20; }, F.a);
    await go('shortened');
    check(await say() === '2 clips shortened.', 'two clips shortened', await say());
    await w.waitForFunction(p => (L.data.clips.find(x => x.path === p) || {}).duration, F.a, { timeout: 10000 }).catch(() => {}); // (known once its new picture is made)
    const after = await clip(F.a), p = probe(F.a);
    check(Math.abs(p.format.duration - 4) < 0.1 && p.streams.filter(s => s.codec_type === 'audio').length === 2 && p.streams[0].width === 640, 'only the trimmed part is left, with every sound track', p.format.duration);
    check(Math.abs(fs.statSync(F.a).size - est) < est * 0.25, 'about the size it said', [fs.statSync(F.a).size, est]);
    check(after.title === 'Ace' && !after.edit && after.date === before.date && Math.abs(after.dur - 4) < 0.1, 'its name and date stay, the trim is done', after);
    check(held().length === 2 && held().every(d => d.files.includes('backstage.json') && d.files.filter(f => f.endsWith('.mp4')).length === 1 && md5(path.join(d.dir, d.files.find(f => f.endsWith('.mp4')))) === whole), 'both originals are set aside, whole', held());
    check(!(await w.evaluate(() => L.data.clips.some(c => c.path.includes('originals')))) && await w.evaluate(() => L.data.clips.length) === 10, 'and they are not in the library');
    check((await names()).length === 2 && /^Delete Originals \(/.test(await w.$eval('.sp-foot .mbtn', b => b.textContent)), 'Kept originals lists them', await names());
    await w.screenshot({ path: path.join(OUT, 'space-kept.png') });
    check(md5(F.c) === whole && md5(F.star) === whole && md5(F.fx) === whole && md5(F.plain) === whole, 'no other clip was touched');

    // put one back
    await w.click('.sp-row:has(b:text-is("Ace")) .btn'); await w.waitForFunction(() => /whole again/.test(document.querySelector('.sp-say b').textContent), null, { timeout: 20000 }).catch(() => {}); await w.waitForTimeout(300);
    const back = await clip(F.a);
    check(md5(F.a) === whole && back.title === 'Ace' && back.edit && back.edit.in === 5 && back.edit.out === 9 && back.date === before.date, 'Put Back: the whole clip again with its trim, name and date', back);
    check((await app.evaluate(() => global.binned)).join() === F.a && held().length === 1, 'the short one went to the Recycle Bin', await app.evaluate(() => global.binned));

    // Settings says how much there is to free and shows the original that's kept
    await shut();
    const sec = '.setsec:has(h3:text-is("Free up space"))';
    await w.evaluate(() => openSettings()); await w.waitForFunction(s => /to free/.test(document.querySelector('#setbody').textContent) && /kept/.test(document.querySelector('#setbody').textContent), null, { timeout: 8000 }).catch(() => {});
    const said = await w.$eval(sec, e => e.innerText), sum = await w.evaluate(async () => { const no = await spaceNo(), m = new Map(); for (const k of Object.values(SPACE)) for (const c of k.get(no)) m.set(c.path, Math.max(m.get(c.path) || 0, k.frees(c))); return [fmtSize([...m.values()].reduce((a, b) => a + b, 0)), m.size]; });
    check(said.includes(`Up to ${sum[0]} to free`) && sum[1] === 4 && /Trimmed clips: .* Longest recordings: .* Old and untouched: /.test(said) && /1 original kept, /.test(said), 'Settings says how much there is to free, and what is kept', [said, sum]);
    await w.screenshot({ path: path.join(OUT, 'space-settings.png') });
    await w.click(sec + ' >> text=Free Up Space...'); await w.waitForSelector('.sp-row'); await w.waitForTimeout(300);
    check(await w.$eval('#setov', e => e.hidden || !e.classList.contains('on')) && (await names()).length === 2, 'its button opens Free Up Space', await names());
    await shut();

    // the short clip is renamed: its original still finds it
    await w.evaluate(async p => { await T.settingsSet({ renameFiles: true }); L.renameFiles = true; await setClipTitle(L.data.clips.find(c => c.path === p), 'Second'); }, F.b);
    await w.waitForTimeout(600);
    const second = path.join(dir, 'Second.mp4');
    check(fs.existsSync(second), 'renamed');
    await open('kept');
    await w.click('.sp-row .btn'); await w.waitForFunction(() => /whole again/.test(document.querySelector('.sp-say b').textContent), null, { timeout: 20000 }).catch(() => {}); await w.waitForTimeout(300);
    check(!fs.existsSync(second) && fs.existsSync(F.b) && md5(F.b) === whole && (await clip(F.b)).title === 'Second' && !held().length && !fs.existsSync(home), 'a short clip renamed since is replaced by its original, which gets the name', [fs.readdirSync(dir), await clip(F.b)]);
    await w.evaluate(async () => { await T.settingsSet({ renameFiles: false }); L.renameFiles = false; });
    await w.evaluate(async p => setClipTitle(L.data.clips.find(c => c.path === p), ''), F.b); await w.waitForTimeout(300);

    // one that can't be done is left as it was, the other goes on; a full drive is said before anything starts
    await shut();
    const bytes = fs.readFileSync(F.b); fs.writeFileSync(F.b, bytes.subarray(0, bytes.length)); fs.utimesSync(F.b, new Date(Date.now() - 2 * DAY), new Date(Date.now() - 2 * DAY));
    await trim(F.b, T1);
    await app.evaluate(() => { const f = process.getBuiltinModule('fs'); global.realStat = f.statfsSync; f.statfsSync = () => ({ bavail: 10, bsize: 1048576 }); });
    await open(); await pick(F.b); await go('need about');
    check(/^The trimmed parts need about .* first, and .* has 10 MB free\. Pick fewer clips\.$/.test(await say()) && md5(F.b) === whole && !held().length, 'not enough room: nothing starts', await say());
    await app.evaluate(() => { process.getBuiltinModule('fs').statfsSync = global.realStat; });
    // the file can't be moved: Windows keeps it from being renamed while it's in use
    await app.evaluate((_e, name) => { const f = process.getBuiltinModule('fs'); global.realRename = f.renameSync; f.renameSync = (a, b) => { if (a.endsWith('.replacing.mp4') && b.endsWith(name)) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' }); return global.realRename(a, b); }; }, path.basename(F.b));
    await w.evaluate(() => { document.querySelectorAll('.sp-row.on').forEach(r => r.click()); }); await pick(F.b); await pick(F.c); await go('shortened');
    check(/^1 clip shortened\. Left as it was: Peak .*: Couldn't replace the original: EXDEV\.$/.test(await say()), 'the one that failed is named', await say());
    check(md5(F.b) === whole && (await clip(F.b)).edit.in === 5 && Math.abs(probe(F.c).format.duration - 4) < 0.1 && held().length === 1 && !parts().length, 'it is as it was, with its trim; the other one is done', [held(), parts()]);
    await app.evaluate(() => { process.getBuiltinModule('fs').renameSync = global.realRename; });

    // Cancel
    await tab('Trimmed clips');
    await app.evaluate(() => { const cp = process.getBuiltinModule('child_process'); global.realSpawn = cp.spawn; });
    await pick(F.a.replace(base(F.a), 'Ace')); await pick(F.b);
    await w.click('.sp-foot .mbtn'); await w.waitForFunction(() => /1 of 2/.test(document.querySelector('.sp-say b').textContent), null, { timeout: 10000, polling: 10 }).catch(() => {});
    await w.keyboard.press('Escape'); // busy: it stays open
    await w.click('.sp-foot .mbtn'); await w.waitForFunction(() => /Cancelled|shortened/.test(document.querySelector('.sp-say b').textContent), null, { timeout: 20000 }).catch(() => {});
    await w.waitForTimeout(300);
    const n = held().length - 1;
    check(!!(await w.$('.modal.space')) && n < 2 && [F.a, F.b].filter(f => md5(f) === whole).length === 2 - n && !parts().length, 'Cancel stops there; every clip is whole or done', [await say(), n, parts()]);

    // delete the originals
    if (!(await w.$('.sp-foot .mbtn.danger'))) await tab('Kept originals');
    await w.click('.sp-foot .mbtn'); await w.waitForSelector('.modal-ov >> nth=1'); await w.waitForTimeout(250);
    check(/can.t be undone|gone for good/.test(await w.$eval('.modal-ov >> nth=1', e => e.textContent)), 'Delete Originals asks first');
    await w.click('.modal-ov >> nth=1 >> .mbtn:not(.danger)'); await w.waitForTimeout(300);
    check(held().length === n + 1, 'Cancel keeps them');
    fs.writeFileSync(path.join(held()[0].dir, 'mine.txt'), 'x'); // something that isn't ours
    await w.click('.sp-foot .mbtn'); await w.waitForSelector('.modal-ov >> nth=1'); await w.waitForTimeout(250);
    await w.click('.modal-ov >> nth=1 >> .mbtn.danger'); await w.waitForTimeout(700);
    check(/^Freed /.test(await say()) && held().length === 1 && held()[0].files.join() === 'mine.txt' && Math.abs(probe(F.c).format.duration - 4) < 0.1, 'the originals go, the short clips stay, and nothing else in there is touched', [await say(), held()]);
    fs.rmSync(home, { recursive: true, force: true });
    await shut();
    if (n) { fs.copyFileSync(src, F.a); await trim(F.a, T1); }

    // stopped in the middle: each step as the power would leave it
    await app.close();
    const note = (id, r, file) => { const d = path.join(home, id); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'backstage.json'), JSON.stringify(r)); if (file) fs.renameSync(file, path.join(d, r.file)); };
    const short = path.join(root, 'short.mp4'); fs.copyFileSync(F.c, short);
    const rec = f => ({ file: path.basename(f), from: f, now: f, size: fs.statSync(src).size, newSize: fs.statSync(short).size, key: 'x', edit: T1, at: Date.now(), done: false });
    fs.copyFileSync(src, F.b); fs.copyFileSync(src, F.plain); fs.copyFileSync(src, F.old); fs.copyFileSync(src, F.star);
    note('one', rec(F.b)); // before the original was moved
    note('two', rec(F.plain), F.plain); // moved, the new one not in place yet
    note('three', rec(F.old), F.old); fs.copyFileSync(short, F.old); // the new one in place, not written down yet
    note('four', rec(F.star), F.star); fs.copyFileSync(hevc, F.star); // something else took its place
    fs.mkdirSync(path.join(home, 'five')); fs.writeFileSync(path.join(home, 'five', 'backstage.json'), '{broken');
    run = await launch({ name: 'space', library: [lib], ownExports: false, keepProfile: true }); ({ app, w } = run); await ready();
    check([F.b, F.plain, F.old].every(f => md5(f) === whole), 'stopped at any step, the original is back', [F.b, F.plain, F.old].map(md5));
    check(md5(F.star) === md5(hevc) && md5(path.join(home, 'four', path.basename(F.star))) === whole, 'unless something else has its place: then both are kept');
    check(fs.readdirSync(home).sort().join() === 'five,four', 'nothing else is left behind', fs.readdirSync(home));
    await w.evaluate(() => freeSpaceBox('kept')); await w.waitForTimeout(300);
    check((await names()).length === 1 && (await clip(F.plain)).edit.in === 5, 'and it is listed', await names());
    await w.click('.sp-row .btn'); await w.waitForFunction(() => /whole again/.test(document.querySelector('.sp-say b').textContent), null, { timeout: 20000 }).catch(() => {});
    check(md5(F.star) === md5(hevc) && md5(F.star.replace('.mp4', ' (2).mp4')) === whole, 'Put Back then goes beside it', fs.readdirSync(dir));
    check(!errs.flat().length, 'no errors', errs.flat());
  } catch (e) { check(false, 'ran to the end: ' + e.message.split('\n')[0]); }
  await app.close();
  done();
})();
