// Settings (Dec 20): one long page in four groups with a list on the left that jumps to them and
// follows the scrolling; Hover previews on/off; Skip length 5/10/15 s (buttons, J/L, tooltips, the
// menu and shortcut lists); Exports next to the clip or in one folder; all kept over a restart.
const fs = require('fs');
const path = require('path');
const { launch, checker, openDiscordClip, FIX, OUT } = require('./helpers');

(async () => {
  const { check, done } = checker('settings');
  const root = path.join(OUT, 'setlib'), lib = path.join(root, 'clips'), one = path.join(root, 'my exports');
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(lib, { recursive: true }); fs.mkdirSync(one);
  for (const d of ['nv', 'dc']) fs.cpSync(path.join(FIX, d), path.join(lib, d), { recursive: true, filter: f => !/\.clip-links/.test(f) });
  const opts = { name: 'settings', library: [path.join(lib, 'nv'), path.join(lib, 'dc')], ownExports: false };
  let run = await launch(opts);
  const errs = [];
  try {
    let { w, app } = run;
    const open = async () => { await w.keyboard.press('Control+Comma'); await w.waitForSelector('.setgroup[data-group="app"] .ver'); await w.waitForTimeout(400); };
    const close = async () => { await w.keyboard.press('Escape'); await w.waitForTimeout(400); };
    const lit = () => w.$$eval('#setnav button[aria-current=true]', e => e.map(x => x.textContent).join());
    const opt = (sec, text) => w.click(`.setsec:has(h3:text-is("${sec}")) .setopt:has-text("${text}")`).then(() => w.waitForTimeout(350));
    const onOf = sec => w.$eval(`.setsec:has(h3:text-is("${sec}")) .on`, e => (e.querySelector('.setname') || e).textContent);

    // ---- the page
    await w.evaluate(() => { window._long = []; new PerformanceObserver(l => window._long.push(...l.getEntries().map(e => Math.round(e.duration)))).observe({ entryTypes: ['longtask'] }); });
    await open();
    const groups = await w.$$eval('.setgroup', gs => gs.map(g => [g.querySelector('h2').textContent, [...g.querySelectorAll('h3')].map(x => x.textContent)]));
    check(JSON.stringify(groups) === JSON.stringify([['Library', ['Clip folders', 'File names', 'Hover previews', 'Deleting', 'Free up space', 'Empty folders']],
      ['Editing', ['Skip length', 'Saving edits']], ['Sharing', ['Exports', 'Discord uploads', 'Your Discord account']],
      ['App', ['Updates', 'Thumbnails', 'Help add recording software']]]), 'four groups with every section', groups);
    check(await lit() === 'Library', 'Library is lit at the top', await lit());
    for (const g of ['Sharing', 'App', 'Editing']) {
      await w.click(`#setnav >> text=${g}`); await w.waitForTimeout(900);
      const at = await w.evaluate(n => { const s = document.getElementById('setscroll'), e = [...document.querySelectorAll('.setgroup')].find(x => x.querySelector('h2').textContent === n); return { top: Math.round(e.getBoundingClientRect().top - s.getBoundingClientRect().top), end: s.scrollTop + s.clientHeight >= s.scrollHeight - 2, h: s.getBoundingClientRect().height }; }, g);
      check(await lit() === g && (Math.abs(at.top) <= 2 || (at.end && at.top < at.h)), `clicking ${g} jumps to it and lights it`, { lit: await lit(), at });
    }
    const box = await w.$eval('#setscroll', e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await w.mouse.move(box.x, box.y);
    await w.mouse.wheel(0, -6000); await w.waitForTimeout(500);
    check(await lit() === 'Library', 'scrolling to the top lights Library', await lit());
    await w.mouse.wheel(0, 6000); await w.waitForTimeout(500);
    check(await lit() === 'App', 'scrolling to the end lights App', await lit());
    // the title of the group you're in stays at the top until the next one takes its place
    const pinned = await w.evaluate(async () => {
      const s = document.getElementById('setscroll'), top = s.getBoundingClientRect().top, bad = [], frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      s.scrollTop = 0;
      for (let y = 0; y <= s.scrollHeight - s.clientHeight; y += 150) {
        s.scrollTop = y; await frame();
        const x = s.getBoundingClientRect().left + 40, on = document.elementFromPoint(x, top + 3), g = [...s.querySelectorAll('.setgroup')].filter(e => e.getBoundingClientRect().top - top <= 1).pop();
        if (g && g.getBoundingClientRect().bottom - top > 50 && !(on && on === g.querySelector('h2'))) bad.push([y, on && on.textContent.slice(0, 30)]);
      }
      return bad;
    });
    check(!pinned.length, "the section's title stays at the top while you're in it", pinned);
    const line = await w.$eval('#setnav', e => ({ w: getComputedStyle(e).borderRightWidth, h: e.getBoundingClientRect().height - document.getElementById('setscroll').getBoundingClientRect().height }));
    check(line.w === '1px' && Math.abs(line.h) < 1, 'a line between the list and the settings, all the way down', line);
    await w.hover('#setscroll'); await w.mouse.wheel(0, 6000); await w.waitForTimeout(500);
    const long = await w.evaluate(() => window._long);
    check(!long.some(d => d > 100), 'opening and scrolling it never stalls', long);

    // a choice far down keeps the page where it is
    const y0 = await w.$eval('#setscroll', e => e.scrollTop);
    await opt('Updates', 'Off');
    const y1 = await w.$eval('#setscroll', e => e.scrollTop);
    check(Math.abs(y1 - y0) <= 4 && await onOf('Updates') === 'Off', 'picking something does not move the page', { y0, y1 });
    await opt('Updates', 'Ask first');

    // ---- hover previews
    const a = async () => { await close(); await w.mouse.move(700, 60); await w.hover('#libgrid .clip >> nth=0'); await w.waitForTimeout(500); return w.$$eval('#libgrid .clip > video', v => v.length); };
    const sw = sec => w.$eval(`.setsec:has(h3:text-is("${sec}")) [role=switch]`, e => ({ on: e.classList.contains('on'), aria: e.getAttribute('aria-checked'), x: Math.round(new DOMMatrix(getComputedStyle(e.querySelector('.toggle'), '::after').transform).e) }));
    const is = (s, on) => s.on === on && s.aria === String(on) && s.x === (on ? 18 : 0);
    const stored = k => w.evaluate(async x => (await T.settingsGet())[x], k);
    check(is(await sw('Hover previews'), true), 'hover previews are on by default', await sw('Hover previews'));
    await opt('Hover previews', 'Play the clip');
    check(is(await sw('Hover previews'), false) && await stored('hoverPlay') === false, 'the switch turns them off and that is saved', await sw('Hover previews'));
    check(await a() === 0, 'off: hovering a clip shows just the picture');
    const trk = await w.$eval('#libgrid .clip .trk', e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await w.mouse.move(trk.x, trk.y); await w.mouse.down(); await w.mouse.up(); await w.waitForTimeout(300);
    check(await w.$$eval('#libgrid .clip > video', v => v.length) === 1, 'the bar on the clip still works');
    await w.mouse.move(700, 60); await w.waitForTimeout(200);
    await open();
    check(is(await sw('Hover previews'), false), 'Settings opened again shows it off', await sw('Hover previews'));
    const files = await sw('File names');
    await w.focus('.setsec:has(h3:text-is("File names")) [role=switch]'); await w.keyboard.press('Space'); await w.waitForTimeout(350);
    check(is(await sw('File names'), !files.on) && await stored('renameFiles') === !files.on, 'File names is one switch, and Space works on it', { files, now: await sw('File names') });
    await opt('File names', 'Rename the files too');
    check(await stored('renameFiles') === files.on, 'and back');
    await opt('Hover previews', 'Play the clip');
    check(await a() === 1, 'on again: it plays');

    // ---- skip length
    await open();
    check(await onOf('Skip length') === '10 seconds', 'skip length is 10 s by default');
    await w.click('.setsec:has(h3:text-is("Skip length")) .chip:text-is("5 seconds")'); await w.waitForTimeout(350);
    check(await onOf('Skip length') === '5 seconds', '5 seconds picked');
    await close();
    await openDiscordClip(w);
    // sliders are coloured up to the handle, whoever moves them
    const fill = (id, v) => w.evaluate(([i, x]) => { const e = document.getElementById(i); if (x !== null) { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); } return { v: +e.value, fill: parseFloat(e.style.getPropertyValue('--fill')) }; }, [id, v]);
    const f0 = await fill('qtlvol', null), f1 = await fill('qtlvol', 30), f2 = await fill('fsvol', null);
    check(f0.fill === f0.v && f1.fill === 30 && f2.v === 30 && f2.fill === 30, 'a slider is filled up to its handle, also when the value is set for it', { f0, f1, f2 });
    await fill('qtlvol', f0.v);
    const t = () => w.evaluate(() => window.qtApi.t());
    const len = await w.evaluate(() => document.querySelector('#qt') && window.qtApi && L.list[0] && L.list[0].duration);
    await w.evaluate(() => window.qtApi.seekTo(0)); await w.waitForTimeout(200);
    await w.click('#qtfwd'); await w.waitForTimeout(300);
    const t1 = await t();
    check(Math.abs(t1 - Math.min(5, len || 5)) < 0.2, 'the button moves 5 s (or to the end of a shorter clip)', { t1, len });
    const look = await w.$$eval('#qtback, #qtfwd, #etlback, #etlfwd, #fsback, #fsfwd', els => els.map(e => [(e.title || e.dataset.tip), e.querySelector('text').textContent]));
    check(look.length === 6 && look.every(([tip, n]) => n === '5' && /^(Back|Forward) 5 seconds/.test(tip)), 'all six buttons say 5', look);
    await w.click('#qthelp'); await w.waitForSelector('#qthelpbox');
    check(/Back \/ forward 5 seconds/.test(await w.$eval('#qthelpbox', e => e.textContent)), 'so does the shortcuts box');
    await w.click('#qthelp');
    await w.click('#appmenu'); await w.waitForTimeout(150); await w.hover('#ctxmenu >> text=Playback'); await w.waitForTimeout(150);
    check(/Back 5 Seconds.*Forward 5 Seconds/s.test(await w.$eval('#ctxsub', e => e.innerText)), 'and the menu');
    await w.keyboard.press('Escape'); await w.waitForTimeout(200);

    // ---- exports
    const exp = () => w.evaluate(async () => T.qtExport({ path: window.qtActivePath(), start: 0, end: 1, as: 'video', dest: 'save', audio: {} }));
    const src = await w.evaluate(() => window.qtActivePath());
    const r1 = await exp();
    check(r1.ok && path.dirname(r1.out) === path.dirname(src), 'by default an export lands next to its clip', r1);
    const choose = p => app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => (dir ? { canceled: false, filePaths: [dir] } : { canceled: true, filePaths: [] }); }, p);
    const before = await t();
    await open(); // Ctrl+Comma with a clip open
    await w.keyboard.press('j'); await w.keyboard.press('i'); await w.waitForTimeout(200);
    check(Math.abs(await t() - before) < 0.01, 'keys do not reach the clip behind Settings');
    await close();
    check(await w.$eval('#setov', e => e.hidden) && await w.evaluate(() => window.qtIsOpen()), 'Esc closes Settings and the clip stays open');
    await open();
    await choose(null); await opt('Exports', 'In one folder');
    check(await onOf('Exports') === 'Next to the clip', 'cancelling the folder window changes nothing');
    await choose(root); await opt('Exports', 'In one folder');
    check(await onOf('Exports') === 'Next to the clip' && /inside that folder/.test(await w.$eval('#libtoast', e => e.textContent)), 'a folder that holds the clip folders is refused, with the reason');
    await choose(one); await opt('Exports', 'In one folder');
    check(await onOf('Exports') === 'In one folder' && (await w.$eval('.setsec:has(h3:text-is("Exports"))', e => e.textContent)).includes(one), 'the chosen folder is shown');
    const saved = () => JSON.parse(fs.readFileSync(path.join(run.ud, 'settings.json'), 'utf8'));
    check(saved().exportTo === one && saved().folders.includes(one), 'it is saved and joins the library', saved());
    await close();
    const r2 = await exp();
    check(r2.ok && path.dirname(r2.out) === one, 'exports land in it', r2);

    // ---- kept over a restart
    errs.push(...run.errs);
    await app.close();
    run = await launch({ ...opts, keepProfile: true }); ({ w, app } = run);
    await open();
    check(await onOf('Skip length') === '5 seconds' && await onOf('Exports') === 'In one folder', 'kept over a restart');
    // a drive that isn't there: a clear message, nothing saved somewhere else
    await close();
    await openDiscordClip(w);
    fs.rmSync(one, { recursive: true, force: true }); fs.writeFileSync(one, 'not a folder');
    const r3 = await exp();
    check(!r3.ok && /exports folder can't be used/.test(r3.error), 'an unusable folder gives a clear message', r3);
    await open(); await opt('Exports', 'Next to the clip');
    const r4 = await exp();
    check(r4.ok && path.dirname(r4.out) === path.dirname(src), 'back to next to the clip', r4);
  } catch (e) { check(false, 'test crashed: ' + (e.stack || e.message).slice(0, 600)); } finally {
    errs.push(...run.errs);
    await run.app.close();
  }
  check(!errs.length, 'no page errors', errs);
  done();
})();
