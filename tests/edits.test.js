// Edit's small print, on a clip made in tests/out: added sounds that can't be played or are gone, volume
// curves kept by cuts, zooms and speed parts with no room, time boxes left alone, drawings with speed parts,
// Replace original failing with changes not saved yet, a double-click on Export, the plain player.
const { OUT, FF, launch, checker } = require('./helpers.js');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { check, done } = checker('edits');

const LIB = path.join(OUT, 'editslib'), G = path.join(LIB, 'Deadlock'), SND = path.join(OUT, 'editslib-sounds');
const clip = n => path.join(G, n + '.mp4'), sound = n => path.join(SND, n);
const ff = args => execFileSync(FF, ['-v', 'error', '-y', ...args]);
function makeFiles() {
  for (const d of [LIB, SND]) fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(G, { recursive: true }); fs.mkdirSync(SND, { recursive: true });
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=60:d=8', '-f', 'lavfi', '-i', 'sine=f=440:d=8', '-map', '0', '-map', '1', '-c:v', 'libx264', '-preset', 'veryfast', '-g', '60', '-bf', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    '-metadata:s:a:0', 'handler_name=SoundHandle', clip('a')]);
  const b = fs.readFileSync(clip('a')), end = b.lastIndexOf('moov') - 4;
  b.fill(0, Math.round(end * 0.5), end); // half of it damaged
  fs.writeFileSync(clip('damaged'), b);
  fs.copyFileSync(clip('a'), clip('plain'));
  for (const [f, c] of [['a.wma', 'wmav2'], ['a.wav', 'pcm_s16le']]) ff(['-f', 'lavfi', '-i', 'sine=f=880:d=6', '-ar', '44100', '-ac', '2', '-c:a', c, sound(f)]);
}

