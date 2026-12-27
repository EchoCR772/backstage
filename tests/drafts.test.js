// Drafts and finished combined videos: saved by themselves (leaving, closing the window, starting the app again), the
// Drafts button and its cards, going on where it was left, clips that were moved, deleted or replaced meanwhile, Copy and
// Export from a card, the Combined tag, and changing a finished one again.
const { OUT, FF, probe, launch, checker } = require('./helpers.js');
const { near, CLIPS, file, makeClips, frames, colour } = require('./colourclips.js');
const fs = require('fs');
const path = require('path');
const { check, done } = checker('drafts');

const part = process.env.ONLY || '', LIB = makeClips('draftslib' + part);
const key = p => Object.keys(file).find(k => file[k] === p);
const settled = async w => { await w.waitForFunction(() => window.qtActivePath() && !window.qtFx.moving() && document.getElementById('qtstage').dataset.renderer); await w.waitForTimeout(400); };
const start = async (w, keys) => { await w.evaluate(async paths => { await window.startJoin(paths.map(p => L.data.clips.find(c => c.path === p))); }, keys.map(k => file[k])); await settled(w); };
const leave = async w => { await w.evaluate(() => window.qtHide()); await w.waitForTimeout(500); };
const toast = w => w.evaluate(() => ['undotoast', 'libtoast'].map(i => document.getElementById(i)).filter(e => e.classList.contains('show')).map(e => e.textContent).join(' '));
const spans = w => w.evaluate(() => window.qtJoin.layout(null, true).list.map(v => [Math.round(v.in * 10) / 10, Math.round(v.out * 10) / 10].join('-')).join());
const items = async w => (await w.evaluate(() => window.qtJoin.items())).map(key).join();
const cards = w => w.$$eval('#libgrid .clip.draft', e => e.map(x => x.innerText.replace(/\s+/g, ' ').trim()));
const chips = w => w.$$eval('#libkinds .chip', e => e.map(x => x.textContent + (x.classList.contains('on') ? '*' : '')).join());
const reload = async w => { await w.evaluate(async () => { L.dirty = true; await loadLibrary(); }); await w.waitForTimeout(500); };
const trim = async (w, t, k) => { await w.evaluate(t => window.qtApi.seekTo(t), t); await w.waitForTimeout(120); await w.keyboard.press(k); await w.waitForTimeout(120); };
const stored = ud => JSON.parse(fs.readFileSync(path.join(ud, 'combined.json'), 'utf8'));
const shot = async (w, n) => { if (process.env.SHOTS) await w.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }); };
const order = f => frames(f).map(colour).filter((c, i, l) => c !== 'white' && c !== l.slice(0, i).reverse().find(x => x !== 'white')).join();
const ud = path.join(OUT, 'profile-drafts' + part);

