// The Audio tab's recent sounds: a sound added once is listed (newest first, also after a restart), a click adds
// it at the playhead, the play button only lets you hear it, a drag puts it where it's dropped, a file that's gone
// is left out, Remove from List forgets it, and the first time the list starts with the sounds in saved edits.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { launch, checker, gopLibrary, OUT, FF } = require('./helpers');

(async () => {
  const { check, done } = checker('recentsounds');
  const dir = path.join(OUT, 'sounds');
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const make = (n, d, f) => { const p = path.join(dir, n); execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=f=${f}:d=${d}`, ...(n.endsWith('.wma') ? ['-c:a', 'wmav2'] : []), p]); return p; };
  const horn = make('Air horn: the very long version of a name.mp3'.replace(':', ' -'), 2, 300), ding = make('ding.wav', 1, 900), wma = make('old.wma', 1, 500);
  const lib = gopLibrary();
  let { app, w, errs } = await launch({ name: 'recentsounds', library: lib });
  const open = async () => {
    await w.evaluate(async () => { await T.settingsSet({ editSave: 'auto' }); L.editSave = 'auto'; });
    await w.click('#libgrid .clip >> nth=0'); await w.waitForSelector('#qt.on');
    await w.waitForFunction(() => document.getElementById('qtstage').dataset.renderer); await w.waitForTimeout(800);
    if (!await w.$eval('.qt-box', e => e.classList.contains('edit'))) { await w.keyboard.press('e'); await w.waitForTimeout(400); }
    await w.click('#edittabs [data-tab="audio"]'); await w.waitForTimeout(400);
  };
  const names = () => w.$$eval('#qtassets .as-snd .as-name', e => e.map(x => x.textContent));
  const added = () => w.evaluate(() => window.qtFx.sounds().map(s => ({ name: s.name, at: s.at, dur: s.dur })));
  try {
    await open();
    check((await names()).length === 0 && !await w.$('.as-sub'), 'nothing listed before a sound was used');
    await w.evaluate(p => window.qtDropFile(p), ding);
    await w.waitForTimeout(500);
    check((await names()).join() === 'ding', 'a sound dropped on the editor is listed at once', await names());
    await w.evaluate(p => window.qtDropFile(p), horn);
    await w.waitForTimeout(500);
    check((await names())[0].startsWith('Air horn') && (await names()).length === 2, 'the newest first', await names());

    // listening: nothing is added, the clip pauses, the next one takes over, playing the clip stops it
    const n0 = (await added()).length;
    await w.keyboard.press('Escape'); await w.click('#etlplay'); await w.waitForTimeout(300);
    await w.click('.as-snd >> nth=0 >> .as-play'); await w.waitForTimeout(300);
    check((await w.evaluate(() => window.qtFx.heard())) === horn, 'the play button plays it');
    check(await w.$eval('.as-snd .as-play', e => e.classList.contains('on')), 'and shows it');
    check((await added()).length === n0, 'without adding it');
    await w.click('.as-snd >> nth=1 >> .as-play'); await w.waitForTimeout(200);
    check((await w.evaluate(() => window.qtFx.heard())) === ding, 'another one takes over');
    await w.waitForTimeout(1300);
    check((await w.evaluate(() => window.qtFx.heard())) === '' && !await w.$('.as-play.on'), 'it ends by itself');
    await w.click('.as-snd >> nth=0 >> .as-play'); await w.waitForTimeout(200);
    await w.click('#etlplay'); await w.waitForTimeout(200);
    check((await w.evaluate(() => window.qtFx.heard())) === '', 'playing the clip stops it');
    await w.click('#etlplay');
    await w.click('.as-snd >> nth=0 >> .as-play'); await w.waitForTimeout(200);
    await w.click('#edittabs [data-tab="text"]'); await w.waitForTimeout(100);
    check((await w.evaluate(() => window.qtFx.heard())) === '', 'so does another tab');
    await w.click('#edittabs [data-tab="audio"]'); await w.waitForTimeout(400);

    // a click adds it at the playhead; the list doesn't move under the mouse
    await w.evaluate(() => window.qtApi.seekTo(5)); await w.waitForTimeout(200);
    await w.click('.as-snd >> nth=1 >> .as-add'); await w.waitForTimeout(500);
    let a = await added();
    check(a.length === n0 + 1 && a[n0].name === 'ding' && Math.abs(a[n0].at - 5) < 0.05, 'a click adds it at the playhead', a);
    check((await names())[1] === 'ding', 'the list stays as it is while open', await names());
    await w.click('#edittabs [data-tab="text"]'); await w.click('#edittabs [data-tab="audio"]'); await w.waitForTimeout(400);
    check((await names())[0] === 'ding', 'the last one used is first the next time', await names());

    // dragged onto the timeline
    await w.evaluate(() => window.qtFx.setView(0, 12)); await w.waitForTimeout(200);
    const box = await w.$eval('#qttracks .trow .trk-l', e => { const r = e.getBoundingClientRect(); return { x: r.left, w: r.width }; });
    const row = await w.$eval('#qttracks .trow:last-child', e => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; });
    await w.evaluate(([x, y]) => {
      const dt = new DataTransfer(), src = document.querySelectorAll('.as-snd')[1], to = document.elementFromPoint(x, y);
      src.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
      to.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, clientX: x, clientY: y }));
    }, [box.x + box.w * 8 / 12, row]);
    await w.waitForTimeout(500);
    a = await added();
    check(a.length === n0 + 2 && a[n0 + 1].name.startsWith('Air') && Math.abs(a[n0 + 1].at - 8) < 0.15, 'a drag puts it where it was dropped', a);

    // one the page can't play can still be added
    await w.evaluate(p => window.qtDropFile(p), wma); await w.waitForTimeout(500);
    await w.click('.as-snd:has-text("old") >> .as-play'); await w.waitForTimeout(500);
    check(/can't be played here/.test(await w.$eval('#qtstatus', e => e.textContent)), 'a WMA says it can only be added');
    check((await w.evaluate(() => window.qtFx.heard())) === '' && !await w.$('.as-play.on'), 'and nothing shows as playing');

    // Remove from List
    await w.click('.as-snd:has-text("old")', { button: 'right' }); await w.waitForTimeout(150);
    await w.click('#ctxmenu >> text=Remove from List'); await w.waitForTimeout(300);
    check(!(await names()).includes('old'), 'Remove from List', await names());

    // gone from the disk: said when clicked, then left out; after a restart the rest is still there
    fs.rmSync(horn);
    await w.click('.as-snd:has-text("Air") >> .as-add'); await w.waitForTimeout(500);
    check(/isn't there/.test(await w.$eval('#qtstatus', e => e.textContent)), 'a file that is gone says so');
    check((await names()).join() === 'ding', 'and leaves the list', await names());
    await w.waitForTimeout(500);
    await app.close();
    ({ app, w } = await launch({ name: 'recentsounds', library: lib, keepProfile: true }));
    await open();
    check((await names()).join() === 'ding', 'listed after a restart', await names());
    check(!errs.length, 'no page errors', errs);
    await app.close();

    // an update: no list yet, but edits with sounds in them
    const ud = path.join(OUT, 'profile-recentsounds');
    fs.rmSync(path.join(ud, 'sounds.json'), { force: true });
    ({ app, w } = await launch({ name: 'recentsounds', library: lib, keepProfile: true }));
    await open();
    check((await names()).sort().join() === 'ding,old', 'starts with the sounds in saved edits', await names());
  } finally { await app.close(); }
  done();
})();