(async () => {
  makeFiles();
  const { app, w, ex } = await launch({ name: 'edits', library: [LIB] });
  w.setDefaultTimeout(8000);
  const wait = ms => w.waitForTimeout(ms);
  const mode = m => w.evaluate(async m => { await T.settingsSet({ editSave: m }); L.editSave = m; }, m);
  const open = async n => {
    await w.evaluate(p => window.openQuickTrim(L.data.clips.find(c => c.path === p)), clip(n));
    await w.waitForFunction(p => window.qtActivePath() === p && document.getElementById('qtstage').dataset.renderer && document.getElementById('qttot').textContent !== '0:00.00', clip(n)); await wait(600);
  };
  const dirty = () => w.$eval('#qtsave-btn', e => e.classList.contains('dirty'));
  // (with unsaved changes, leaving would ask)
  const home = async () => { if (await dirty()) { await w.click('#qtsave-btn'); await wait(500); } await w.evaluate(() => window.qtHide()); await wait(300); };
  const edit = async () => { if (!await w.evaluate(() => document.body.classList.contains('editlevel'))) { await w.click('#qtedit-btn'); await wait(300); } };
  const st = async () => (await w.evaluate(() => window.qtFx.state())) || { layers: [], sounds: [], vpts: {} };
  const fx = o => ({ crop: null, layers: [], sounds: [], vpts: {}, fades: {}, vtracks: [{}], atracks: [{}], cuts: {}, ...o });
  const set = async o => { await w.evaluate(f => window.qtFx.setState(f), fx(o)); await wait(300); };
  const seed = (n, f) => w.evaluate(async ([p, fx]) => { const e = { in: 0, out: 8, dur: 8, audio: {}, fx }; await T.qtEdit(p, e); L.data.clips.find(c => c.path === p).edit = e; }, [clip(n), f]);
  const blocks = () => w.$$eval('#qttracks .trow.a .trk-b', x => x.length);
  const snd = { id: 'g1', path: sound('a.wav'), name: 'a.wav', dur: 6, at: 0, from: 0, to: 6, vol: 1, mute: false, pts: [[0, 0], [6, 2]], track: 0 };
  const curve = (p, t) => { const i = p.findIndex(x => x[0] >= t - 1e-6); if (i < 0) return p[p.length - 1][1]; if (!i) return p[0][1]; const [a, b] = [p[i - 1], p[i]]; return a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0]); };
  const near = (a, b, d = 0.02) => Math.abs(a - b) <= d;
  try {
    await mode('auto');
    await open('a'); await edit();

    // a sound the player can't read is still added, and doesn't get in the way of the next one
    await w.evaluate(p => Promise.resolve(window.qtDropFile(p, null, null)).catch(() => {}), sound('a.wma')); await wait(800);
    check((await st()).sounds.length === 1 && await blocks() === 1, 'a WMA sound shows on the timeline', [(await st()).sounds.length, await blocks()]);
    check(/can't be played here/.test(await w.textContent('#qtstatus')), 'and it says it can only be heard in the export', await w.textContent('#qtstatus'));
    await w.evaluate(p => Promise.resolve(window.qtDropFile(p, null, null)).catch(() => {}), sound('a.wav')); await wait(600);
    check((await st()).sounds.length === 2 && await blocks() === 2, 'a sound added after it shows too', [(await st()).sounds.length, await blocks()]);
    await home(); await open('a');
    const vol = await w.evaluate(() => document.getElementById('qtmsg').textContent + '|' + document.getElementById('qtstatus').textContent);
    check(/can't be played here/.test(vol) && !/No sound|can't be previewed/.test(vol), 'opening the clip again only the WMA is left out', vol);
    await home();

    // cutting a sound or dragging its start keeps the volume line where it was
    await seed('a', fx({ sounds: [snd] }));
    await open('a'); await edit();
    await w.evaluate(() => { window.qtFx.select('g1'); window.qtApi.seekTo(3); }); await wait(200);
    await w.keyboard.press('Control+k'); await wait(400);
    let s = (await st()).sounds.sort((a, b) => a.at - b.at);
    check(s.length === 2 && near(curve(s[0].pts, 2.9), 0.967) && near(curve(s[1].pts, 0), 1) && near(curve(s[1].pts, 2), 1.667), "splitting a sound doesn't change its volume line", s.map(x => x.pts));
    await set({ sounds: [{ ...snd, at: 1 }] });
    const r = await w.$eval('#qttracks .trk-b[data-id="g1"]', e => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; });
    await w.mouse.move(r.l + 2, r.t + r.h / 2); await w.mouse.down(); await w.mouse.move(r.l + r.w / 4, r.t + r.h / 2, { steps: 4 }); await w.mouse.move(r.l + r.w / 3, r.t + r.h / 2, { steps: 4 }); await w.mouse.up(); await wait(400);
    s = (await st()).sounds;
    check(s[0].from > 1.5 && near(curve(s[0].pts, 0), s[0].from / 3, 0.03), 'nor does dragging its start', s.map(x => [x.from, x.pts]));

    // no room for another zoom or speed part: it says so instead of putting one on top
    for (const [type, extra] of [['zoom', { box: { x: 0.2, y: 0.2, w: 0.6, h: 0.6 }, ein: 0.3, eout: 0.3 }], ['speed', { rate: 2 }]]) {
      await set({ layers: [{ id: 'z1', type, start: 0, end: 8, ...extra }] });
      await w.evaluate(t => window.qtFx.useAsset('fx:' + t), type); await wait(250);
      const l = (await st()).layers;
      check(l.length === 1 && /there already/.test(await w.textContent('#qtstatus')), `a second ${type} isn't put on top of the first`, l.map(x => [x.start, x.end]));
    }
    // the export can't zoom deeper than 10x, so the editor doesn't either
    await set({ layers: [{ id: 'z1', type: 'zoom', start: 0, end: 8, box: { x: 0.4, y: 0.4, w: 0.11, h: 0.11 }, ein: 0, eout: 0 }] });
    await w.evaluate(() => { window.qtFx.select('z1'); window.qtApi.seekTo(4); }); await wait(200);
    await w.click('#qtfxprops .btn >> text=Add Step at Playhead'); await wait(300);
    const steps = ((await st()).layers[0] || {}).steps || [];
    check(steps.length === 1 && steps[0].box.w >= 0.0999, 'a zoom step stops at 10x', steps);

    // clicking into a time box and out again changes nothing
    const t1 = { id: 't1', type: 'text', track: 0, text: 'a', x: 0.5, y: 0.5, size: 0.1, color: '#ffffff', style: 'none', start: 1.0167, end: 3.0167 };
    await set({ layers: [t1] });
    await w.evaluate(() => window.qtFx.select('t1')); await wait(200);
    await w.click('#qtfxprops .fx-times input >> nth=0'); await w.click('#qtfxprops .fx-times input >> nth=1'); await wait(100); await w.evaluate(() => document.activeElement.blur()); await wait(300);
    const t = (await st()).layers[0];
    check(t.start === t1.start && t.end === t1.end, "leaving a text's From and To as they are keeps its times", [t.start, t.end]);

    // a drawing covers the whole trim on the timeline, slowed parts and all
    await set({ layers: [{ id: 'sp', type: 'speed', start: 1, end: 7, rate: 0.5, ease: false }] });
    await w.evaluate(() => { window.qtFx.select(null); window.qtApi.seekTo(6.5); window.qtFx.useAsset('fx:draw'); }); await wait(300);
    const d = (await st()).layers.find(l => l.type === 'draw');
    check(d && near(d.start, 0) && near(d.end, 14, 0.1), 'a new drawing lasts as long as the slowed clip', d && [d.start, d.end]);
    await w.keyboard.press('Escape');

    // undo on a clip with a sound whose file is gone
    await home();
    await seed('a', fx({ sounds: [{ ...snd, path: sound('gone.wav') }] }));
    await open('a'); await edit();
    const errs = []; w.on('pageerror', e => errs.push(String(e)));
    await w.evaluate(() => window.qtFx.useAsset('text:title')); await wait(600);
    await w.evaluate(() => document.getElementById('qtundo').click()); await wait(500);
    await w.evaluate(() => document.getElementById('qtredo').click()); await wait(500);
    const miss = await w.evaluate(() => window.qtFx.sounds().map(x => !!x.missing));
    check(!errs.length && miss.length === 1 && miss[0], 'after undo and redo a missing sound is still known to be missing', { errs, miss });
    await home();

    // opening a sound's volume slider is not a change
    await seed('a', fx({ sounds: [snd] }));
    await mode('manual');
    await open('a'); await edit();
    await w.evaluate(() => [...document.querySelectorAll('#qtaudio .qt-aname')].pop().click()); await wait(200);
    for (let i = 0; i < 2; i++) { await w.evaluate(() => document.querySelector('#qtaudio .qt-amute').click()); await wait(400); }
    check(!await dirty(), "opening a sound's volume slider isn't an unsaved change");
    await home();

    // Replace original fails: what wasn't saved yet is still there, and undo still works
    await open('damaged'); await edit();
    await w.evaluate(() => { document.getElementById('qtout').focus(); document.getElementById('qtout').value = '0:07.00'; document.getElementById('qtout').blur(); }); await wait(400);
    await set({ vpts: { game: [[1, 0.5], [2, 1.5]] } }); await wait(500);
    const key = Object.keys((await st()).vpts)[0];
    check(key && await dirty(), 'there is an unsaved change', key);
    await w.click('#qtmore'); await wait(200);
    await w.click('#ctxmenu >> text=Replace original'); await wait(300);
    await w.click('button:text-is("Replace")');
    await w.waitForFunction(() => /Couldn't replace it/.test(document.getElementById('qt').textContent), null, { timeout: 25000 }).catch(() => {});
    await wait(500);
    check(/left as it was/.test(await w.textContent('#qt')), 'Replace original says the original was left as it was');
    check(((await st()).vpts[key] || []).length === 2 && await dirty(), "a failed Replace original keeps what wasn't saved", (await st()).vpts);
    check(!await w.$eval('#qtundo', e => e.disabled), 'and undo');
    await home();

    // a double-click on Export makes one file
    await mode('auto');
    await open('a'); await wait(300);
    await app.evaluate(({ ipcMain }) => { // counts how often an export is asked for
      const m = ipcMain._invokeHandlers, f = m.get('qt-export');
      global.exportsAsked = 0; m.set('qt-export', (...a) => { global.exportsAsked++; return f(...a); });
    });
    await w.evaluate(() => { const b = document.getElementById('qtsave'); b.click(); b.click(); });
    await wait(500); await w.waitForFunction(() => !document.getElementById('qt').classList.contains('busy')); await wait(500);
    const asked = await app.evaluate(() => global.exportsAsked), made = fs.readdirSync(ex);
    check(asked === 1 && made.length === 1, 'a double-click on Export exports once', [asked, made]);
    await home();

    // a clip only the plain player can show: Edit used to freeze the app, asking for pictures it can't make
    await w.evaluate(() => { VideoDecoder.isConfigSupported = async () => ({ supported: false }); window.VideoDecoder = undefined; });
    await open('plain');
    const kind = await w.$eval('#qtstage', e => e.dataset.renderer);
    w.evaluate(() => document.getElementById('qtedit-btn').click()).catch(() => {});
    await wait(1500);
    const alive = await Promise.race([w.evaluate(() => document.body.classList.contains('editlevel')), new Promise(r => setTimeout(() => r('frozen'), 6000))]);
    check(alive === true, 'Edit works with the plain player', [kind, alive]);
    if (alive === 'frozen') app.process().kill('SIGKILL');
  } catch (e) { check(false, 'ran to the end', String(e.stack).slice(0, 400)); }
  await Promise.race([app.close().catch(() => {}), new Promise(r => setTimeout(r, 8000))]);
  done();
  process.exit(process.exitCode || 0);
})();
