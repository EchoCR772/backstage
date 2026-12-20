// Dec 20, 2026: leaving a clip with back (mouse button, as Windows sends it, the title bar's arrow, Alt+Left)
// asks about unsaved changes made in Edit, once, and Keep Editing / Discard / Save Changes do what they say.
// Trim saves as you go, so there back just leaves, with even the last change kept.
const { launch, checker, gopLibrary } = require('./helpers');

(async () => {
  const { check, done } = checker('leaving');
  const { app, w, errs } = await launch({ name: 'leaving', library: gopLibrary() });
  const open = () => w.evaluate(() => !!window.qtActivePath());
  const asks = () => w.$$eval('.modal-ov.on', e => e.map(x => x.querySelector('h2').textContent));
  const saved = () => w.evaluate(() => { const c = L.data.clips[0]; return { texts: ((c.edit && c.edit.fx && c.edit.fx.layers) || []).map(l => l.text), in: c.edit ? c.edit.in : 0 }; });
  const onDisk = async () => { await w.waitForTimeout(400); await w.evaluate(() => { L.dirty = true; return loadLibrary(); }); await w.waitForTimeout(300); return saved(); };
  const side = b => w.evaluate(b => { const o = { button: b, bubbles: true, cancelable: true }; document.body.dispatchEvent(new MouseEvent('mousedown', o)); document.body.dispatchEvent(new MouseEvent('mouseup', o)); }, b);
  const ways = {
    'the mouse button': () => side(3),
    'the app command': () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('nav', 'back')),
    'the arrow': () => w.evaluate(() => $('navback').click()),
    'Alt+Left': () => w.keyboard.press('Alt+ArrowLeft'),
  };
  const text = t => w.evaluate(t => { const s = window.qtFx.state() || {}; window.qtFx.setState({ ...s, layers: [...(s.layers || []), { id: 't' + t, track: 1, type: 'text', start: 2, end: 5, x: 0.5, y: 0.5, text: t, size: 0.1, color: '#ffffff' }] }); }, t);
  const toEdit = async () => { if (await w.$eval('.qt-box', e => e.classList.contains('trim'))) { await w.keyboard.press('e'); await w.waitForTimeout(500); } };
  const answer = async t => { await w.click(`.modal-ov .mbtn >> text=${t}`); await w.waitForSelector('.modal-ov', { state: 'detached' }); await w.waitForTimeout(700); };
  try {
    check(await w.evaluate(() => L.editSave) === 'manual', 'manual saving is the default');
    await w.click('#libgrid .clip >> nth=0'); await w.waitForSelector('#qt.on'); await w.waitForTimeout(1200);

    // ---- Edit, nothing changed: no question
    await toEdit(); await side(3); await w.waitForTimeout(700);
    check(!(await open()) && !(await asks()).length, 'Edit without changes: back just leaves', await asks());

    // ---- Edit with a change: every way back asks, once
    await side(4); await w.waitForTimeout(1200);
    check(await open(), 'forward opens it again');
    await toEdit(); await text('one'); await w.waitForTimeout(500);
    check(await w.evaluate(() => window.qtDirty()), 'a text is an unsaved change');
    for (const [name, go] of Object.entries(ways)) {
      await go(); await w.waitForTimeout(400);
      check((await asks()).join() === 'Unsaved changes' && await open(), `${name} asks first`, await asks());
      for (const again of Object.values(ways)) { await again(); await w.waitForTimeout(340); }
      check((await asks()).length === 1, `${name}: pressing back again doesn't stack a second question`, await asks());
      await answer('Keep Editing');
      check(await open() && await w.evaluate(() => window.qtDirty()) && !(await saved()).texts.length, `${name}: Keep Editing stays, the change still there and unsaved`);
    }

    // ---- Discard, then Save Changes
    await side(3); await w.waitForTimeout(400); await answer('Discard');
    check(!(await open()) && !(await onDisk()).texts.length, 'Discard leaves and drops the change', await saved());
    await side(4); await w.waitForTimeout(1200); await toEdit();
    check(await open() && !(await w.evaluate(() => (window.qtFx.state() || {}).layers || [])).length, 'opened again, the clip is as it was');
    await text('two'); await w.waitForTimeout(500);
    await side(3); await w.waitForTimeout(400); await answer('Save Changes');
    check(!(await open()) && (await onDisk()).texts.join() === 'two', 'Save Changes leaves and keeps the change', await saved());

    // ---- a change right before pressing back asks too
    await side(4); await w.waitForTimeout(1200); await toEdit(); await text('three'); await side(3); await w.waitForTimeout(400);
    check((await asks()).join() === 'Unsaved changes', 'changed a moment ago: it asks', await asks());
    await answer('Discard');
    check((await onDisk()).texts.join() === 'two', 'and Discard goes back to what was saved', await saved());

    // ---- Trim saves as you go: no question, and the last change is kept
    await side(4); await w.waitForTimeout(1200);
    if (await w.$eval('.qt-box', e => e.classList.contains('edit'))) { await w.keyboard.press('e'); await w.waitForTimeout(500); }
    await w.evaluate(() => window.qtApi.seekTo(3)); await w.waitForTimeout(300); await w.keyboard.press('i'); await side(3); await w.waitForTimeout(700);
    check(!(await asks()).length && !(await open()), 'Trim: back just leaves', await asks());
    check(Math.abs((await onDisk()).in - 3) < 0.1, 'and the trim made right before is saved', await saved());
  } catch (err) { check(false, 'test crashed: ' + (err.stack || err.message).slice(0, 500)); } finally { await app.close(); }
  check(!errs.length, 'no page errors', errs);
  done();
})();
