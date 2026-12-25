// What the library knows about clips stays right when things happen at the wrong moment: names that start with dots,
// files locked while they're read, clips still being recorded, copies of a replaced clip, a file in use when its
// rename is due, a star given during a scan, and the folders Encore and Discord save to.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { launch, checker, gopLibrary, OUT, FIX, FF } = require('./helpers');
const { check, done } = checker('libdata');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const v = await fn(); if (v) return v; } return fn(); };
const root = path.join(OUT, 'datalib'), lib = path.join(root, 'nv'), away = path.join(root, 'away');
const gop = path.join(gopLibrary()[0], 'Deadlock', 'Deadlock 2026.10.20 - 20.10.10.01.DVR.mp4');
const short = path.join(FIX, 'nv', 'Desktop', 'Desktop 2026.10.27 - 15.36.33.06.DVR.mp4');
const discord = path.join(FIX, 'dc', 'Destiny_2_d62c0819-d443-4b69-9822-439a547bba0e.mp4');
const id = i => `5916cfe4-dc17-48d2-ba64-19c619e6e8${String(i).padStart(2, '0')}`;
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(away, { recursive: true });
let n = 0;
const at = f => { const t = new Date(2026, 9, 1, 12, n++, 0); fs.utimesSync(f, t, t); return f; };
const put = (rel, from = short) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(from, f); return at(f); };
const day = (g, i) => `nv/${g}/${g} 2026.11.${String(i).padStart(2, '0')} - 20.10.10.01.DVR.mp4`;

