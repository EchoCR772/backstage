// Combining, drafts, cut out parts and undo where they meet, on clips made in tests/out: a clip of an open draft renamed
// outside the app, deleted next to one that's missing, or shorter than it was; drafts exported from their card while
// they're open; the pictures drafts use; Put Back for a clip a draft uses; a trim moved to where everything is cut out;
// undo past opening Edit; effects dropped on another combined clip. ONLY=moved|order|short|pictures|cut|drop runs one part.
const { OUT, launch, checker, probe } = require('./helpers.js');
const { near, file, makeClips, ff } = require('./colourclips.js');
const fs = require('fs');
const path = require('path');
const { check, done } = checker('latefixes');

const part = process.env.ONLY || '', LIB = makeClips('latefixeslib' + part), name = 'latefixes' + part;
const key = p => Object.keys(file).find(k => file[k] === p) || path.basename(p);
const settled = async w => { await w.waitForFunction(() => window.qtActivePath() && !window.qtFx.moving() && document.getElementById('qtstage').dataset.renderer); await w.waitForTimeout(400); };
const start = async (w, keys) => { await w.evaluate(async ps => { await window.startJoin(ps.map(p => L.data.clips.find(c => c.path === p))); }, keys.map(k => file[k])); await settled(w); };
const openOne = async (w, k) => { await w.evaluate(p => openQuickTrim(L.data.clips.find(c => c.path === p)), file[k]); await settled(w); };
const leave = async w => { await w.evaluate(() => window.qtHide()); await w.waitForTimeout(500); };
const reload = async w => { await w.evaluate(async () => { L.dirty = true; await loadLibrary(); }); await w.waitForTimeout(600); };
const items = async w => (await w.evaluate(() => window.qtJoin.items())).map(key).join();
const press = async (w, k, ms = 500) => { await w.keyboard.press(k); await w.waitForTimeout(ms); };
const trim = async (w, t, k) => { await w.evaluate(t => window.qtApi.seekTo(t), t); await w.waitForTimeout(120); await press(w, k); };
const stored = ud => Object.values(JSON.parse(fs.readFileSync(path.join(ud, 'combined.json'), 'utf8')));
const order = ud => stored(ud).map(r => r.items.map(x => key(x.path)).join());
const toast = w => w.evaluate(() => ['undotoast', 'libtoast'].map(i => document.getElementById(i)).filter(e => e.classList.contains('show')).map(e => e.textContent).join(' '));
const again = async w => { await w.evaluate(() => openDraft(drafts()[0])); await settled(w); };
const dropAll = w => w.evaluate(() => { for (const r of drafts()) dropDraft(r.id); });

