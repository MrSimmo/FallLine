// AC7: nothing clipped or overlapping at the four reference sizes. Screenshots go to test-results/.
import { test, expect } from '@playwright/test';
import { open, waitState, autopilot, skip, LEARNED } from './helpers.mjs';

const SIZES = [[375, 667, true], [844, 390, true], [1024, 1366, true], [1920, 1080, false]];

// Text elements must be inside the viewport, unclipped, and must not sit on each other.
const audit = (page, selector) => page.evaluate((sel) => {
  const W = innerWidth, H = innerHeight, out = [];
  const els = [...document.querySelectorAll(sel)].filter((e) => e.offsetParent !== null && getComputedStyle(e).visibility !== 'hidden');
  const boxes = els.map((e) => ({ e, r: e.getBoundingClientRect(), name: (e.id || e.className) + ' "' + e.textContent.trim().slice(0, 24) + '"' })).filter((b) => b.r.width > 0);
  for (const b of boxes) {
    const scroller = b.e.closest('.screen');
    const canScroll = scroller && scroller.scrollHeight > scroller.clientHeight + 1;
    if (b.r.left < -1 || b.r.right > W + 1 || (!canScroll && (b.r.top < -1 || b.r.bottom > H + 1))) out.push('outside: ' + b.name);
    if (b.e.scrollWidth > b.e.clientWidth + 2 && getComputedStyle(b.e).overflow === 'hidden') out.push('clipped: ' + b.name);
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
    const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    // Round buttons may share a bounding-box corner as long as the circles are apart.
    const round = (q) => getComputedStyle(q.e).borderRadius === '50%';
    if (round(a) && round(b)) { const d = Math.hypot(a.r.x + a.r.width / 2 - b.r.x - b.r.width / 2, a.r.y + a.r.height / 2 - b.r.y - b.r.height / 2); if (d > (a.r.width + b.r.width) / 2) continue; }
    if (x > 3 && y > 3) out.push(`overlap: ${a.name} / ${b.name}`);
  }
  return out;
}, selector);

for (const [width, height, touch] of SIZES) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    test('title, runs, HUD and results fit', async ({ page }) => {
      await open(page, { save: { ...LEARNED, learned: {}, crystals: 190, runs: { 'first-light': { best: 90000, medal: 1 } } } });
      const shot = (n) => page.screenshot({ path: `test-results/layout/${width}x${height}-${n}.png` });
      await page.waitForTimeout(400);
      expect(await audit(page, '#s-title .mark, #s-title .flag, #s-title .text, #title-note')).toEqual([]); await shot('title');
      for (const s of ['runs', 'kit', 'free', 'settings']) {
        await page.evaluate((n) => window.fallLine.ui.show(n), s);
        await page.waitForTimeout(320);
        expect(await audit(page, `#s-${s} h2, #s-${s} button.text, #s-${s} .name, #s-${s} .flag, #s-${s} .panel p, #s-${s} dd`), s).toEqual([]);
        await shot(s);
      }
      await page.evaluate(() => window.fallLine.game.startAvalanche());
      await waitState(page, 'play'); await autopilot(page); await skip(page, 2);
      await page.evaluate(() => { const u = window.fallLine.ui; u.prompt('tuck'); u.count(''); u.toast('Close call +130', 'good'); });
      expect(await audit(page, '#btn-pause, #hud-main .plate, #hud-speed .plate, #hud-flow, #hud-wave, #hud-toast div, #hud-prompt, .pad'), 'hud').toEqual([]); await shot('hud');
      await page.evaluate(() => window.fallLine.game.startRun('first-light'));
      await waitState(page, 'play'); await autopilot(page); await skip(page, 2);
      await page.evaluate(() => { const g = window.fallLine.game; g.time = 60; g.penalty = 3; g.score.land({ air: 2, halfSpins: 4, flips: 1, grabs: { safety: 1 }, quality: 'perfect' }); window.fallLine.save.run('first-light').best = 90000; g.finish(); });
      await waitState(page, 'results'); await page.waitForTimeout(900);
      expect(await audit(page, '#s-results h2, #s-results .time, #s-results .delta, #s-results .medals, #s-results dl, #s-results .flag, #s-results .text'), 'results').toEqual([]); await shot('results');
    });
  });
}
