// Where trees and rocks stand. Deterministic per tile; shared by worker and main thread.
import { hash2, smoothstep, lerp } from '../core/noise.js';

export const TILE = 64;
export const STRIDE = 7; // x, y, z, scale, rotation, kind, tint

export const KIND = { SPRUCE_A: 0, SPRUCE_B: 1, SPRUCE_C: 2, SAPLING: 3, SNAG: 4, GHOST: 5, ROCK_A: 8, ROCK_B: 9, ROCK_C: 10 };
export const isRock = (k) => k >= 8;

// Real-size radius of the solid part, for collision, per unit scale.
export const TRUNK_RADIUS = [0.34, 0.34, 0.30, 0.16, 0.24, 1.0];
export const TREE_HEIGHT = [11, 13.5, 8.5, 3.4, 8, 6];
export const CROWN_RADIUS = [2.3, 2.1, 2.4, 1.05, 0.5, 1.5];

const nrm = { x: 0, y: 1, z: 0 };

export function scatterTile(course, ix, iz) {
  const out = [];
  const seed = course.seed;
  const x0 = ix * TILE, z0 = iz * TILE;
  const CELL = 4.4;
  const n = Math.floor(TILE / CELL);
  const c = TILE / n;
  const ghosts = course.def.env === 'sunset';

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const gx = ix * n + i, gz = iz * n + j;
      const r1 = hash2(gx, gz, seed + 1);
      const x = x0 + (i + 0.12 + 0.76 * hash2(gx, gz, seed + 2)) * c;
      const z = z0 + (j + 0.12 + 0.76 * hash2(gx, gz, seed + 3)) * c;
      const s = -z;
      if (s < -330) continue;
      const cx = course.center(s);
      const d = x - cx, W = course.width(s), t = Math.abs(d) - W;
      if (s > -14 && s < 26 && Math.abs(d) < W + 12) continue; // start area
      if (!course.endless && s > course.length - 25 && s < course.length + 110 && t < 26) continue; // finish area
      if (!course.endless && s > course.length + 90 && Math.abs(d) < 60) continue; // keep the valley view open

      const clump = smoothstep(-0.42, 0.3, course.noise.n2(x / 46, z / 46));
      let p;
      if (t > 0) {
        p = course.sample('forest', s) * smoothstep(1.5, 15, t) * (0.12 + 0.88 * clump) * 0.86;
      } else {
        const g = course.sample('glade', s);
        if (g < 0.05) continue;
        const off = Math.abs(d - course.line(s));
        p = g * 0.17 * clump * smoothstep(6.5, 11, off);
        if (course.kickerLift(x, z) > 0) continue;
      }
      if (r1 > p) continue;
      if (nearJump(course, s, d)) continue;
      course.normal(x, z, nrm, 1.2);
      if (nrm.y < 0.66) continue;

      const r2 = hash2(gx, gz, seed + 4), r3 = hash2(gx, gz, seed + 5), r4 = hash2(gx, gz, seed + 6);
      let kind;
      if (ghosts && course.sample('forest', s) < 0.3) kind = r2 < 0.75 ? KIND.GHOST : KIND.SNAG;
      else if (r2 < 0.36) kind = KIND.SPRUCE_A;
      else if (r2 < 0.64) kind = KIND.SPRUCE_B;
      else if (r2 < 0.84) kind = KIND.SPRUCE_C;
      else if (r2 < 0.965) kind = KIND.SAPLING;
      else kind = KIND.SNAG;
      if (t < 6 && t > 0 && r3 < 0.4) kind = kind === KIND.GHOST ? kind : KIND.SAPLING;
      const scale = lerp(0.72, 1.28, r3 * r3 * 0.6 + 0.4 * r4);
      out.push(x, course.height(x, z) - 0.12, z, scale, r4 * Math.PI * 2, kind, hash2(gx, gz, seed + 7));
    }
  }

  const RC = 8;
  for (let j = 0; j < RC; j++) {
    for (let i = 0; i < RC; i++) {
      const gx = ix * RC + i, gz = iz * RC + j;
      const x = x0 + (i + hash2(gx, gz, seed + 12)) * (TILE / RC);
      const z = z0 + (j + hash2(gx, gz, seed + 13)) * (TILE / RC);
      const s = -z;
      if (s < -330 || (s > -14 && s < 40)) continue;
      const cx = course.center(s), d = x - cx, W = course.width(s), t = Math.abs(d) - W;
      const rock = course.sample('rock', s);
      if (t < 2.5) continue;
      if (!course.endless && s > course.length - 40 && s < course.length + 120 && t < 40) continue;
      const p = rock * 0.34 * smoothstep(2, 14, t) + 0.012;
      if (hash2(gx, gz, seed + 11) > p) continue;
      const r = hash2(gx, gz, seed + 14);
      const scale = lerp(0.55, 2.6, r * r) * (t > 25 ? 1.35 : 1);
      out.push(x, course.height(x, z) - scale * 0.28, z, scale, hash2(gx, gz, seed + 15) * Math.PI * 2, KIND.ROCK_A + Math.floor(hash2(gx, gz, seed + 16) * 3), r);
    }
  }
  return new Float32Array(out);
}

function nearJump(course, s, d) {
  const i = Math.floor(s / 100);
  for (let c = i - 1; c <= i; c++) {
    if (c < 0) continue;
    for (const k of course.features(c).kickers) {
      if (s > k.s - 45 && s < k.s + 85 && Math.abs(d - k.d) < 9) return true;
    }
  }
  return false;
}
