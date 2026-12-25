// Builds the skier's body: each garment is a signed distance field meshed with surface nets,
// then skinned to the skeleton by distance to bones. Output: assets/data/skier.bin and a lighter skier-lo.bin (gzip)
//   Uint32 vertexCount, Uint32 indexCount,
//   Int16 position[3n] (±2 m), Int8 normal[4n] (w = part id), Uint8 skinIndex[4n], Uint8 skinWeight[4n], Uint16 index[]
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { Noise, lerp, saturate, smoothstep, clamp } from '../src/core/noise.js';
import { BONES, BIND, PART } from '../src/player/skeleton.js';

const noise = new Noise(9);
const n3 = (x, y, z) => (noise.n2(x + z * 0.7, y - z * 0.4) + noise.n2(y * 1.1 + 5, z + x * 0.6 + 3)) * 0.5;

// --- distance functions ---
const len = Math.hypot;
const ell = (x, y, z, c, r) => {
  const px = x - c[0], py = y - c[1], pz = z - c[2];
  const k0 = len(px / r[0], py / r[1], pz / r[2]), k1 = len(px / (r[0] * r[0]), py / (r[1] * r[1]), pz / (r[2] * r[2]));
  return k1 < 1e-9 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1;
};
const seg = (x, y, z, a, b) => {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], px = x - a[0], py = y - a[1], pz = z - a[2];
  const t = saturate((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz));
  return [len(px - bx * t, py - by * t, pz - bz * t), t];
};
const box = (x, y, z, c, h, r) => {
  const qx = Math.abs(x - c[0]) - h[0] + r, qy = Math.abs(y - c[1]) - h[1] + r, qz = Math.abs(z - c[2]) - h[2] + r;
  return len(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
};
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);
const mirror = (f) => (x, y, z) => f(Math.abs(x), y, z);

// Quilting: rounded pads separated by stitched creases.
const quilt = (u, pitch) => Math.pow(Math.abs(Math.sin((Math.PI * u) / pitch)), 0.55);

const jacket = mirror((x, y, z) => {
  let d = ell(x, y, z, [0, 1.31, 0.005], [0.205, 0.215, 0.140]);
  d = smin(d, ell(x, y, z, [0, 1.12, 0], [0.178, 0.20, 0.130]), 0.10);
  d = smin(d, ell(x, y, z, [0, 0.965, 0.004], [0.196, 0.125, 0.150]), 0.09);
  d = smin(d, ell(x, y, z, [0.150, 1.420, 0.008], [0.098, 0.080, 0.092]), 0.07);
  d -= 0.010 * quilt(y - 0.02, 0.082) * smoothstep(1.50, 1.42, y);
  // Sleeve
  const [a, ta] = seg(x, y, z, BIND.armR, BIND.foreR), [b, tb] = seg(x, y, z, BIND.foreR, [0.488, 0.996, 0.01]);
  let s = smin(a - lerp(0.080, 0.068, ta), b - lerp(0.070, 0.054, tb), 0.045);
  s -= 0.009 * quilt((a - 0.08 < b - 0.07 ? ta * 0.29 : 0.29 + tb * 0.26) + 0.02, 0.066);
  s = smax(s, -(y - 0.985) * 0.75 - (0.502 - x) * 0.2 - 0.0, 0.02);
  d = smin(d, s, 0.055);
  // Collar and a hood lying on the shoulders.
  const ring = len(x, z - 0.0) ;
  d = smin(d, Math.max(Math.abs(ring - 0.082) - 0.016, Math.abs(y - 1.525) - 0.050), 0.035);
  const hood = ell(x, y, z, [0, 1.492, 0.092], [0.150, 0.066, 0.078]);
  const dent = ell(x, y, z, [0, 1.545, 0.075], [0.105, 0.050, 0.055]);
  d = smin(d, smax(hood, -dent, 0.03), 0.028);
  // Hem, with a gathered edge.
  d = smax(d, 0.868 - y + 0.006 * Math.sin(Math.atan2(z, x) * 22), 0.018);
  d += 0.004 * n3(x * 13, y * 13, z * 13);
  return d;
});

