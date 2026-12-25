// Procedural geometry for conifers, snow-ghosts, snags and rocks.
// Vertex data: position, normal, and `aC` = (kind, shade, sway) where kind 0 = needles,
// 1 = snow, 2 = bark, 3 = stone.
import * as THREE from 'three/webgpu';
import { mulberry32, lerp, smoothstep, Noise } from '../core/noise.js';

class Builder {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; }
  v(x, y, z, nx, ny, nz, kind, shade, sway) {
    const l = Math.hypot(nx, ny, nz) || 1;
    this.p.push(x, y, z); this.n.push(nx / l, ny / l, nz / l); this.c.push(kind, shade, sway);
    return this.p.length / 3 - 1;
  }
  t(a, b, c) { this.i.push(a, b, c); }
  q(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('aC', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.p.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    return g;
  }
}

function trunk(b, H, r0, sides, kind = 2) {
  const rings = 4, base = [];
  for (let j = 0; j <= rings; j++) {
    const t = j / rings, y = -0.6 + (H * 0.97 + 0.6) * t, r = r0 * (1 - t) + 0.02;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      base.push(b.v(Math.cos(a) * r, y, Math.sin(a) * r, Math.cos(a), 0.1, Math.sin(a), kind, 0.55 + 0.3 * t, t * t));
    }
  }
  const w = sides + 1;
  for (let j = 0; j < rings; j++) for (let i = 0; i < sides; i++) b.q(base[j * w + i], base[(j + 1) * w + i], base[(j + 1) * w + i + 1], base[j * w + i + 1]);
}

// One bough: a serrated, drooping blade of needles with a pillow of snow on top.
function bough(b, o) {
  const { x0, y0, z0, ang, len, width, droop, rise, seg, snow, H, snowSides, shade } = o;
  const dx = Math.cos(ang), dz = Math.sin(ang), sx = -dz, sz = dx;
  const curve = (t) => rise * len * t - droop * len * t * t;
  const wAt = (t) => width * Math.sin(Math.PI * Math.min(1, 0.16 + t * 0.86)) ** 0.8;
  const at = (t, side, drop) => {
    const r = len * t;
    return [x0 + dx * r + sx * side, y0 + curve(t) - drop, z0 + dz * r + sz * side];
  };
  const sw = (y) => Math.max(0, y / H) ** 2;
  let prev = null;
  for (let k = 0; k <= seg; k++) {
    const t = k / seg, w = wAt(t);
    const shadeT = shade * lerp(0.42, 1.0, t);
    const c = at(t, 0, 0);
    const mid = b.v(c[0], c[1], c[2], dx * 0.3, 1, dz * 0.3, 0, shadeT * 0.9, sw(c[1]));
    if (prev !== null) {
      for (const s of [-1, 1]) {
        const tip = Math.min(1, t + 0.35 / seg);
        const wn = wAt(t - 0.5 / seg);
        // Notch near the stem, spike outward and forward: reads as needle sprays.
        const a = at(t - 0.55 / seg, s * wn * 0.42, wn * 0.16);
        const e = at(tip, s * wAt(tip) * 1.0 + s * w * 0.12, w * 0.42);
        const na = b.v(a[0], a[1], a[2], dx * 0.5 + sx * s * 0.5, 0.6, dz * 0.5 + sz * s * 0.5, 0, shadeT * 0.75, sw(a[1]));
        const ne = b.v(e[0], e[1], e[2], dx * 0.7 + sx * s * 0.8, 0.45, dz * 0.7 + sz * s * 0.8, 0, shadeT * 1.15, sw(e[1]));
        if (s < 0) { b.t(prev, na, mid); b.t(na, ne, mid); } else { b.t(prev, mid, na); b.t(na, mid, ne); }
      }
    }
    prev = mid;
  }
  // Drooping end tuft.
  const e1 = at(1, 0, 0), e2 = at(1.16, 0, width * 0.42);
  const l = b.v(e1[0] + sx * width * 0.2, e1[1] - width * 0.1, e1[2] + sz * width * 0.2, dx + sx, 0.4, dz + sz, 0, shade, sw(e1[1]));
  const r = b.v(e1[0] - sx * width * 0.2, e1[1] - width * 0.1, e1[2] - sz * width * 0.2, dx - sx, 0.4, dz - sz, 0, shade, sw(e1[1]));
  const e = b.v(e2[0], e2[1], e2[2], dx, 0.2, dz, 0, shade * 1.15, sw(e2[1]));
  b.t(r, l, e);

  if (snow <= 0) return;
  const rings = Math.max(2, seg), S = snowSides, grid = [];
  for (let k = 0; k <= rings; k++) {
    const u = k / rings, t = lerp(0.14, 0.94, u);
    const cap = Math.sin(Math.PI * lerp(0.10, 0.97, u)) ** 0.55;
    const w = wAt(Math.min(1, t)) * lerp(0.42, 0.66, snow) * cap + 0.02, h = width * 0.40 * snow * cap;
    for (let i = 0; i <= S; i++) {
      const a = (i / S) * Math.PI, ca = Math.cos(a), sa = Math.sin(a);
      const pt = at(t, ca * w, w * 0.34 * Math.abs(ca) - 0.015 - sa * h);
      const endN = (u - 0.45) * 1.1;
      grid.push(b.v(pt[0], pt[1], pt[2], sx * ca * 0.9 + dx * endN, sa * 1.05 + 0.18, sz * ca * 0.9 + dz * endN, 1, lerp(0.72, 1, sa) * lerp(0.8, 1, u), sw(pt[1])));
    }
  }
  const W = S + 1;
  for (let k = 0; k < rings; k++) for (let i = 0; i < S; i++) b.q(grid[k * W + i], grid[k * W + i + 1], grid[(k + 1) * W + i + 1], grid[(k + 1) * W + i]);
}