(async () => {
  const F = { dots: put(`dc/Peak_${id(2)}.mp4`), trimName: put(day('Peak', 2)), replaced: put(day('Peak', 3), gop), busy: put(day('Peak', 4)), star: put(day('Peak', 5)), star2: put(day('Peak', 6)) };
  const twin = path.join(root, 'nv/Backup/the same.mp4'); fs.mkdirSync(path.dirname(twin), { recursive: true });
  fs.copyFileSync(F.replaced, twin); fs.utimesSync(twin, fs.statSync(F.replaced).atime, fs.statSync(F.replaced).mtime);
  // games: one whose name is the start of another's, and names in other alphabets
  const portal = put(`dc/Portal_${id(1)}.mp4`), portal2 = put('dc/Portal 2/a clip.mp4');
  const jp1 = put('nv/原神/one.mp4'), jp2 = put('nv/ブルーアーカイブ/two.mp4'), ru = put('nv/Мир танков/three.mp4');
  put(day('Ark', 1), gop);

  const run = await launch({ name: 'libdata', library: [lib, path.join(root, 'dc')], ownExports: false });
  try {
    const { app, w, errs, ud } = run;
    const T = (fn, ...a) => w.evaluate(([fn, a]) => window.trimmer[fn](...a), [fn, a]);
    const look = () => w.evaluate(async () => { L.dirty = true; await loadLibrary(); while (L.scanning) await new Promise(r => setTimeout(r, 20)); });
    const clip = f => w.evaluate(p => { const c = L.data.clips.find(c => c.path === p); return c ? { title: c.title, fav: c.fav, game: c.gameName, key: c.game, kind: c.kind, edited: isEdited(c), origin: c.origin } : null; }, f);
    const patch = (what, arg) => app.evaluate((_e, [src, arg]) => { const fs = process.mainModule.require('fs'); return eval(src)(fs, arg); }, [String(what), arg]); // eslint-disable-line no-eval

    await T('namesAnswered'); // (its question would come in between)
    // ---- games
    const g = await Promise.all([portal, portal2, jp1, jp2, ru].map(clip));
    check(g[0].game === 'Portal' && g[1].game === 'Portal 2' && g[0].key !== g[1].key, "a short game name isn't taken for the start of a longer one", g.slice(0, 2));
    check(g[2].game === '原神' && g[3].game === 'ブルーアーカイブ' && g[4].game === 'Мир танков' && new Set(g.slice(2).map(x => x.key)).size === 3, 'games with names in other alphabets stay apart', g.slice(2));

    // ---- names
    await T('settingsSet', { renameFiles: true }); await w.evaluate(() => { L.renameFiles = true; });
    const dots = await T('renameClip', F.dots, '...and then he fell');
    await look();
    const op = await T('qtOpen', dots.path);
    check(op.ok, 'a clip whose name starts with dots still opens', op.error);
    if (op.ok) await T('qtClose', dots.path);
    const saved = await T('qtEdit', dots.path, { in: 1, out: 2, dur: 3, audio: {} });
    check(saved.ok, 'and its trim is saved', saved.error);
    const tn = await T('renameClip', F.trimName, 'clutch_trim'); await look();
    const tc = await clip(tn.path);
    check(tc && tc.kind === 'replay' && !tc.edited, "a clip named \"..._trim\" isn't taken for an export", tc);

    // ---- a file in use when the editor lets go of it
    await T('qtOpen', F.busy); await T('renameClip', F.busy, 'Was busy');
    await patch(fs => { const was = fs.renameSync; let n = 0; global.renameWas = was; fs.renameSync = (a, b) => { if (/Was busy\.mp4$/.test(b) && n++ < 3) throw Object.assign(new Error('EBUSY: busy'), { code: 'EBUSY' }); return was(a, b); }; });
    await T('qtClose', F.busy);
    const busy = path.join(path.dirname(F.busy), 'Was busy.mp4');
    check(await until(() => fs.existsSync(busy), 5000), 'a rename that waited for the editor is tried again while the file is in use');
    await patch(fs => { fs.renameSync = global.renameWas; });

    // ---- Replace original, with a copy of the clip elsewhere
    await T('settingsSet', { renameFiles: false }); await w.evaluate(() => { L.renameFiles = false; });
    await T('renameClip', F.replaced, 'The one'); await T('clipFav', [F.replaced], true);
    const rp = await T('qtReplace', { path: F.replaced, start: 2, end: 8 });
    await look();
    const a = await clip(F.replaced), b = await clip(twin);
    check(rp.ok && a.title === 'The one' && a.fav, 'the replaced clip keeps its name and star', rp);
    check(b.title === 'The one' && b.fav, 'and so does a copy of the original', b);

    // ---- a clip that can't be read the moment it's found
    await patch(fs => { const p = fs.promises, was = p.open; global.openWas = was; p.open = async (f, ...a) => { if (/locked/.test(String(f))) throw Object.assign(new Error('EBUSY: locked'), { code: 'EBUSY' }); return was(f, ...a); }; });
    const enc = path.join(away, 'locked e.mp4');
    execFileSync(FF, ['-v', 'error', '-y', '-i', short, '-map', '0', '-c', 'copy', '-metadata', 'encore_kind=replay', '-metadata', 'encore_game=Valorant', '-metadata', 'encore_id=0f8c2b9e-41d3-4a7e-9c1b-5e2d7f9a3c10', '-movflags', '+faststart+use_metadata_tags', enc]);
    const lock = put('nv/New/locked.mp4', discord), lockE = path.join(root, 'nv/New/locked e.mp4');
    fs.copyFileSync(at(enc), lockE); at(lockE);
    await until(() => clip(lockE));
    const no = await T('renameClip', lock, 'Too soon');
    check(!no.ok && /right now/.test(no.error), "naming it then says it can't be read (the name would be lost)", no);
    await patch(fs => { fs.promises.open = global.openWas; });
    const ok = await until(async () => { const c = await clip(lock), e = await clip(lockE); return c.origin === 'discord' && c.game === 'Destiny 2' && e.origin === 'encore' && e.game === 'Valorant' ? [c, e] : null; }, 20000);
    check(ok, 'a file that was locked for a moment gets its game and recorder by itself', [await clip(lock), await clip(lockE)]);

    // ---- a clip that's still being recorded
    const whole = fs.readFileSync(gop), rec = path.join(root, 'nv/Peak/still going.mkv');
    fs.writeFileSync(rec, whole.subarray(0, 40000));
    await until(() => clip(rec));
    await T('renameClip', rec, 'Live'); await T('clipFav', [rec], true); await T('qtEdit', rec, { in: 1, out: 2, dur: 3, audio: {} });
    for (let i = 1; i < 4; i++) { await sleep(1100); fs.appendFileSync(rec, whole.subarray(40000 * i, 40000 * (i + 1))); await look(); }
    await sleep(1100); fs.appendFileSync(rec, whole.subarray(160000)); await look();
    const live = await clip(rec);
    check(live.title === 'Live' && live.fav && live.edited, 'a name, star and trim given while a clip was still being recorded are there when it is done', live);
    const names = await until(() => { const x = JSON.parse(fs.readFileSync(path.join(ud, 'names.json'), 'utf8')), k = Object.keys(x).filter(k => x[k] === 'Live'); return k.length === 1 ? k : null; }, 3000);
    check(names, 'saved once, for the finished file');

    // ---- things done while the library is being read
    await patch(fs => { const p = fs.promises, was = p.readdir; global.dirWas = was; p.readdir = async (...a) => { const r = await was(...a); await new Promise(x => setTimeout(x, 120)); return r; }; });
    await look(); await sleep(2500); await look();
    put(day('Peak', 20));
    await w.evaluate(() => { L.dirty = true; loadLibrary(); }); await sleep(900);
    await w.evaluate(p => setFav([L.data.clips.find(c => c.path === p)], true), F.star2);
    // (as when it's already looking: only what's done by then counts)
    await w.evaluate(async () => { while (L.scanning) await new Promise(r => setTimeout(r, 20)); });
    check((await clip(F.star2)).fav, "a star given while the library is being read doesn't go away again");
    // asked again while it's looking: the answer has what's there now
    const both = await w.evaluate(() => { L.dirty = true; loadLibrary(); return new Promise(r => setTimeout(r, 1200)); }).then(() => { const f = put(day('Peak', 21)); return w.evaluate(async p => { await loadLibrary(); return L.data.clips.some(c => c.path === p); }, f); });
    check(both, 'waiting for the library while it is already being read waits for the new look');
    await patch(fs => { fs.promises.readdir = global.dirWas; });
    await sleep(2500); await look();

    // ---- the card that's playing stays playing when another clip changes
    await w.evaluate(() => { L.game = 'all'; L.kind = 'all'; L.sort = 'old'; renderSide(); renderGrid(true); }); await sleep(600);
    await w.hover('#libgrid .clip >> nth=1');
    await w.waitForFunction(() => preview.video, null, { timeout: 5000 });
    await w.evaluate(() => { window.playing = preview.video; });
    fs.appendFileSync(rec, 'more'); await look(); await sleep(300);
    check(await w.evaluate(() => preview.video === window.playing && playing.isConnected), 'a card keeps playing when the library refreshes');
    // Shift+click goes from the clip clicked last, also after a refresh
    await w.evaluate(() => { toggleSel(L.list[1]); });
    fs.appendFileSync(rec, 'more'); await look();
    check(await w.evaluate(() => { toggleSel(L.list[4], true); const n = L.sel.size; clearSel(); return n; }) === 4, 'Shift+click selects from the last clip clicked after a refresh too');

    // ---- "Select all" in a game's menu says what it selects
    await w.evaluate(() => { L.kind = 'fav'; renderSide(); renderGrid(true); }); await sleep(200);
    await w.click('#games .game:has-text("Peak")', { button: 'right' }); await sleep(200);
    const says = await w.$$eval('#ctxmenu button', b => b.map(x => x.textContent).find(t => /^Select all/.test(t)));
    await w.click('#ctxmenu >> text=/^Select all/'); await sleep(300);
    const got = await w.evaluate(() => { const n = L.sel.size; clearSel(); L.kind = 'all'; L.game = 'all'; renderSide(); renderGrid(true); return n; });
    check(got > 0 && says === `Select all ${got} clips`, 'a game\'s "Select all" counts what the filter shows', [says, got]);

    // ---- Longest, before the lengths are known
    await sleep(2500); await look(); // (nothing left to notice: a refresh would sort them anyway)
    await T('thumbsClear');
    await w.evaluate(async () => { L.thumbs.clear(); L.sort = 'long'; L.dirty = true; await loadLibrary(); renderGrid(true); });
    const lens = () => w.evaluate(() => L.list.map(c => c.duration || 0));
    const sorted = await until(async () => { const l = await lens(); return l.length > 5 && l.every((x, i) => x > 0 && (!i || x <= l[i - 1])); }, 15000);
    check(sorted, 'Longest is in order once the lengths are known', await lens());
    check(!errs.length, 'no page errors', errs);
  } catch (err) { check(false, 'test crashed: ' + err.stack); } finally { await run.app.close(); }

  // ---- the folders Encore and Discord save to, found as on Windows (made-up ones: not on a real PC)
  if (process.platform !== 'win32') {
    const home = path.join(root, 'pc'), videos = path.join(home, 'Videos'), cfg = path.join(home, 'cfg'), local = path.join(home, 'local'), ud = path.join(OUT, 'profile-libdata2');
    const mk = (f, from) => { fs.mkdirSync(path.dirname(f), { recursive: true }); if (from) { fs.copyFileSync(from, f); at(f); } return f; };
    const mine = mk(path.join(videos, 'Encore', 'Peak', 'Peak 2026.11.02 - 15.59.43.mp4'), short), beach = mk(path.join(videos, 'Holiday', 'Beach.mp4'), short);
    const ph = mk(path.join(home, 'Clips', path.basename(discord)), discord);
    fs.writeFileSync(mk(path.join(cfg, 'Encore', 'settings.json')), JSON.stringify({ output_dir: videos }));
    fs.writeFileSync(mk(path.join(local, 'Discord-PhoenixData', 'logs', 'discord_clips.log')), `save complete: ${ph}\n`);
    const hook = path.join(root, 'win.js');
    fs.writeFileSync(hook, "if (process.type !== 'renderer') Object.defineProperty(process, 'platform', { value: 'win32' });");
    const env = { ...process.env };
    Object.assign(process.env, { HOME: home, XDG_CONFIG_HOME: cfg, LOCALAPPDATA: local });
    const start = async (settings, edits) => {
      fs.rmSync(ud, { recursive: true, force: true }); fs.mkdirSync(ud, { recursive: true });
      fs.writeFileSync(path.join(ud, '.migrated'), ''); fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify(settings)); fs.writeFileSync(path.join(ud, 'edits.json'), JSON.stringify(edits || {}));
      const r = await launch({ name: 'libdata2', library: [], ownExports: false, keepProfile: true, args: ['-r', hook] });
      const got = await r.w.evaluate(() => ({ folders: L.data.folders.map(f => [f.path, f.kind]), clips: L.data.clips.map(c => [c.path, c.origin, !!c.edit]) }));
      await r.app.close();
      return { ...got, settings: JSON.parse(fs.readFileSync(path.join(ud, 'settings.json'), 'utf8')) };
    };
    const enc = path.join(videos, 'Encore'), has = (g, d) => (g.folders.find(f => f[0] === d) || [])[1], names = g => g.clips.map(c => c[0]);
    const trim = f => ({ [f.toLowerCase()]: { in: 0.5, out: 2, dur: 3, audio: {}, at: 1 } });
    try {
      let g = await start({ renameFiles: false });
      check(has(g, enc) === 'encore' && !has(g, videos) && names(g).includes(mine) && !names(g).includes(beach), "Encore's own folder is found, not all of Videos", g);
      check(has(g, path.dirname(ph)) === 'discord' && names(g).includes(ph), "Discord's clip folder is found from its new log folder", g.folders);
      g = await start({ renameFiles: false, encoreSeen: videos, folders: [videos, away] }, trim(mine));
      check(!has(g, videos) && has(g, enc) === 'encore' && has(g, away) && (g.clips.find(c => c[0] === mine) || [])[2], 'a saved list with Videos in it by mistake gets the right folder, and trims stay', g);
      g = await start({ renameFiles: false, encoreSeen: videos, folders: [videos, away] }, trim(beach));
      check(has(g, videos) === 'folder' && has(g, enc) === 'encore' && (g.clips.find(c => c[0] === beach) || [])[2] && names(g).filter(p => p === mine).length === 1, 'Videos stays when a clip in it was trimmed', g);
      g = await start({ renameFiles: false, encoreSeen: videos, folders: [away, path.dirname(ph)] });
      check(!has(g, videos) && !has(g, enc) && g.settings.encoreSeen === enc, "taken out before, it isn't put back", g);
    } catch (err) { check(false, 'folders test crashed: ' + err.stack); } finally { for (const k of ['HOME', 'XDG_CONFIG_HOME', 'LOCALAPPDATA']) if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
  }
  done();
})();