const pants = mirror((x, y, z) => {
  let d = ell(x, y, z, [0, 0.93, 0.004], [0.176, 0.125, 0.136]);
  const [a, ta] = seg(x, y, z, BIND.thighR, BIND.shinR), [b, tb] = seg(x, y, z, BIND.shinR, [0.120, 0.215, 0.012]);
  let l = smin(a - lerp(0.112, 0.090, ta), b - lerp(0.090, 0.101, tb * tb), 0.05);
  // Folds: tight behind the knee, loose stacks above the boot.
  const knee = Math.exp(-(((y - 0.52) / 0.11) ** 2)), cuff = smoothstep(0.42, 0.25, y);
  l += 0.0085 * Math.sin(y * 92 + 3.4 * n3(x * 10, y * 7, z * 10) + z * 26) * (0.55 * knee + 0.75 * cuff);
  l += 0.007 * n3(x * 9, y * 6, z * 9);
  d = smin(d, l, 0.05);
  d = smax(d, 0.205 - y, 0.014);
  return smax(d, y - 1.02, 0.02);
});

const gloves = mirror((x, y, z) => {
  // Fist closed around a pole grip (axis ~ z). Work in a frame along the forearm.
  const ax = 0.577, ay = -0.817;
  const px = x - 0.502, py = y - 0.976, pz = z - 0.01;
  const u = px * ax + py * ay, v = px * -ay + py * ax;
  let d = box(u, v, pz, [0.058, 0, 0], [0.050, 0.037, 0.050], 0.027);
  for (let i = 0; i < 4; i++) d = smin(d, len(u - 0.083, v + 0.022, pz - (-0.036 + i * 0.024)) - 0.0195, 0.008);
  const [t] = seg(u, v, pz, [0.020, -0.020, -0.045], [0.075, -0.040, -0.048]);
  d = smin(d, t - 0.0175, 0.014);
  const cuff = Math.max(len(v, pz) - lerp(0.066, 0.052, saturate((u + 0.05) / 0.07)), Math.abs(u + 0.018) - 0.036) - 0.004;
  d = smin(d, cuff, 0.018);
  const strap = Math.max(len(v, pz) - 0.0595, Math.abs(u - 0.012) - 0.007) - 0.002;
  return Math.min(d, strap);
});

const HC = [0, 1.700, 0.006];
const helmet = mirror((x, y, z) => {
  const o = ell(x, y, z, HC, [0.142, 0.142, 0.162]);
  let d = Math.max(o, -(o + 0.017));
  // Ear pads drop below the shell.
  d = smin(d, ell(x, y, z, [0.108, 1.628, 0.018], [0.036, 0.060, 0.052]), 0.026);
  // Face opening with a short brim.
  const open = box(x, y, z, [0, 1.600, -0.16], [0.118, 0.112, 0.135], 0.045);
  d = smax(d, -open, 0.010);
  d = smax(d, 1.578 - y - 0.12 * Math.max(0, z), 0.012);
  d = smin(d, smax(ell(x, y, z, [0, 1.716, -0.150], [0.104, 0.011, 0.034]), z + 0.128, 0.01), 0.018);
  // Raised spine and vents.
  d -= 0.0045 * smoothstep(0.046, 0.030, Math.abs(x)) * smoothstep(1.74, 1.78, y);
  const vent = Math.max(Math.abs(Math.abs(x) - 0.066) - 0.010, Math.abs(((z + 0.20) % 0.075) - 0.0375) - 0.022);
  if (y > 1.775 && z > -0.09 && z < 0.09) d = smax(d, -(Math.max(vent, -(o + 0.009))), 0.005);
  return d;
});

