// Where features meet (Dec 26, 2026): keys and a card that was only clicked, Free Up Space's list after Undo and how it
// tells a codec, times typed past the other end of the trim, Copy Audio on a card during an export, Ctrl+C on an effect
// in Edit, and Free Up Space going on after a crash.
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { launch, checker, OUT, FF, ROOT } = require('./helpers');
const { check, done } = checker('audit');

(async () => {
  const root = path.join(OUT, 'auditlib'), lib = path.join(root, 'nv'), dir = path.join(lib, 'Peak');
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const src = path.join(root, 'src.mp4');
  execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=20', '-f', 'lavfi', '-i', 'sine=f=440:d=20',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', src]);
  // (from over a year ago, so Free Up Space lists them)
  const year = new Date().getFullYear() - 2;
  const f = [0, 1, 2, 3].map(i => { const p = path.join(dir, `Peak ${year}.03.0${9 - i} - 20.10.10.0${i}.DVR.mp4`), t = new Date(year, 2, 9 - i, 20); fs.copyFileSync(src, p); fs.utimesSync(p, t, t); return p; });
  const { app, w, errs } = await launch({ name: 'audit', library: [lib] });
  const wait = ms => w.waitForTimeout(ms);
  const say = () => w.$eval('#undotoast', e => (e.classList.contains('show') ? e.textContent : ''));
  const shown = () => w.evaluate(() => L.list.length);
  const undo = async () => { if (await say()) await w.click('#undotoast .toastbtn'); await wait(300); };
  await app.evaluate(({ shell }) => { shell.trashItem = p => process.getBuiltinModule('fs').promises.unlink(p); });
  const open = async i => { await w.evaluate(p => openQuickTrim(L.data.clips.find(c => c.path === p)), f[i]); await w.waitForFunction(() => window.qtIsOpen() && document.getElementById('qtstage').dataset.renderer, null, { timeout: 15000 }); await wait(700); };
  try {
    // a card that was clicked keeps the focus, but nothing shows it: with the mouse elsewhere no key is about it
    await w.click('.clip >> nth=0', { modifiers: ['Control'] }); await w.click('.clip >> nth=0', { modifiers: ['Control'] });
    await w.mouse.move(100, 800); await wait(200);
    check(await w.evaluate(() => !!document.activeElement._clip), 'the clicked card has the focus');
    await w.keyboard.press('Delete'); await wait(300);
    check(await shown() === 4 && !(await say()), 'Delete with the mouse somewhere else deletes nothing', [await shown(), await say()]);
    await undo();
    await w.keyboard.press('F2'); await wait(300);
    check(!(await w.$('.modal-ov')), 'F2 renames nothing either');
    if (await w.$('.modal-ov')) await w.keyboard.press('Escape');
    // reached with the keyboard it's the one
    await w.keyboard.press('Tab'); await wait(100);
    for (let n = 0; n < 40 && !(await w.evaluate(() => !!document.activeElement._clip)); n++) await w.keyboard.press('Tab');
    const on = await w.evaluate(() => document.activeElement._clip && document.activeElement._clip.path);
    await w.keyboard.press('Delete'); await wait(300);
    check(on && await shown() === 3 && !(await w.evaluate(p => L.list.some(c => c.path === p), on)), 'Delete on a card reached with Tab deletes it', [on, await shown()]);
    await undo();

    // Free Up Space: deleted there and undone, the clip is back in the list
    await w.evaluate(() => { freeSpaceBox('old'); }); await w.waitForSelector('.sp-row');
    check((await w.$eval('.sp-row .sp-text span', e => e.textContent)).includes(String(year)), 'an old clip says its year', await w.$eval('.sp-row .sp-text span', e => e.textContent));
    await w.click('.sp-row >> nth=0'); await w.click('.sp-foot .mbtn'); await wait(300);
    const less = await w.$$eval('.sp-row', e => e.length);
    await undo();
    check(less === 3 && await w.$$eval('.sp-row', e => e.length) === 4, 'undone in Free Up Space, the clip is in its list again', [less, await w.$$eval('.sp-row', e => e.length)]);
    await w.keyboard.press('Escape'); await wait(300);
    // which clips can be shortened is read from the file, without starting ffmpeg
    const { codec } = require(path.join(ROOT, 'smartcut.js')), hevc = path.join(root, 'hevc.mp4');
    execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=1', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=none', '-pix_fmt', 'yuv420p', hevc]);
    fs.writeFileSync(path.join(root, 'no.mp4'), 'not a video');
    const got = [await codec(src), await codec(hevc), await codec(path.join(root, 'no.mp4'))];
    check(got[0] === 'avc' && got[1] === 'hevc' && got[2] === null, 'codecs are told apart', got);

    // times typed past the other end: that end makes room, as with I and O
    await open(0);
    const type = async (id, v) => { await w.click('#' + id); await w.keyboard.press('Control+a'); await w.keyboard.type(v); await w.keyboard.press('Enter'); await wait(250); };
    const trim = () => w.evaluate(() => [document.getElementById('qtin').value, document.getElementById('qtout').value].join(' '));
    await type('qtin', '0:03'); await type('qtout', '0:06');
    check(await trim() === '0:03.00 0:06.00', 'typed times', await trim());
    await type('qtin', '0:09');
    check(await trim() === '0:09.00 0:20.00', 'a start typed after the end', await trim());
    await type('qtout', '0:04');
    check(await trim() === '0:00.00 0:04.00', 'an end typed before the start', await trim());

    // Edit: Ctrl+C copies the effect that was just added; the message has the video
    await w.keyboard.press('e'); await wait(500);
    await w.evaluate(() => window.qtFx.useAsset('text:title')); await wait(500);
    if (!(await w.evaluate(() => window.qtFx.selectedId()))) { await w.keyboard.press('t'); await wait(400); }
    await w.keyboard.press('Escape'); await wait(100);
    await w.evaluate(() => window.qtFx.select(window.qtFx.state().layers[0].id)); await wait(200);
    await w.keyboard.press('Control+c'); await wait(200);
    check(/^Text copied\. .*Copy Video$/.test(await w.$eval('#qtstatus', e => e.textContent)), 'Ctrl+C on an effect says so and offers the video', await w.$eval('#qtstatus', e => e.textContent));
    await w.click('#qtstatus .btn >> text=Copy Video');
    check(await w.waitForFunction(() => /^Copied/.test(document.getElementById('qtstatus').textContent), null, { timeout: 60000 }).then(() => true, () => false), 'and that copies it', await w.$eval('#qtstatus', e => e.textContent));

    // Copy Audio on another card while this clip is exported (made again from start to end): stopping one leaves the other
    await w.evaluate(() => { window.done1 = null; T.qtExport({ path: window.qtActivePath(), start: 0, end: 20, as: 'video', dest: 'save', audio: {}, speed: 0.25 }).then(r => { window.done1 = r; }); });
    await wait(400);
    const a = await w.evaluate(async () => { const p = T.copyAudio(L.data.clips[2].path); T.exportsStop(); return p; });
    check(a.ok && !a.cancelled && a.size > 0, 'Cancel stops the export, not the sound being copied', a);
    check(await w.waitForFunction(() => window.done1 && window.done1.cancelled, null, { timeout: 10000 }).then(() => true, () => false), 'and the export has stopped', await w.evaluate(() => window.done1));

    // Free Up Space was running when the page went down
    await w.evaluate(() => sayLeft({ ok: true, cancelled: false, out: null, copied: false, shortened: 2 })); await wait(200);
    check(/^Free Up Space .*2 clips shortened\.$/.test(await w.$eval('#libtoast', e => e.textContent)), 'Free Up Space going on after a crash says what it did', await say());

    // a clip dragged into another program is let go there, and this page never hears of it: the seek bar comes up again
    await w.click('.game.home'); await wait(500);
    if (await w.$('.modal-ov.on')) { await w.click('.modal-ov.on .mbtn >> text=Discard'); await wait(700); } // (the text added in Edit)
    await w.evaluate(() => { document.querySelector('#libgrid .clip').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1 })); });
    await w.mouse.move(700, 15); await wait(300);
    await w.hover('#libgrid .clip >> nth=0');
    check(await w.waitForSelector('#libgrid .clip.canseek', { timeout: 5000 }).then(() => true, () => false), 'the seek bar comes up after a drag that ended elsewhere');
    check(!errs.length, 'no errors', errs);
  } catch (e) { check(false, 'ran to the end: ' + String(e.stack || e).slice(0, 500)); }
  await app.close();
  done();
})();
