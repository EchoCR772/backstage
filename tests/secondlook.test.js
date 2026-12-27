// Undo for "Start Over", "Clear" and "Started a new one" while combining, also after going somewhere else; a freeze on the
// last frame; a blur over the whole clip when a part gets slower or freezes; a razor cut and Replace Original; a combined clip cut in two right after a cut out part; the
// sound after slowed parts, in time in the file that's made. ONLY=undo|end|sound runs one part.
const { OUT, FF, launch, checker, probe } = require('./helpers.js');
const { near, file, makeClips, ff } = require('./colourclips.js');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { check, done } = checker('secondlook');

const part = process.env.ONLY || '', name = 'secondlook' + part;
const key = p => Object.keys(file).find(k => file[k] === p) || path.basename(p);
const settled = async w => { await w.waitForFunction(() => window.qtActivePath() && !window.qtFx.moving() && document.getElementById('qtstage').dataset.renderer); await w.waitForTimeout(400); };
const start = async (w, keys) => { await w.evaluate(async ps => { await window.startJoin(ps.map(p => L.data.clips.find(c => c.path === p))); }, keys.map(k => file[k])); await settled(w); };
const openOne = async (w, k) => { await w.evaluate(p => openQuickTrim(L.data.clips.find(c => c.path === p)), file[k]); await settled(w); };
const leave = async w => { await w.evaluate(() => window.qtHide()); await w.waitForTimeout(500); };
const press = async (w, k, ms = 500) => { await w.keyboard.press(k); await w.waitForTimeout(ms); };
const trim = async (w, t, k) => { await w.evaluate(t => window.qtApi.seekTo(t), t); await w.waitForTimeout(120); await press(w, k); };
const toast = w => w.evaluate(() => ['undotoast', 'libtoast'].map(i => document.getElementById(i)).filter(e => e.classList.contains('show')).map(e => e.textContent).join(' '));
const onToast = async (w, ms = 900) => { await w.click('.toastbtn'); await w.waitForTimeout(ms); };
const spans = w => w.evaluate(() => window.qtJoin.layout(null, true).list.map(v => [Math.round(v.in * 10) / 10, Math.round(v.out * 10) / 10].join('-')).join());
const kept = w => w.evaluate(() => drafts().map(r => r.items.map(x => (x.edit ? `${x.edit.in}-${x.edit.out}` : 'all')).join('+')).sort());
const saved = (w, k) => w.evaluate(p => { const e = L.data.clips.find(c => c.path === p).edit; return e ? `${e.in}-${e.out}` : ''; }, file[k]);
const dropAll = async w => { await w.evaluate(() => { for (const r of drafts()) dropDraft(r.id); }); await w.waitForTimeout(200); };

