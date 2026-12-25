// Defects found by the attack pass on SKI-001, kept from coming back.
import { test, expect } from '@playwright/test';
import { open, booted, clean, state, waitState, autopilot, skip, LEARNED } from './helpers.mjs';

const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('fall-line/save')));

test('restarting or quitting during the countdown does not hang', async ({ page }) => {
  const log = await open(page, { save: LEARNED });
  for (const mode of ['startRun', 'startAvalanche', 'startFree']) {
    await page.evaluate((m) => window.fallLine.game[m](m === 'startRun' ? 'first-light' : undefined), mode);
    await waitState(page, 'intro');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Start again' }).click();
    await waitState(page, 'play');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Quit to menu' }).click();
    await page.waitForFunction(() => window.fallLine.game.state === 'title' && !window.fallLine.game.loading);
  }
  clean(log);
});

test('crystals and distance are kept on restart, quit and a hidden tab, and never counted twice', async ({ page }) => {
  await open(page, { save: LEARNED });
  await page.evaluate(() => window.fallLine.game.startFree('dawn'));
  await waitState(page, 'intro'); await autopilot(page); await waitState(page, 'play');
  await skip(page, 14);
  const n = await page.evaluate(() => { const g = window.fallLine.game; g.score.crystals = Math.max(5, g.score.crystals); return g.score.crystals; });
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
  expect((await saved(page)).crystals).toBe(n);
  await page.evaluate(() => { dispatchEvent(new Event('pagehide')); Object.defineProperty(document, 'hidden', { configurable: true, value: false }); });
  await page.getByRole('button', { name: 'Start again' }).click();
  await waitState(page, 'play');
  const s = await saved(page);
  expect(s.crystals).toBe(n); expect(s.endless.free.best).toBeGreaterThan(100);
});

test('a double click never erases progress or falls through to the next screen', async ({ page }) => {
  await open(page, { save: { ...LEARNED, crystals: 500 } });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Erase progress' }).dblclick();
  await page.waitForTimeout(200);
  expect((await saved(page)).crystals).toBe(500);
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.fallLine.game.startFree('dawn'));
  await waitState(page, 'play');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Quit to menu' }).dblclick();
  await page.waitForTimeout(700);
  expect(await state(page)).toBe('title');
  // Erasing on purpose still works.
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Erase progress' }).click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Erase it all' }).click();
  expect((await saved(page)).crystals).toBe(0);
});

test('a ghost with impossible positions is ignored', async ({ page }) => {
  for (const z of [-2e8, -1e30]) {
    const f = new Float32Array(11 * 60); for (let i = 0; i < 60; i++) f[i * 11 + 2] = i > 5 ? z : -i;
    const ghost = Buffer.from(f.buffer).toString('base64');
    const p = await page.context().newPage();
    const log = await open(p, { save: { ...LEARNED, runs: { 'first-light': { best: 80000, medal: 1, ghost } } } });
    await p.evaluate(() => window.fallLine.game.startRun('first-light'));
    await waitState(p, 'play'); await skip(p, 2);
    expect(await p.evaluate(() => window.fallLine.game.ghost.data)).toBe(null);
    clean(log); await p.close();
  }
});

test('results: the gamepad works, the skier stops, and a held key does not restart', async ({ page }) => {
  await page.addInitScript(() => { const pad = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }; window.__pad = pad; navigator.getGamepads = () => [pad]; });
  await open(page, { save: LEARNED });
  await page.evaluate(() => window.fallLine.game.startRun('first-light'));
  await waitState(page, 'intro'); await autopilot(page); await waitState(page, 'play');
  await page.evaluate(() => { const g = window.fallLine.game; g.player.phys.respawn(g.world.course.length - 60, 22); });
  await page.keyboard.down('Space');
  await skip(page, 12, 'finish'); await waitState(page, 'results');
  await page.keyboard.down('Space'); await page.keyboard.up('Space'); // auto-repeat, then release
  await skip(page, 6);
  expect(await state(page)).toBe('results');
  const p = await page.evaluate(() => { const g = window.fallLine.game; return { speed: g.player.phys.speed, past: g.player.phys.s - g.world.course.length, cheer: g.player.cheer }; });
  expect(p.speed).toBeLessThan(2); expect(p.past).toBeLessThan(110); expect(p.cheer).toBeGreaterThan(0.8);
  await page.evaluate(() => { window.__pad.buttons[0] = { pressed: true, value: 1 }; });
  await page.waitForFunction(() => window.fallLine.game.state !== 'results');
});

