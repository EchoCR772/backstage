// Using the app with the keyboard and in small windows: dialogs keep the focus and Enter presses the button
// you're on, keys act on the clip they should, labels say what happens, a clip that can't be opened, stopping
// an export, and every control on screen at the sizes 125% and 150% Windows scaling leave.
const fs = require('fs');
const path = require('path');
const { launch, checker, FIX, OUT, gopLibrary } = require('./helpers');

(async () => {
  const { check, done } = checker('usability');
  // its own library: the fixtures, a clip with several sound rows, and a file that isn't a video
  const lib = path.join(OUT, 'uselib');
  fs.rmSync(lib, { recursive: true, force: true });
  fs.cpSync(path.join(FIX, 'nv'), path.join(lib, 'nv'), { recursive: true });
  fs.cpSync(gopLibrary()[0], path.join(lib, 'nv'), { recursive: true });
  const bad = path.join(lib, 'nv', 'Peak', 'Peak 2026.01.02 - 10.00.00.01.DVR.mp4');
  fs.mkdirSync(path.dirname(bad), { recursive: true });
  fs.writeFileSync(bad, Buffer.alloc(300000, 7)); fs.utimesSync(bad, new Date(2026, 0, 2), new Date(2026, 0, 2));

  const { app, w, errs } = await launch({ name: 'usability', library: [path.join(lib, 'nv')] });
  const wait = ms => w.waitForTimeout(ms);
  const key = async (k, ms = 250) => { await w.keyboard.press(k); await wait(ms); };
  const inDialog = () => w.evaluate(() => !!document.activeElement.closest('.modal, .set-box'));
  const answer = () => w.evaluate(() => window.answer);
  const isOpen = () => w.evaluate(() => window.qtIsOpen());
  const home = async () => { await w.click('.game.home'); await w.waitForFunction(() => !window.qtIsOpen()); await wait(300); };
  try {
    await w.mouse.move(700, 20);
    // ---- dialogs ----
    const ask = () => w.evaluate(() => { window.answer = 'none'; confirmBox({ title: 'Delete?', body: 'x' }).then(v => { window.answer = v; }); });
    await ask(); await wait(250);
    await w.focus('.modal .mbtn:not(.danger)'); await key('Enter');
    check(await answer() === false, 'Enter on Cancel cancels', await answer());
    await ask(); await wait(250); await key('Enter');
    check(await answer() === true, 'Enter right away still confirms', await answer());
    await w.evaluate(() => { window.answer = 'none'; choiceBox({ title: 'Leave?', body: 'x', buttons: [{ text: 'Keep', value: 'keep' }, { text: 'Save', value: 'save' }] }).then(v => { window.answer = v; }); }); await wait(250);
    await w.focus('.modal-x'); await key('Enter');
    check(await answer() === null, 'Enter on the x closes a question without an answer', await answer());
    await w.focus('#libgrid .clip'); await ask(); await wait(250);
    let out = 0; for (let i = 0; i < 7; i++) { await key('Tab', 20); if (!(await inDialog())) out++; }
    for (let i = 0; i < 4; i++) { await key('Shift+Tab', 20); if (!(await inDialog())) out++; }
    check(!out, 'Tab stays inside a dialog', out);
    await key('Escape');
    check(await w.evaluate(() => document.activeElement === document.querySelector('#libgrid .clip')), 'closing it puts the focus back');
    await w.evaluate(() => aboutBox()); await wait(250);
    check(await inDialog(), 'a dialog with only text takes the focus too'); await key('Escape');
    await key('Control+Comma', 400); await key('Enter', 500);
    check(!(await isOpen()) && await w.evaluate(() => settingsOpen()), 'Enter in Settings leaves the clip behind it alone');
    await w.focus('.setopt:not(.on) >> nth=0');
    const picked = await w.evaluate(() => document.activeElement.textContent);
    await key('Enter', 400);
    check(await w.evaluate(() => document.activeElement.textContent) === picked, 'a setting picked with the keyboard keeps the focus');
    await w.click('.setopt:has-text("Keep the original file names")'); await key('Escape', 400);

    // ---- keys on clips ----
    await w.focus('#libgrid .clip'); await key('Tab', 50); await wait(250);
    check(await w.evaluate(() => { const a = document.activeElement; let o = 1; for (let e = a; e; e = e.parentElement) o *= +getComputedStyle(e).opacity; return a.closest('.clip') && o > 0.9; }), "a card's button shows when Tab reaches it");
    await w.focus('#libgrid .clip .cfav'); await key('Enter', 500);
    check(!(await isOpen()) && await w.evaluate(() => L.data.clips.filter(c => c.fav).length) === 1, 'Enter on the star only stars the clip');
    if (await isOpen()) await home();
    await w.evaluate(() => { document.activeElement.blur(); clearSel(); toggleSel(L.list[0]); });
    await w.hover('#libgrid .clip >> nth=2'); await wait(300); await key('F2', 300);
    const want = await w.evaluate(() => nameToEdit(L.list[0]));
    check(await w.$eval('.modal-in', e => e.value).catch(() => null) === want, 'F2 renames the selected clip, not the one under the mouse');
    await key('Escape');
    await w.evaluate(() => { window.copied = null; copyClips = l => { window.copied = l.map(c => c.path); }; }); await key('Control+c');
    check(await w.evaluate(() => window.copied && window.copied.length === 1 && window.copied[0] === L.list[0].path), 'Ctrl+C copies the selected clip');
    await w.evaluate(() => { clearSel(); L.hoverPlay = false; });
    await w.mouse.move(700, 20); await w.hover('#libgrid .clip >> nth=1'); await wait(200); await key('F2', 300);
    check(!!(await w.$('.modal-in')), 'F2 works on the card under the mouse with Hover previews off'); await key('Escape');

    // ---- labels ----
    const menu = async g => { await w.click(`#games .game:has-text("${g}")`, { button: 'right' }); await wait(200); const t = await w.$$eval('#ctxmenu button', b => b.map(x => x.textContent)); return t; };
    const counts = await w.evaluate(() => { const n = {}; for (const c of L.data.clips) n[c.gameName] = (n[c.gameName] || 0) + 1; return n; });
    const many = Object.keys(counts).find(k => counts[k] > 1), one = Object.keys(counts).find(k => counts[k] === 1);
    let t = await menu(one); await key('Escape');
    check(t.includes('Select 1 clip'), "one clip isn't called all 1 clips", t);
    t = await menu(many); await key('Escape');
    check(t.includes(`Select all ${counts[many]} clips`), 'the menu counts the clips', t);
    // with a filter on, the menu is about the clips that show, and never deletes hidden ones
    await w.evaluate(async g => { await setFav(L.data.clips.filter(c => c.fav), false); await setFav([L.data.clips.find(c => c.gameName === g)], true); pickKind('fav'); }, many); await wait(400);
    t = await menu(many); await key('Escape');
    check(t.includes('Select 1 clip') && t.includes('Delete 1 clip') && !t.some(x => /Delete folder/.test(x)), "the game's menu follows the filter", t);
    await w.evaluate(() => pickKind('all')); await wait(300);
    check(await w.evaluate(() => [fmt(59.997), fmt(3599.999), fmt(59.99), fmt(5)].join()) === '1:00.00,1:00:00.00,0:59.99,0:05.00', 'times never read 60 seconds');

    // ---- the editor ----
    await w.evaluate(() => openQuickTrim(L.data.clips.find(c => /2026\.10\.20 - 20\.10\.10/.test(c.name))));
    await w.waitForFunction(() => document.getElementById('qtstage').dataset.renderer, null, { timeout: 15000 }); await wait(700);
    await menu(many); await w.click('#ctxmenu >> text=Select all'); await wait(500);
    check(!(await isOpen()) && await w.evaluate(() => L.sel.size) === counts[many], 'Select all from the editor shows the selected clips', await w.evaluate(() => L.sel.size));
    await w.evaluate(() => { clearSel(); L.game = 'all'; renderLibrary(); });
    const open = async () => { await w.evaluate(() => openQuickTrim(L.data.clips.find(c => /2026\.10\.20 - 20\.10\.10/.test(c.name)))); await w.waitForFunction(() => window.qtIsOpen() && document.getElementById('qttot').textContent.startsWith('0:12')); await wait(700); };
    await open(); await key('Control+f', 500);
    check(!(await isOpen()) && await w.evaluate(() => document.activeElement.id) === 'libsearch', 'Ctrl+F in the editor goes to the search box');
    await open(); await w.click('.qt-speed .chip:has-text("0.25")'); await wait(300);
    await w.click('#qtsave'); await wait(150); await key('Escape', 0);
    await w.waitForFunction(() => /stopped|Exported/i.test(document.getElementById('qtstatus').textContent), null, { timeout: 20000 });
    check(/^Export stopped/.test(await w.$eval('#qtstatus', e => e.textContent)), 'stopping an export says so', await w.$eval('#qtstatus', e => e.textContent));
    await w.click('.qt-speed .chip:has-text("1×")'); await wait(300);
    // a file that can't be opened, right after a clip that can
    await w.click('#qtcliplist .clip >> nth=0').catch(() => {}); await open();
    await w.evaluate(() => openQuickTrim(L.data.clips.find(c => /2026\.01\.02/.test(c.name)))); await wait(1500);
    const b = await w.evaluate(() => ({ msg: document.getElementById('qtmsg').textContent, len: document.getElementById('qttot').textContent, out: document.getElementById('qtout').value, pic: !document.getElementById('qtcanvas').hidden, rows: document.getElementById('qtaudio').children.length }));
    check(/can't be opened/.test(b.msg) && b.len === '0:00.00' && b.out === '0:00.00' && !b.pic && !b.rows, "a clip that can't be opened says so and shows nothing of the last one", b);
    await open();
    check(await w.evaluate(() => document.getElementById('qtmsg').textContent === '' && !document.getElementById('qtcanvas').hidden), 'the next clip opens normally');

    // ---- small windows: 1080p at 125% and 150%, and the smallest window ----
    // controls that are cut off by the window or by the part of the page they're in
    const cut = sel => w.evaluate(sel => [...document.querySelectorAll(sel)].filter(e => e.checkVisibility()).filter(e => {
      const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return r.width < 8 || r.height < 8 || r.left < 0 || r.top < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || !at || !(e.contains(at) || at.contains(e));
    }).map(e => e.id || e.dataset.tab || e.textContent), sel);
    for (const [W, H] of [[1536, 776], [1280, 632], [980, 600]]) {
      const at = `${W}x${H}: `;
      await w.setViewportSize({ width: W, height: H }); await wait(400);
      let c = await cut('.qt-bar button, .qt-head button, .qt-top button, .qt-foot button');
      check(!c.length, at + "Trim's buttons are all on screen", c);
      const pic = await w.$eval('#qtview', e => e.clientWidth);
      check(pic >= 260, at + 'the picture has room', pic);
      await key('e', 500);
      c = await cut('.etl-bar button, .qt-head button, .qt-top button, .qt-foot button, #edittabs .etab');
      check(!c.length, at + "Edit's buttons and tabs are all on screen", c);
      const props = await w.$eval('.qt-side .qt-scroll', e => e.clientHeight);
      check(props >= 140, at + 'Properties have room', props);
      await w.click('#sidetoggle'); await wait(300);
      c = await cut('#edittabs .etab');
      check(!c.length, at + "Edit's tabs fit with the sidebar the other way too", c);
      await w.click('#sidetoggle'); await wait(300);
      await key('e', 400);
      await key('Control+/', 300);
      const m = await w.evaluate(() => { const r = document.querySelector('.modal').getBoundingClientRect(); return [r.top >= 0, r.bottom <= innerHeight]; });
      check(m.every(Boolean), at + 'the shortcuts fit the window', m);
      await key('Escape');
    }
    // the sidebar went narrow for the editor only: at home, and saved, it's as you left it
    check(await w.$eval('#libside', e => e.classList.contains('collapsed')), 'a narrow editor takes the sidebar down to pictures');
    await w.click('#sidetoggle'); await wait(300);
    check(!(await w.$eval('#libside', e => e.classList.contains('collapsed'))), 'it can still be opened there');
    await w.click('#sidetoggle'); await wait(300); await w.click('#sidetoggle'); await wait(300);
    await home();
    check(!(await w.$eval('#libside', e => e.classList.contains('collapsed'))) && !(await w.evaluate(() => JSON.parse(localStorage.getItem('library')).side.collapsed)), 'back home the sidebar is as you left it');
    check(errs.length === 0, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e.stack || e).slice(0, 600)); }
  await app.close();
  done();
})();
