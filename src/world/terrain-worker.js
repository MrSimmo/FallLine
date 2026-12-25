// Builds terrain tiles off the main thread: heights, normals and baked light.
import { Course } from './course.js';
import { saturate, smoothstep } from '../core/noise.js';
import { TILE, STRIDE, TREE_HEIGHT, CROWN_RADIUS, isRock, scatterTile } from './scatter.js';

let course = null;
let sun = { x: 0.4, y: 0.4, z: 0.3 };
let scatterCache = new Map();
let epoch = 0;

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'course') {
    course = new Course(m.def);
    sun = m.sun;
    epoch = m.epoch;
    scatterCache = new Map();
    return;
  }
  if (m.type === 'tile' && m.epoch === epoch) {
    const r = buildTile(m.ix, m.iz, m.n);
    r.type = 'tile'; r.key = m.key; r.n = m.n; r.epoch = epoch;
    const transfer = [r.hd.buffer, r.nrm.buffer, r.mask.buffer];
    if (m.scatter) { r.scatter = scatterFor(m.ix, m.iz).slice(); transfer.push(r.scatter.buffer); }
    self.postMessage(r, transfer);
  }
};

function scatterFor(ix, iz) {
  const k = ix + ',' + iz;
  let s = scatterCache.get(k);
  if (!s) {
    s = scatterTile(course, ix, iz);
    scatterCache.set(k, s);
    if (scatterCache.size > 700) scatterCache.delete(scatterCache.keys().next().value);
  }
  return s;
}

function buildTile(ix, iz, n) {
  const x0 = ix * TILE, z0 = iz * TILE, step = TILE / n;
  const P = n + 3; // one extra ring on each side for normals
  const H = new Float32Array(P * P);
  let min = Infinity, max = -Infinity;
  for (let j = 0; j < P; j++) {
    for (let i = 0; i < P; i++) {
      const h = course.height(x0 + (i - 1) * step, z0 + (j - 1) * step);
      H[j * P + i] = h;
      if (h < min) min = h;
      if (h > max) max = h;
    }
  }

  const N = n + 1, count = N * N;
  const hd = new Float32Array(count * 3);
  const nrm = new Int16Array(count * 4);
  const mask = new Uint8Array(count * 4);

  const light = bakeLight(ix, iz, n);

  for (let j = 0; j < N; j++) {
    const z = z0 + j * step, s = -z;
    const cx = course.center(s), groom = course.sample('groom', s), rock = course.sample('rock', s), W = course.width(s);
    for (let i = 0; i < N; i++) {
      const v = j * N + i, c = (j + 1) * P + i + 1;
      const h = H[c];
      const oi = i & 1, oj = j & 1;
      // Height this vertex takes once the tile has morphed to the next coarser level.
      let hc = h;
      if (oi && oj) hc = 0.5 * (H[c - P - 1] + H[c + P + 1]);
      else if (oi) hc = 0.5 * (H[c - 1] + H[c + 1]);
      else if (oj) hc = 0.5 * (H[c - P] + H[c + P]);
      const d = x0 + i * step - cx;
      hd[v * 3] = h; hd[v * 3 + 1] = hc; hd[v * 3 + 2] = d;

      const nx = H[c - 1] - H[c + 1], nz = H[c - P] - H[c + P], ny = 2 * step;
      const l = 32767 / Math.hypot(nx, ny, nz);
      nrm[v * 4] = nx * l; nrm[v * 4 + 1] = ny * l; nrm[v * 4 + 2] = nz * l;
      nrm[v * 4 + 3] = rock * 32767;

      const ad = Math.abs(d);
      mask[v * 4] = 255 * groom * (1 - smoothstep(W - 0.6, W + 0.6, ad));
      mask[v * 4 + 1] = light.tree[v];
      mask[v * 4 + 2] = light.terrain[v];
      mask[v * 4 + 3] = light.ao[v];
    }
  }
  return { hd, nrm, mask, min, max };
}

