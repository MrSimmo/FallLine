// Screenshot helper for visual review; takes several views at once in one browser.
//   node tools/shot.mjs out.png="<query>" [out2.png="<query>" ...]
// Environment: W, H, DPR, ENGINE (chromium|webkit), SETTLE ms, WAIT ms, PORT, EVAL (js printed per page).
import { launch } from './browser.mjs';
const E = process.env;
const jobs = process.argv.slice(2).map((a) => { const i = a.indexOf('='); return { out: a.slice(0, i), query: a.slice(i + 1) }; });
const browser = await launch(E.ENGINE || 'chromium');
await Promise.all(jobs.map(async ({ out, query }) => {
  const page = await browser.newPage({ viewport: { width: +(E.W || 1600), height: +(E.H || 900) }, deviceScaleFactor: +(E.DPR || 1) });
  const logs = [];
  page.on('console', (m) => { if (m.type() !== 'log' || E.LOG) logs.push(m.type() + ': ' + m.text().slice(0, 900)); });
  // A page error ends the wait at once instead of running into the timeout.
  let fail; const failed = new Promise((_, r) => { fail = r; }); failed.catch(() => {});
  page.on('pageerror', (e) => { logs.push('pageerror: ' + (e.stack || e.message).slice(0, 900)); fail(e); });
  await page.goto(`http://localhost:${E.PORT || 8123}/?${query}`);
  try {
    await Promise.race([failed, page.waitForFunction(() => window.__ready >= 0.999 && window.__frames > 30, null, { timeout: +(E.WAIT || 15000) })]);
    await page.waitForTimeout(+(E.SETTLE || 1000));
  } catch { logs.push('not ready: ' + await page.evaluate(() => `ready=${window.__ready} frames=${window.__frames}`)); }
  const extra = E.EVAL ? JSON.stringify(await page.evaluate(E.EVAL)) : '';
  await page.screenshot({ path: out });
  console.log(query, '| webgpu', await page.evaluate(() => window.__gfx?.isWebGPU), '| fps', Math.round(await page.evaluate(() => window.__fps)), extra);
  if (logs.length) console.log([...new Set(logs)].slice(0, 8).join('\n'));
}));
await browser.close();
