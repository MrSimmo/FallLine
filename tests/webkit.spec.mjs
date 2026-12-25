// Safari's engine: boots, skis and crashes without errors.
import { test } from '@playwright/test';
import { executable } from '../tools/browser.mjs';
import { open, clean, waitState, autopilot, skip, LEARNED } from './helpers.mjs';

test.use({ browserName: 'webkit', launchOptions: { executablePath: executable('webkit'), args: [] } });

test('WebKit plays a run', async ({ page }) => {
  const log = await open(page, { query: 'tier=medium', save: LEARNED });
  await page.evaluate(() => window.fallLine.game.startRun('bluebird'));
  await waitState(page, 'intro'); await autopilot(page); await waitState(page, 'play');
  await skip(page, 10);
  await page.evaluate(() => window.fallLine.game.player.phys.crash('test'));
  await skip(page, 5);
  clean(log);
});
