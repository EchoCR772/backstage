// Going through clips with the keyboard, on a library made in tests/out: up and down open the previous and next
// clip, 1-4 keep the last seconds and 0 the whole clip (the Last row in Trim too), keys pressed while the next
// clip is still opening land on that one and never on the clip before it, Del in Trim deletes the clip and opens
// the next with Undo in the message, Ctrl+C on Home copies the card under the mouse.
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { launch, checker, OUT, FF } = require('./helpers');
const { check, done } = checker('keys');

// eight 40 s clips, newest first c0..c7; c6 is only 8 s
function library() {
  const root = path.join(OUT, 'keyslib'), dir = path.join(root, 'nv', 'Peak');
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const make = (f, secs) => execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=320x180:r=30:d=${secs}`, '-f', 'lavfi', '-i', `sine=f=440:d=${secs}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f]);
  const long = path.join(root, 'long.mp4'), short = path.join(root, 'short.mp4');
  make(long, 40); make(short, 8);
  const files = [];
  for (let i = 0; i < 8; i++) {
    const f = path.join(dir, `Peak 2026.12.${20 - i} - 20.10.10.0${i}.DVR.mp4`);
    fs.copyFileSync(i === 6 ? short : long, f);
    files.push(f);
  }
  return { lib: path.join(root, 'nv'), files };
}