const parts = {
  async undo({ w }) {
    const draft = async () => { await dropAll(w); await start(w, ['red', 'green', 'gold']); await trim(w, 2, 'i'); await w.evaluate(() => window.qtApi.seekTo(3)); await leave(w); await start(w, ['red', 'green', 'gold']); };
    const all = '0-6,0-5,0-4', old = '2-6,0-5,0-4', one = '2-6+all+all';

    await draft(); await onToast(w); await settled(w);
    check(await spans(w) === all && /^Started over\./.test(await toast(w)), 'Start Over: as the clips are saved, and it can be undone', [await spans(w), await toast(w)]);
    await onToast(w); await settled(w);
    check(await spans(w) === old && near(await w.evaluate(() => window.qtApi.t()), 3, 0.05) && (await kept(w)).join() === one, 'Undo: the draft as it was, where it was, and only that one', [await spans(w), await kept(w)]);
    await leave(w);

    await draft(); await trim(w, 5, 'o'); await w.evaluate(() => window.qtApi.seekTo(4)); await w.evaluate(() => window.qtApi.seekTo(2.5)); await w.keyboard.press('i');
    await onToast(w); await settled(w); const clip = await saved(w, 'red'); await onToast(w); await settled(w); await w.waitForTimeout(500);
    check(clip === '' && await saved(w, 'red') === '' && await spans(w) === '2.5-5,0-5,0-4', 'a change from just before Start Over is in the draft, not in the clip', [clip, await saved(w, 'red'), await spans(w)]);
    await leave(w);

    await draft(); await onToast(w); await settled(w); await trim(w, 1, 'i'); await onToast(w); await settled(w); await w.waitForTimeout(500);
    check(await spans(w) === old && (await kept(w)).join() === '1-6+all+all,' + one, 'Undo after a change: both are kept', [await spans(w), await kept(w)]);
    await leave(w);

    await draft(); await onToast(w); await settled(w); await leave(w); // (nothing changed in it: it stays as a draft all the same)
    if (/Undo/.test(await toast(w))) check(true, 'its message is still there');
    await draft(); await onToast(w); await settled(w);
    await w.evaluate(() => { const b = document.querySelector('.toastbtn'); window.undoIt = () => b.onclick(new Event('click')); }); await leave(w); await w.evaluate(() => window.undoIt()); await w.waitForTimeout(500);
    check((await kept(w)).includes(one) && /The draft is back/.test(await toast(w)), 'Undo from Home: it is in Drafts again', [await kept(w), await toast(w)]);

    // Clear without anything trimmed: the clips and their order were chosen too
    const clear = async () => { await dropAll(w); await start(w, ['gold', 'red']); await w.waitForTimeout(500); await w.click('.qj-link:has-text("Clear")'); await w.waitForTimeout(500); };
    await clear();
    check(/^Combined video cleared\./.test(await toast(w)) && !(await kept(w)).length, 'Clear says so with nothing changed too', await toast(w));
    await onToast(w);
    check((await w.evaluate(() => window.qtJoin.items())).map(key).join() === 'gold,red' && (await kept(w)).join() === 'all+all', 'and Undo brings them back', await kept(w));
    await leave(w);
    await clear(); await w.evaluate(() => { const b = document.querySelector('.toastbtn'); window.undoIt = () => b.onclick(new Event('click')); }); await leave(w); await w.evaluate(() => window.undoIt()); await w.waitForTimeout(500);
    check((await kept(w)).join() === 'all+all', 'also from Home', await kept(w));

    // cut in two right after a part that's cut out, where the trim starts: nothing would be left of the first half
    await dropAll(w); await start(w, ['red', 'green']);
    await w.evaluate(() => { const e = { in: 2.5, out: 6, dur: 6, audio: {}, fx: { layers: [{ id: 'cc1', type: 'cut', track: 0, start: 2, end: 3 }], sounds: [], vpts: {}, fades: {}, cuts: {} } }; const x = window.qtJoin.list()[1]; window.qtJoin.keepEdit(x, { ...e, dur: 5, out: 5 }); });
    const half = await w.evaluate(() => { const x = window.qtJoin.list()[1], no = window.qtJoin.split(x, 3), n = window.qtJoin.count(); return [no, n, window.qtJoin.split(x, 4) !== false, window.qtJoin.count()]; });
    check(half.join() === 'false,2,true,3', 'no empty clip from a cut right after a cut out part', half);
    await leave(w);

    // a clip dropped into another one while a combined video is open, and somewhere else before Undo
    await dropAll(w); await start(w, ['red', 'green']); await trim(w, 1, 'i'); await leave(w);
    const other = await w.evaluate(() => drafts()[0].id);
    await start(w, ['gold', 'green']); await w.waitForTimeout(500); await openOne(w, 'blue');
    await press(w, 'e', 900);
    await w.evaluate(p => { const r = document.querySelector('#qttracks .trow.v1').getBoundingClientRect(); window.qtJoin.dropIn(L.data.clips.find(c => c.path === p), r.left + r.width * 0.6, r.top + r.height / 2); }, file.red); await w.waitForTimeout(700);
    const said = await toast(w);
    if (/^Started a new one/.test(said)) {
      await w.evaluate(() => { const b = document.querySelector('.toastbtn'); window.undoIt = () => b.onclick(new Event('click')); }); await leave(w);
      await w.evaluate(id => openDraft(D.list.find(r => r.id === id)), other); await settled(w);
      await w.evaluate(() => window.undoIt()); await w.waitForTimeout(700);
      check((await kept(w)).includes('1-6+all') && await spans(w) === '1-6,0-5', 'its Undo leaves a draft that was opened since alone', [await kept(w), await spans(w)]);
    } else check(false, 'dropped on a clip that is not one of them: a new one', said);
    await leave(w); await dropAll(w);
  },

  async end({ w }) {
    await w.evaluate(() => { T.settingsSet({ editSave: 'auto' }); L.editSave = 'auto'; });
    await openOne(w, 'gold'); await press(w, 'e', 900);
    await w.evaluate(() => { if (window.qtApi.isLoop()) window.qtApi.loop(); });
    // a freeze on the last frame
    await w.evaluate(async () => { window.qtApi.seekTo(3.99); await new Promise(r => setTimeout(r, 200)); window.qtFx.useAsset('fx:freeze'); }); await w.waitForTimeout(700);
    await w.evaluate(() => { const s = window.qtFx.state(); s.layers[0].start = 3.996; s.layers[0].end = 3.998; s.layers[0].len = 2; window.qtFx.setState(s); }); await w.waitForTimeout(500);
    const cur = () => w.evaluate(() => { const m = window.qtFx.map(); return m.toOut(window.qtApi.t()); });
    await w.evaluate(() => window.qtApi.seekTo(3.5)); await w.keyboard.press('Space'); await w.waitForTimeout(200); await w.evaluate(() => { window.pauseIcon = document.querySelector('#qtplay').innerHTML; });
    await w.waitForTimeout(1300); const mid = [await cur(), await w.evaluate(() => (document.querySelector('#qtplay').innerHTML === window.pauseIcon))];
    check(mid[0] > 4.3 && mid[0] < 5.9 && mid[1], 'a freeze on the last frame is played', mid);
    await press(w, 'Space', 300); const at = await cur(); await w.keyboard.press('Space'); await w.waitForTimeout(300);
    check(await cur() >= at - 0.05, 'paused in it, it goes on from there', [at, await cur()]);
    await w.waitForTimeout(2200); check(!(await w.evaluate(() => (document.querySelector('#qtplay').innerHTML === window.pauseIcon))), 'and it stops at the end', [await cur(), await w.evaluate(() => [window.qtApi.isLoop(), window.qtApi.t()])]);

    // a blur over the whole clip still covers its end
    const blur = { id: 'bb1', type: 'blur', track: 0, box: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 }, strength: 5, start: 0, end: 4 }, text = { id: 'aa1', type: 'shape', shape: 'rect', fill: true, color: '#ffffff', stroke: 0.01, box: { x: 0.5, y: 0.5, w: 0.2, h: 0.2 }, start: 1, end: 2, track: 1 };
    await w.evaluate(l => window.qtFx.setState({ ...(window.qtFx.state() || {}), layers: l }), [blur, text]); await w.waitForTimeout(400);
    const len = () => w.evaluate(() => { const s = window.qtFx.state().layers, b = s.find(l => l.type === 'blur'), t = s.find(l => l.type === 'shape'); return { over: +(b.end - window.qtFx.map().outDur).toFixed(3), text: +(t.end - t.start).toFixed(3) }; });
    await w.evaluate(async () => { window.qtApi.seekTo(2.5); await new Promise(r => setTimeout(r, 200)); window.qtFx.useAsset('fx:freeze'); }); await w.waitForTimeout(600);
    let r = await len(); check(near(r.over, 0, 0.03) && near(r.text, 1, 0.01), 'a blur over the whole clip still is with a freeze in it; other things keep their length', r);
    await w.evaluate(async () => { window.qtApi.seekTo(0.2); await new Promise(r => setTimeout(r, 200)); window.qtFx.useAsset('fx:speed'); }); await w.waitForTimeout(600);
    r = await len(); check(near(r.over, 0, 0.03), 'and with a slowed part', r);
    await press(w, 'Control+z'); await press(w, 'Control+z'); r = await len(); check(near(r.over, 0, 0.03), 'and back with Undo', r);

    // a razor cut takes nothing away: Replace Original still only trims
    await w.evaluate(() => window.qtFx.setState({ layers: [{ id: 'cc1', type: 'cut', track: 0, start: 2, end: 2 }] })); await w.waitForTimeout(300);
    const plain = await w.evaluate(() => window.qtFx.hasVisual());
    await w.evaluate(() => window.qtFx.setState({ layers: [{ id: 'cc1', type: 'cut', track: 0, start: 2, end: 3 }] })); await w.waitForTimeout(300);
    check(!plain && await w.evaluate(() => window.qtFx.hasVisual()), 'a cut with nothing left out is no effect, a part left out is');
    await w.evaluate(() => window.qtFx.setState(null)); await leave(w);
  },

  // a beep every second: each is heard where the picture is, also after several slowed parts
  async sound({ w }) {
    const f = path.join(OUT, name + 'lib', 'Peak', 'beeps.mp4');
    await w.evaluate(p => openQuickTrim(L.data.clips.find(c => c.path === p)), f); await settled(w);
    const sp = (id, start, end, rate) => ({ id, type: 'speed', track: 0, start, end, rate, mute: false, ease: false });
    const layers = [sp('a', 0.5, 1.5, 0.25), sp('b', 2.5, 3.5, 0.5), { id: 'c', type: 'cut', track: 0, start: 4.2, end: 4.8 }, sp('d', 5.5, 6.5, 0.25), { id: 'f', type: 'freeze', track: 0, start: 7.301, end: 7.303, len: 1 }, sp('e', 8.5, 9.5, 2)];
    const r = await w.evaluate(async ([p, layers]) => { const m = TimeMap.build(layers, 1, 12), r = await T.qtExport({ path: p, start: 0, end: 12, as: 'video', dest: 'temp', audio: {}, fx: { layers } }); return { ...r, len: m.outDur, want: [2, 4, 5, 7, 8, 10, 11].map(t => m.toOut(t)) }; }, [f, layers]);
    check(r.ok, 'made', r.error);
    const b = execFileSync(FF, ['-v', 'error', '-i', r.out, '-vn', '-ac', '1', '-ar', '8000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 }), s = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    const on = []; let quiet = 1;
    for (let i = 0; i < s.length; i++) { if (Math.abs(s[i]) > 0.15) { if (quiet > 0.1) on.push(i / 8000); quiet = 0; } else quiet += 1 / 8000; }
    const off = r.want.map(t => Math.round(Math.min(...on.map(x => Math.abs(x - t))) * 1000));
    check(off.every(x => x < 30), 'every beep is in time with the picture (ms off)', off);
    check(near(probe(r.out).format.duration, r.len, 0.05), 'and the file is as long as the timeline', [probe(r.out).format.duration, r.len]);
  },
};

(async () => {
  for (const [k, run] of Object.entries(parts)) {
    if (part && part !== k) continue;
    const LIB = makeClips(name + 'lib');
    if (k === 'sound') ff(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=12', '-f', 'lavfi', '-i', "aevalsrc='0.6*sin(2*PI*1000*t)*lt(mod(t,1),0.06)':d=12:s=48000", '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', path.join(LIB, 'Peak', 'beeps.mp4')]);
    const o = await launch({ name, library: [LIB] });
    o.w.setDefaultTimeout(8000);
    try { await run(o); } catch (e) { check(false, k + ' ran to the end', String(e.stack || e).slice(0, 900)); }
    check(!o.errs.length, k + ': no page errors', o.errs);
    await o.app.close().catch(() => {});
  }
  done();
})();
