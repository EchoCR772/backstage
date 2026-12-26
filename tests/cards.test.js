// Home's cards (Dec 20, his design): the whole video shows (16:9 area, nothing cropped, odd shapes get the
// blurred picture beside them), the text sits under it on glass and stays on hover, with Trim and Copy beside
// the title. The title is the clip's name, else its file name (Discord's random names show game and date). The
// seek bar works like YouTube's, dragging it never drags the file, and the speaker turns on the previews' sound
// for every card. The editor's compact list keeps its own look.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { launch, checker, openDiscordClip, ROOT, OUT, LIB, FF, probe } = require('./helpers');

(async () => {
  const { check, done } = checker('cards');
  const dir = path.join(OUT, 'shapelib', 'nv'), wide = path.join(dir, 'Peak', 'Peak 2026.10.30 - 20.00.00.01.DVR.mp4'), tall = path.join(dir, 'Peak', 'Peak 2026.10.30 - 21.00.00.01.DVR.mp4');
  fs.mkdirSync(path.dirname(wide), { recursive: true });
  const ff = FF;
  for (const [f, size] of [[wide, '860x360'], [tall, '360x640']]) if (!fs.existsSync(f)) execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30:duration=3`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f]);
  const run = await launch({ name: 'cards', library: [...LIB, dir] });
  try {
    const { w } = run;
    await w.waitForTimeout(1500);
    const info = await w.$$eval('#libgrid .clip', els => els.map(e => {
      const r = e.getBoundingClientRect(), i = e.querySelector(':scope > img'), p = i && i.getBoundingClientRect(), b = e.querySelector('.cbottom').getBoundingClientRect();
      return { name: e._clip.name, w: r.width, h: r.height, pw: p && p.width, ph: p && p.height, fit: i && getComputedStyle(i).objectFit, over: p && Math.round(p.bottom - b.top), end: Math.round(r.bottom - b.bottom), back: /^url/.test(getComputedStyle(e.querySelector('.cback')).backgroundImage) };
    }));
    const pics = info.filter(x => x.pw);
    check(pics.length >= 8 && pics.every(x => Math.abs(x.pw / x.ph - 16 / 9) < 0.03), 'the video area is 16:9', pics.map(x => (x.pw / x.ph).toFixed(3)));
    check(pics.every(x => x.fit === 'contain' && x.back), 'the whole picture shows, with its blurred copy behind');
    check(pics.every(x => Math.abs(x.over) <= 2 && x.end <= 2), 'the text is under the video, not over it', pics.map(x => [x.over, x.end]));
    check(info.some(x => x.name === path.basename(wide) && x.pw) && info.some(x => x.name === path.basename(tall) && x.pw), 'wide and tall clips are there too');
    const cols = await w.evaluate(() => [V.cols, Math.floor((V.w + 18) / 328)]);
    check(cols[0] === cols[1], 'as many cards per row as before', cols);

    // titles
    const titles = await w.$$eval('#libgrid .clip', els => els.map(e => [e._clip.name, e.querySelector('.ctitle').textContent, e.querySelector('.ctitle').title || e.querySelector('.ctitle').dataset.tip]));
    const t1 = titles.find(x => x[0] === path.basename(wide)), t2 = titles.find(x => /^Destiny_2_/.test(x[0]));
    check(t1[1] === path.basename(wide, '.mp4'), 'the title is the file name', t1);
    check(t2 && /^Destiny 2, /.test(t2[1]) && !/[0-9a-f]{8}-/.test(t2[1]), 'a Discord file with a random name shows its game and date', t2);

    // hover: the text stays, Trim and Copy sit beside the title, the seek bar is on the video's edge
    const first = '#libgrid .clip >> nth=0';
    const look = () => w.$eval(first, e => {
      const o = s => +getComputedStyle(e.querySelector(s)).opacity, r = s => e.querySelector(s).getBoundingClientRect(), c = e.getBoundingClientRect(), seam = r('.cbottom').top;
      const rg = document.createRange(); rg.selectNodeContents(e.querySelector('.ctitle'));
      return { sub: o('.csubrow'), bar: o('.hbar'), snd: o('.csnd'), clear: Math.min(r('.ctitle').right - parseFloat(getComputedStyle(e.querySelector('.ctitle')).paddingRight)) <= r('.cbtns').left, inside: r('.cbtns').top >= seam && r('.cbtns').bottom <= r('.csubrow').top + 1,
        trk: [Math.round(r('.trk').left - c.left), Math.round(c.right - r('.trk').right), Math.round(seam - r('.trk').top)], pv: !!e.querySelector('.pv') && o('.pv'), video: !!e.querySelector(':scope > video'), knob: getComputedStyle(e.querySelector('.fill'), '::after').width };
    });
    const rest = await look();
    check(rest.sub === 1 && rest.bar === 0 && rest.snd === 0, 'at rest: the details, no buttons', rest);
    const box = await w.$eval(first, e => { const r = e.getBoundingClientRect(), s = e.querySelector('.cbottom').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, seam: s.y }; });
    await w.mouse.move(box.x + 120, box.y + 80); await w.waitForTimeout(900);
    const hov = await look();
    check(hov.sub === 1 && hov.bar === 1 && hov.snd === 1 && hov.clear && hov.inside && hov.video && hov.pv === false, 'on hover: the details stay, the buttons fit beside the title', hov);
    check(hov.trk.every((v, i) => Math.abs(v - [1, 1, 4][i]) <= 1), "the seek bar is a thin line on the video's edge", hov.trk);
    await w.mouse.move(box.x + box.w * .6, box.seam - 12, { steps: 4 }); await w.waitForTimeout(900);
    const up = await look();
    check(up.trk.every((v, i) => Math.abs(v - [13, 13, 15][i]) <= 1) && up.pv === 1 && up.snd === 0, 'near it the bar comes up with the picture of that moment', up);
    const shown = await w.$eval(first, e => { const v = e.querySelector('.pv video'), b = e.querySelector('.pv').getBoundingClientRect(), c = e.getBoundingClientRect(); return { t: v.currentTime / v.duration, on: v.classList.contains('on'), muted: v.muted, main: e.querySelector(':scope > video').currentTime, time: e.querySelector('.pv span').textContent, inside: b.left >= c.left && b.right <= c.right }; });
    check(Math.abs(shown.t - .6) < .06 && shown.on && shown.muted && shown.inside && /^\d+:\d\d$/.test(shown.time), 'the picture is from under the mouse', shown);
    // held: the picture fills the video, the file isn't dragged, and the clip jumps once when it's let go
    await w.evaluate(() => { window._drags = 0; window._drag0 = T.dragStart; document.addEventListener('dragstart', e => { if (!e.defaultPrevented) window._drags++; }); });
    await w.mouse.down(); await w.mouse.move(box.x + box.w * .3, box.seam - 40, { steps: 8 }); await w.waitForTimeout(500);
    const held = await w.$eval(first, e => { const b = e.querySelector('.pv').getBoundingClientRect(), c = e.getBoundingClientRect(), s = e.querySelector('.cbottom').getBoundingClientRect(); return { full: Math.abs(b.width - c.width) <= 3 && Math.abs(b.bottom - s.top) <= 2, scrub: e.classList.contains('scrubbing'), paused: e.querySelector(':scope > video').paused, controls: +getComputedStyle(e.querySelector('.cact')).opacity, lifted: document.body.classList.contains('dragout') }; });
    check(held.full && held.scrub && held.paused && held.controls === 0, 'held: the picture fills the video, the buttons are out of the way', held);
    check(!held.lifted && await w.evaluate(() => window._drags) === 0, "dragging the bar doesn't drag the file");
    await w.mouse.up(); await w.waitForTimeout(250);
    const let_ = await w.$eval(first, e => { const v = e.querySelector(':scope > video'); return { t: v && v.currentTime / v.duration, paused: v && v.paused, scrub: e.classList.contains('scrubbing') }; });
    check(let_.t > .25 && let_.t < .6 && !let_.paused && !let_.scrub, 'let go: it plays on from there', let_);

    // the speaker stays clear of the buttons above it and of the bar, also on the narrowest cards
    const gaps = await w.$eval(first, async e => { const g = () => { const r = s => e.querySelector(s).getBoundingClientRect(); return [r('.csnd').top - r('.cact').bottom, r('.cbottom').top - r('.csnd').bottom]; }; const a = g(), ow = e.style.width, oh = e.style.height; e.style.width = '310px'; e.style.height = Math.round(310 * 9 / 16) + 66 + 'px'; const b = g(); e.style.width = ow; e.style.height = oh; return [...a, ...b].map(Math.round); });
    check(gaps[0] >= 4 && gaps[1] >= 25 && gaps[2] >= 4 && gaps[3] >= 25, 'the speaker has its own room', gaps);

    // sound: off at first, on for every card once clicked, until the app closes
    const muted = () => w.$eval(first, e => { const v = e.querySelector(':scope > video'); return v && v.muted; });
    await w.mouse.move(box.x + 120, box.y + 80); await w.waitForTimeout(800);
    check(await muted() === true, 'previews start without sound');
    await w.click(`${first} >> .csnd`); await w.waitForTimeout(200);
    check(await muted() === false && await w.evaluate(() => 'sound' in JSON.parse(localStorage.library)) === false, 'the speaker turns it on, for this run only');
    check(await w.$('#qt.on') === null, "and doesn't open the clip");
    const tips = () => w.$$eval('#libgrid .csnd', e => [...new Set(e.map(x => x.title || x.dataset.tip))].join());
    check(await tips() === 'Mute', 'its tooltip says Mute on every card', await tips());
    const second = '#libgrid .clip >> nth=1';
    await w.hover(second, { position: { x: 120, y: 80 } }); await w.waitForTimeout(900);
    check(await w.$eval(second, e => e.querySelector(':scope > video').muted) === false, 'the next card has sound too');
    await w.evaluate(() => window.dispatchEvent(new Event('blur')));
    check(await w.$eval(second, e => e.querySelector(':scope > video').muted) === true, 'in another window it goes quiet');
    await w.evaluate(() => window.dispatchEvent(new Event('focus')));
    await w.click(`${second} >> .csnd`);
    check(await w.$eval(second, e => e.querySelector(':scope > video').muted) === true && await w.evaluate(() => L.sound) === false, 'clicked again, it is off for all');
    check(await tips() === 'Unmute', 'and then Unmute', await tips());

    await w.hover(first, { position: { x: 120, y: 80 } }); await w.waitForTimeout(300);
    await w.click(`${first} >> .hbtn >> nth=0`); await w.waitForSelector('#qt.on', { timeout: 8000 });
    check(true, 'Trim opens the clip');
    const head = await w.$eval('#qttitletext', e => e.textContent);
    await w.click('#qttitle'); const inName = await w.$eval('#qttitlein', e => e.value); await w.keyboard.press('Enter'); await w.waitForTimeout(200);
    check(inName === '' || inName === head, 'renaming starts with the current name', [inName, head]);
    check(await w.evaluate(() => L.data.clips.every(c => !c.title)), "leaving it as it is doesn't name the clip");
    await w.keyboard.press('Control+w'); await w.waitForTimeout(700);

    // selecting: the details stay, no buttons
    await w.click(first, { modifiers: ['Control'] }); await w.hover(first, { position: { x: 120, y: 80 } }); await w.waitForTimeout(400);
    const sel = await look();
    check(sel.sub === 1 && sel.bar === 0 && sel.snd === 0, 'while selecting, a hovered card has no buttons', sel);
    await w.keyboard.press('Escape'); await w.waitForTimeout(200);

    // Copy Audio, under Copy Video in a card's menu: the sound of the saved trim (Dec 25)
    const menuOf = async p => {
      await w.evaluate(p => { const i = L.list.findIndex(x => x.path === p); const row = V.rows.find(r => r.to && i >= r.from && i < r.to); $('libscroll').scrollTop = row ? Math.max(0, row.y - 100) : 0; }, p);
      await w.waitForTimeout(500);
      const box = await w.evaluate(p => { const el = [...document.querySelectorAll('#libgrid .clip')].find(e => e._clip.path === p); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 60 }; }, p);
      await w.mouse.click(box.x, box.y, { button: 'right' }); await w.waitForTimeout(300);
      return w.$$eval('#ctxmenu button', b => b.map(x => x.textContent.trim()));
    };
    const toast = () => w.$eval('#libtoast', e => e.textContent);
    const voiced = await w.evaluate(() => L.data.clips.find(c => /^Destiny_2_/.test(c.name)).path);
    await w.evaluate(p => window.trimmer.qtEdit(p, { in: 1, out: 3.5, dur: 10, audio: {} }), voiced);
    await w.evaluate(() => { L.dirty = true; return loadLibrary(); }); await w.waitForTimeout(400);
    let items = await menuOf(voiced);
    check(items.indexOf('Copy Audio') === items.indexOf('Copy Video') + 1, 'a card\'s menu has Copy Audio right under Copy Video', items);
    await w.click('#ctxmenu button:has-text("Copy Audio")');
    await w.waitForFunction(() => /Audio copied|error|sound/i.test(document.getElementById('libtoast').textContent), null, { timeout: 20000 });
    check(await toast() === 'Audio copied. Paste into Discord with Ctrl+V.', 'it says so when the audio is copied', await toast());
    const copies = await run.app.evaluate(({ app }) => process.mainModule.require('path').join(app.getPath('temp'), app.getName()));
    const mp3 = fs.readdirSync(copies, { recursive: true }).filter(f => /\.mp3$/.test(f)).map(f => path.join(copies, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    const pm = mp3 && typeof mp3 === 'string' && fs.existsSync(mp3) ? probe(mp3) : null;
    check(pm && /\.mp3$/.test(mp3) && pm.streams.every(s => s.codec_type === 'audio') && Math.abs(+pm.format.duration - 2.5) < 0.15, 'the copy is an MP3 of the trim alone', { mp3, pm });
    await w.keyboard.press('Escape');
    items = await menuOf(wide);
    await w.click('#ctxmenu button:has-text("Copy Audio")');
    await w.waitForFunction(() => /sound|error/i.test(document.getElementById('libtoast').textContent), null, { timeout: 10000 }).catch(() => {});
    check(await toast() === 'This clip has no sound.', 'a clip with no sound says so', await toast());
    await w.evaluate(p => window.trimmer.qtEdit(p, null), voiced);
    await w.keyboard.press('Escape'); await w.waitForTimeout(200);

    // the editor's list is untouched
    await openDiscordClip(w);
    const lc = await w.$eval('#qtcliplist .clip', e => ({ r: e.getBoundingClientRect().width / e.getBoundingClientRect().height, fit: getComputedStyle(e.querySelector('img')).objectFit, back: getComputedStyle(e.querySelector('.cback')).display }));
    check(Math.abs(lc.r - 4 / 3) < 0.03 && lc.fit === 'cover' && lc.back === 'none', "the editor's compact cards keep their look", lc);
  } catch (e) { check(false, 'test crashed: ' + (e.stack || e.message).slice(0, 500)); } finally {
    await run.app.close();
  }
  check(!run.errs.length, 'no page errors', run.errs);
  done();
})();