(async () => {
  const { lib, files } = library();
  const { app, w, errs } = await launch({ name: 'keys', library: [lib] });
  const at = () => w.evaluate(() => { const p = window.qtActivePath(); return p ? L.list.findIndex(c => c.path === p) : -1; });
  const ready = i => w.waitForFunction(n => { const p = window.qtActivePath(); return p && L.list.findIndex(c => c.path === p) === n && document.getElementById('qtof').textContent !== ' of 0:00.00' && document.getElementById('qtstage').dataset.renderer; }, i, { timeout: 10000 }).then(() => w.waitForTimeout(350));
  const trim = i => w.evaluate(n => { const e = L.list[n].edit; return e ? [Math.round(e.in * 10) / 10, Math.round(e.out * 10) / 10] : null; }, i);
  const times = () => w.evaluate(() => [document.getElementById('qtin').value, document.getElementById('qtout').value]);
  const lit = () => w.$$eval('#qtlast .chip', b => b.map(x => (x.disabled ? '-' : x.classList.contains('on') ? '*' : '') + x.textContent).join());
  // keys as fast as they can come: all in one go, inside the page
  const burst = keys => w.evaluate(ks => { for (const k of ks) window.dispatchEvent(new KeyboardEvent('keydown', { key: k.replace('Ctrl+', ''), ctrlKey: k.startsWith('Ctrl+'), bubbles: true, cancelable: true })); }, keys);
  try {
    // Home: Ctrl+C copies the card under the mouse
    await app.evaluate(({ clipboard }) => clipboard.clear());
    await w.hover('#libgrid .clip >> nth=1'); await w.waitForTimeout(100);
    await w.keyboard.press('Control+c'); await w.waitForTimeout(600);
    check(/^Copied\./.test(await w.$eval('#libtoast', e => e.textContent)), 'Ctrl+C on Home copies the card under the mouse', await w.$eval('#libtoast', e => e.textContent));

    await w.click('#libgrid .clip >> nth=0'); await ready(0);
    await w.keyboard.press('ArrowDown'); await ready(1);
    check(await at() === 1, 'down opens the next clip', await at());
    await w.keyboard.press('ArrowUp'); await ready(0);
    check(await at() === 0, 'up opens the one before it', await at());
    await w.keyboard.press('ArrowUp'); await w.waitForTimeout(300);
    check(await at() === 0, 'up on the first clip stays there', await at());

    // the last seconds
    await w.keyboard.press('2'); await w.waitForTimeout(450);
    check(JSON.stringify(await trim(0)) === '[30,40]', '2 keeps the last 10 seconds, saved', await trim(0));
    check(await lit() === '5 s,*10 s,15 s,30 s', 'the Last row shows it', await lit());
    check(await w.evaluate(() => Math.abs(window.qtApi.t() - 30) < 0.05), 'the playhead goes to the new start');
    await w.click('#qtlast .chip:has-text("30 s")'); await w.waitForTimeout(450);
    check(JSON.stringify(await trim(0)) === '[10,40]', 'its buttons do the same', await trim(0));
    await w.keyboard.press('Control+z'); await w.waitForTimeout(300);
    check(JSON.stringify(await trim(0)) === '[30,40]', 'Ctrl+Z takes it back', await trim(0));
    await w.keyboard.press('0'); await w.waitForTimeout(450);
    check(await trim(0) === null && (await times())[1] === '0:40.00', '0 is the whole clip again', [await trim(0), await times()]);
    // typing a time isn't a shortcut
    await w.click('#qtin'); await w.fill('#qtin', ''); await w.keyboard.type('12'); await w.keyboard.press('Enter'); await w.waitForTimeout(400);
    check(JSON.stringify(await trim(0)) === '[12,40]', 'numbers typed in the time boxes stay times', await trim(0));
    await w.keyboard.press('0'); await w.waitForTimeout(400);

    // with a volume slider in focus the keys still go to the clips
    await w.click('.qt-aname'); await w.focus('#qtaudio input[type=range]');
    const vol = await w.$eval('#qtaudio input[type=range]', e => e.value);
    await w.keyboard.press('ArrowDown'); await ready(1);
    check(await at() === 1, 'down moves on with a volume slider in focus', await at());
    check(await trim(0) === null, 'and leaves its volume alone', [vol, await trim(0)]);
    await w.keyboard.press('ArrowUp'); await ready(0);

    // pressed faster than clips open
    await burst(['ArrowDown', '1']); await ready(1); await w.waitForTimeout(450);
    check(await trim(0) === null && JSON.stringify(await trim(1)) === '[35,40]', 'down then 1 at once trims the clip that opens, not the one before', [await trim(0), await trim(1)]);
    await burst(['1', 'ArrowDown', '3']); await ready(2); await w.waitForTimeout(450);
    check(JSON.stringify([await trim(1), await trim(2)]) === '[[35,40],[25,40]]', '1, down, 3: each on its own clip', [await trim(1), await trim(2)]);
    await burst(['ArrowDown', 'i', 'Ctrl+z', 'ArrowDown', '4']); await ready(4); await w.waitForTimeout(450);
    check(JSON.stringify([await trim(2), await trim(3), await trim(4)]) === '[[25,40],null,[10,40]]', 'two steps with keys between them: only the last clip is trimmed', [await trim(2), await trim(3), await trim(4)]);
    await burst(['ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowUp']); await ready(1);
    check(await at() === 1, 'five quick steps end on the right clip', await at());
    await burst(['ArrowDown', 'ArrowUp', '2']); await w.waitForTimeout(700);
    check(await at() === 1 && JSON.stringify(await trim(1)) === '[30,40]', 'down and straight back up: still here, and trimmed here', [await at(), await trim(1)]);
    // down, 1, Ctrl+C in one go copies the next clip
    await w.evaluate(() => { window.made = []; });
    await burst(['ArrowDown', '1', 'Ctrl+c']); await ready(2);
    await w.waitForFunction(() => /Copied/.test(document.getElementById('qtstatus').textContent), null, { timeout: 15000 }).catch(() => {});
    check(/Copied/.test(await w.$eval('#qtstatus', e => e.textContent)) && JSON.stringify(await trim(2)) === '[35,40]' && await at() === 2, 'down, 1, Ctrl+C in one go copies the next clip, trimmed', [await w.$eval('#qtstatus', e => e.textContent), await trim(2)]);
    // held down
    await w.evaluate(() => { let n = 0; window.held = setInterval(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', repeat: n++ > 0, bubbles: true, cancelable: true })); }, 33); });
    await ready(7); await w.evaluate(() => clearInterval(window.held)); await w.waitForTimeout(300);
    check(await at() === 7, 'holding down goes on to the last clip and stops there', await at());

    // a clip shorter than the seconds asked for
    await w.keyboard.press('ArrowUp'); await ready(6);
    check(await lit() === '5 s,-10 s,-15 s,-30 s', 'an 8 s clip can only keep its last 5', await lit());
    await w.keyboard.press('2'); await w.waitForTimeout(400);
    check(await trim(6) === null, 'a key for more than the clip has keeps all of it', await trim(6));

    // Edit: up and down ask about unsaved changes, 1-4 do nothing
    await w.keyboard.press('e'); await w.waitForTimeout(400);
    await w.keyboard.press('1'); await w.waitForTimeout(400);
    check(await trim(6) === null && (await times())[0] === '0:00.00', '1 does nothing in Edit', [await trim(6), await times()]);
    await w.evaluate(() => window.qtFx.useAsset('fade:vin')); await w.waitForTimeout(400);
    await w.evaluate(() => window.qtFx.select(null));
    await w.keyboard.press('ArrowDown'); await w.waitForSelector('.modal-ov.on');
    check(/Unsaved changes/.test(await w.$eval('.modal-ov.on', e => e.textContent)), 'down asks about unsaved changes in Edit');
    await w.click('.modal-ov.on .mbtn:has-text("Keep Editing")'); await w.waitForTimeout(300);
    check(await at() === 6, 'Keep Editing stays on the clip', await at());
    await w.keyboard.press('ArrowDown'); await w.waitForSelector('.modal-ov.on');
    await w.click('.modal-ov.on .mbtn:has-text("Discard")'); await ready(7);
    check(await at() === 7, 'Discard goes on', await at());

    // full screen: only the playback keys
    await w.keyboard.press('ArrowUp'); await ready(6);
    await w.keyboard.press('f'); await w.waitForTimeout(400);
    await w.keyboard.press('ArrowUp'); await w.keyboard.press('1'); await w.waitForTimeout(400);
    check(await at() === 6 && await trim(6) === null, 'full screen leaves them out', [await at(), await trim(6)]);
    await w.keyboard.press('Escape'); await w.waitForTimeout(400);

    // Del in Trim (deleted for real here: not every test machine has a bin)
    await app.evaluate(({ shell }) => { shell.trashItem = p => new Promise((ok, no) => process.getBuiltinModule('fs').unlink(p, e => (e ? no(e) : ok()))); });
    const say = () => w.$eval('#undotoast', e => (e.classList.contains('show') ? e.textContent : ''));
    await w.keyboard.press('Delete'); await w.waitForTimeout(900);
    check(await w.evaluate(p => window.qtActivePath() === p, files[7]) && fs.existsSync(files[6]) && /^Deleted .*Undo$/.test(await say()), 'Del in Trim opens the next clip and offers Undo', [await w.evaluate(() => window.qtActivePath()), await say()]);
    await w.click('#undotoast .toastbtn'); await w.waitForTimeout(900);
    check(await at() === 6 && fs.existsSync(files[6]) && await say() === '', 'Undo opens it again', [await at(), await say()]);
    await w.keyboard.press('Delete'); await w.waitForTimeout(900);
    await w.keyboard.press('Delete'); await w.waitForTimeout(900);
    check(fs.existsSync(files[6]) && fs.existsSync(files[7]) && await w.evaluate(p => window.qtActivePath() === p, files[5]), 'at the end of the list the one before it opens; both can still be undone', await w.evaluate(() => window.qtActivePath()));
    // Ctrl+Z: this clip's own changes first, then the last delete
    await w.keyboard.press('1'); await w.waitForTimeout(500);
    const cut = await trim(5);
    await w.keyboard.press('Control+z'); await w.waitForTimeout(500);
    check(cut && await trim(5) === null && await w.evaluate(p => window.qtActivePath() === p, files[5]) && /Undo$/.test(await say()), 'Ctrl+Z in Trim undoes the trim first', [cut, await trim(5), await say()]);
    await w.keyboard.press('Control+z'); await w.waitForTimeout(1000);
    check(await w.evaluate(p => window.qtActivePath() === p, files[7]) && /Undo$/.test(await say()), 'then it brings back the clip deleted last', await w.evaluate(() => window.qtActivePath()));
    await w.evaluate(() => endUndos()); await w.waitForTimeout(500);
    check(!fs.existsSync(files[6]) && fs.existsSync(files[7]), 'the other one goes when the message does');

    // the shortcuts list
    await w.click('#qthelp'); await w.waitForTimeout(200);
    const keys = await w.$eval('#qthelpbox', e => e.textContent);
    check(/Previous \/ next clip/.test(keys) && /last 5, 10, 15 or 30 seconds/.test(keys), 'the shortcuts list has them', keys);
    check(!errs.length, 'no errors', errs);
  } catch (e) { check(false, 'ran to the end: ' + e.message.split('\n')[0]); }
  await app.close();
  done();
})();
