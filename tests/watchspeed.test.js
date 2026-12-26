// Watching slower or faster (Shift+, and Shift+.): the picture and the sound go at that speed with the pitch kept,
// added sounds and speed parts included, nothing that's made or saved changes, and the next clip plays normally.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { launch, checker, gopLibrary, OUT, FF, probe } = require('./helpers');

(async () => {
  const { check, done } = checker('watchspeed');
  // the 12 s clip (440 and 880 Hz) and a second one
  const root = path.join(OUT, 'watchlib'), dir = path.join(root, 'Deadlock');
  fs.rmSync(root, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const src = path.join(gopLibrary()[0], 'Deadlock', 'Deadlock 2026.10.20 - 20.10.10.01.DVR.mp4');
  for (const d of ['20', '21']) fs.copyFileSync(src, path.join(dir, `Deadlock 2026.10.${d} - 20.10.10.01.DVR.mp4`));
  const mute = path.join(dir, 'Deadlock 2026.10.19 - 20.10.10.01.DVR.mp4');
  execFileSync(FF, ['-v', 'error', '-y', '-i', src, '-an', '-c', 'copy', mute]);
  const tone = path.join(OUT, 'tone2500.wav');
  execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=2500:d=2', tone]);
  const { app, w, errs } = await launch({ name: 'watchspeed', library: [root] });
  const wait = ms => w.waitForTimeout(ms);
  const pic = () => w.$eval('#qtcanvas', c => c.width); // (it's there)
  // clip seconds gone by in a while of playing
  const pace = (from, ms = 1500) => w.evaluate(async ([a, n]) => {
    window.qtApi.seekTo(a); document.getElementById('qtplay').click();
    await new Promise(r => setTimeout(r, 400));
    const t0 = window.qtApi.t(), p0 = performance.now();
    await new Promise(r => setTimeout(r, n));
    const v = (window.qtApi.t() - t0) / ((performance.now() - p0) / 1000);
    document.getElementById('qtplay').click();
    return v;
  }, [from, ms]);
  // how loud each pitch is in what's playing now (dB), over a moment
  const hear = (from, freqs, after = 700) => w.evaluate(async ([a, fs_, d]) => {
    window.qtApi.seekTo(a); document.getElementById('qtplay').click();
    await new Promise(r => setTimeout(r, d));
    const s = window._session, an = s.ctx.createAnalyser(); an.fftSize = 8192; an.smoothingTimeConstant = 0; s.master.connect(an);
    await new Promise(r => setTimeout(r, 350));
    const b = new Float32Array(an.frequencyBinCount); an.getFloatFrequencyData(b);
    document.getElementById('qtplay').click(); an.disconnect();
    const hz = s.ctx.sampleRate / 8192;
    return fs_.map(f => { const i = Math.round(f / hz); return Math.round(Math.max(...b.slice(i - 2, i + 3))); });
  }, [from, freqs, after]);
  const label = () => w.$eval('#qtwatch', e => e.textContent + (e.classList.contains('on') ? '|on' : ''));
  try {
    await w.waitForFunction(() => window.ClipAudio);
    await w.evaluate(async () => { await T.settingsSet({ editSave: 'auto' }); L.editSave = 'auto'; const P = window.ClipAudio.Session.prototype, play = P.play; P.play = function (...a) { window._session = this; return play.apply(this, a); }; });
    await w.click('#libgrid .clip >> nth=0'); await w.waitForSelector('#qt.on'); await wait(1500);
    check(await pic() > 0 && await label() === '', 'starts at normal speed');
    let v = await pace(1);
    check(Math.abs(v - 1) < 0.08, 'normal', v);
    await w.keyboard.press('Shift+Comma'); await wait(60);
    check(await label() === '0.75×|on' && /0\.75/.test(await w.$eval('#qtflash', e => e.textContent)), 'Shift+, is one step slower and shows it', await label());
    await w.keyboard.press('Shift+Comma'); await wait(60);
    v = await pace(1);
    check(await label() === '0.5×|on' && Math.abs(v - 0.5) < 0.05, 'half speed plays at half speed', v);
    let [lo, mid, hi] = await hear(2, [220, 440, 880]);
    check(mid > -60 && hi > -60 && lo < mid - 25, 'the sound keeps its pitch', [lo, mid, hi]);

    // while it plays: it carries on from the same place
    const jump = await w.evaluate(async () => {
      window.qtApi.seekTo(3); document.getElementById('qtplay').click(); await new Promise(r => setTimeout(r, 500));
      const a = window.qtApi.t(); window.qtApi.watch(1); await new Promise(r => setTimeout(r, 100));
      const b = window.qtApi.t(); document.getElementById('qtplay').click(); return b - a;
    });
    check(jump > -0.05 && jump < 0.25, 'changed while playing, it goes on from there', jump);
    for (let i = 0; i < 5; i++) await w.keyboard.press('Shift+Period');
    check(await label() === '2×|on', 'Shift+. goes up to 2x', await label());
    v = await pace(1);
    check(Math.abs(v - 2) < 0.15, 'double speed', v);

    // the button's menu
    await w.click('#qtwatch'); await wait(200);
    const items = await w.$$eval('#ctxmenu button', b => b.map(x => x.textContent));
    check(items[0] === 'Only while you watch' && items.length === 7, 'the menu says what it is for', items);
    await w.click('#qtwatch'); await wait(150);
    check(await w.$eval('#ctxmenu', e => e.hidden), 'clicking the button again closes it');
    await w.click('#qtwatch'); await w.click('#ctxmenu >> text="0.5×"'); await wait(150);
    check(await label() === '0.5×|on', 'a speed picked there');

    // nothing made or saved changes
    check(await w.$eval('#qtlen', e => e.textContent) === '0:12.00' && await w.$eval('#qtspeed .chip.on', e => e.textContent) === '1×', "the length and the clip's own speed stay");
    check(await w.evaluate(() => !L.data.clips[0].edit), 'nothing is saved with the clip');
    const out = await w.evaluate(() => T.qtExport({ path: window.qtActivePath(), start: 0, end: 4, as: 'video', dest: 'temp', audio: {}, fx: null, speed: 1 }));
    check(out.ok && Math.abs(+probe(out.out).format.duration - 4) < 0.1, 'a copy is as long as ever', out);

    // with the clip's own speed, a speed part and an added sound
    await w.click('#qtspeed .chip >> text="2×"'); await wait(300);
    v = await pace(1);
    check(Math.abs(v - 1) < 0.08, 'half of double is normal', v);
    await w.click('#qtspeed .chip >> text="1×"'); await wait(200);
    await w.keyboard.press('e'); await wait(400);
    await w.evaluate(p => { window.qtApi.seekTo(6); return window.qtDropFile(p); }, tone); await wait(700);
    // the 2 s sound at 6 s: at half speed it's heard for 4 s, at its own pitch
    const near = await hear(5, [2500], 900), inn = await hear(6, [1250, 2500], 2600), past = await hear(8.2, [2500], 500);
    check(near[0] < -70 && inn[1] > -60 && inn[0] < inn[1] - 25 && past[0] < -70, 'an added sound is slowed with it and stays in its place', [near, inn, past]);
    await w.evaluate(() => { const s = window.qtFx.state(); s.layers = [{ id: 'sp1', type: 'speed', start: 1, end: 5, rate: 2, mute: false, ease: false, track: 0 }]; window.qtFx.setState(s); }); await wait(500);
    v = await pace(1.2, 1200);
    check(Math.abs(v - 1) < 0.08, 'a 2x part at half speed', v);

    // full screen has it too
    check(await label() === '0.5×|on', 'still on after all that');
    await w.keyboard.press('f'); await wait(500);
    check(await w.$eval('#fswatch', e => e.textContent + e.classList.contains('on')) === '0.5×true', 'full screen shows it');
    await w.keyboard.press('Shift+Period'); await wait(100);
    check(await w.$eval('#fswatch', e => e.textContent) === '0.75×', 'and the keys work there');
    await w.click('#fswatch'); await wait(200);
    check(await w.evaluate(() => { const b = document.querySelector('#ctxmenu button:last-child').getBoundingClientRect(); return !!document.elementFromPoint(b.x + 20, b.y + 8).closest('#ctxmenu'); }), 'its menu opens over the picture');
    await w.keyboard.press('Escape'); await wait(150);
    check(await w.evaluate(() => document.getElementById('ctxmenu').hidden && window.qtFull()), 'Esc closes the menu, not full screen');
    await w.keyboard.press('f'); await wait(400);

    // the next clip plays normally; one without sound follows its own clock
    await w.evaluate(p => window.qtActivatePath(p) || window.openQuickTrim(L.data.clips.find(c => c.path === p)), mute); await wait(1800);
    check(await label() === '', 'the next clip is at normal speed');
    v = await pace(1);
    check(Math.abs(v - 1) < 0.08, 'and plays so', v);
    await w.keyboard.press('Shift+Comma'); await w.keyboard.press('Shift+Comma');
    v = await pace(1);
    check(Math.abs(v - 0.5) < 0.05, 'a clip without sound at half speed', v);
    check(!errs.length, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e.stack || e).slice(0, 600)); }
  await app.close();
  done();
})();