async function kept() {
  let { app, w, errs } = await launch({ name: 'drafts' + part, library: [LIB] });
  w.setDefaultTimeout(8000);
  check(!(await w.$('#draftsbtn')), 'no Drafts button without a draft');
  await start(w, ['red', 'green']);
  await trim(w, 4, 'o');
  await leave(w);
  check(/^Saved in Drafts\./.test(await toast(w)) && await w.evaluate(() => L.sel.size) === 0, 'leaving says that it is saved', await toast(w));
  check(/,Drafts$/.test(await chips(w)) && !!(await w.$('.chipline')), 'the Drafts button is after the filters', await chips(w));
  await w.click('.toastbtn'); await w.waitForTimeout(400);
  let c = await cards(w);
  check(c.length === 1 && /Draft/.test(c[0]) && /Peak \+ 1 more/.test(c[0]) && /2 clips/.test(c[0]) && /0:09/.test(c[0]) && /Drafts\*$/.test(await chips(w)) && await w.textContent('#libname') === 'Drafts', 'Show goes there: one card with the tag, its clips and length', [c, await chips(w)]);
  await shot(w, 'drafts-1');
  await w.hover('.clip.draft'); await w.waitForTimeout(400); await shot(w, 'drafts-2');
  // on where it was left
  await w.click('.clip.draft'); await settled(w);
  check(await items(w) === 'red,green' && await spans(w) === '0-4,0-5' && near(await w.evaluate(() => window.qtApi.t()), 4, 0.1) && await w.isVisible('#qtjoin'), 'a click opens it as it was, where it was', [await items(w), await spans(w), await w.evaluate(() => window.qtApi.t())]);
  // in Edit, on the second clip, with text over both
  await w.keyboard.press('e'); await w.waitForTimeout(500);
  await w.evaluate(() => { const s = window.qtFx.state() || {}; window.qtFx.setState({ ...s, layers: [{ id: 'aa1', type: 'shape', shape: 'rect', fill: true, color: '#ffffff', stroke: 0.01, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, start: 3, end: 6, track: 1, on: true }] }); }); await w.waitForTimeout(500);
  await w.evaluate(() => window.qtFx.seekAt(6)); await settled(w);
  await leave(w);
  check(await toast(w) === '' || !/Saved/.test(await toast(w)), 'nothing said when he came from Drafts', await toast(w));
  check((await cards(w)).length === 1, 'still one draft', await cards(w));
  await w.click('.clip.draft'); await settled(w);
  let s = await w.evaluate(() => ({ level: window.qtJoin.inEdit(), t: window.qtApi.t(), at: window.qtActivePath(), on: window.qtJoin.edits()[0].fx.layers[0].on }));
  check(s.level && key(s.at) === 'green' && near(s.t, 2, 0.1) && s.on, 'back in Edit on the second clip, with what was added', s);
  // the window closes in the middle of a change
  await w.evaluate(() => { window.qtApi.seekTo(3); }); await w.waitForTimeout(200);
  await w.keyboard.press('o'); await w.evaluate(() => { window.dispatchEvent(new Event('beforeunload')); });
  await w.waitForTimeout(400);
  await app.close();
  const had = Object.values(stored(ud));
  check(had.length === 1 && had[0].items[1].edit && near(had[0].items[1].edit.out, 3, 0.05) && !JSON.stringify(had).includes('base64'), 'closing the window keeps the last change', had.map(r => r.items.map(x => x.edit && [x.edit.in, x.edit.out])));

  // moved to another folder while the app was closed
  const to = path.join(LIB, 'Peak', 'renamed.mp4'), old = file.green; fs.renameSync(old, to); file.green = to;
  ({ app, w, errs } = await launch({ name: 'drafts' + part, library: [LIB], keepProfile: true }));
  w.setDefaultTimeout(8000);
  await w.click('#draftsbtn'); await w.waitForTimeout(400);
  c = await cards(w);
  check(c.length === 1 && !/missing/i.test(c[0]) && /0:07/.test(c[0]), 'after a restart it is there, and a clip renamed in File Explorer is found', c);
  await w.click('.clip.draft'); await settled(w);
  check(await items(w) === 'red,green' && await spans(w) === '0-4,0-3', 'with everything in it', [await items(w), await spans(w)]);
  await w.keyboard.press('e'); await w.waitForTimeout(400);
  await leave(w);
  // deleted: its place stays
  const away = path.join(OUT, 'drafts-away.mp4'); fs.renameSync(file.green, away); await reload(w);
  c = await cards(w);
  check(/Missing/.test(c[0]) && /1 of 2 clips missing/.test(c[0]), 'a clip that is gone leaves a Missing spot', c);
  await shot(w, 'drafts-3');
  await w.click('.clip.draft'); await w.waitForTimeout(400);
  check(!(await w.evaluate(() => window.qtActivePath())) && /Only one/.test(await toast(w)), 'with one clip left it says so and stays', await toast(w));
  fs.renameSync(away, file.green); await reload(w);
  check(!/missing/i.test((await cards(w))[0]), 'the clip is back, and so is its place', await cards(w));
  // three clips, one missing: the others go on, its place is kept
  await w.click('#libkinds .chip'); await w.waitForTimeout(300);
  check(/^All\*/.test(await chips(w)) && !(await cards(w)).length && !!(await w.$('#libgrid .clip')), 'another filter goes back to the clips', await chips(w));
  await start(w, ['red', 'green', 'gold']); await trim(w, 1, 'i'); await leave(w);
  fs.renameSync(file.green, away); await reload(w);
  await w.click('#draftsbtn'); await w.waitForTimeout(400);
  c = await cards(w);
  check(c.length === 2 && /1 of 3 clips missing/.test(c[0]) && /1 of 2/.test(c[1]), 'two drafts, the newest first', c);
  await w.click('.clip.draft'); await settled(w);
  check(await items(w) === 'red,gold' && await spans(w) === '1-6,0-4', 'one missing: the other two open', [await items(w), await spans(w)]);
  await trim(w, 5, 'o'); await leave(w);
  fs.renameSync(away, file.green); await reload(w);
  await w.click('.clip.draft'); await settled(w);
  check(await items(w) === 'red,green,gold' && await spans(w) === '1-5,0-5,0-4', 'back again, in its old place', [await items(w), await spans(w)]);
  // deleted while it's open, with Undo
  await w.evaluate(p => { trashClips([L.data.clips.find(c => c.path === p)]); }, file.gold); await w.waitForTimeout(500);
  check(await items(w) === 'red,green' && /A draft uses it/.test(await toast(w)), 'deleting a clip says that a draft uses it', [await items(w), await toast(w)]);
  await w.click('.toastbtn'); await w.waitForTimeout(500);
  check(await items(w) === 'red,green,gold', 'Undo puts it back in', await items(w));
  await leave(w);
  check((await cards(w)).length === 2, 'and there is no second draft of it', await cards(w));
  await app.evaluate(() => {}); await app.close();
  return errs;
}