// Terrain self-shadow and concavity on a 4 m grid, tree shadow and contact shade at up to 1 m.
function bakeLight(ix, iz, n) {
  const x0 = ix * TILE, z0 = iz * TILE;
  const cn = 16, cs = TILE / cn, CN = cn + 1;
  const terr = new Float32Array(CN * CN), conc = new Float32Array(CN * CN);
  const sh = Math.hypot(sun.x, sun.z) || 1e-3;
  const dx = sun.x / sh, dz = sun.z / sh, tan = sun.y / sh;
  const DIST = [4, 7, 11, 17, 26, 39, 58, 85, 120, 170];
  for (let j = 0; j < CN; j++) {
    for (let i = 0; i < CN; i++) {
      const x = x0 + i * cs, z = z0 + j * cs, y = course.height(x, z) + 0.25;
      let vis = 1;
      for (const t of DIST) {
        const over = (course.height(x + dx * t, z + dz * t) - y) / t - tan;
        vis = Math.min(vis, 1 - saturate(over * 11 + 0.5));
        if (vis <= 0) break;
      }
      terr[j * CN + i] = vis;
      const r = 7;
      const avg = (course.height(x - r, z) + course.height(x + r, z) + course.height(x, z - r) + course.height(x, z + r)) / 4;
      conc[j * CN + i] = 1 - saturate((avg - y) * 0.16);
    }
  }

  const tn = Math.min(n, 64), ts = TILE / tn, TN = tn + 1;
  const tree = new Float32Array(TN * TN).fill(1);
  const ao = new Float32Array(TN * TN).fill(1);
  const reach = Math.min(70, 16 / Math.max(0.12, tan + 0.3));
  const heights = new Float32Array(TN * TN);
  for (let j = 0; j < TN; j++) for (let i = 0; i < TN; i++) heights[j * TN + i] = course.height(x0 + i * ts, z0 + j * ts);

  for (let oz = -1; oz <= 1; oz++) {
    for (let ox = -1; ox <= 1; ox++) {
      const sc = scatterFor(ix + ox, iz + oz);
      for (let k = 0; k < sc.length; k += STRIDE) {
        const tx = sc[k], ty = sc[k + 1], tz = sc[k + 2], scale = sc[k + 3], kind = sc[k + 5];
        const rock = isRock(kind);
        const TH = (rock ? 0.9 : TREE_HEIGHT[kind]) * scale;
        const R = (rock ? 1.0 : CROWN_RADIUS[kind]) * scale;
        // Contact shade.
        splat(tx - R * 1.9, tx + R * 1.9, tz - R * 1.9, tz + R * 1.9, x0, z0, ts, TN, (x, z, v) => {
          const q = ((x - tx) * (x - tx) + (z - tz) * (z - tz)) / (R * R);
          ao[v] *= 1 - 0.62 * Math.exp(-q * 1.25);
        });
        // Sun shadow: does the ray from the ground to the sun pass through the crown cone?
        const L = Math.min(reach, TH / Math.max(0.1, tan) * 1.5);
        const ex = tx - dx * L, ez = tz - dz * L;
        const soft = Math.max(0.5, ts * 0.9);
        splat(Math.min(tx, ex) - R, Math.max(tx, ex) + R, Math.min(tz, ez) - R, Math.max(tz, ez) + R, x0, z0, ts, TN, (x, z, v) => {
          const a = (tx - x) * dx + (tz - z) * dz;
          if (a < 0) return;
          const y = heights[v] + tan * a - ty;
          if (y > TH || y < -1) return;
          const lat = Math.abs((tx - x) * dz - (tz - z) * dx);
          const rad = rock ? R * Math.sqrt(Math.max(0, 1 - y / TH)) : R * (1 - y / TH) * 0.82;
          const o = 1 - smoothstep(rad - soft * 0.6, rad + soft * 0.6, lat);
          tree[v] *= 1 - 0.94 * o;
        });
      }
    }
  }

  const N = n + 1, step = TILE / n;
  const out = { tree: new Uint8Array(N * N), terrain: new Uint8Array(N * N), ao: new Uint8Array(N * N) };
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const v = j * N + i, x = i * step, z = j * step;
      out.terrain[v] = 255 * bilinear(terr, CN, x / cs, z / cs);
      out.tree[v] = 255 * bilinear(tree, TN, x / ts, z / ts);
      out.ao[v] = 255 * bilinear(ao, TN, x / ts, z / ts) * bilinear(conc, CN, x / cs, z / cs);
    }
  }
  return out;
}

function splat(xa, xb, za, zb, x0, z0, ts, TN, fn) {
  const i0 = Math.max(0, Math.ceil((xa - x0) / ts)), i1 = Math.min(TN - 1, Math.floor((xb - x0) / ts));
  const j0 = Math.max(0, Math.ceil((za - z0) / ts)), j1 = Math.min(TN - 1, Math.floor((zb - z0) / ts));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(x0 + i * ts, z0 + j * ts, j * TN + i);
}

function bilinear(a, N, u, v) {
  const i = Math.min(N - 2, Math.floor(u)), j = Math.min(N - 2, Math.floor(v));
  const fu = u - i, fv = v - j, k = j * N + i;
  return (a[k] * (1 - fu) + a[k + 1] * fu) * (1 - fv) + (a[k + N] * (1 - fu) + a[k + N + 1] * fu) * fv;
}
