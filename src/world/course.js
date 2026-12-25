// The mountain. One deterministic height function plus the placement rules for everything on it.
// Runs on the main thread (physics, props) and in the terrain worker (meshes, trees), and both
// must agree exactly, so there is no state here that depends on call order.
//
// Axes: x right, y up, downhill is -z. `s` is distance down the hill (s = -z).
// `d` is lateral distance from the piste centre line.

import { Noise, hash2, mulberry32, clamp, lerp, saturate, smoothstep } from '../core/noise.js';
import { SECTIONS, runLength } from './runs.js';

const STEP = 2;              // table resolution along s, metres
const S0 = -400;             // table start: the mountain continues above the start hut
const BLEND = 45;            // metres over which one section turns into the next
const CHANNELS = ['slope', 'width', 'sideL', 'sideR', 'forest', 'glade', 'mogul', 'rock', 'groom', 'roll'];
const FEATURE_CELL = 100;

export const OUT_OF_BOUNDS = 95; // metres beyond the piste edge before a skier is put back

const ENDLESS_POOL = ['cruise', 'rollers', 'steep', 'shelf', 'ridge', 'glade', 'bowl', 'rollers', 'moguls', 'chute', 'steep'];

export class Course {
  constructor(def) {
    this.def = def;
    this.seed = def.seed;
    this.endless = !!def.endless;
    this.length = this.endless ? Infinity : runLength(def);
    this.noise = new Noise(def.seed);
    this.n = 0;                // filled entries
    this.cap = 0;
    this.t = {};               // channel tables
    this.sectionEnds = [];     // cumulative section ends
    this.sectionTypes = [];
    if (!this.endless) {
      let e = 0;
      for (const [type, len] of def.sections) {
        e += len;
        this.sectionEnds.push(e);
        this.sectionTypes.push(type);
      }
    }
    this.featureCells = new Map();
    // Side of the piste the chairlift runs on (0 = no lift).
    this.liftSide = def.lift || 0;
    this.grow(this.endless ? 2400 : this.length + 1400);
  }

  // --- section lookup -------------------------------------------------------