async function finished() {
  const { app, w, errs, ex } = await launch({ name: 'drafts' + part, library: [LIB] });
  w.setDefaultTimeout(8000);
  const made = () => fs.readdirSync(ex).filter(f => /\.mp4$/.test(f)), ready = () => w.waitForFunction(() => !D.job && !exportsRunning(), null, { timeout: 40000 });
  await start(w, ['red', 'green', 'gold']); await trim(w, 1, 'i'); await trim(w, 3, 'o');
  // text that runs on over the next clip, and its picture is drawn when the card makes it
  await w.keyboard.press('e'); await w.waitForTimeout(400);
  await w.evaluate(() => { const s = window.qtFx.state() || {}; window.qtFx.setState({ ...s, layers: [{ id: 'bb1', type: 'shape', shape: 'rect', fill: true, color: '#2030c0', stroke: 0.01, box: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, start: 2, end: 5, track: 1, on: true }] }); }); await w.waitForTimeout(500);
  await w.keyboard.press('e'); await w.waitForTimeout(400);
  await leave(w);
  await w.click('#draftsbtn'); await w.waitForTimeout(300);
  // renamed
  await w.click('.clip.draft', { button: 'right' }); await w.click('#ctxmenu >> text=Rename'); await w.fill('.modal input', 'Best of Peak'); await w.keyboard.press('Enter'); await w.waitForTimeout(400);
  check(/Best of Peak/.test((await cards(w))[0]), 'a draft can be renamed', await cards(w));
  // copied from the card: it stays
  await w.hover('.clip.draft'); await w.click('.clip.draft .hbtn.primary'); await ready(); await w.waitForTimeout(300);
  check(/^Copied/.test(await toast(w)) && (await cards(w)).length === 1, 'Copy from its card, and it is still a draft', await toast(w));
  // exported from the card
  await w.hover('.clip.draft'); await w.click('.clip.draft .hbtn >> nth=0'); await w.waitForFunction(() => exportsRunning() || /^Exported/.test(document.getElementById('libtoast').textContent)); await ready(); await w.waitForTimeout(300);
  const f = made().map(x => path.join(ex, x));
  check(f.length === 1 && path.basename(f[0]) === 'Best of Peak.mp4' && /^Exported Best of Peak/.test(await toast(w)), 'Export from its card makes a file with its name', [made(), await toast(w)]);
  const all = frames(f[0]), at = t => colour(all.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)));
  check(near(+probe(f[0]).format.duration, 11, 0.06) && at(0.5) === 'red' && at(1.5) === 'blue' && at(2.5) === 'blue' && at(3.5) === 'blue' && at(4.5) === 'green' && at(9.5) === 'gold', 'the trims, the order and what runs on are in it', [probe(f[0]).format.duration, [0.5, 1.5, 2.5, 3.5, 4.5, 9.5].map(at)]);
  check(!(await cards(w)).length && /Drafts\*/.test(await chips(w)), 'it is no draft any more', await cards(w));
  await w.waitForFunction(p => L.data.clips.some(c => c.path === p), f[0], { timeout: 10000 }); await w.waitForTimeout(300);
  await w.click('#libkinds .chip'); await w.waitForTimeout(400);
  check(!/Drafts/.test(await chips(w)), 'and the button goes with the last one', await chips(w));
  const tag = await w.evaluate(p => { const el = [...document.querySelectorAll('#libgrid .clip')].find(e => e._clip.path === p); return el && el.querySelector('.ckind').textContent; }, f[0]);
  check(tag === 'Combined', 'on Home it has the Combined tag', tag);
  await shot(w, 'drafts-4');
  await w.click('#libkinds .chip:text-is("Edited")'); await w.waitForTimeout(400);
  check(await w.evaluate(p => L.list.some(c => c.path === p), f[0]), 'it is under Edited');
  // opened again as what it was made of
  await w.evaluate(p => { const el = [...document.querySelectorAll('#libgrid .clip')].find(e => e._clip.path === p); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 500, clientY: 300 })); }, f[0]);
  await w.waitForTimeout(300); await w.click('#ctxmenu >> text=Edit Combined Clips'); await settled(w);
  check(await items(w) === 'red,green,gold' && await spans(w) === '1-3,0-5,0-4', 'Edit Combined Clips opens its clips again', [await items(w), await spans(w)]);
  await leave(w);
  check(!/Saved/.test(await toast(w)) && !(await w.$('#draftsbtn')), 'only looking makes no draft', await toast(w));
  await w.evaluate(p => openDraft(combinedOf(L.data.clips.find(c => c.path === p))), f[0]); await settled(w);
  await trim(w, 2, 'o'); await leave(w);
  check(/Saved in Drafts/.test(await toast(w)) && !!(await w.$('#draftsbtn')) && await w.evaluate(p => !!combinedOf(L.data.clips.find(c => c.path === p)), f[0]), 'a change makes a new draft, and the finished one stays what it is', await toast(w));
  // exported from the editor: no draft either
  await w.click('#draftsbtn'); await w.waitForTimeout(300); await w.click('.clip.draft'); await settled(w);
  await w.click('#qtsave'); await w.waitForFunction(() => /Exported/.test(document.querySelector('.qt-foot').textContent), null, { timeout: 40000 });
  await leave(w);
  check(made().length === 2 && !(await cards(w)).length && !(await w.evaluate(() => drafts().length)), 'exported in the editor: no draft', [made(), await cards(w)]);
  check(order(path.join(ex, made().find(x => x !== 'Best of Peak.mp4'))).startsWith('red,blue,green'), 'with the change');
  await w.click('#libkinds .chip'); await w.waitForTimeout(300);

  // the same clips again: the draft goes on, or starts over
  await start(w, ['red', 'gold']); await trim(w, 2, 'i'); await leave(w);
  await start(w, ['red', 'gold']);
  check(await spans(w) === '2-6,0-4' && /Picked up from Drafts/.test(await toast(w)), 'the same clips in the same order: that draft goes on', [await spans(w), await toast(w)]);
  await w.click('.toastbtn'); await settled(w);
  check(await spans(w) === '0-6,0-4', 'Start Over: as the clips are saved', await spans(w));
  await trim(w, 1, 'i'); await leave(w);
  check(await w.evaluate(() => drafts().length) === 1, 'and there is one draft of them', await w.evaluate(() => drafts().length));
  // Clear, and Undo
  await start(w, ['red', 'gold']);
  await w.click('.qj-link:has-text("Clear")'); await w.waitForTimeout(500);
  check(await w.evaluate(() => drafts().length) === 0, 'Clear deletes the draft');
  await w.click('.toastbtn'); await w.waitForTimeout(700);
  check(await w.evaluate(() => drafts().length) === 1 && await spans(w) === '1-6,0-4', 'Undo brings it back', await spans(w));
  await leave(w);
  // deleting a draft leaves its clips alone
  await w.click('#draftsbtn'); await w.waitForTimeout(300);
  await w.hover('.clip.draft'); await w.click('.clip.draft .cact .cbtn >> nth=1'); await w.waitForTimeout(400);
  check(!(await cards(w)).length && /clips are still there/.test(await toast(w)) && fs.existsSync(file.red), 'Delete on its card', await toast(w));
  await w.click('.toastbtn'); await w.waitForTimeout(400);
  check((await cards(w)).length === 1, 'Undo', await cards(w));
  // clips in drafts aren't offered for shortening
  await w.evaluate(async p => { await T.qtEdit(p, { in: 1, out: 2, dur: 6, audio: {} }); L.dirty = true; await loadLibrary(); await freeSpaceBox(); }, file.red); await w.waitForTimeout(600);
  check(!(await w.$$('.sp-list .sp-row')).length, 'Free Up Space leaves out clips a draft uses', await w.$eval('.sp-list', e => e.innerText));
  await w.keyboard.press('Escape'); await w.waitForTimeout(300);
  // its file was replaced by another one: the old trim isn't about that
  fs.copyFileSync(file.green, file.red); await reload(w);
  await w.click('.clip.draft'); await w.waitForTimeout(300);
  const said = await toast(w); await settled(w);
  check(/different file now/.test(said) && !/^1-/.test(await spans(w).then(s => s.replace(/^1-2,/, ''))), 'a clip that is another file now comes in as it is saved, and it says so', [said, await spans(w)]);
  await leave(w);
  await app.close();
  return errs;
}

(async () => {
  let errs = [];
  try { if (!part || part === 'kept') errs = errs.concat(await kept()); if (!part || part === 'finished') { if (!part) makeClips('draftslib'); errs = errs.concat(await finished()); } }
  catch (e) { check(false, 'ran to the end', String(e.stack || e).slice(0, 900)); }
  check(!errs.length, 'no page errors', errs);
  done();
})();
