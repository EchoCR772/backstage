// Export for Soundboard (Discord): only for a trim of 5.1 s or less (the speed counts), an MP3 inside Discord's
// limits (5.2 s, 512 KB) with the sound in it, and it says where it goes in Discord.
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { launch, checker, gopLibrary, FF } = require('./helpers');
// how long the sound really is once decoded (what a player gets)
const seconds = f => execFileSync(FF, ['-v', 'error', '-i', f, '-f', 's16le', '-ac', '1', '-ar', '48000', '-'], { maxBuffer: 1 << 28 }).length / 2 / 48000;
const loud = f => +(/mean_volume: (-?[\d.]+)/.exec(String(spawnSync(FF, ['-i', f, '-af', 'volumedetect', '-f', 'null', '-']).stderr)) || [])[1];

(async () => {
  const { check, done } = checker('soundboard');
  const { app, w, errs, ex } = await launch({ name: 'soundboard', library: gopLibrary() });
  const wait = ms => w.waitForTimeout(ms);
  const item = '#ctxmenu button:has-text("Export for Soundboard")';
  const look = async () => {
    await w.click('#qtsavemenu'); await wait(200);
    const r = await w.$eval(item, b => ({ off: b.disabled, hint: (b.querySelector('.mhint') || { textContent: '' }).textContent }));
    await w.keyboard.press('Escape'); await wait(150);
    return r;
  };
  const trim = async (a, b) => { await w.evaluate(([x, y]) => { const s = (id, v) => { const e = document.getElementById(id); e.focus(); e.value = v; e.blur(); }; s('qtin', x); s('qtout', y); }, [String(a), String(b)]); await wait(400); };
  const mp3s = () => fs.readdirSync(ex).filter(f => f.endsWith('.mp3'));
  try {
    await w.click('#libgrid .clip >> nth=0'); await w.waitForSelector('#qt.on'); await wait(1500);
    let r = await look();
    check(r.off && r.hint === 'Trim to 5.1 s first', 'a long clip: greyed out, says what to do', r);
    const bad = await w.evaluate(() => T.qtExport({ path: window.qtActivePath(), start: 0, end: 6, as: 'audio', dest: 'save', audio: {}, fx: null, speed: 1, soundboard: true }));
    check(!bad.ok && /5\.1/.test(bad.error) && !mp3s().length, 'too long is refused, nothing is made', bad);

    await trim(1, 6.1);
    r = await look();
    check(!r.off && !r.hint, 'exactly 5.1 s can be used', r);
    await w.click('#qtsavemenu'); await w.click(item);
    await w.waitForSelector('.qt-done', { timeout: 20000 });
    const said = await w.$eval('.qt-done', e => e.textContent), f = path.join(ex, mp3s()[0] || 'none');
    check(/Sound exported/.test(said) && /Server Settings > Soundboard/.test(said), 'says where it goes', said);
    const len = seconds(f), size = fs.statSync(f).size;
    check(len > 5.05 && len <= 5.2, 'inside 5.2 seconds', len);
    check(size < 512000, 'inside 512 KB', size);
    check(loud(f) > -30, 'with the sound', loud(f));

    // the length that counts is the one it comes out with
    await trim(1, 5);
    await w.click('#qtspeed .chip >> text="0.5×"'); await wait(300);
    r = await look();
    check(r.off, '4 s at half speed is too long', r);
    await trim(0, 10); await w.click('#qtspeed .chip >> text="2×"'); await wait(300);
    r = await look();
    check(!r.off, '10 s at double speed fits', r);
    await w.click('#qtsavemenu'); await w.click(item);
    await w.waitForFunction(() => /Sound exported/.test(document.getElementById('qtstatus').textContent) && !document.getElementById('qt').classList.contains('busy'), null, { timeout: 20000 }); await wait(500);
    const two = mp3s().map(x => seconds(path.join(ex, x)));
    check(two.length === 2 && two.every(x => x <= 5.2), 'and comes out inside the limit', two);
    check(!errs.length, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e.stack || e).slice(0, 600)); }
  await app.close();
  done();
})();