  sectionIndex(s) {
    if (this.endless) {
      while (!this.sectionEnds.length || this.sectionEnds[this.sectionEnds.length - 1] < s + BLEND * 2) {
        const i = this.sectionEnds.length;
        const prev = i ? this.sectionTypes[i - 1] : '';
        let type = 'cruise';
        if (i > 0) {
          const k = Math.floor(hash2(i, 77, this.seed) * ENDLESS_POOL.length);
          type = ENDLESS_POOL[k];
          if (type === prev) type = ENDLESS_POOL[(k + 3) % ENDLESS_POOL.length];
        }
        const len = 170 + Math.floor(hash2(i, 91, this.seed) * 130);
        this.sectionEnds.push((i ? this.sectionEnds[i - 1] : 0) + len);
        this.sectionTypes.push(type);
      }
    }
    let lo = 0, hi = this.sectionEnds.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (this.sectionEnds[m] > s) hi = m; else lo = m + 1;
    }
    return lo;
  }

  sectionAt(s) {
    return this.sectionTypes[this.sectionIndex(Math.max(0, s))];
  }

  channel(name, s) {
    const i = this.sectionIndex(Math.max(0, s));
    const cur = SECTIONS[this.sectionTypes[i]][name];
    const start = i ? this.sectionEnds[i - 1] : 0;
    const end = this.sectionEnds[i];
    let v = cur;
    if (i > 0 && s < start + BLEND) {
      v = lerp(SECTIONS[this.sectionTypes[i - 1]][name], cur, 0.5 + 0.5 * smoothstep(0, BLEND, s - start));
    } else if (i < this.sectionTypes.length - 1 && s > end - BLEND) {
      v = lerp(cur, SECTIONS[this.sectionTypes[i + 1]][name], 0.5 * smoothstep(0, BLEND, s - (end - BLEND)));
    }
    return v;
  }

  // --- tables ---------------------------------------------------------------

  grow(sMax) {
    const need = Math.ceil((sMax - S0) / STEP) + 4;
    if (need <= this.n) return;
    if (need > this.cap) {
      const cap = Math.ceil(need * 1.6);
      for (const k of ['base', 'cx', 'bank', ...CHANNELS]) {
        const a = new Float64Array(cap);
        if (this.t[k]) a.set(this.t[k]);
        this.t[k] = a;
      }
      this.cap = cap;
    }
    const N = this.noise, T = this.t;
    for (let i = this.n; i < need; i++) {
      const s = S0 + i * STEP;
      for (const c of CHANNELS) T[c][i] = this.channel(c, s);
      if (this.endless) {
        // Difficulty climbs with distance and levels off after about 4 km.
        const k = saturate(s / 4000);
        T.slope[i] += 0.09 * k;
        T.width[i] *= 1 - 0.16 * k;
      } else {
        // Flat apron at the finish so the skier can stop.
        const f = smoothstep(this.length - 30, this.length + 70, s);
        T.slope[i] = lerp(T.slope[i], 0.05, f);
        T.width[i] = lerp(T.width[i], 34, smoothstep(this.length - 80, this.length + 10, s));
        T.roll[i] *= 1 - smoothstep(this.length - 90, this.length - 30, s);
        T.sideL[i] = lerp(T.sideL[i], 0.3, f);
        T.sideR[i] = lerp(T.sideR[i], 0.3, f);
        T.mogul[i] *= 1 - f;
        // Beyond the run-out the valley drops away and closes the view.
        T.slope[i] = lerp(T.slope[i], 0.34, smoothstep(this.length + 190, this.length + 330, s));
      }
      // The start area is gentle and straight.
      const start = smoothstep(10, 90, s);
      T.slope[i] = s < 0 ? 0.42 : lerp(0.24, T.slope[i], start);
      const wobble = 0.045 * N.n1(s / 60, 3) * start;
      const slope = Math.max(0.03, T.slope[i] + wobble);
      T.base[i] = i === 0 ? 0 : T.base[i - 1] - slope * STEP;
      T.cx[i] = this.path(s);
      // Curvature over a wide stencil: banking from neighbouring samples would step every 2 m.
      T.bank[i] = clamp(((this.path(s + 16) - 2 * T.cx[i] + this.path(s - 16)) / 256) * 12, -0.12, 0.12);
    }
    this.n = need;
    if (this.baseOffset === undefined) {
      // Put the start gate at y = 0.
      this.baseOffset = this.rawBase(0);
    }
  }

  // Centre line of the piste.
  path(s) {
    return smoothstep(20, 240, s) * (this.noise.n1(s / 390, 1) * 72 + this.noise.n1(s / 175, 2) * 15);
  }

  rawBase(s) {
    const f = (s - S0) / STEP;
    const i = clamp(Math.floor(f), 1, this.n - 3);
    const t = f - i, b = this.t.base;
    const p0 = b[i - 1], p1 = b[i], p2 = b[i + 1], p3 = b[i + 2];
    // Catmull-Rom: linear interpolation would leave visible creases in the shading.
    return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  }

  sample(name, s) {
    if (s > S0 + (this.n - 4) * STEP) this.grow(s + 800);
    const f = (s - S0) / STEP;
    const i = clamp(Math.floor(f), 0, this.n - 2);
    const t = clamp(f - i, 0, 1), a = this.t[name];
    return a[i] + (a[i + 1] - a[i]) * t;
  }

  center(s) {
    if (s > S0 + (this.n - 4) * STEP) this.grow(s + 800);
    const f = (s - S0) / STEP;
    const i = clamp(Math.floor(f), 1, this.n - 3);
    const t = f - i, b = this.t.cx;
    const p0 = b[i - 1], p1 = b[i], p2 = b[i + 1], p3 = b[i + 2];
    return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  }

  width(s) { return this.sample('width', s); }

  // --- height ---------------------------------------------------------------

  height(x, z) {
    const s = -z;
    if (s > S0 + (this.n - 4) * STEP) this.grow(s + 800);
    const N = this.noise, T = this.t;
    const f = (s - S0) / STEP;
    const i = clamp(Math.floor(f), 1, this.n - 3);
    const u = clamp(f - i, 0, 1);
    const L = (a) => a[i] + (a[i + 1] - a[i]) * u;

    let h = this.rawBase(s) - (this.baseOffset || 0);

    const roll = L(T.roll);
    if (roll > 0.01) h += roll * 1.05 * Math.sin(s * 0.131 + 2.2 * N.n1(s / 120, 6)) * smoothstep(60, 140, s);

    const cx = this.center(s);
    const d = x - cx;
    const W = L(T.width);
    const ad = Math.abs(d);
    const t = Math.max(0, ad - W);
    const groom = L(T.groom);

    // Bank the corners: the outside edge of a bend is higher.
    h -= L(T.bank) * clamp(d, -W * 1.2, W * 1.2);

    const mogul = L(T.mogul);
    if (mogul > 0.01) {
      const m = Math.sin((d + 1.4 * N.n2(x / 21, z / 21)) * 1.5) * Math.sin((s + 1.4 * N.n2(x / 19, z / 23 + 9)) * 0.92);
      h += mogul * 0.42 * m * (1 - smoothstep(W * 0.8, W * 1.1, ad)) ;
    }

    // Soft bumps everywhere, much smaller on groomed snow.
    const rough = lerp(1, 0.28, groom * (1 - smoothstep(W - 3, W + 2, ad)));
    h += rough * (0.34 * N.n2(x / 13.7, z / 15.1) + 0.8 * N.n2(x / 37, z / 41 + 5));

    if (t > 0) {
      const side = d < 0 ? L(T.sideL) : L(T.sideR);
      h += side * (t * t) / (t + 20);
      h += 1.9 * N.n2(x / 31 + 40, z / 34) * smoothstep(0, 28, t);
      const big = smoothstep(18, 150, t);
      if (big > 0) h += big * 24 * N.fbm(x / 145, z / 150, 3);
      const rock = L(T.rock);
      if (rock > 0.02) {
        const r = smoothstep(6, 58, t) * rock * (side > 0 ? 1 : 0.35);
        if (r > 0) h += r * 30 * (N.ridge(x / 74, z / 88, 3) - 0.32);
      }
      // Past the valley shoulder the ground falls away, so the edge of the loaded terrain is
      // always hidden behind a crest.
      if (t > 135) h -= (t - 135) * (t - 135) * 0.0105;
      // Low berm left by the groomer at the piste edge.
      h += groom * 0.24 * Math.exp(-((t - 2.2) * (t - 2.2)) / 3.4);
    }
    return h;
  }

  normal(x, z, out, e = 0.4) {
    const hx = this.height(x - e, z) - this.height(x + e, z);
    const hz = this.height(x, z - e) - this.height(x, z + e);
    const l = 1 / Math.hypot(hx, 2 * e, hz);
    out.x = hx * l; out.y = 2 * e * l; out.z = hz * l;
    return out;
  }

  // --- racing line and features ----------------------------------------------

  // Lateral offset of the natural line. Gates, jumps and crystals all sit on it.
  line(s) {
    const W = this.width(s);
    return this.noise.n1(s / 128, 5) * 0.62 * W * smoothstep(40, 130, s);
  }

  lineX(s) { return this.center(s) + this.line(s); }

  // Everything placed in s ∈ [i·100, i·100+100).
  features(i) {
    let c = this.featureCells.get(i);
    if (c) return c;
    c = { kickers: [], gates: [], crystals: [], props: [] };
    this.featureCells.set(i, c);
    if (i < 0) return c;
    const a = i * FEATURE_CELL, b = a + FEATURE_CELL;
    const rnd = mulberry32(this.seed * 131 + i * 977);

    const addKicker = (s, k) => {
      const big = this.endless ? hash2(k, 5, this.seed) : hash2(k, 9, this.seed);
      const h = lerp(1.25, 2.35, big);
      c.kickers.push({ id: `k${k}`, s, d: this.line(s), len: 8.5 + h * 1.6, width: 7.5, h });
    };
    if (this.endless) {
      const every = this.def.kickerEvery;
      for (let k = Math.max(1, Math.ceil(a / every) - 1); k * every < b + every; k++) {
        const s = k * every + (hash2(k, 3, this.seed) - 0.5) * 70;
        if (s >= a && s < b && s > 150 && this.kickerOk(s)) addKicker(s, k);
      }
    } else {
      this.def.kickers.forEach((s, k) => { if (s >= a && s < b) addKicker(s, k); });
      const g = this.def.gateSpacing;
      for (let k = 1; k * g < this.length - 60; k++) {
        const s = this.gateS(k);
        if (s >= a && s < b) c.gates.push({ index: k - 1, s, d: this.line(s), half: 5.2 });
      }
    }

    // Crystals: strings along the line, and arcs that trace the flight off each jump.
    for (const k of c.kickers) {
      for (let j = 0; j < 7; j++) {
        const u = 7 + j * 5.5;
        const s = k.s + k.len + u;
        // Flight is nearly straight, so the arc drifts only a quarter of the way to the line.
        const x = lerp(this.lineX(k.s), this.lineX(s), 0.25);
        c.crystals.push({ s, d: x - this.center(s), lift: 1.4 + 3.6 * Math.sin((Math.PI * (j + 1)) / 8.4) });
      }
    }
    const s = a + rnd() * 60;
    const n = 5 + Math.floor(rnd() * 4);
    const clash = [...c.kickers, ...this.features(i - 1).kickers].some((k) => s + n * 5 > k.s - 14 && s < k.s + 62);
    if (s > 60 && !clash && s + n * 5 < this.length - 20) {
      for (let j = 0; j < n; j++) c.crystals.push({ s: s + j * 5, d: this.line(s + j * 5), lift: 0.95 });
    }
    return c;
  }

  kickerOk(s) {
    const type = this.sectionAt(s);
    return type !== 'moguls' && type !== 'chute' && type !== 'glade';
  }

  gateS(k) {
    const g = this.def.gateSpacing;
    // Nudge gates off jumps: a gate on the ramp or in the landing zone cannot be aimed at.
    let s = k * g + (hash2(k, 12, this.seed) - 0.5) * 14;
    for (const j of this.def.kickers) if (s > j - 12 && s < j + 78) s = s - j < 24 ? j - 14 : j + 80;
    return s;
  }

  // Height of any jump ramp at (x, z) above the snow, or 0.
  kickerLift(x, z) {
    const s = -z;
    const i = Math.floor(s / FEATURE_CELL);
    for (let c = i - 1; c <= i; c++) {
      if (c < 0) continue;
      for (const k of this.features(c).kickers) {
        const u = s - k.s;
        if (u < 0 || u > k.len) continue;
        const v = Math.abs(x - (this.center(k.s) + k.d));
        const hw = k.width / 2;
        if (v > hw + 0.9) continue;
        const e = 1 - smoothstep(hw - 0.1, hw + 0.9, v);
        return Math.pow(u / k.len, 1.9) * k.h * e;
      }
    }
    return 0;
  }

  ground(x, z) { return this.height(x, z) + this.kickerLift(x, z); }

  groundNormal(x, z, out, e = 0.35) {
    // Sample behind the skier only: a central difference across the lip would see the drop.
    const y0 = this.ground(x, z);
    const hx = this.ground(x - e, z) - this.ground(x + e, z);
    const hz = (y0 - this.ground(x, z + e)) * 2;
    const l = 1 / Math.hypot(hx, 2 * e, hz);
    out.x = hx * l; out.y = 2 * e * l; out.z = hz * l;
    return out;
  }
}