function spruce({ H, R, whorls, boughs, droop, seed, snow, lod, bare = 0.07 }) {
  const b = new Builder(), rnd = mulberry32(seed);
  trunk(b, H, 0.017 * H, lod === 0 ? 7 : 4);
  const K = lod === 0 ? whorls : Math.max(5, Math.round(whorls * 0.72));
  let twist = rnd() * 6;
  for (let k = 0; k < K; k++) {
    const f = Math.pow(k / K, 0.9);
    const y = H * (bare + (0.95 - bare) * f);
    const n = Math.max(3, Math.round(lerp(boughs, 4, f) * (lod === 0 ? 1 : 0.72)));
    twist += 2.399 / n + 0.6;
    for (let i = 0; i < n; i++) {
      const len = R * Math.pow(1 - f * 0.965, 0.86) * lerp(0.78, 1.14, rnd()) + 0.15 * R;
      const a = twist + ((i + (rnd() - 0.5) * 0.4) / n) * Math.PI * 2;
      bough(b, {
        x0: 0, z0: 0, y0: y + (rnd() - 0.5) * 0.28 * (H / whorls), ang: a, len,
        width: len * lerp(0.36, 0.46, rnd()) * (lod === 0 ? 1 : 1.35) * lerp(1, 1.2, f), droop: droop * lerp(1.0, 0.55, f), rise: lerp(0.05, 0.42, f),
        seg: lod === 0 ? (len > R * 0.45 ? 4 : 3) : 2, snowSides: lod === 0 ? 4 : 2, snow: rnd() < 0.16 ? 0 : snow * lerp(0.35, 1.1, rnd()), H, shade: lerp(0.62, 1.0, f) * lerp(0.85, 1.1, rnd()),
      });
    }
  }
  // Leader: starts inside the last whorl, so distant trees never show a gap below the tip.
  const top = H * 0.86, tipR = R * 0.14;
  const tip = b.v(0, H * 1.03, 0, 0, 1, 0, 1, 1, 1);
  const ring = [];
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; ring.push(b.v(Math.cos(a) * tipR, top, Math.sin(a) * tipR, Math.cos(a), 0.5, Math.sin(a), i % 2, 0.9, 1)); }
  for (let i = 0; i < 6; i++) b.t(tip, ring[(i + 1) % 6], ring[i]);
  return b.build();
}

function snag(seed, lod) {
  const b = new Builder(), rnd = mulberry32(seed), H = 8;
  trunk(b, H, 0.2, lod === 0 ? 7 : 4);
  const N = lod === 0 ? 16 : 9;
  for (let k = 0; k < N; k++) {
    const y = H * lerp(0.22, 0.95, k / N), a = rnd() * 6.28, L = lerp(1.5, 0.35, k / N) * (0.6 + rnd() * 0.6);
    const dx = Math.cos(a), dz = Math.sin(a), up = 0.25 * L - rnd() * 0.3;
    const r = 0.045;
    const A = b.v(-dz * r, y, dx * r, -dz, 0.3, dx, 2, 0.8, y / H), B = b.v(dz * r, y, -dx * r, dz, 0.3, -dx, 2, 0.8, y / H), C = b.v(dx * L, y + up, dz * L, 0, 1, 0, 2, 0.9, y / H);
    b.t(A, C, B); b.t(A, B, C);
    const sA = b.v(-dz * r * 1.5, y + 0.05, dx * r * 1.5, -dz, 0.6, dx, 1, 1, y / H), sB = b.v(dz * r * 1.5, y + 0.05, -dx * r * 1.5, dz, 0.6, -dx, 1, 1, y / H), sT = b.v(dx * L * 0.5, y + up * 0.5 + 0.12, dz * L * 0.5, 0, 1, 0, 1, 1, y / H), sC = b.v(dx * L * 0.95, y + up * 0.95 + 0.03, dz * L * 0.95, 0, 1, 0, 1, 1, y / H);
    b.t(sA, sT, sB); b.t(sA, sC, sT); b.t(sB, sT, sC);
  }
  return b.build();
}

