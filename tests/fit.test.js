// Make Them Fit: after a copy that's over Discord's limit, the message's button makes every clip fit and copies
// them together. On a library made in tests/out, with the limit set to 2 MB so the clips can be small.
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { launch, checker, probe, OUT, FF } = require('./helpers');
const { check, done } = checker('fit');
const MB = 1048576;

function library() {
  const root = path.join(OUT, 'fitlib'), dir = path.join(root, 'nv', 'Peak');
  const make = (n, size, secs, kbps) => {
    const f = path.join(dir, `Peak 2026.12.${20 - n} - 20.10.10.0${n}.DVR.mp4`);
    if (!fs.existsSync(f)) execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=${size}:r=30:d=${secs},noise=alls=12:allf=t`, '-f', 'lavfi', '-i', `sine=f=440:d=${secs}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', kbps + 'k', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f]);
    return f;
  };
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return { lib: path.join(root, 'nv'), small: make(0, '640x360', 4, 1500), big: make(1, '1280x720', 8, 12000), soft: make(2, '1280x720', 20, 6000), long: make(3, '640x360', 70, 1500) };
}

(async () => {
  const F = library();
  const { app, w, errs } = await launch({ name: 'fit', library: [F.lib] });
  const say = () => w.$eval('#libtoast', e => (e.classList.contains('show') ? e.textContent : ''));
  const until = (re, ms = 60000) => w.waitForFunction(s => { const t = document.getElementById('libtoast'); return t.classList.contains('show') && new RegExp(s).test(t.textContent); }, re, { timeout: ms, polling: 50 }).then(say, () => say());
  // (on a PC someone is using the tests leave the real clipboard alone: the app's stand-in for it is read instead)
  const board = () => app.evaluate(({ clipboard }) => (global.quietClip !== undefined ? global.quietClip : clipboard.readText())).then(t => t.split('\n').filter(Boolean));
  const put = t => app.evaluate(({ clipboard }, x) => { if (global.quietClip !== undefined) global.quietClip = x; else clipboard.writeText(x); }, t);
  const run = (fn, files) => w.evaluate(([f, ps]) => { (f === 'copy' ? copyClips : fitClips)(ps.map(p => L.data.clips.find(c => c.path === p))); }, [fn, files]);
  const menu = async f => { await w.click(`#libgrid .clip:has(.cfile:text-is("${path.basename(f)}"))`, { button: 'right' }); await w.waitForTimeout(250); const t = await w.$eval('#ctxmenu', m => m.innerText); await w.keyboard.press('Escape'); await w.waitForTimeout(200); return t; };
  try {
    await w.evaluate(() => { DISCORD_TIERS.push([2, 'Test', 'too big']); L.discordLimit = 2; });

    // the button after a copy
    await run('copy', [F.small]); await until('Copied');
    check(!(await w.$('#libtoast .toastbtn')), 'a clip that fits: no button', await say());
    await run('copy', [F.small, F.big]);
    check(/^Copied 2 clips\. One of them is over 2 MB.*Make Them Fit$/.test(await until('Copied 2')), 'over the limit: Make Them Fit', await say());
    check((await board()).join() === [F.small, F.big].join(), 'the plain copy is on the clipboard already', await board());
    await w.click('#libtoast .toastbtn');
    check(/of 2\.\.\. \d+% Cancel$/.test(await until('of 2\\.\\.\\.')), 'it says how far along it is', await say());
    check((await board()).join() === [F.small, F.big].join(), 'and leaves the clipboard alone until they are ready');
    check(/^Copied 2 clips under 2 MB\. Paste/.test(await until('under 2 MB')), 'both copied', await say());
    let b = await board();
    check(b.length === 2 && b[0] === F.small && b[1] !== F.big && fs.statSync(b[1]).size <= 2 * MB && fs.statSync(b[1]).size > 1.2 * MB, 'the one that fits as it is, the other made smaller', b.map(f => fs.statSync(f).size));
    const p = probe(b[1]);
    check(Math.abs(p.format.duration - 8) < 0.1 && p.streams[0].height === 720 && path.basename(b[1]).startsWith('Peak 2026.12.19'), 'all of it, at its own size, under its name', [p.format.duration, p.streams[0].height, path.basename(b[1])]);
    const first = b[1];

    // again: nothing is made twice
    const t0 = Date.now();
    await w.evaluate(() => libToast('')); await run('fit', [F.big]); await until("^Copied\\. It's");
    b = await board();
    check(b.length === 1 && b[0] === first && Date.now() - t0 < 1500, 'the same clip again is copied at once', [b, Date.now() - t0]);

    // too long, and long enough to look soft
    await run('fit', [F.big, F.long, F.soft]); await until('left out');
    check(/^Copied 2 clips under 2 MB\. One of them is long for that size, so it will look soft\./.test(await say()) && /Peak 2026\.12\.17.* is too long to fit and was left out/.test(await say()), 'the soft one and the one left out are named', await say());
    b = await board();
    check(b.length === 2 && fs.statSync(b[1]).size <= 2 * MB && probe(b[1]).streams[0].height === 480, 'the rest are copied', b);
    await run('fit', [F.long]); await until('too long');
    check(/^It's too long to fit in 2 MB\. Trim it shorter first\.$/.test(await say()) && (await board()).length === 2, 'one that is too long says so and the clipboard stays', await say());

    // its trim counts: the long one's last 4 seconds fit as they are
    await w.evaluate(async f => { const c = L.data.clips.find(x => x.path === f), e = { in: 66, out: 70, dur: 70, audio: {} }; await T.qtEdit(f, e); c.edit = e; }, F.long);
    await run('fit', [F.long]); await until('Copied');
    b = await board();
    check(b.length === 1 && Math.abs(probe(b[0]).format.duration - 4) < 0.15 && probe(b[0]).streams[0].height === 360, 'a trimmed clip that fits is the lossless trim', b.map(f => probe(f).format.duration));

    // Cancel, then something else copied while they're being made
    await w.evaluate(async f => { const c = L.data.clips.find(x => x.path === f), e = { in: 0.5, out: 19.5, dur: 20, audio: {} }; await T.qtEdit(f, e); c.edit = e; }, F.soft);
    await put('mine');
    await run('fit', [F.soft]); await until('Making it fit'); await w.click('#libtoast .toastbtn'); await w.waitForTimeout(1200);
    check(await say() === '' && (await board()).join() === 'mine' && await w.evaluate(() => fitting === null), 'Cancel stops it and copies nothing', [await say(), await board()]);
    await run('fit', [F.soft]); await until('Making it fit'); await put('something else');
    check(/^Ready\. It's .*Copy$/.test(await until('Ready')) && (await board()).join() === 'something else', 'something else copied meanwhile stays; the clips wait', [await say(), await board()]);
    await w.click('#libtoast .toastbtn'); await until('^Copied\\. Paste');
    b = await board();
    check(b.length === 1 && fs.existsSync(b[0]) && fs.statSync(b[0]).size <= 2 * MB, 'its Copy button copies them', b);

    // started again while one is being made: the new one wins
    await w.evaluate(async f => { const c = L.data.clips.find(x => x.path === f), e = { in: 1, out: 19, dur: 20, audio: {} }; await T.qtEdit(f, e); c.edit = e; }, F.soft);
    await run('fit', [F.soft]); await until('Making it fit'); await run('fit', [F.big]); await until('^Copied');
    check((await board()).join() === first, 'another one started meanwhile takes over', await board());

    // the menus
    await w.evaluate(() => libToast(''));
    check(/Copy Video\nCopy under 2 MB \(Discord\)\n/.test(await menu(F.big)), 'the card menu has it for a clip over the limit', await menu(F.big));
    check(!/under/.test(await menu(F.small)), 'and not for one that fits');
    await w.evaluate(ps => { L.sel = new Set(ps); showSel(); }, [F.small, F.big]);
    check(/Copy each under 2 MB \(Discord\)/.test(await menu(F.big)), 'and for several selected clips', await menu(F.big));
    await w.evaluate(() => clearSel());
    check((await w.evaluate(() => T.copyMade(['/etc/hostname']))).ok === false, 'only files made here can be copied this way');
    check(!errs.length, 'no errors', errs);
  } catch (e) { check(false, 'ran to the end: ' + e.message.split('\n')[0]); }
  await app.close();
  done();
})();
