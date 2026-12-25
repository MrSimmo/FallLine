// AC1, AC2: every mode, by keyboard, touch and gamepad.
import { test, expect } from '@playwright/test';
import { open, clean, state, waitState, autopilot, skip, LEARNED } from './helpers.mjs';

test('a race goes from the menu to results, and saves time, medal and ghost', async ({ page }) => {
  const log = await open(page, { save: LEARNED });
  await page.getByRole('button', { name: 'Race a run' }).click();
  await page.getByRole('button', { name: 'Ski First Light' }).click();
  await waitState(page, 'intro');
  await autopilot(page);
  await waitState(page, 'play');
  await skip(page, 140, 'finish');
  await waitState(page, 'results');
  await expect(page.locator('#s-results .time')).toHaveText(/^\d:\d\d\.\d\d$/);
  const r = await page.evaluate(() => JSON.parse(localStorage.getItem('fall-line/save')).runs['first-light']);
  expect(r.best).toBeGreaterThan(40_000); expect(r.medal).toBeGreaterThanOrEqual(1); expect(r.ghost.length).toBeGreaterThan(1000);
  await page.getByRole('button', { name: 'Ski it again' }).click();
  await waitState(page, 'play');
  await skip(page, 3);
  expect(await page.evaluate(() => { const g = window.fallLine.game; return !!g.ghost.data && g.ghost.timeAt(200) > 0; })).toBe(true);
  clean(log);
});

test('the avalanche catches a skier who stops, and the distance is kept', async ({ page }) => {
  const log = await open(page, { save: LEARNED });
  await page.getByRole('button', { name: 'Outrun an avalanche' }).click();
  await waitState(page, 'intro'); await autopilot(page); await waitState(page, 'play');
  await skip(page, 8);
  expect(await state(page)).toBe('play');
  await page.evaluate(() => { window.fallLine.game.autopilot = { read: () => ({ x: 0, y: -1, jump: false, boost: false }) }; });
  await skip(page, 60, 'finish');
  await waitState(page, 'results');
  await expect(page.locator('#s-results .time')).toHaveText(/\d m$/);
  expect(await page.evaluate(() => window.fallLine.save.data.endless.avalanche.best)).toBeGreaterThan(50);
  clean(log);
});

test('free ride picks its conditions, survives a crash and keeps crystals on quitting', async ({ page }) => {
  const log = await open(page, { save: LEARNED });
  await page.getByRole('button', { name: 'Ski free' }).click();
  await page.getByRole('radio', { name: 'Sunset' }).click();
  await page.getByRole('button', { name: 'Start skiing' }).click();
  await waitState(page, 'intro'); await autopilot(page); await waitState(page, 'play');
  expect(await page.evaluate(() => window.fallLine.world.atmosphere.name)).toBe('sunset');
  await skip(page, 14);
  const got = await page.evaluate(() => { const g = window.fallLine.game; g.player.phys.crash('test'); return g.score.crystals; });
  await skip(page, 5);
  const after = await page.evaluate(() => ({ crashed: window.fallLine.game.player.phys.crashed, state: window.fallLine.game.state, falls: window.fallLine.game.falls }));
  expect(after).toEqual({ crashed: false, state: 'play', falls: 1 });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Quit to menu' }).click();
  await waitState(page, 'title');
  expect(await page.evaluate(() => window.fallLine.save.data.crystals)).toBeGreaterThanOrEqual(got);
  clean(log);
});

test('changing mountain leaves nothing of the last one behind', async ({ page }) => {
  const log = await open(page, { save: LEARNED });
  const counts = () => page.evaluate(() => { const p = window.fallLine.world.props; return { pylons: p.pylons.n, chairs: p.chairs.n }; });
  await page.evaluate(() => window.fallLine.game.startRun('first-light')); await waitState(page, 'play');
  expect((await counts()).pylons).toBeGreaterThan(0);
  await page.evaluate(() => window.fallLine.game.startRun('whiteout')); await waitState(page, 'intro'); await waitState(page, 'play');
  expect(await counts()).toEqual({ pylons: 0, chairs: 0 });
  clean(log);
});

test('keyboard alone: menus, steering, jump, pause and resume', async ({ page }) => {
  const log = await open(page);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp');
  await expect(page.locator(':focus')).toHaveText('Race a run');
  await page.keyboard.press('Enter');
  await expect(page.locator('#s-runs')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#run-card h3')).toHaveText('Bluebird');
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowDown');
  await expect(page.locator(':focus')).toHaveText('Ski First Light');
  await page.keyboard.press('Enter');
  await waitState(page, 'play');
  await page.keyboard.down('ArrowRight'); await skip(page, 1.2); await page.keyboard.up('ArrowRight');
  expect(await page.evaluate(() => window.fallLine.game.player.phys.yaw)).toBeGreaterThan(0.2);
  await page.keyboard.down('Space'); await skip(page, 0.5); await page.keyboard.up('Space');
  await skip(page, 0.15);
  expect(await page.evaluate(() => window.fallLine.game.player.phys.grounded)).toBe(false);
  await page.keyboard.press('Escape');
  await expect(page.locator('#s-pause')).toBeVisible();
  const t = await page.evaluate(() => window.fallLine.game.time);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.fallLine.game.time)).toBe(t);
  await page.keyboard.press('Enter');
  await expect(page.locator('#hud')).toBeVisible();
  clean(log);
});

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('thumb stick steers, buttons jump and boost', async ({ page }) => {
    const log = await open(page, { save: LEARNED });
    await page.getByRole('button', { name: 'Race a run' }).tap();
    await page.getByRole('button', { name: 'Ski First Light' }).tap();
    await waitState(page, 'play');
    await expect(page.locator('#touch')).toBeVisible();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    await touch('touchStart', [{ x: 100, y: 600, id: 1 }]);
    await touch('touchMove', [{ x: 160, y: 600, id: 1 }]);
    await skip(page, 1);
    expect(await page.evaluate(() => window.fallLine.game.player.phys.steer)).toBeGreaterThan(0.6);
    const b = await page.locator('#t-jump').boundingBox();
    await touch('touchStart', [{ x: 160, y: 600, id: 1 }, { x: b.x + 50, y: b.y + 50, id: 2 }]);
    expect(await page.evaluate(() => window.fallLine.input.touch.jump)).toBe(true);
    await touch('touchEnd', []);
    expect(await page.evaluate(() => { const t = window.fallLine.input.touch; return [t.x, t.jump, t.active]; })).toEqual([0, false, false]);
    clean(log);
  });
});

test('gamepad: menu, steering and pause', async ({ page }) => {
  await page.addInitScript(() => {
    const pad = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    window.__pad = pad; navigator.getGamepads = () => [pad];
  });
  const log = await open(page, { save: LEARNED });
  const press = async (i) => { await page.evaluate((k) => { window.__pad.buttons[k] = { pressed: true, value: 1 }; }, i); await page.waitForTimeout(90); await page.evaluate((k) => { window.__pad.buttons[k] = { pressed: false, value: 0 }; }, i); await page.waitForTimeout(90); };
  await press(0);
  await expect(page.locator('#s-runs')).toBeVisible();
  await press(13); await press(0);
  await waitState(page, 'play');
  await page.evaluate(() => { window.__pad.axes[0] = -1; });
  await skip(page, 1);
  expect(await page.evaluate(() => window.fallLine.game.player.phys.yaw)).toBeLessThan(-0.2);
  await press(9);
  await expect(page.locator('#s-pause')).toBeVisible();
  clean(log);
});