const goggleBody = (x, y, z, g) => {
  const o = ell(x, y, z, [0, 1.668, 0.010], [0.128 + g, 0.146 + g, 0.158 + g]);
  // Swept oval with a nose notch.
  const e = len(x / (0.106 + g), (y - 1.664) / (0.046 + g)) - 1;
  const nose = len(x, (y - 1.612) * 0.8) - 0.027 + g;
  return [o, Math.max(e * 0.05, -nose)];
};
const frame = mirror((x, y, z) => {
  const [o, e] = goggleBody(x, y, z, 0.006);
  if (z > 0.02) return 0.1;
  return smax(smax(Math.abs(o) - 0.017, e, 0.008), -(z * -1 - 0.0) + 0.0, 0.004);
});
const lens = mirror((x, y, z) => {
  const [o, e] = goggleBody(x, y, z, -0.004);
  if (z > 0.0) return 0.1;
  return smax(smax(o - 0.0235, -(o + 0.010), 0.004), e, 0.007);
});
const buff = mirror((x, y, z) => {
  let d = ell(x, y, z, [0, 1.640, -0.030], [0.101, 0.115, 0.112]);
  d = smin(d, ell(x, y, z, [0, 1.642, -0.140], [0.020, 0.030, 0.022]), 0.03);
  d = smin(d, Math.max(len(x, z + 0.004) - 0.076, Math.abs(y - 1.545) - 0.05), 0.04);
  d += 0.0035 * Math.sin(y * 150 + 4 * n3(x * 14, y * 9, z * 14)) * smoothstep(1.64, 1.58, y);
  return smax(d, y - 1.70, 0.01);
});

const boot = mirror((x, y, z) => {
  const cx = 0.12;
  let d = box(x, y, z, [cx, 0.062, -0.045], [0.050, 0.056, 0.158], 0.036);
  d = smin(d, ell(x, y, z, [cx, 0.085, -0.10], [0.050, 0.050, 0.085]), 0.02);
  const [c, t] = seg(x, y, z, [cx, 0.10, 0.035], [cx, 0.33, -0.004]);
  d = smin(d, c - lerp(0.066, 0.072, t), 0.035);
  d = smax(d, 0.004 - y, 0.004);
  d = smax(d, y - 0.345, 0.012);
  // Shell overlap and buckles.
  d += 0.0035 * smoothstep(0.004, 0.0, Math.abs(y - 0.165 - 0.35 * (z + 0.02)));
  for (const [by, bz] of [[0.120, -0.118], [0.150, -0.070], [0.225, -0.062], [0.292, -0.075]]) {
    d = Math.min(d, box(x, y, z, [cx + 0.004, by, bz], [0.046, 0.0085, 0.016], 0.005));
  }
  // Lugs that seat in the binding.
  d = Math.min(d, box(x, y, z, [cx, 0.018, -0.045], [0.034, 0.016, 0.172], 0.006));
  return d;
});

const pack = mirror((x, y, z) => {
  let d = box(x, y, z, [0, 1.235, 0.172], [0.128, 0.185, 0.056], 0.045);
  d = smin(d, box(x, y, z, [0, 1.165, 0.224], [0.092, 0.092, 0.024], 0.022), 0.012);
  d = smin(d, box(x, y, z, [0, 1.395, 0.166], [0.118, 0.040, 0.056], 0.034), 0.010);
  d += 0.0022 * n3(x * 16, y * 16, z * 16);
  // Compression straps bite in.
  for (const sy of [1.09, 1.31]) d += 0.0045 * smoothstep(0.011, 0.004, Math.abs(y - sy));
  // Side strap over the shoulder.
  const [s] = seg(x, y, z, [0.095, 1.44, 0.10], [0.112, 1.475, 0.02]), [s2] = seg(x, y, z, [0.112, 1.475, 0.02], [0.118, 1.36, -0.128]), [s3] = seg(x, y, z, [0.118, 1.36, -0.128], [0.150, 1.14, -0.105]);
  return smin(d, Math.min(s, s2, s3) - 0.0165, 0.012);
});