// Trees buried in rime until only a lumpy white figure is left.
function ghost(seed, lod) {
  const b = new Builder(), N = new Noise(seed), H = 6;
  const R = lod === 0 ? 22 : 10, S = lod === 0 ? 18 : 9;
  const rad = (t, a) => {
    const lump = 0.24 * Math.sin(t * 19 + N.n2(t * 3, 1) * 3) + 0.34 * N.n2(Math.cos(a) * 1.5 + 5, t * 5 + Math.sin(a) * 1.5) + 0.16 * N.n2(Math.cos(a) * 4, t * 12 + Math.sin(a) * 4);
    return Math.max(0.03, 1.35 * Math.pow(1 - t, 0.62) * (1 + lump) * smoothstep(-0.12, 0.10, t));
  };
  const bend = (t) => 0.9 * t * t * N.n2(3.3, t * 1.3);
  const g = [];
  for (let j = 0; j <= R; j++) {
    const t = j / R;
    for (let i = 0; i <= S; i++) {
      const a = (i / S) * Math.PI * 2, r = rad(t, a), e = 0.02;
      const slope = (rad(Math.min(1, t + e), a) - rad(Math.max(0, t - e), a)) / (2 * e * H);
      const da = (rad(t, a + 0.05) - rad(t, a - 0.05)) / (0.1 * Math.max(0.2, r));
      g.push(b.v(Math.cos(a) * r + bend(t), t * H - 0.3, Math.sin(a) * r, Math.cos(a) + Math.sin(a) * da, -slope, Math.sin(a) - Math.cos(a) * da, 1, lerp(0.72, 1, smoothstep(-0.3, 0.3, -slope + 0.1)), t * 0.2));
    }
  }
  const W = S + 1;
  for (let j = 0; j < R; j++) for (let i = 0; i < S; i++) b.q(g[j * W + i], g[(j + 1) * W + i], g[(j + 1) * W + i + 1], g[j * W + i + 1]);
  return b.build();
}

// Convex boulder cut by random planes, then roughened.
export function boulder(seed, detail) {
  const rnd = mulberry32(seed), N = new Noise(seed);
  const planes = [];
  for (let i = 0; i < 17; i++) {
    const u = rnd() * 2 - 1, a = rnd() * 6.28, r = Math.sqrt(1 - u * u);
    planes.push([r * Math.cos(a), u, r * Math.sin(a), lerp(0.62, 1.0, rnd())]);
  }
  const ico = new THREE.IcosahedronGeometry(1, detail);
  const p = ico.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let d = 9;
    for (const q of planes) { const c = v.x * q[0] + v.y * q[1] + v.z * q[2]; if (c > 0.02) d = Math.min(d, q[3] / c); }
    d = Math.min(d, 1.35) + 0.07 * N.n2(v.x * 3 + v.y * 2, v.z * 3 - v.y) + 0.03 * N.n2(v.x * 9, v.z * 9 + v.y * 7);
    p.setXYZ(i, v.x * d * 1.1, v.y * d * 0.86, v.z * d);
  }
  ico.computeVertexNormals();
  const n = p.count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    c[i * 3] = 3; c[i * 3 + 1] = lerp(0.65, 1, smoothstep(-0.6, 0.5, p.getY(i)));
    // Smooth upness for the snow cap: the facet normal would cut the cap into triangles.
    c[i * 3 + 2] = p.getY(i) / Math.hypot(p.getX(i), p.getY(i), p.getZ(i));
  }
  ico.setAttribute('aC', new THREE.BufferAttribute(c, 3));
  ico.deleteAttribute('uv');
  return ico;
}

// Index matches KIND in scatter.js. Each entry is [near, mid].
export function buildTreeModels() {
  const two = (f) => [f(0), f(1)];
  return {
    0: two((lod) => spruce({ H: 11, R: 2.35, whorls: 15, boughs: 9, droop: 0.42, seed: 11, snow: 0.75, lod })),
    1: two((lod) => spruce({ H: 13.5, R: 2.05, whorls: 19, boughs: 8, droop: 0.55, seed: 23, snow: 0.62, lod })),
    2: two((lod) => spruce({ H: 8.5, R: 2.5, whorls: 11, boughs: 9, droop: 0.34, seed: 37, snow: 0.95, lod })),
    3: two((lod) => spruce({ H: 3.4, R: 1.1, whorls: 8, boughs: 7, droop: 0.36, seed: 41, snow: 1.0, lod, bare: 0.03 })),
    4: two((lod) => snag(53, lod)),
    5: two((lod) => ghost(67, lod)),
    8: [boulder(71, 6), boulder(71, 2)],
    9: [boulder(83, 6), boulder(83, 2)],
    10: [boulder(97, 6), boulder(97, 2)],
  };
}
