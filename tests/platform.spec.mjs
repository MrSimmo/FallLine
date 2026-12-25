// AC3, AC4, AC5, AC8: offline, sub-path hosting, renderers, saved data.
import { test, expect } from '@playwright/test';
import { open, booted, clean, waitState, autopilot, skip, LEARNED } from './helpers.mjs';

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow' });
  test('after one visit the whole game works with no network', async ({ page, context }) => {
    const log = await open(page, { save: LEARNED });
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 20_000 });
    const failed = [];
    await context.setOffline(true);
    page.on('requestfailed', (r) => failed.push(r.url()));
    // A clock far in the future shows nothing in the cache expires.
    await page.addInitScript(() => { const real = Date.now; Date.now = () => real() + 20 * 365 * 864e5; });
    await page.reload();
    await booted(page);
    await page.getByRole('button', { name: 'Race a run' }).click();
    await page.getByRole('button', { name: 'Ski First Light' }).click();
    await waitState(page, 'intro'); await autopilot(page); await waitState(page, 'play');
    await skip(page, 140, 'finish');
    await waitState(page, 'results');
    // The installed app opens index.html directly; that must work offline too.
    await page.goto('./index.html'); await booted(page);
    expect(failed.filter((u) => !u.endsWith('/sw.js'))).toEqual([]);
    clean(log);
  });
});

test('works from a sub-path with every request inside it', async ({ page }) => {
  const paths = [];
  page.on('request', (r) => { if (r.url().startsWith('http')) paths.push(new URL(r.url()).pathname); });
  const log = await open(page);
  expect(paths.length).toBeGreaterThan(40);
  expect(paths.filter((p) => !p.startsWith('/fall-line/'))).toEqual([]);
  clean(log);
});

test('uses WebGPU where there is an adapter', async ({ page }) => {
  await open(page, { wait: false });
  test.skip(!(await page.evaluate(async () => !!(navigator.gpu && (await navigator.gpu.requestAdapter())))), 'no WebGPU adapter on this machine');
  await booted(page);
  expect(await page.evaluate(() => window.fallLine.gfx.isWebGPU)).toBe(true);
});

test('falls back to WebGL 2 when WebGPU is missing', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(navigator, 'gpu', { value: undefined }); });
  const log = await open(page, { save: LEARNED });
  expect(await page.evaluate(() => window.fallLine.gfx.isWebGPU)).toBe(false);
  await page.evaluate(() => window.fallLine.game.startRun('bluebird'));
  await waitState(page, 'intro'); await autopilot(page); await waitState(page, 'play');
  await skip(page, 5);
  clean(log);
});

test('explains itself when no graphics API works', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(navigator, 'gpu', { value: undefined }); HTMLCanvasElement.prototype.getContext = () => null; });
  await open(page, { wait: false });
  await expect(page.locator('#boot-text')).toContainText('needs WebGL 2 or WebGPU', { timeout: 15_000 });
});

for (const tier of ['medium', 'high', 'ultra']) {
  test(`${tier} tier renders a run without errors`, async ({ page }) => {
    const log = await open(page, { query: 'tier=' + tier, save: LEARNED });
    await page.evaluate(() => window.fallLine.game.startRun('polaris'));
    await waitState(page, 'intro'); await autopilot(page); await waitState(page, 'play');
    await skip(page, 6);
    expect(await page.evaluate(() => window.fallLine.gfx.tierName)).toBe(tier);
    clean(log);
  });
}

test('quality can be chosen, and slow frames lower the resolution', async ({ page }) => {
  await open(page, { query: '', save: { ...LEARNED, settings: { quality: 'low' } } });
  expect(await page.evaluate(() => window.fallLine.gfx.tierName)).toBe('low');
  await page.getByRole('button', { name: 'Settings' }).click();
  await Promise.all([page.waitForEvent('load'), page.getByRole('radio', { name: 'Medium' }).click()]);
  await booted(page);
  expect(await page.evaluate(() => window.fallLine.gfx.tierName)).toBe('medium');
  const r = await page.evaluate(() => {
    const { governor: v, gfx } = window.fallLine;
    // A GPU that is too slow speeds up as pixels are dropped.
    for (let i = 0; i < 900; i++) v.sample((1 / 36) * gfx.dynamicScale ** 2, true);
    const slow = gfx.dynamicScale;
    // A capped screen does not: the picture must come back to full resolution and stay there.
    const capped = new v.constructor(gfx, window.fallLine.world); gfx.setDynamicScale(1);
    for (let i = 0; i < 900; i++) capped.sample(1 / 30, true);
    return { slow, capped: gfx.dynamicScale };
  });
  expect(r.slow).toBeLessThan(0.9); expect(r.capped).toBe(1);
});

const BAD = { 'not json': '{{{', 'wrong types': JSON.stringify({ runs: 5, crystals: 'lots', settings: [], learned: null, endless: 'x', kit: 9 }), 'hostile values': JSON.stringify({ v: 99, crystals: -1e99, kit: '<img>', runs: { 'first-light': { best: 'NaN', medal: 77, ghost: '%%%' }, __proto__: { best: 1 } }, settings: { quality: 'max', music: 9 } }) };
for (const [name, save] of Object.entries(BAD)) {
  test(`a damaged save (${name}) does not stop the game`, async ({ page }) => {
    const log = await open(page, { save });
    await page.evaluate(() => window.fallLine.game.startRun('first-light'));
    await waitState(page, 'play');
    expect(await page.evaluate(() => { const d = window.fallLine.save.data; return d.crystals >= 0 && d.settings.music <= 1 && Object.values(d.runs).every((r) => r.medal <= 3); })).toBe(true);
    clean(log);
  });
}

test('blocked storage: the game runs and says progress is not kept', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } }); });
  const log = await open(page);
  await page.evaluate(() => { window.fallLine.save.write(); window.fallLine.ui.show('title'); });
  await expect(page.locator('#title-note')).toContainText('not saving progress');
  clean(log);
});

test('settings and progress survive a reload', async ({ page }) => {
  await open(page, { save: { ...LEARNED, crystals: 75 } });
  await page.getByRole('button', { name: 'Kit' }).click();
  await page.getByRole('radio', { name: /Glacier/ }).click();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('radio', { name: 'mph', exact: true }).click();
  await page.reload(); await booted(page);
  expect(await page.evaluate(() => { const d = window.fallLine.save.data; return [d.kit, d.settings.units, d.crystals]; })).toEqual(['glacier', 'mph', 75]);
});