// --- meshing: naive surface nets, then vertices projected onto the true surface ---
function mesh(f, lo, hi, h) {
  const nx = Math.ceil((hi[0] - lo[0]) / h) + 1, ny = Math.ceil((hi[1] - lo[1]) / h) + 1, nz = Math.ceil((hi[2] - lo[2]) / h) + 1;
  const F = new Float32Array(nx * ny * nz);
  const at = (i, j, k) => (k * ny + j) * nx + i;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) F[at(i, j, k)] = f(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h);
  const V = new Int32Array(nx * ny * nz).fill(-1), P = [], I = [];
  const C = []; for (let c = 0; c < 8; c++) C.push([c & 1, (c >> 1) & 1, (c >> 2) & 1]);
  const EDG = []; for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) { const x = a ^ b; if (x === 1 || x === 2 || x === 4) EDG.push([a, b]); }
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const g = C.map(([a, b, c]) => F[at(i + a, j + b, k + c)]);
    let x = 0, y = 0, z = 0, n = 0;
    for (const [a, b] of EDG) if (g[a] < 0 !== g[b] < 0) {
      const t = g[a] / (g[a] - g[b]);
      x += lerp(C[a][0], C[b][0], t); y += lerp(C[a][1], C[b][1], t); z += lerp(C[a][2], C[b][2], t); n++;
    }
    if (n) { V[at(i, j, k)] = P.length; P.push([lo[0] + (i + x / n) * h, lo[1] + (j + y / n) * h, lo[2] + (k + z / n) * h]); }
  }
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = F[at(i, j, k)] < 0;
    const quad = (a, b, c, d, flip) => { if (flip) I.push(a, c, b, a, d, c); else I.push(a, b, c, a, c, d); };
    if (s !== F[at(i + 1, j, k)] < 0) quad(V[at(i, j - 1, k - 1)], V[at(i, j, k - 1)], V[at(i, j, k)], V[at(i, j - 1, k)], !s);
    if (s !== F[at(i, j + 1, k)] < 0) quad(V[at(i - 1, j, k - 1)], V[at(i - 1, j, k)], V[at(i, j, k)], V[at(i, j, k - 1)], !s);
    if (s !== F[at(i, j, k + 1)] < 0) quad(V[at(i - 1, j - 1, k)], V[at(i, j - 1, k)], V[at(i, j, k)], V[at(i - 1, j, k)], !s);
  }
  const grad = (p, e) => { const gx = f(p[0] + e, p[1], p[2]) - f(p[0] - e, p[1], p[2]), gy = f(p[0], p[1] + e, p[2]) - f(p[0], p[1] - e, p[2]), gz = f(p[0], p[1], p[2] + e) - f(p[0], p[1], p[2] - e); const l = len(gx, gy, gz) || 1; return [gx / l, gy / l, gz / l]; };
  for (const p of P) for (let it = 0; it < 2; it++) { const d = clamp(f(...p), -h * 0.5, h * 0.5), g = grad(p, h * 0.2); p[0] -= g[0] * d * 0.8; p[1] -= g[1] * d * 0.8; p[2] -= g[2] * d * 0.8; }
  return { P, I, N: P.map((p) => grad(p, h * 0.35)) };
}

// --- skinning ---
const END = {
  hips: [0, 1.06, 0], spine: [0, 1.24, 0.005], chest: [0, 1.46, 0.01], head: [0, 1.76, 0],
  armL: BIND.foreL, foreL: BIND.handL, handL: [-0.56, 0.894, 0.01], armR: BIND.foreR, foreR: BIND.handR, handR: [0.56, 0.894, 0.01],
  thighL: BIND.shinL, shinL: [-0.12, 0.30, 0.0], bootL: [-0.12, 0.04, -0.06], thighR: BIND.shinR, shinR: [0.12, 0.30, 0.0], bootR: [0.12, 0.04, -0.06],
};
const ALLOW = {
  jacket: ['hips', 'spine', 'chest', 'arm', 'fore'], pants: ['hips', 'thigh', 'shin'], glove: ['hand'], helmet: ['head'], frame: ['head'], lens: ['head'],
  buff: ['head', 'chest'], boot: ['boot', 'shin'], pack: ['chest', 'spine'],
};
function weights(part, p) {
  const side = p[0] < 0 ? 'L' : 'R', w = [];
  for (const b of ALLOW[part]) {
    const name = BIND[b] ? b : b + side;
    const [d] = seg(p[0], p[1], p[2], BIND[name], END[name]);
    w.push([BONES.indexOf(name), d]);
  }
  // Pelvis cloth must also follow the opposite thigh a little near the centre line.
  if (part === 'pants' && Math.abs(p[0]) < 0.05) { const o = p[0] < 0 ? 'thighR' : 'thighL'; w.push([BONES.indexOf(o), seg(p[0], p[1], p[2], BIND[o], END[o])[0]]); }
  if (part === 'boot') { const k = smoothstep(0.17, 0.30, p[1]); return [[BONES.indexOf('boot' + side), 1 - k * 0.55], [BONES.indexOf('shin' + side), k * 0.55]]; }
  if (part === 'buff') { const k = smoothstep(1.50, 1.58, p[1]); return [[3, k], [2, 1 - k]]; }
  if (part === 'pack') { const k = smoothstep(1.02, 1.22, p[1]); return [[2, k], [1, 1 - k]]; }
  const min = Math.min(...w.map((x) => x[1])), sig = part === 'pants' ? 0.030 : 0.034;
  let r = w.map(([i, d]) => [i, Math.exp(-(d - min) / sig)]);
  if (part === 'jacket') {
    // Torso surface far from the arm bone still stretches unless arms only own the sleeve.
    const armness = smoothstep(0.150, 0.225, Math.abs(p[0]) + Math.max(0, 1.36 - p[1]) * -0.10);
    r = r.map(([i, v]) => [i, BONES[i].startsWith('arm') || BONES[i].startsWith('fore') ? v * armness : v * (1 - armness * 0.94)]);
  }
  r.sort((a, b) => b[1] - a[1]);
  r = r.slice(0, 4);
  const t = r.reduce((a, b) => a + b[1], 0) || 1;
  return r.map(([i, v]) => [i, v / t]);
}

