// Clips and saved edits survive the awkward moments: a name used twice, copies still on the clipboard,
// folders shared by several games, exports over existing files, leaving a clip while it's being saved,
// damaged data files, folders that can't be watched.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const helpers = require('./helpers');
const { launch, checker, OUT, FIX, gopLibrary } = helpers;

const { check, done } = checker('safety');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const v = await fn(); if (v) return v; } return fn(); };
const FF = helpers.FF || (fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : require(path.join(helpers.ROOT, 'node_modules', 'ffmpeg-static')));
const json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };

const root = path.join(OUT, 'safelib'), lib = path.join(root, 'nv'), nas = path.join(root, 'nas'), inner = path.join(lib, 'More', 'Inner');
fs.rmSync(root, { recursive: true, force: true });
const [gop] = gopLibrary(), src = path.join(gop, 'Deadlock', fs.readdirSync(path.join(gop, 'Deadlock')).find(f => f.endsWith('.mp4')));
const t0 = Date.now() / 1000 - 3 * 86400;
let made = 0;
// every copy gets its own time, as real clips have (names are kept by size and time)
const put = (dir, name, from = src) => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(from, f); fs.utimesSync(f, t0 + made * 60, t0 + made * 60); made++; return f; };
const clips = Array.from({ length: 24 }, (_, i) => put(lib, `Peak/Peak 2026.12.01 - 10.${10 + i}.10.01.DVR.mp4`));
const [A, B, C, D] = ['20', '21', '22', '23'].map(h => put(lib, `Ark/Ark 2026.12.02 - ${h}.10.10.01.DVR.mp4`));
// one folder with several games' Discord clips in it
for (const f of fs.readdirSync(path.join(FIX, 'dc')).filter(f => f.endsWith('.mp4'))) put(lib, 'Mixed/' + f, path.join(FIX, 'dc', f));
const innerClip = put(inner, 'Peak/Peak 2026.12.03 - 10.10.10.01.DVR.mp4');
// what a Replace original that was cut off leaves behind
const old = put(lib, 'Peak/.' + path.basename(clips[0], '.mp4') + '.replacing.mp4');
const recent = put(lib, 'Peak/.' + path.basename(clips[1], '.mp4') + '.replacing.mp4'); fs.utimesSync(recent, new Date(), new Date());
const orphan = put(lib, 'Peak/.Gone.replacing.mp4');

