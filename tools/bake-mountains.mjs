// Bakes the distant mountain range: ridged noise shaped into a ring, then droplet erosion so
// ridges and gullies look carved. Output: assets/data/mountains.bin
//   Uint16 size, Uint16 heights (0..65535 → 0..HMAX) stored as row deltas to help compression.
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { Noise, mulberry32, smoothstep, saturate } from '../src/core/noise.js';

const N = 640;
const H = new Float32Array(N * N);
const n = new Noise(20261), w = new Noise(77);
const rnd = mulberry32(5);
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    const u = (x / N - 0.5) * 2, v = (y / N - 0.5) * 2;
    const r = Math.hypot(u, v), a = Math.atan2(v, u);
    const wx = u * 3.1 + 0.55 * w.fbm(u * 2.2, v * 2.2, 3), wy = v * 3.1 + 0.55 * w.fbm(u * 2.2 + 9, v * 2.2, 3);
    let h = n.ridge(wx, wy, 7);
    h = Math.pow(saturate(h * 1.12), 1.35);
    // Ring: open bowl in the middle, big peaks, then lower ranges behind.
    const ring = smoothstep(0.20, 0.46, r) * (1 - 0.45 * smoothstep(0.62, 0.98, r));
    // A few dominant summits so the skyline has landmarks rather than an even saw-tooth.
    let peak = 0;
    for (const [pa, pr, ph, pw] of [[-1.15, 0.50, 0.55, 0.15], [-2.05, 0.55, 0.42, 0.17], [-0.35, 0.60, 0.40, 0.16], [0.75, 0.52, 0.36, 0.17], [1.9, 0.56, 0.5, 0.18], [2.9, 0.52, 0.38, 0.16]]) {
      const d = Math.hypot(u - Math.cos(pa) * pr, v - Math.sin(pa) * pr) / pw;
      peak += ph * Math.exp(-d * 1.5) * (0.75 + 0.5 * n.ridge(u * 7 + pa, v * 7, 5));
    }
    H[y * N + x] = ring * (h * 0.62 + peak) + 0.012 * n.fbm(a * 3, r * 9, 3);
  }
}

// Droplet erosion (after Hans Beyer's formulation), with a small erosion brush.
const R = 2, brush = [];
let ws = 0;
for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const q = Math.max(0, R + 0.5 - Math.hypot(i, j)); if (q > 0) { brush.push([i, j, q]); ws += q; } }
for (const b of brush) b[2] /= ws;
const DROPS = 520000;
for (let d = 0; d < DROPS; d++) {
  let x = 3 + rnd() * (N - 7), y = 3 + rnd() * (N - 7), dx = 0, dy = 0, sp = 1, water = 1, sed = 0;
  for (let k = 0; k < 46; k++) {
    const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, c = yi * N + xi;
    const a = H[c], b = H[c + 1], e = H[c + N], f = H[c + N + 1];
    const gx = (b - a) * (1 - fy) + (f - e) * fy, gy = (e - a) * (1 - fx) + (f - b) * fx;
    const h0 = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + e * (1 - fx) * fy + f * fx * fy;
    dx = dx * 0.06 - gx * 0.94; dy = dy * 0.06 - gy * 0.94;
    const l = Math.hypot(dx, dy);
    if (l < 1e-9) break;
    dx /= l; dy /= l;
    const nx = x + dx, ny = y + dy;
    if (nx < 3 || ny < 3 || nx > N - 4 || ny > N - 4) break;
    const xj = nx | 0, yj = ny | 0, gx2 = nx - xj, gy2 = ny - yj, c2 = yj * N + xj;
    const h1 = H[c2] * (1 - gx2) * (1 - gy2) + H[c2 + 1] * gx2 * (1 - gy2) + H[c2 + N] * (1 - gx2) * gy2 + H[c2 + N + 1] * gx2 * gy2;
    const dh = h1 - h0;
    const cap = Math.max(-dh, 0.00012) * sp * water * 5.0;
    if (sed > cap || dh > 0) {
      const dep = dh > 0 ? Math.min(dh, sed) : (sed - cap) * 0.18;
      sed -= dep;
      H[c] += dep * (1 - fx) * (1 - fy); H[c + 1] += dep * fx * (1 - fy); H[c + N] += dep * (1 - fx) * fy; H[c + N + 1] += dep * fx * fy;
    } else {
      const er = Math.min((cap - sed) * 0.26, -dh);
      sed += er;
      for (const [i, j, q] of brush) H[(yi + j) * N + xi + i] -= er * q;
    }
    sp = Math.sqrt(Math.max(0, sp * sp - dh * 5));
    water *= 0.985;
    x = nx; y = ny;
  }
}

let min = Infinity, max = -Infinity;
for (const h of H) { min = Math.min(min, h); max = Math.max(max, h); }
const out = new Uint16Array(N * N + 1);
out[0] = N;
for (let y = 0; y < N; y++) {
  let prev = 0;
  for (let x = 0; x < N; x++) {
    const q = Math.round(((H[y * N + x] - min) / (max - min)) * 16383); // 14 bits is ~7 cm steps
    out[1 + y * N + x] = (q - prev) & 0xffff;
    prev = q;
  }
}
const raw = Buffer.from(out.buffer);
// Split into low and high bytes: gzip does far better on each plane separately.
const planes = Buffer.alloc(raw.length);
for (let i = 0; i < out.length; i++) { planes[i] = raw[i * 2]; planes[out.length + i] = raw[i * 2 + 1]; }
const gz = gzipSync(planes, { level: 9 });
writeFileSync(new URL('../assets/data/mountains.bin', import.meta.url), gz);
console.log('mountains', N, 'gz', (gz.length / 1024).toFixed(0) + ' KB', 'range', min.toFixed(3), max.toFixed(3));