const PARTS = [
  ['jacket', jacket, [-0.60, 0.84, -0.20], [0.60, 1.62, 0.24], 0.0170],
  ['pants', pants, [-0.26, 0.17, -0.20], [0.26, 1.06, 0.20], 0.0165],
  ['glove', gloves, [-0.66, 0.84, -0.10], [0.66, 1.06, 0.12], 0.0110],
  ['helmet', helmet, [-0.19, 1.53, -0.22], [0.19, 1.88, 0.22], 0.0115],
  ['frame', frame, [-0.17, 1.58, -0.21], [0.17, 1.76, 0.04], 0.0088],
  ['lens', lens, [-0.16, 1.59, -0.22], [0.16, 1.75, 0.02], 0.0100],
  ['buff', buff, [-0.14, 1.47, -0.19], [0.14, 1.72, 0.12], 0.0130],
  ['boot', boot, [-0.22, -0.01, -0.24], [0.22, 0.37, 0.15], 0.0125],
  ['pack', pack, [-0.20, 1.02, -0.18], [0.20, 1.52, 0.27], 0.0150],
];

function bake(file, scale) {
  const pos = [], nor = [], si = [], sw = [], idx = [];
  for (const [name, f, lo, hi, h] of PARTS) {
    const m = mesh(f, lo, hi, h * scale), base = pos.length / 3;
    for (let i = 0; i < m.P.length; i++) {
      pos.push(...m.P[i].map((v) => Math.round((v / 2) * 32767)));
      nor.push(...m.N[i].map((v) => Math.round(v * 127)), PART[name]);
      const w = weights(name, m.P[i]);
      const q = w.map((x) => Math.round(x[1] * 255));
      q[0] += 255 - q.reduce((a, b) => a + b, 0);
      for (let k = 0; k < 4; k++) { si.push(w[k] ? w[k][0] : 0); sw.push(w[k] ? q[k] : 0); }
    }
    for (const i of m.I) idx.push(i + base);
  }
  const n = pos.length / 3;
  if (n > 65535) throw new Error('too many vertices for a 16-bit index: ' + n);
  if (n & 1) { pos.push(0, 0, 0); nor.push(0, 127, 0, 0); si.push(0, 0, 0, 0); sw.push(255, 0, 0, 0); } // keep 4-byte alignment
  const N = pos.length / 3;
  const buf = Buffer.concat([
    Buffer.from(new Uint32Array([N, idx.length]).buffer), Buffer.from(new Int16Array(pos).buffer),
    Buffer.from(new Int8Array(nor).buffer), Buffer.from(new Uint8Array(si).buffer), Buffer.from(new Uint8Array(sw).buffer), Buffer.from(new Uint16Array(idx).buffer),
  ]);
  const gz = gzipSync(buf, { level: 9 });
  writeFileSync(new URL('../assets/data/' + file, import.meta.url), gz);
  console.log(file, N, 'verts', idx.length / 3, 'tris', (gz.length / 1024).toFixed(0) + ' KB');
}
bake('skier.bin', 1);
bake('skier-lo.bin', 1.75);