(async () => {
  let run = await launch({ name: 'safety', library: [lib, inner, nas], ownExports: false });
  try {
    const { app, w, ud } = run;
    const T = (fn, ...a) => w.evaluate(([fn, a]) => window.trimmer[fn](...a), [fn, a]);
    const reload = () => w.evaluate(() => { L.dirty = true; return loadLibrary(); });
    const listed = () => w.evaluate(() => L.data.clips.map(c => c.path));
    const edit = p => (json(path.join(ud, 'edits.json')) || {})[path.resolve(p).toLowerCase()];
    const open = async p => {
      await w.evaluate(p => { window.openQuickTrim(L.data.clips.find(c => c.path === p)); }, p);
      await w.waitForFunction(p => window.qtActivePath() === p && window.qtFx && document.getElementById('qtstage').dataset.renderer && !document.getElementById('qttot').textContent.startsWith('0:00'), p);
      await sleep(700);
    };
    const setOn = async o => { await T('settingsSet', o); await w.evaluate(o => Object.assign(L, o), o); };
    await setOn({ deleteMode: 'delete', editSave: 'auto', renameFiles: true });

    // ---- the library ----
    let l = await listed();
    check(l.filter(p => p === innerClip).length === 1, 'a clip folder inside another one: its clips are listed once', l.filter(p => p === innerClip).length);
    check(!l.some(p => path.basename(p).startsWith('.')), "files still being made aren't listed as clips", l.filter(p => path.basename(p).startsWith('.')));
    check(!fs.existsSync(old) && fs.existsSync(recent) && fs.existsSync(orphan), 'an old leftover is removed; a recent one, or one without its clip, stays', [old, recent, orphan].map(f => fs.existsSync(f)));
    // Delete folder only where the folder is that game's alone
    const menu = async (name) => {
      await w.click(`#games .game:has-text("${name}")`, { button: 'right' }); await sleep(200);
      const t = await w.$$eval('#ctxmenu button', b => b.map(x => x.textContent));
      await w.keyboard.press('Escape'); await sleep(150);
      return t;
    };
    const own = await menu('Ark'), mixed = await menu('Destiny 2');
    check(own.includes('Delete folder'), 'a game with a folder of its own: Delete folder', own);
    check(!mixed.some(t => /Delete folder/.test(t)) && mixed.some(t => /^Delete (all \d+ clips|1 clip)$/.test(t)), "a folder shared with other games isn't offered for deleting", mixed);
    const st = await T('libFolderStats', [inner, path.join(lib, 'More')]), tr = await T('libTrashFolders', [inner, path.join(lib, 'More')], 'x', true);
    check(st.folders === 0 && !tr.ok && fs.existsSync(innerClip), "a clip folder (or one holding it) can't be deleted as a game's folder", { st, tr });

    // a clip whose own name starts with a dot is still a clip
    const dots = await T('renameClip', clips[4], '...no way'); await reload();
    check(/^\.\.\.no way/.test(dots.name) && (await listed()).includes(dots.path), 'a clip named "...no way" stays in the library', dots);
    await T('renameClip', dots.path, 'No way'); clips[4] = path.join(lib, 'Peak', 'No way.mp4'); await reload();

    // a folder that can't be watched (some network drives)
    await app.evaluate((_e, nas) => { const f = process.mainModule.require('fs'), o = f.watch; f.watch = (p, ...a) => { if (p === nas) throw new Error("can't watch"); return o(p, ...a); }; }, nas);
    const N = put(nas, 'Peak/Peak 2026.12.04 - 10.10.10.01.DVR.mp4');
    await reload();
    const qn = await T('qtOpen', N); await T('qtClose', N);
    check((await listed()).includes(N) && qn.ok, "clips in a folder that can't be watched open", qn.error);

    // a new Encore clip read twice at once: both reads find its tags
    const enc = path.join(lib, 'Peak', 'New one.mp4');
    execFileSync(FF, ['-v', 'error', '-y', '-i', src, '-t', '1', '-map', '0', '-c', 'copy', '-metadata', 'encore_kind=replay', '-metadata', 'encore_game=Valorant', '-movflags', '+faststart+use_metadata_tags', enc]);
    await app.evaluate(() => { const p = process.mainModule.require('fs').promises, o = p.open; p.open = async (f, ...a) => { if (/New one/.test(f)) await new Promise(r => setTimeout(r, 300)); return o(f, ...a); }; });
    const two = await w.evaluate(async p => { const a = window.trimmer.openPath(p); await new Promise(r => setTimeout(r, 450)); const b = await window.trimmer.openPath(p); return [(await a).clip.gameName, b.clip.gameName]; }, enc);
    check(two[0] === 'Valorant' && two[1] === 'Valorant', 'a new clip read twice at once has its game both times', two);

    // ---- copies ----
    for (const c of clips) await T('qtEdit', c, { in: 2, out: 4, dur: 12, audio: {} });
    const all = await T('copyClips', clips);
    check(all.ok && all.files.length === 24 && all.files.every(f => fs.existsSync(f.out)), 'copying 24 trimmed clips', all.error);
    const one = await T('copyClips', [clips[0]]), file = one.files[0].out;
    await T('renameClip', clips[0], 'Great win'); await sleep(300);
    check(fs.existsSync(file), 'a copied clip can still be pasted after renaming it');
    const two2 = await T('copyClips', [clips[1]]), file2 = two2.files[0].out;
    for (const c of clips.slice(2)) await T('dragPrepare', c);
    await sleep(200);
    check(fs.existsSync(file2), 'and after many other clips were made ready');
    fs.rmSync(path.dirname((await T('copyClips', [clips[1]])).files[0].out), { recursive: true });
    const again = await T('copyClips', [clips[1]]);
    check(again.ok && fs.existsSync(again.files[0].out), 'copying again once temp was cleared', again.error);

    // ---- names ----
    await T('renameClip', clips[2], 'Ace');
    const ace = path.join(lib, 'Peak', 'Ace.mp4');
    await T('libTrash', [ace], true);
    await T('qtEdit', clips[3], null);
    await T('renameClip', clips[3], 'Ace');
    const qa = await T('qtOpen', ace); await T('qtClose', ace);
    check(qa.ok && qa.edit === null, "a clip doesn't take over the trim of a deleted clip that had its name", qa.edit || qa.error);

    // ---- exports over files that are there ----
    const saveAs = p => app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, p);
    const slow = { path: A, start: 0, end: 12, as: 'video', audio: {}, fx: { crop: { x: 0, y: 0, w: 0.9, h: 0.9 }, layers: [], sounds: [] }, speed: 0.25 };
    const mp3 = path.join(root, 'song.mp3');
    execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=300:d=20', mp3]);
    const song = fs.readFileSync(mp3);
    await T('fxFile', mp3); await saveAs(mp3);
    const r6 = await T('qtExport', { path: A, start: 0, end: 5, as: 'audio', dest: 'saveas', audio: {}, fx: { layers: [], sounds: [{ id: 's1', path: mp3, name: 'song', at: 0, from: 0, to: 5, dur: 20, vol: 1, track: 0 }] } });
    const r6m = await T('qtExport', { path: A, start: 0, end: 5, as: 'audio', dest: 'saveas', audio: {}, fx: { layers: [], sounds: [{ id: 's1', path: mp3, name: 'song', at: 0, from: 0, to: 5, dur: 20, vol: 1, mute: true, track: 0 }] } });
    check(!r6m.ok && !r6.ok && fs.existsSync(mp3) && fs.readFileSync(mp3).equals(song), "an export never lands on a sound it's using", r6);
    const keep = put(root, 'montage.mp4'), before = fs.readFileSync(keep);
    await saveAs(keep);
    let p = T('qtExport', { ...slow, dest: 'saveas' }); await sleep(900); await T('exportsStop');
    let r = await p;
    check(r.cancelled && fs.existsSync(keep) && fs.readFileSync(keep).equals(before), 'a cancelled export leaves the file it would have replaced', r);
    r = await T('qtExport', { path: A, start: 2, end: 6, as: 'video', dest: 'saveas', audio: {} });
    check(r.ok && r.out === keep && !fs.readFileSync(keep).equals(before) && !fs.readdirSync(root).some(n => n.startsWith('.')), 'a finished one replaces it', { r, files: fs.readdirSync(root) });
    // the old file is open in a program that won't let go of it
    await app.evaluate((_e, keep) => { const f = process.mainModule.require('fs'), o = f.renameSync; f.renameSync = (a, b) => { if (b === keep) { const e = new Error('EPERM'); e.code = 'EPERM'; throw e; } return o(a, b); }; }, keep);
    const kept = fs.readFileSync(keep);
    r = await T('qtExport', { path: A, start: 3, end: 6, as: 'video', dest: 'saveas', audio: {} });
    check(r.ok && r.out === path.join(root, 'montage (2).mp4') && fs.existsSync(r.out) && fs.readFileSync(keep).equals(kept), 'when the old file is in use, the export is kept beside it', { r, files: fs.readdirSync(root) });
    // an export under a name that has an old trim saved
    await T('qtEdit', path.join(lib, 'Ark', path.basename(B, '.mp4') + '_trim.mp4'), { in: 1, out: 2, dur: 12, audio: {} });
    r = await T('qtExport', { path: B, start: 2, end: 6, as: 'video', dest: 'save', audio: {} });
    const qx = await T('qtOpen', r.out); await T('qtClose', r.out);
    check(qx.ok && qx.edit === null, "a new export doesn't take over an old trim either", { out: r.out, edit: qx.edit });

    // ---- cancel ----
    let t = Date.now(); p = T('qtExport', { ...slow, dest: 'temp' }); await sleep(900); await T('cancel'); r = await p;
    check(r.cancelled && Date.now() - t < 2500, 'Copy Video can be cancelled while the clip is being made', { r, ms: Date.now() - t });
    t = Date.now(); p = T('qtExport', { ...slow, dest: 'save' }); await T('exportsStop'); r = await p;
    check(r.cancelled && Date.now() - t < 1500, 'cancelling right away works too', { r, ms: Date.now() - t });

    // ---- leaving a clip while it's being saved ----
    // (drawing the text takes a while)
    await app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('fx-png'); ipcMain.handle('fx-png', async () => { await new Promise(r => setTimeout(r, 700)); return { ok: true, name: 'drawn.png' }; }); });
    await T('qtEdit', B, { in: 7, out: 9, dur: 12, audio: {} });
    await reload();
    await open(A);
    await w.evaluate(async p => {
      window.qtFx.setState({ layers: [{ id: 'x1', type: 'text', track: 1, start: 1, end: 5, text: 'Hello', x: 0.5, y: 0.5, size: 0.1, color: '#ffffff', bold: true, style: 'plain' }] });
      await new Promise(r => setTimeout(r, 350)); // the save has started
      window.openQuickTrim(L.data.clips.find(c => c.path === p));
    }, B);
    await until(() => edit(A)); await sleep(500);
    const a = edit(A), b = edit(B);
    check(a && a.fx && a.fx.layers[0].text === 'Hello' && a.fx.layers[0].png === 'drawn.png' && a.in === 0 && b && b.in === 7 && !b.fx, "the next clip's edit isn't saved over the last one's", { a, b });
    // renamed while open: a trim set just before closing goes with the new name
    const press = (key, o = {}) => w.evaluate(([key, o]) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...o })), [key, o]);
    await open(C);
    await w.evaluate(() => setClipTitle(L.data.clips.find(c => c.path === window.qtActivePath()), 'Clutch')); await sleep(200);
    await w.evaluate(() => window.qtApi.seekTo(4)); await sleep(100);
    await press('o'); await press('w', { ctrlKey: true });
    const clutch = path.join(lib, 'Ark', 'Clutch.mp4');
    await until(() => edit(clutch));
    check(fs.existsSync(clutch) && (edit(clutch) || {}).out === 4, 'a trim set right before closing a renamed clip is kept', { file: fs.existsSync(clutch), edit: edit(clutch), under: edit(C) });
    // renamed while open, then deleted
    await open(D);
    await w.evaluate(() => setClipTitle(L.data.clips.find(c => c.path === window.qtActivePath()), 'Bye')); await sleep(200);
    await w.evaluate(p => { trashClips([L.data.clips.find(c => c.path === p)]); }, D);
    await w.waitForSelector('.modal-ov.on .mbtn.danger'); await w.click('.modal-ov.on .mbtn.danger'); await sleep(900);
    check(!fs.existsSync(D) && !fs.existsSync(path.join(lib, 'Ark', 'Bye.mp4')), 'a clip renamed while open can be deleted', await w.$eval('#libtoast', e => e.textContent));
    // the window closed a moment after a change
    await reload(); await open(clips[5]);
    await w.evaluate(() => window.qtApi.seekTo(3)); await sleep(100);
    const gone = app.waitForEvent('close');
    await w.evaluate(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true })); setTimeout(() => window.close(), 40); });
    await gone;
    check((edit(clips[5]) || {}).out === 3, 'a trim set just before closing the window is saved', edit(clips[5]));
    check(!run.errs.length, 'no page errors', run.errs);
    run = null;

    // ---- damaged data files ----
    const f = n => path.join(ud, n), cut = n => fs.writeFileSync(f(n), fs.readFileSync(f(n), 'utf8').slice(0, -5));
    let hold = [];
    const srv = http.createServer((q, s) => {
      s.setHeader('content-type', 'application/json');
      if (q.url.startsWith('/replies')) hold.push(() => s.end('{"state":"open","replies":[]}')); else s.end('{"number":77,"key":"kkk"}');
    });
    await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
    process.env.BACKSTAGE_REPORT_URL = 'http://127.0.0.1:' + srv.address().port;
    fs.writeFileSync(f('settings.json'), JSON.stringify({ ...json(f('settings.json')), skip: 15, reports: [{ n: 1, key: 'a', kind: 'problem', title: 'old', at: 1, state: 'open', replies: [], seen: 0 }] }));
    const had = Object.keys(json(f('edits.json'))).length;
    fs.copyFileSync(f('edits.json'), f('edits.json.bak')); // as the last start left it
    cut('edits.json');
    run = await launch({ name: 'safety', library: [lib], ownExports: false, keepProfile: true });
    const T2 = (fn, ...x) => run.w.evaluate(([fn, x]) => window.trimmer[fn](...x), [fn, x]);
    await T2('qtEdit', clips[6], { in: 1, out: 2, dur: 12, audio: {} }); await sleep(600);
    check(Object.keys(json(f('edits.json')) || {}).length >= had && fs.existsSync(f('edits.json.damaged')), 'a damaged edits.json: the last good copy is used, the damaged one kept', { had, now: Object.keys(json(f('edits.json')) || {}).length });
    cut('settings.json');
    await T2('settingsSet', { hoverPlay: false }); await sleep(100);
    const s = json(f('settings.json')) || {};
    check(s.skip === 15 && s.hoverPlay === false && s.deleteMode === 'delete', 'a damaged settings.json: the next change keeps the other settings', s);
    // a report sent while the replies to older ones are being fetched
    const list = T2('reportsList', true); await until(() => hold.length);
    const sent = await T2('problemSend', { what: 'Something broke here', doing: '', details: false });
    hold.forEach(go => go()); await list;
    const ns = (json(f('settings.json')).reports || []).map(x => x.n).sort();
    check(sent.ok && ns.includes(77) && ns.includes(1), "a report sent meanwhile isn't forgotten", { sent, ns });
    srv.close(); if (srv.closeAllConnections) srv.closeAllConnections();
  } finally { if (run) await run.app.close().catch(() => {}); }
  done();
})().catch(e => { console.log('FAIL safety\n  - ' + (e.stack || e)); process.exit(1); });
