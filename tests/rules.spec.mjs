// Checks that need no browser: the mountain, the physics, scoring and what is shipped.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { Course } from '../src/world/course.js';
import { RUNS, ENDLESS } from '../src/world/runs.js';
import { ENVIRONMENTS } from '../src/world/environments.js';
import { scatterTile, STRIDE, TILE, TRUNK_RADIUS, isRock } from '../src/world/scatter.js';
import { SkierPhysics, STEP } from '../src/player/physics.js';
import { Bot } from '../src/game/bot.js';
import { detectTier } from '../src/core/quality.js';
import { precache, shippedFiles } from '../tools/build-sw.mjs';

function forestOf(course) {
  const cache = new Map();
  const at = (ix, iz) => { const k = ix + ',' + iz; if (!cache.has(k)) cache.set(k, scatterTile(course, ix, iz)); return cache.get(k); };
  return {
    scatterAt: at,
    obstaclesNear(x, z, r) {
      const out = [];
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const s = at(Math.floor(x / TILE) + i, Math.floor(z / TILE) + j); for (let k = 0; k < s.length; k += STRIDE) if (Math.abs(s[k] - x) < r + 16 && Math.abs(s[k + 2] - z) < r + 24) out.push({ x: s[k], z: s[k + 2], r: (isRock(s[k + 5]) ? 0.86 : TRUNK_RADIUS[s[k + 5]]) * s[k + 3] }); }
      return out;
    },
  };
}

for (const def of RUNS) {
  test(`${def.id}: the autopilot reaches the finish inside the bronze time`, () => {
    const c = new Course(def), w = forestOf(c), p = new SkierPhysics(), bot = new Bot({});
    p.reset(c, 4);
    let t = 0, n = 0, inp, crashes = 0;
    while (p.s < c.length && t < 200) {
      if (n++ % 2 === 0) inp = { ...bot.read(p, w) };
      p.step(inp, w); t += STEP;
      expect(Number.isFinite(p.pos.x + p.pos.y + p.pos.z + p.speed)).toBe(true);
      for (const e of p.events) if (e.type === 'crash') { crashes++; p.respawn(p.s + 5); }
      p.events.length = 0;
    }
    expect(t).toBeLessThan(def.medals[0]);
    expect(crashes).toBeLessThanOrEqual(2);
  });

  test(`${def.id}: holding tuck all the way down does not somersault the skier`, () => {
    const c = new Course(def), w = forestOf(c), p = new SkierPhysics(), bot = new Bot({ tricks: false });
    p.reset(c, 4);
    let t = 0, n = 0, inp, falls = 0;
    while (p.s < c.length && t < 200) {
      if (n++ % 2 === 0) { const b = bot.read(p, w); inp = { x: p.grounded ? b.x : 0, y: 1, jump: false, boost: false }; }
      p.step(inp, w); t += STEP;
      for (const e of p.events) if (e.type === 'crash') { if (e.why === 'landing') falls++; p.respawn(p.s + 5); }
      p.events.length = 0;
    }
    expect(falls).toBe(0);
  });

  test(`${def.id}: snow has no ledges, and the racing line is clear and turnable`, () => {
    const c = new Course(def), w = forestOf(c);
    for (let s = 5; s < c.length; s += 0.5) {
      for (const k of [-0.9, -0.4, 0, 0.4, 0.9]) {
        const x = c.center(s) + k * c.width(s);
        // Over 10 cm a mogul bends by millimetres; a step in the height function does not shrink.
        const bend = c.height(x, -s - 0.1) - 2 * c.height(x, -s) + c.height(x, -s + 0.1);
        expect(Math.abs(bend), `ledge at s=${s} k=${k}`).toBeLessThan(0.012);
      }
      expect(Math.abs(c.lineX(s + 20) - c.lineX(s)) / 20).toBeLessThan(0.75);
    }
    for (let s = 10; s < c.length; s += 4) { const x = c.lineX(s); for (const o of w.obstaclesNear(x, -s, 0)) expect(Math.hypot(o.x - x, o.z + s), `obstacle on the line at ${s}`).toBeGreaterThan(o.r + 1); }
    expect(def.medals[0]).toBeGreaterThan(def.medals[1]); expect(def.medals[1]).toBeGreaterThan(def.medals[2]);
    expect(ENVIRONMENTS[def.env]).toBeTruthy();
  });
}

