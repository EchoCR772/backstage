// Replace original on clips that aren't MP4s (.mkv, .webm, .ts): what's made is an MP4 and says so in its name, and
// the clip's name, star, sound settings and date go with it. Clips made in tests/out.
const { OUT, FF, probe, launch, checker } = require('./helpers.js');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { check, done } = checker('converted');

const LIB = path.join(OUT, 'convertedlib'), G = path.join(LIB, 'Deadlock'), away = path.join(OUT, 'convertedlib-away');
const at = n => path.join(G, n);
const near = (a, b, d) => Math.abs(a - b) <= d;
const DAY = new Date(2026, 8, 3, 12, 30, 0);
function makeClips() {
  for (const d of [LIB, away]) fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(G, { recursive: true }); fs.mkdirSync(away, { recursive: true });
  const src = ['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=8', '-f', 'lavfi', '-i', 'sine=f=440:d=8', '-f', 'lavfi', '-i', 'sine=f=880:d=8', '-map', '0', '-map', '1', '-map', '2'];
  const x264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-g', '30', '-pix_fmt', 'yuv420p'];
  const make = (f, args) => { execFileSync(FF, ['-v', 'error', '-y', ...src, ...args, f]); fs.utimesSync(f, DAY, DAY); };
  make(at('ranked.mkv'), [...x264, '-c:a', 'aac']);
  make(at('ranked.mp4'), [...x264, '-c:a', 'aac']); // another clip that has the name already
  make(at('named.mkv'), [...x264, '-c:a', 'aac']);
  make(at('raw sound.mkv'), [...x264, '-c:a', 'pcm_s16le']);
  make(at('browser.webm'), ['-c:v', 'libvpx', '-b:v', '1M', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libvorbis']);
  make(at('busy.mkv'), [...x264, '-c:a', 'aac']);
  make(at('phone.mov'), [...x264, '-c:a', 'aac']);
  make(path.join(away, 'capture.ts'), [...x264, '-c:a', 'aac']);
}
const format = f => (String(spawnSync(FF, ['-hide_banner', '-i', f]).stderr).match(/Input #0, ([^ ]+), from/) || [])[1];
const codecs = f => (String(spawnSync(FF, ['-hide_banner', '-i', f]).stderr).match(/Stream #0.*?: (?:Video|Audio): \w+/g) || []).map(l => l.split(' ').pop()).join();

(async () => {
  makeClips();
  const { app, w, errs, ud } = await launch({ name: 'converted', library: [LIB], ownExports: false });
  w.setDefaultTimeout(8000);
  try {
    const wait = ms => w.waitForTimeout(ms);
    const T = (fn, ...a) => w.evaluate(([fn, a]) => window.trimmer[fn](...a), [fn, a]);
    const look = () => w.evaluate(async () => { L.dirty = true; await loadLibrary(); while (L.scanning) await new Promise(r => setTimeout(r, 20)); });
    const clip = f => w.evaluate(p => { const c = L.data.clips.find(c => c.path === p); return c ? { title: c.title, fav: c.fav, mtime: c.mtime, date: c.date } : null; }, f);
    const replace = (f, a = 2, b = 6) => T('qtReplace', { path: f, start: a, end: b });
    await T('namesAnswered');

    // in the editor, start to finish
    await T('renameClip', at('ranked.mkv'), 'The clutch'); await T('clipFav', [at('ranked.mkv')], true); await look();
    const had = await clip(at('ranked.mkv')), other = fs.readFileSync(at('ranked.mp4'));
    await w.evaluate(p => window.openQuickTrim(L.data.clips.find(c => c.path === p)), at('ranked.mkv'));
    await w.waitForFunction(p => window.qtActivePath() === p && document.getElementById('qtstage').dataset.renderer && document.getElementById('qttot').textContent !== '0:00.00', at('ranked.mkv')); await wait(500);
    const type = (id, v) => w.evaluate(([id, v]) => { const e = document.getElementById(id); e.focus(); e.value = v; e.blur(); }, [id, v]);
    await type('qtin', '0:02.00'); await type('qtout', '0:06.00');
    await w.evaluate(() => document.querySelector('#qtaudio .qt-amute').click()); await wait(600);
    const sound = (await T('qtOpen', at('ranked.mkv'))).edit.audio;
    await w.click('#qtmore'); await wait(200);
    await w.click('#ctxmenu >> text=Replace original'); await wait(300);
    check(/as an \.mp4 file/.test(await w.textContent('.modal')), 'the question says it becomes an .mp4', await w.textContent('.modal'));
    await w.click('.modal button:text-is("Replace")');
    await w.waitForFunction(() => /Original replaced|Couldn't replace it/.test(document.getElementById('qt').textContent), null, { timeout: 25000 }); await wait(700);
    const to = at('ranked (2).mp4');
    check(!fs.existsSync(at('ranked.mkv')) && fs.existsSync(to), 'ranked.mkv becomes ranked (2).mp4', fs.readdirSync(G));
    check(other.equals(fs.readFileSync(at('ranked.mp4'))), 'and the clip that was called ranked.mp4 is untouched');
    check(/mp4/.test(format(to)) && near(+probe(to).format.duration, 4, 0.1) && probe(to).streams.length === 3, 'it is an MP4 of the trim with both tracks', [format(to), probe(to)]);
    check(near(fs.statSync(to).mtimeMs, DAY.getTime(), 2000), 'with the date of the original', fs.statSync(to).mtime);
    check(await w.evaluate(() => window.qtActivePath()) === to && await w.evaluate(() => !!document.getElementById('qtstage').dataset.renderer && !document.getElementById('qtmsg').textContent.includes("can't")), 'and stays open in the editor', await w.evaluate(() => window.qtActivePath()));
    const now = (await T('qtOpen', to)).edit;
    check(now && JSON.stringify(now.audio) === JSON.stringify(sound) && now.in === 0 && near(now.out, 4, 0.1), 'its sound settings go with it, and the trim is done', [now, sound]);
    await w.evaluate(() => window.qtHide()); await look();
    const c = await clip(to);
    check(c && c.title === 'The clutch' && c.fav && c.date === had.date, 'its name, star and place in the library too', [c, had]);
    check(!await clip(at('ranked.mkv')) && await clip(at('ranked.mp4')) && (await clip(at('ranked.mp4'))).title !== 'The clutch', 'and there is one card for it');
    await wait(600);
    const keys = Object.keys(JSON.parse(fs.readFileSync(path.join(ud, 'edits.json'), 'utf8')));
    check(keys.length === 1 && /ranked \(2\)\.mp4$/.test(keys[0]), 'nothing is left saved under the old name', keys);

    // files named after their clips: the clip's name and the new ending
    await T('settingsSet', { renameFiles: true }); await w.evaluate(() => { L.renameFiles = true; });
    await T('settingsSet', { renameFiles: false }); await T('renameClip', at('named.mkv'), 'Big play'); await T('settingsSet', { renameFiles: true });
    let r = await replace(at('named.mkv'));
    check(r.ok && r.name === 'Big play.mp4' && fs.existsSync(at('Big play.mp4')) && !fs.existsSync(at('named.mkv')) && !fs.existsSync(at('named.mp4')), 'with files named after their clips it gets both', r);
    await T('settingsSet', { renameFiles: false });

    // sound an MP4 can't hold is made into one it can
    r = await replace(at('raw sound.mkv'));
    check(r.ok && r.name === 'raw sound.mp4' && codecs(r.path) === 'h264,aac,aac', 'an .mkv with uncompressed sound', r.ok ? codecs(r.path) : r);
    r = await replace(at('browser.webm'));
    check(r.ok && r.name === 'browser.mp4' && codecs(r.path) === 'h264,aac,aac' && near(r.duration, 4, 0.1), 'a .webm', r.ok ? [r, codecs(r.path)] : r);
    // MP4s and MOVs keep their names
    r = await replace(at('phone.mov'));
    check(r.ok && r.name === 'phone.mov' && fs.existsSync(at('phone.mov')), 'a .mov keeps its name', r);
    // one opened from outside the library
    const ts = path.join(away, 'capture.ts');
    await T('openPath', ts);
    r = await replace(ts);
    check(r.ok && r.name === 'capture.mp4' && fs.readdirSync(away).join() === 'capture.mp4', 'a .ts from another folder', [r, fs.readdirSync(away)]);
    check((await T('qtOpen', path.join(away, 'capture.mp4'))).ok, 'which can still be opened');

    // the original can't be deleted (another program has it): it stays, and nothing is left next to it
    await app.evaluate(() => { const fs = process.mainModule.require('fs'), was = fs.unlinkSync; global.unlinkWas = was; fs.unlinkSync = f => { if (/busy\.mkv$/.test(f)) throw Object.assign(new Error('EBUSY: busy'), { code: 'EBUSY' }); return was(f); }; });
    const before = fs.readFileSync(at('busy.mkv'));
    r = await replace(at('busy.mkv'));
    check(!r.ok && before.equals(fs.readFileSync(at('busy.mkv'))) && !fs.readdirSync(G).some(n => /busy.*mp4/.test(n)), 'an original in use is left as it was', [r, fs.readdirSync(G)]);
    await app.evaluate(() => { process.mainModule.require('fs').unlinkSync = global.unlinkWas; });
    check(!errs.length, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e.stack).slice(0, 400)); }
  await app.close();
  done();
})();
