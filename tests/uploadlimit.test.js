// Discord upload limit (Dec 2026): Settings > Discord uploads picks Free (20 MB), Nitro Basic (50 MB) or
// Nitro (1 GB, Oct 22, 2026). The editor's "Copy under" / "Export under" items, the size in the side
// panel (amber when over), the Copy warnings and the card copy toast follow it. Copy under gives the
// plain copy when that already fits, and a big limit never makes an export bigger than a normal one.
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { launch, checker, gopLibrary, OUT } = require('./helpers');
const { check, done } = checker('uploadlimit');

const FF = fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg';
const MB = 1048576;

(async () => {
  // one clip of about 25 MB (lossless test picture): over the free limit, under Nitro Basic's
  const dir = path.join(OUT, 'limitlib', 'nv', 'Peak');
  const big = path.join(dir, 'Peak 2026.10.25 - 20.00.00.01.DVR.mp4');
  if (!fs.existsSync(big)) {
    fs.mkdirSync(dir, { recursive: true });
    execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=12', '-f', 'lavfi', '-i', 'sine=f=440:d=12',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-metadata:s:a:0', 'handler_name=SoundHandle', big]);
  }
  const size = fs.statSync(big).size;
  const gop = path.join(gopLibrary()[0], 'Deadlock', 'Deadlock 2026.10.20 - 20.10.10.01.DVR.mp4');
  const { app, w, errs } = await launch({ name: 'uploadlimit', library: [path.dirname(dir), path.dirname(path.dirname(gop))] });
  const menuText = async id => { await w.click('#' + id); await w.waitForTimeout(250); const t = await w.$eval('#ctxmenu', m => m.innerText); await w.keyboard.press('Escape'); await w.waitForTimeout(150); return t; };
  const openClip = async f => {
    await w.click(`#libgrid .clip:has(.cfile:text-is("${path.basename(f)}"))`); await w.waitForSelector('#qt.on');
    await w.waitForFunction(() => document.getElementById('qtstage').dataset.renderer, null, { timeout: 15000 });
    await w.waitForTimeout(800);
  };
  const setLimit = async label => {
    await w.keyboard.press('Control+Comma'); await w.waitForTimeout(400);
    await w.click(`.setsec:has(h3:text-is("Discord uploads")) .setopt:has-text("${label}")`); await w.waitForTimeout(300);
    await w.keyboard.press('Escape'); await w.waitForTimeout(300);
  };
  try {
    check(size > 21 * MB && size < 45 * MB, 'the test clip is between the free and Nitro Basic limits', size);
    // Settings
    await w.keyboard.press('Control+Comma'); await w.waitForTimeout(400);
    const rows = await w.$$eval('.setsec:has(h3:text-is("Discord uploads")) .setopt', els => els.map(e => e.querySelector('.setname').textContent + (e.classList.contains('on') ? '*' : '')));
    check(JSON.stringify(rows) === JSON.stringify(['Free (20 MB)*', 'Nitro Basic (50 MB)', 'Nitro (1 GB)']), 'Settings > Discord uploads: three plans, Free by default', rows);
    await w.keyboard.press('Escape'); await w.waitForTimeout(300);

    // free: the big clip is over
    await openClip(big);
    check(await w.$eval('#qtsize', e => e.classList.contains('over')), 'the size is marked over 20 MB');
    check((await menuText('qtcopymenu')).startsWith('Copy under 20 MB (Discord)'), 'Copy under 20 MB');
    check((await menuText('qtsavemenu')).includes('Export under 20 MB (Discord)'), 'Export under 20 MB');
    await w.click('#qtcopy'); await w.waitForFunction(() => /Copied|Couldn't/i.test(document.getElementById('qtstatus').textContent), null, { timeout: 30000 }); await w.waitForTimeout(200);
    let msg = await w.$eval('#qtstatus', e => e.textContent);
    check(/Over 20 MB: Discord needs Nitro to send it\. Try Copy under 20 MB\./.test(msg), 'Copy warns about the free limit', msg);
    const r20 = await w.evaluate(t => T.qtExport({ path: window.qtActivePath(), start: 0, end: 12, as: 'video', dest: 'temp', audio: {}, fx: null, target: t }), 20 * MB);
    check(r20.ok && !r20.fits && r20.size <= 20 * MB, 'Copy under 20 MB makes a smaller file', r20);
    await w.keyboard.press('Control+w'); await w.waitForTimeout(600);

    // Nitro Basic: it fits, so Copy under gives the plain copy
    await setLimit('Nitro Basic');
    check(await w.evaluate(async () => (await T.settingsGet()).discordLimit) === 50, 'Nitro Basic is saved');
    await openClip(big);
    check(!(await w.$eval('#qtsize', e => e.classList.contains('over'))), 'not over 50 MB');
    check((await menuText('qtcopymenu')).startsWith('Copy under 50 MB (Discord)'), 'Copy under 50 MB');
    check((await menuText('qtsavemenu')).includes('Export under 50 MB (Discord)'), 'Export under 50 MB');
    await w.evaluate(() => { document.getElementById('qtstatus').textContent = ''; });
    await w.click('#qtcopy'); await w.waitForTimeout(400); await w.waitForFunction(() => /Copied|Couldn't/i.test(document.getElementById('qtstatus').textContent), null, { timeout: 30000 }); await w.waitForTimeout(200);
    msg = await w.$eval('#qtstatus', e => e.textContent);
    check(/Paste into Discord/.test(msg) && !/Over/.test(msg), 'no warning under Nitro Basic', msg);
    const r50 = await w.evaluate(t => T.qtExport({ path: window.qtActivePath(), start: 0, end: 12, as: 'video', dest: 'temp', audio: {}, fx: null, target: t }), 50 * MB);
    check(r50.ok && r50.fits && r50.size === size, 'Copy under 50 MB of a clip that fits is the plain copy', r50);
    await w.keyboard.press('Control+w'); await w.waitForTimeout(600);

    // the card copy toast follows the limit too
    await w.hover(`#libgrid .clip:has(.cfile:text-is("${path.basename(big)}"))`); await w.waitForTimeout(300);
    await w.evaluate(p => copyClips([L.data.clips.find(c => c.path === p)]), big); await w.waitForTimeout(800);
    let toast = await w.$eval('#libtoast', t => t.textContent);
    check(/Paste into Discord/.test(toast), 'card copy: no warning under Nitro Basic', toast);
    await setLimit('Free');
    await w.evaluate(p => copyClips([L.data.clips.find(c => c.path === p)]), big); await w.waitForTimeout(800);
    toast = await w.$eval('#libtoast', t => t.textContent);
    check(/over|It's/.test(toast) && /Discord needs Nitro to send it/.test(toast), 'card copy warns on the free plan', toast);

    // Nitro: 1 GB. An export under 1 GB that has to be made is no bigger than a normal export
    await setLimit('Nitro (1 GB)');
    await openClip(gop);
    check((await menuText('qtcopymenu')).startsWith('Copy under 1 GB (Discord)'), 'Copy under 1 GB');
    const fx = { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, layers: [], sounds: [] }; // an effect: it has to be encoded
    const plain = await w.evaluate(fx => T.qtExport({ path: window.qtActivePath(), start: 0, end: 12, as: 'video', dest: 'temp', audio: {}, fx }), fx);
    const gb = await w.evaluate(([fx, t]) => T.qtExport({ path: window.qtActivePath(), start: 0, end: 12, as: 'video', dest: 'temp', audio: {}, fx, target: t }), [fx, 1024 * MB]);
    check(plain.ok && gb.ok && gb.size <= plain.size * 1.2, 'under 1 GB is no bigger than a normal export', { plain: plain.size, gb: gb.size });
    await w.keyboard.press('Control+w'); await w.waitForTimeout(400);
    check(errs.length === 0, 'no page errors', errs);
  } catch (e) {
    check(false, 'threw: ' + (e.stack || e));
  }
  await app.close();
  done();
})();