test('the quality tier suits the device, including Safari hiding cores', () => {
  const keep = ['matchMedia', 'navigator', 'screen', 'devicePixelRatio'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  const on = (coarse, cores, w, h, dpr, gpu = true) => {
    for (const [k, value] of Object.entries({ matchMedia: () => ({ matches: coarse }), navigator: { hardwareConcurrency: cores }, screen: { width: w, height: h }, devicePixelRatio: dpr })) Object.defineProperty(globalThis, k, { value, configurable: true });
    return detectTier(gpu);
  };
  const got = {
    'M4 Mac, Chrome': on(false, 12, 1728, 1117, 2), 'M4 Mac, Safari': on(false, 8, 1728, 1117, 2), 'small laptop': on(false, 4, 1440, 900, 1),
    'M4 iPad Pro 13': on(true, 4, 1032, 1376, 2), 'M4 iPad Pro 11, landscape': on(true, 8, 1210, 834, 2), 'iPad Air 11': on(true, 8, 820, 1180, 2),
    'large phone': on(true, 6, 440, 956, 3), 'phone without WebGPU': on(true, 8, 390, 844, 3, false),
  };
  for (const [k, d] of keep) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
  expect(got).toEqual({ 'M4 Mac, Chrome': 'ultra', 'M4 Mac, Safari': 'ultra', 'small laptop': 'medium', 'M4 iPad Pro 13': 'ultra', 'M4 iPad Pro 11, landscape': 'ultra', 'iPad Air 11': 'high', 'large phone': 'medium', 'phone without WebGPU': 'low' });
});

test('the same seed always gives the same mountain, in any query order', () => {
  const a = new Course(ENDLESS.avalanche), b = new Course(ENDLESS.avalanche);
  b.height(10, -9000); b.features(70);
  for (let s = 0; s < 9000; s += 331) { expect(b.height(12, -s)).toBe(a.height(12, -s)); expect(b.features(Math.floor(s / 100))).toEqual(a.features(Math.floor(s / 100))); }
});

test('forty kilometres of endless skiing stays finite and in bounds', () => {
  const c = new Course(ENDLESS.free), n = {};
  for (let s = 39000; s < 40000; s += 7) { const x = c.center(s); expect(Number.isFinite(c.height(x, -s))).toBe(true); c.normal(x, -s, n); expect(n.y).toBeGreaterThan(0.4); }
});

test('sw.js lists exactly the files that ship, at their current version', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), { version, files } = precache();
  expect(JSON.parse(sw.match(/const FILES = (\[[\s\S]*?\]);/)[1])).toEqual(files);
  expect(sw, 'run: npm run sw').toContain(`const VERSION = '${version}'`);
});

test('shipped code has no absolute paths, remote URLs, trackers or purchases', () => {
  for (const f of shippedFiles().filter((x) => /^(index|manifest|css|src)/.test(x))) {
    const text = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    expect(text.replaceAll('http://www.w3.org/2000/svg', ''), f).not.toMatch(/https?:\/\//);
    expect(text, f).not.toMatch(/(?:src|href)="\//);
    expect(text, f).not.toMatch(/\b(gtag|analytics|sendBeacon|PaymentRequest)\b/);
  }
});

test('manifest is installable and its icons are the sizes it claims', () => {
  const m = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
  expect(m.name).toBe('Fall Line'); expect(m.start_url).toBe('./index.html'); expect(m.scope).toBe('./');
  expect(['standalone', 'fullscreen']).toContain(m.display);
  for (const i of m.icons) { const b = readFileSync(new URL('../' + i.src, import.meta.url)); expect(`${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`).toBe(i.sizes); }
  expect(m.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);
});
