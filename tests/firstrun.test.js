// The first screen when there are no clips to show: Add Folder right there, and what it says in each case.
const fs = require('fs');
const path = require('path');
const { launch, checker, FIX, OUT } = require('./helpers');

(async () => {
  const { check, done } = checker('firstrun');
  if (process.platform === 'win32') { console.log('SKIP firstrun (it would find the recorder folders of this PC)'); return; }
  fs.mkdirSync(OUT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(OUT, 'firstrun-')), home = path.join(dir, 'home'), clips = path.join(dir, 'clips'), none = path.join(dir, 'none');
  for (const d of [home, none]) fs.mkdirSync(d);
  fs.cpSync(path.join(FIX, 'nv'), clips, { recursive: true });

  // no library folder at all, and a home folder with no recorder in it
  const { app, w, errs } = await launch({ name: 'firstrun', library: [], first: '.libempty', ownExports: false, env: { HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') } });
  const wait = ms => w.waitForTimeout(ms);
  const pick = p => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => { global.asked = (global.asked || 0) + 1; return p ? { canceled: false, filePaths: [p] } : { canceled: true, filePaths: [] }; }; }, p);
  const text = () => w.$eval('#libgrid', e => e.innerText);
  const toast = () => w.$eval('#libtoast', e => (e.className.includes('show') ? e.textContent : ''));
  const add = async () => { await w.click('.libempty button'); await wait(900); };
  try {
    check(/^No clips yet\. Add the folder your recorder saves to, or drop it here\./.test(await text()), 'says what to do', await text());
    check((await w.$eval('.libempty button', e => e.textContent)) === 'Add Folder', 'the button adds a folder');
    await pick(null); await add();
    check(await app.evaluate(() => global.asked) === 1 && !(await w.evaluate(() => settingsOpen())), 'it opens the folder window at once');
    check(!!(await w.$('.libempty button')) && !(await toast()), 'cancelled: nothing changes', await toast());

    await pick(none); await add();
    check(/^No clips in your folders yet/.test(await text()) && !!(await w.$('.libempty button')), 'a folder without clips says so and still offers Add Folder', await text());
    await add();
    check(/already in your library/.test(await toast()), "picking one that's already there says so", await toast());

    // the only folder is on a drive that's gone
    fs.renameSync(none, none + '-away');
    await w.evaluate(() => loadLibrary()); await wait(600);
    check(/^Your clip folder can't be found/.test(await text()), "a drive that's gone isn't called no clips", await text());
    fs.renameSync(none + '-away', none);

    // with the keyboard
    await w.evaluate(() => loadLibrary()); await wait(600);
    await pick(clips); await w.focus('.libempty button'); await w.keyboard.press('Enter');
    await w.waitForSelector('#libgrid .clip', { timeout: 15000 }).catch(() => {});
    check((await w.$$('#libgrid .clip')).length > 3 && !(await w.$('.libempty')), 'the clips show up right after adding their folder');
    check(errs.length === 0, 'no page errors', errs);
  } catch (e) { check(false, 'ran to the end', String(e.stack || e).slice(0, 600)); }
  await app.close();
  done();
})();