const parts = {
  async moved({ w, app, ud }) {
    for (const level of ['trim', 'edit']) {
      await start(w, ['red', 'green', 'gold']);
      if (level === 'edit') await press(w, 'e', 900);
      await trim(w, 2, 'i');
      const to = path.join(LIB, 'Peak', `moved-${level}.mp4`); fs.renameSync(file.green, to); file.green = to;
      await reload(w);
      await trim(w, 3, 'i');
      // (in Edit the file is being read: its new name counts once it's closed)
      check((await items(w)).split(',').length === 3, `renamed outside the app while its draft is open (${level}): still in it`, await items(w));
      await leave(w); await reload(w);
      check(order(ud).join() === 'red,green,gold' && await w.evaluate(() => draftClips(drafts()[0]).every(Boolean)), 'and in the draft', order(ud));
      await dropAll(w);
    }
    // a finished one, only looked at: a clip's new name is no change
    await start(w, ['red', 'gold']); await w.waitForTimeout(500); await leave(w);
    await w.evaluate(async () => { await makeDraft(drafts()[0], 'save'); });
    check(await w.evaluate(() => drafts().length) === 0, 'exported: no draft');
    await w.evaluate(() => { const r = D.list.find(r => r.done); window.openCombined(r); }); await settled(w);
    const to = path.join(LIB, 'Destiny 2', 'moved-gold.mp4'); fs.renameSync(file.gold, to); file.gold = to;
    await reload(w); await leave(w);
    check(await w.evaluate(() => drafts().length) === 0, 'a clip renamed while a finished one is looked at makes no draft', order(ud));

    // exported from its card and changed in the editor meanwhile
    const slow = ms => app.evaluate(({ ipcMain }, ms) => { const m = ipcMain._invokeHandlers, f = global.realJoin = global.realJoin || m.get('qt-join'); m.set('qt-join', async (...a) => { const r = await f(...a); await new Promise(x => setTimeout(x, ms)); return r; }); }, ms);
    await slow(4500);
    await start(w, ['red', 'green']); await w.waitForTimeout(500); await leave(w);
    await w.evaluate(() => { window.made = makeDraft(drafts()[0], 'save'); });
    await again(w); await trim(w, 2, 'i');
    await w.evaluate(() => window.made); await trim(w, 3, 'i'); await leave(w);
    check(await w.evaluate(() => drafts().length) === 1, 'changed while it was exported from its card: still a draft', stored(ud).map(r => r.done));
    await slow(2500);
    await w.evaluate(() => { window.made = makeDraft(drafts()[0], 'save'); });
    await again(w); await w.evaluate(() => window.made); await leave(w);
    check(await w.evaluate(() => drafts().length) === 0, 'only looked at meanwhile: finished', stored(ud).map(r => r.done));
  },

  async order({ w, ud }) {
    const away = path.join(OUT, name + '-away.mp4');
    await start(w, ['red', 'green', 'blue', 'gold']); await w.waitForTimeout(500); await leave(w);
    fs.renameSync(file.green, away); await reload(w); await again(w);
    check(await items(w) === 'red,blue,gold', 'one of four is missing');
    await w.evaluate(p => { trashClips([L.data.clips.find(c => c.path === p)]); }, file.blue); await w.waitForTimeout(900);
    check(order(ud).join() === 'red,green,blue,gold', 'another one deleted: the draft keeps the order', order(ud));
    await w.click('.toastbtn'); await w.waitForTimeout(700); await press(w, 'i', 700); await leave(w);
    fs.renameSync(away, file.green); await reload(w); await again(w);
    check(await items(w) === 'red,green,blue,gold', 'both back: every clip in its place', await items(w));
    await leave(w);
  },

  // red gets shorter: what runs on over the next clips has to follow
  async short({ w, ud }) {
    await start(w, ['red', 'green']); await press(w, 'e', 900); await w.waitForTimeout(700); await leave(w); await dropAll(w);
    const r = await w.evaluate(p => T.qtReplace({ path: p, start: 0, end: 2 }), file.red);
    check(r.ok, 'the first two seconds take the place of the clip', r); await reload(w);
    await start(w, ['green', 'red', 'gold']);
    await w.evaluate(() => window.qtFx.setState({ ...window.qtFx.state(), layers: [{ id: 'aa1', type: 'shape', shape: 'rect', fill: true, color: '#ffffff', stroke: 0.01, box: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, start: 4, end: 8, track: 0, on: true }] })); await w.waitForTimeout(600);
    const at = await w.evaluate(async () => (await window.qtJoin.forExport()).map(e => ((e && e.fx && e.fx.layers) || []).map(l => [l.start, l.end].join('-')).join()));
    check(at[2].startsWith('0-') && near(+at[2].slice(2), 1, 0.03), 'a box from 4 to 8 s is on the last clip for its first second', at);
    await leave(w); await dropAll(w);

    // Free Up Space, then a draft of the short clip: Put Back would lose its trim
    await w.evaluate(async p => { const e = { in: 1, out: 3, dur: 4, audio: {} }; await T.qtEdit(p, e); }, file.gold); await reload(w);
    const kept = await w.evaluate(p => T.spaceKeep([p]), file.gold);
    check(kept.ok && kept.done.length === 1, 'shortened by Free Up Space', kept); await reload(w);
    const size = fs.statSync(file.gold).size;
    await start(w, ['green', 'gold']); await w.waitForTimeout(500); await leave(w);
    const id = (await w.evaluate(() => T.spaceOriginals())).list[0].id;
    let back = await w.evaluate(id => T.spacePutBack(id), id);
    check(!back.ok && /^A draft uses the shorter clip/.test(back.error) && fs.statSync(file.gold).size === size, 'Put Back leaves a clip that a draft uses', back);
    await dropAll(w); await w.waitForTimeout(400);
    back = await w.evaluate(id => T.spacePutBack(id), id);
    check(back.ok && fs.statSync(file.gold).size > size, 'and works once the draft is gone', back);
  },

  async pictures({ w, app, ud }) {
    const pic = path.join(OUT, name + '.png'), d = path.join(ud, 'fx');
    ff(['-f', 'lavfi', '-i', 'color=red:s=64x64', '-frames:v', '1', pic]);
    await start(w, ['red', 'green']); await press(w, 'e', 900);
    await w.evaluate(p => window.qtDropFile(p), pic); await w.waitForTimeout(900); await leave(w);
    const used = stored(ud)[0].items.flatMap(x => (x.edit && x.edit.fx ? x.edit.fx.layers : [])).map(l => l.file).filter(Boolean).map(f => path.basename(f));
    check(used.length === 1 && fs.existsSync(path.join(d, used[0])), 'a picture in a draft', used);
    await w.evaluate(p => T.qtEdit(p, { in: 1, out: 3, dur: 4, audio: {} }), file.gold); await w.waitForTimeout(800);
    await app.close();
    fs.writeFileSync(path.join(d, 'a'.repeat(40) + '.png'), 'nothing uses it');
    for (const f of fs.readdirSync(d)) fs.utimesSync(path.join(d, f), Date.now() / 1000 - 40 * 86400, Date.now() / 1000 - 40 * 86400);
    const run = await launch({ name, library: [LIB], keepProfile: true });
    for (let i = 0; i < 40 && fs.existsSync(path.join(d, 'a'.repeat(40) + '.png')); i++) await run.w.waitForTimeout(1000); // (20 s after the start)
    check(!fs.existsSync(path.join(d, 'a'.repeat(40) + '.png')), 'pictures nothing uses go after 30 days', fs.readdirSync(d));
    check(fs.existsSync(path.join(d, used[0])), "a draft's picture stays", fs.readdirSync(d));
    return run;
  },

  async cut({ w }) {
    const st = () => w.evaluate(() => ({ in: document.getElementById('qtin').value, out: document.getElementById('qtout').value, cuts: window.qtFx.cutList().length, redo: !document.getElementById('qtredo').disabled }));
    const type = async (id, v) => { await w.click('#' + id); await w.fill('#' + id, v); await press(w, 'Enter'); };
    await openOne(w, 'red');
    await w.evaluate(() => window.qtFx.cutOut(1, 5)); await w.waitForTimeout(500);
    await type('qtin', '0:02.00'); check((await st()).cuts === 1, 'the start inside a cut out part', await st());
    await type('qtout', '0:04.00');
    check((await st()).cuts === 0 && /is back/.test(await w.evaluate(() => document.body.innerText)), 'all of the trim is cut out: it comes back, and it says so', await st());
    const r = await w.evaluate(() => T.qtExport({ path: window.qtActivePath(), as: 'video', dest: 'temp' }));
    check(r.ok && near(probe(r.out).format.duration, 2, 0.05), 'and it exports', r);
    await press(w, 'Control+z');
    check((await st()).cuts === 1 && (await st()).out === '0:06.00', 'Undo: the trim and the cut as they were', await st());
    await leave(w);

    // undo past the first time Edit is opened
    await openOne(w, 'gold');
    await trim(w, 1, 'i'); await trim(w, 2, 'x'); await press(w, 'e'); await press(w, 'e');
    check(!(await w.$('.modal-ov')) && !(await w.evaluate(() => document.body.classList.contains('editlevel'))), 'a look at Edit asks nothing on the way back');
    if (await w.$('.modal-ov')) { await w.click('.modal-ov button:has-text("Discard")'); await w.waitForTimeout(400); }
    await press(w, 'e'); await trim(w, 1.5, 'i');
    for (let i = 0; i < 5; i++) await press(w, 'Control+z', 400);
    check((await st()).cuts === 0 && (await st()).in === '0:00.00' && (await st()).redo, 'Undo goes all the way back', await st());
    for (let i = 0; i < 5; i++) await press(w, 'Control+Shift+z', 400);
    check((await st()).cuts === 1 && (await st()).in === '0:01.50', 'and Redo all the way', await st());
    await press(w, 'e'); if (await w.$('.modal-ov')) await w.click('.modal-ov button:has-text("Discard")');
    await leave(w);

    // a trim that starts right at a freeze has all of it (it's 2 ms of the clip: rounding took a part of it away)
    await w.evaluate(() => { T.settingsSet({ editSave: 'auto' }); L.editSave = 'auto'; });
    const got = [];
    for (const t of [1.21, 1.24, 1.27]) {
      await openOne(w, 'blue'); await press(w, 'e', 900);
      await w.evaluate(async t => { window.qtApi.seekTo(t); await new Promise(r => setTimeout(r, 200)); window.qtFx.useAsset('fx:freeze'); }, t); await w.waitForTimeout(700); await press(w, 'i', 700);
      got.push(await w.evaluate(() => { const c = L.data.clips.find(c => c.path === window.qtActivePath()), l = c.edit.fx.layers[0]; return trimOf(c).len - (4 - l.start + 1); }));
      await w.evaluate(() => window.qtFx.setState(null)); await w.click('#qtreset').catch(() => {}); await leave(w);
      await w.evaluate(async p => { await T.qtEdit(p, null); L.data.clips.find(c => c.path === p).edit = null; }, file.blue);
    }
    check(got.every(d => near(d, 0, 0.01)), 'a trim starting at a freeze keeps all of it', got);
  },

  async drop({ w }) {
    await start(w, ['red', 'green', 'gold']); await press(w, 'e', 900); await settled(w);
    const where = () => w.evaluate(() => window.qtJoin.layout(null, true).list.map(v => ((v.fx && v.fx.layers) || []).map(l => l.type + ' ' + Math.round(l.start)).join('+')).join());
    for (const a of ['zoom', 'speed', 'freeze']) {
      // red is open; 8 s is 2 s into green
      await w.evaluate(a => {
        const r = document.getElementById('etlruler').getBoundingClientRect(), v = window.qtFx.view(), x = r.left + (8 - window.qtFx.stitch().off - v.t0) / (v.t1 - v.t0) * r.width;
        const b = document.querySelector('#qttracks .trow.v1').getBoundingClientRect(), y = b.top + b.height / 2, dt = new DataTransfer();
        dt.setData('application/x-ct-asset', 'fx:' + a);
        document.elementFromPoint(x, y).dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
      }, a);
      await w.waitForTimeout(900); await settled(w);
      check(await where() === `,${a} 2,`, `${a} dropped on a combined clip that isn't open lands on it`, await where());
      await press(w, 'Control+z', 700); await settled(w); await press(w, 'Home'); await settled(w);
    }
  },
};

(async () => {
  for (const [k, run] of Object.entries(parts)) {
    if (part && part !== k) continue;
    if (!part) makeClips('latefixeslib');
    const o = await launch({ name, library: [LIB] });
    o.w.setDefaultTimeout(8000); o.ud = path.join(OUT, 'profile-' + name);
    let last = o;
    try {
      await o.w.evaluate(() => { T.settingsSet({ editSave: 'manual' }); L.editSave = 'manual'; });
      last = await run(o) || o;
    } catch (e) { check(false, k + ' ran to the end', String(e.stack || e).slice(0, 900)); }
    check(!o.errs.length && !last.errs.length, k + ': no page errors', [...o.errs, ...last.errs]);
    await last.app.close().catch(() => {});
  }
  done();
})();
