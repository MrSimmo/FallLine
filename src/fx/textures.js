// Procedural textures, generated once at start-up.
import * as THREE from 'three/webgpu';
import { mulberry32 } from '../core/noise.js';

// Tiling noise pack, 512²:
//   R,G = normal of fine wind-worked snow   B = fractal cloud noise   A = white noise
function buildNoise(size = 512) {
  const rnd = mulberry32(12345);
  const mkGrid = (n) => { const g = new Float32Array(n * n * 2); for (let i = 0; i < n * n; i++) { const a = rnd() * Math.PI * 2; g[i * 2] = Math.cos(a); g[i * 2 + 1] = Math.sin(a); } return g; };
  const layer = (n) => {
    const g = mkGrid(n);
    return (u, v) => {
      const x = u * n, y = v * n, xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
      const w = (t) => t * t * t * (t * (t * 6 - 15) + 10);
      const at = (i, j, dx, dy) => { const k = (((yi + j) % n) * n + ((xi + i) % n)) * 2; return g[k] * dx + g[k + 1] * dy; };
      const a = at(0, 0, fx, fy), b = at(1, 0, fx - 1, fy), c = at(0, 1, fx, fy - 1), d = at(1, 1, fx - 1, fy - 1);
      const U = w(fx), V = w(fy);
      return a + U * (b - a) + V * (c + U * (d - c) - a - U * (b - a));
    };
  };
  const cloud = [4, 8, 16, 32, 64].map(layer);
  const ripA = layer(18), ripB = layer(40), ripC = layer(96), grain = layer(170);
  const H = new Float32Array(size * size), C = new Float32Array(size * size);
  let cmin = 9, cmax = -9;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, i = y * size + x;
      let c = 0, a = 1;
      for (const f of cloud) { c += a * f(u, v); a *= 0.55; }
      C[i] = c; cmin = Math.min(cmin, c); cmax = Math.max(cmax, c);
      // Wind ripples: stretched in u, sharpened on one side like small sastrugi.
      const r = ripA(u, (v * 3) % 1) * 0.9 + ripB(u, (v * 2) % 1) * 0.6;
      H[i] = Math.abs(r) * -1.0 + ripC(u, v) * 0.38 + grain(u, v) * 0.26;
    }
  }
  // Half floats: with 8 bits the aurora and cloud shading show contour lines.
  const data = new Uint16Array(size * size * 4), half = THREE.DataUtils.toHalfFloat;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const xl = y * size + ((x + size - 1) % size), xr = y * size + ((x + 1) % size);
      const yl = ((y + size - 1) % size) * size + x, yr = ((y + 1) % size) * size + x;
      let nx = (H[xl] - H[xr]) * 3.2, ny = (H[yl] - H[yr]) * 3.2;
      const l = 1 / Math.hypot(nx, ny, 1);
      nx *= l; ny *= l;
      data[i * 4] = half(0.5 + 0.5 * nx);
      data[i * 4 + 1] = half(0.5 + 0.5 * ny);
      data[i * 4 + 2] = half((C[i] - cmin) / (cmax - cmin));
      data[i * 4 + 3] = half(rnd());
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.HalfFloatType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

export const noiseTexture = buildNoise();
