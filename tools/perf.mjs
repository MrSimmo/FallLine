// Frame-time benchmark with the frame-rate cap off. Usage: node tools/perf.mjs [w] [h] [dpr] [query]
// Skis part of each run with the autopilot and reports milliseconds per frame.
import { launch, chromiumArgs } from './browser.mjs';
const [w = '1920', h = '1080', dpr = '1', query = ''] = process.argv.slice(2);
const browser = await launch('chromium', { args: [...chromiumArgs, '--disable-frame-rate-limit', '--disable-gpu-vsync'] });
const page = await (await browser.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: +dpr, serviceWorkers: 'block' })).newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(`http://localhost:${process.env.PORT || 8123}/?${query}`);
await page.waitForFunction(() => window.__booted, null, { timeout: 25000 });
const rows = await page.evaluate(async (runs) => {
  const f = window.fallLine, g = f.game, out = [];
  const { Bot } = await import('./src/game/bot.js');
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  f.governor.sample = () => {};
  for (const id of runs) {
    g.autopilot = new Bot({});
    if (id === 'avalanche') g.startAvalanche(); else g.startRun(id);
    const t = performance.now();
    while (g.state !== 'play' && performance.now() - t < 12000) await raf();
    g.time = 5; g.player.phys.respawn(300, 22);
    const s = performance.now(); while (performance.now() - s < 800) await raf();
    const d = []; let last = performance.now(); const t0 = last;
    while (performance.now() - t0 < 3000) { await raf(); const n = performance.now(); d.push(n - last); last = n; }
    // The rAF rate can outrun the GPU, so close the measurement on actual completion.
    await f.gfx.renderer.waitForGPU?.();
    const wall = performance.now() - t0;
    d.sort((a, b) => a - b);
    const q = (p) => d[Math.floor(d.length * p)].toFixed(1);
    out.push({ run: id, frames: d.length, avg: (wall / d.length).toFixed(2), p50: q(0.5), p95: q(0.95), p99: q(0.99), max: d[d.length - 1].toFixed(0), tris: Math.round(f.gfx.renderer.info.render.triangles / 1000) + 'k', calls: f.gfx.renderer.info.render.drawCalls });
  }
  const s = f.gfx.renderer.getDrawingBufferSize({ set(x, y) { this.width = x; this.height = y; return this; }, floor() { return this; }, multiplyScalar(k) { this.width *= k; this.height *= k; return this; } });
  return { tier: f.gfx.tierName, webgpu: f.gfx.isWebGPU, output: `${Math.round(s.width)}x${Math.round(s.height)}`, scale: f.gfx.tier.scale, out };
}, (process.env.RUNS || 'first-light,bluebird,whiteout,polaris,avalanche').split(','));
console.log(rows.tier, 'webgpu', rows.webgpu, rows.output, 'internal scale', rows.scale);
console.table(rows.out);
await browser.close();