test('split times compare the ghost with its own penalties included', async ({ page }) => {
  await open(page, { save: LEARNED });
  const t = await page.evaluate(async () => {
    const { Recorder, decodeGhost } = await import(new URL('./src/game/ghost.js', document.baseURI).href);
    const g = window.fallLine.game, r = new Recorder(), ph = { pos: { x: 0, y: 0, z: 0 }, yaw: 0, lean: 0, switchYaw: 0, spin: 0, flip: 0, tuck: 0, brake: 0, grounded: true };
    for (let i = 0; i <= 120; i++) { ph.pos.z = -i * 2; r.sample(i / 12, ph, i > 60 ? 3 : 0); }
    g.ghost.data = decodeGhost(r.encode(), 1760);
    const out = [g.ghost.timeAt(100), g.ghost.timeAt(200)]; g.ghost.set(null); return out;
  });
  // Within one recorded sample.
  expect(Math.abs(t[0] - 50 / 12)).toBeLessThan(0.1); expect(Math.abs(t[1] - (100 / 12 + 3))).toBeLessThan(0.1);
});

test('keys do not stick, and Escape steps back through menus', async ({ page }) => {
  await open(page, { save: LEARNED });
  for (const s of ['runs', 'free', 'kit', 'settings']) { await page.evaluate((n) => window.fallLine.ui.show(n), s); await page.keyboard.press('Escape'); await expect(page.locator('#s-title')).toBeVisible(); }
  await page.evaluate(() => window.fallLine.game.startRun('first-light')); await waitState(page, 'play');
  await page.keyboard.down('ArrowRight'); await page.keyboard.down('Control'); await page.keyboard.up('ArrowRight'); await page.keyboard.up('Control');
  expect(await page.evaluate(() => window.fallLine.input.read(true).x)).toBe(0);
  await page.keyboard.down('ArrowLeft'); await page.keyboard.down('KeyA'); await page.keyboard.up('KeyA');
  expect(await page.evaluate(() => window.fallLine.input.read(true).x)).toBe(-1);
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.press('Escape');
  await page.evaluate(() => { document.getElementById('p-settings').click(); });
  await page.keyboard.press('Escape');
  await expect(page.locator('#s-pause')).toBeVisible();
});

test('two tabs do not overwrite each other', async ({ page, context }) => {
  await open(page, { save: { ...LEARNED, crystals: 10 } });
  const b = await context.newPage(); await open(b);
  await page.evaluate(() => { const s = window.fallLine.save; s.data.crystals = 500; s.run('bluebird').best = 91000; s.write(); });
  await b.waitForFunction(() => window.fallLine.save.data.crystals === 500);
  await b.evaluate(() => { const s = window.fallLine.save; s.data.settings.units = 'mph'; s.write(); });
  const d = await saved(page);
  expect([d.crystals, d.runs.bluebird.best, d.settings.units]).toEqual([500, 91000, 'mph']);
});

test('losing the GPU twice says so instead of leaving a blank screen', async ({ page }) => {
  await open(page, { query: 'webgl&tier=low', save: LEARNED });
  const lose = () => page.evaluate(() => { document.getElementById('view').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(); });
  await Promise.all([page.waitForEvent('load'), lose()]);
  await booted(page); await lose();
  await expect(page.locator('#boot-text')).toContainText('progress is saved');
  await expect(page.locator('#boot')).toBeVisible();
});

test.describe('updates', () => {
  test.use({ serviceWorkers: 'allow' });
  test('a new version waits for the title screen and never interrupts a run', async ({ page }) => {
    await open(page, { save: LEARNED });
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 20_000 });
    await page.evaluate(() => { window.__same = true; window.fallLine.ui.updateReady = true; window.fallLine.ui.show('title'); });
    await expect(page.locator('#update')).toBeVisible();
    await page.evaluate(() => window.fallLine.game.startRun('first-light'));
    await expect(page.locator('#update')).toBeHidden();
    await waitState(page, 'play');
    // Another tab accepted the update: this one keeps skiing and restarts at the title.
    await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange')));
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => window.__same)).toBe(true);
    expect(await state(page)).toBe('play');
    await Promise.all([page.waitForEvent('load', { timeout: 10_000 }), page.evaluate(() => window.fallLine.game.quit())]);
  });
});
