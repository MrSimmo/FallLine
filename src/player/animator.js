// Turns the physics state into pose parameters for the rig. Poses are flat sets of numbers that
// are blended by weight, then smoothed by springs so every change has weight and follow-through.
import { clamp, lerp, saturate, smoothstep } from '../core/noise.js';

const BASE = {
  stance: 0.30, lean: 0, edge: 1.08, wedge: 0, footX: 0, footY: 0, footZ: 0, skiYaw: 0, scissor: 0,
  spL: 0, spR: 0, srL: 0, srR: 0, slL: 0, slR: 0,
  hipHeight: 0.80, hipX: 0, hipZ: 0.13, hipPitch: 0.42, hipYaw: 0, hipRoll: 0,
  chestPitch: 0.66, chestYaw: 0, chestLean: 0.34, chestRoll: 0,
  headPitch: 0.10, headYaw: 0, headRoll: 0, kneeOut: 0.02,
  hLx: 0.36, hLy: -0.24, hLz: -0.34, hRx: 0.36, hRy: -0.24, hRz: -0.34, handFollow: 0.35, elbowUp: 0,
  pLx: 0.14, pLy: -0.48, pLz: 0.86, pRx: 0.14, pRy: -0.48, pRz: 0.86,
};
const KEYS = Object.keys(BASE);

const P = {
  stand: { hipHeight: 0.875, hipZ: 0.05, hipPitch: 0.14, chestPitch: 0.16, headPitch: 0.02, hLx: 0.30, hLy: -0.33, hLz: -0.20, hRx: 0.30, hRy: -0.33, hRz: -0.20, pLx: 0.10, pLy: -0.97, pLz: 0.16, pRx: 0.10, pRy: -0.97, pRz: 0.16 },
  tuck: { stance: 0.25, hipHeight: 0.56, hipZ: 0.24, hipPitch: 0.98, chestPitch: 1.30, headPitch: 0.06, hLx: 0.095, hLy: -0.10, hLz: -0.44, hRx: 0.095, hRy: -0.10, hRz: -0.44, handFollow: 0.25, pLx: 0.13, pLy: -0.03, pLz: 1, pRx: 0.13, pRy: -0.03, pRz: 1, elbowUp: -0.35 },
  brake: { stance: 0.42, hipHeight: 0.66, hipZ: 0.17, hipPitch: 0.55, chestPitch: 0.62, chestLean: 0.1, hLx: 0.46, hLy: -0.06, hLz: -0.36, hRx: 0.46, hRy: -0.06, hRz: -0.36, pLx: 0.35, pLy: -0.6, pLz: 0.7, pRx: 0.35, pRy: -0.6, pRz: 0.7 },
  crouch: { hipHeight: 0.50, hipZ: 0.20, hipPitch: 0.80, chestPitch: 0.92, headPitch: 0.10, hLx: 0.34, hLy: -0.30, hLz: 0.02, hRx: 0.34, hRy: -0.30, hRz: 0.02, pLx: 0.2, pLy: -0.2, pLz: 0.97, pRx: 0.2, pRy: -0.2, pRz: 0.97 },
  air: { stance: 0.27, hipHeight: 0.70, hipZ: 0.12, hipPitch: 0.55, chestPitch: 0.62, footY: 0.07, hLx: 0.50, hLy: -0.02, hLz: -0.22, hRx: 0.50, hRy: -0.02, hRz: -0.22, pLx: 0.42, pLy: -0.55, pLz: 0.72, pRx: 0.42, pRy: -0.55, pRz: 0.72, elbowUp: 0.15 },
  spin: { hipHeight: 0.66, chestPitch: 0.42, hipPitch: 0.40, footY: 0.10, hLx: 0.20, hLy: -0.10, hLz: -0.24, hRx: 0.20, hRy: -0.10, hRz: -0.24, pLx: 0.25, pLy: -0.5, pLz: 0.8, pRx: 0.25, pRy: -0.5, pRz: 0.8 },
  flip: { hipHeight: 0.50, hipZ: 0.16, hipPitch: 0.98, chestPitch: 0.95, footY: 0.20, headPitch: -0.1, hLx: 0.26, hLy: -0.34, hLz: -0.24, hRx: 0.26, hRy: -0.34, hRz: -0.24 },
  cheer: { hipHeight: 0.88, hipZ: 0.04, hipPitch: 0.06, chestPitch: -0.06, headPitch: -0.22, hLx: 0.30, hLy: 0.46, hLz: -0.10, hRx: 0.30, hRy: 0.46, hRz: -0.10, elbowUp: 0.7, pLx: 0.28, pLy: 0.95, pLz: 0.05, pRx: 0.28, pRy: 0.95, pRz: 0.05, handFollow: 0.7 },
  push: { hipHeight: 0.70, hipPitch: 0.75, chestPitch: 1.02, hLx: 0.30, hLy: -0.42, hLz: 0.14, hRx: 0.30, hRy: -0.42, hRz: 0.14, pLx: 0.12, pLy: -0.55, pLz: 0.83, pRx: 0.12, pRy: -0.55, pRz: 0.83 },
};
// Grabs: one hand reaches the ski, knees come up, the free arm balances.
const GRABS = {
  safety: { hipHeight: 0.47, hipZ: 0.18, hipPitch: 0.78, hipRoll: 0.12, chestPitch: 0.95, chestRoll: 0.30, footY: 0.20, hRx: 0.20, hRy: -0.72, hRz: 0.10, hLx: 0.52, hLy: 0.22, hLz: -0.02, handFollow: 0.3, elbowUp: 0.3, pLx: 0.6, pLy: 0.2, pLz: 0.8, pRx: 0.6, pRy: -0.2, pRz: 0.8, srL: 0.1, srR: -0.12 },
  mute: { hipHeight: 0.46, hipZ: 0.20, hipPitch: 0.90, chestPitch: 1.08, chestYaw: 0.42, footY: 0.21, hRx: -0.10, hRy: -0.58, hRz: -0.20, hLx: 0.54, hLy: 0.20, hLz: 0.10, handFollow: 0.3, elbowUp: 0.3, pLx: 0.6, pLy: 0.2, pLz: 0.8, pRx: 0.7, pRy: -0.1, pRz: 0.7, scissor: -0.3, srL: 0.22, srR: -0.22, spL: 0.12, spR: 0.02 },
  tail: { hipHeight: 0.52, hipZ: 0.02, hipPitch: 0.30, chestPitch: 0.35, chestYaw: -0.38, chestRoll: 0.25, footY: 0.20, footZ: 0.14, hRx: 0.18, hRy: -0.56, hRz: 0.56, hLx: 0.48, hLy: 0.26, hLz: -0.30, handFollow: 0.4, elbowUp: 0.3, pLx: 0.6, pLy: 0.3, pLz: 0.7, pRx: 0.7, pRy: 0.0, pRz: 0.7, spL: 0.42, spR: 0.52 },
};
export const GRAB_NAMES = { safety: 'Safety', mute: 'Mute', tail: 'Tail' };

// Follow rate per second. Hands trail the body; skis respond at once.
const RATE = (k) => (k === 'lean' || k === 'skiYaw' || k === 'edge' ? 16 : k[0] === 'h' && (k[1] === 'L' || k[1] === 'R') ? 9 : k[0] === 'p' ? 8 : k === 'hipHeight' ? 13 : 10);
const RATES = Object.fromEntries(KEYS.map((k) => [k, RATE(k)]));

export class Animator {
  constructor() {
    this.cur = { ...BASE };
    this.vel = Object.fromEntries(KEYS.map((k) => [k, 0]));
    this.tgt = { ...BASE };
    this.t = 0;
    this.squash = 0; this.squashV = 0;
    this.out = { skiPitch: [0, 0], skiRoll: [0, 0], skiLift: [0, 0], hands: [{}, {}], poleDir: [{}, {}] };
    this.snap();
  }

  snap() { for (const k of KEYS) { this.cur[k] = this.tgt[k]; this.vel[k] = 0; } }

  mix(pose, w) {
    if (w <= 0.001) return;
    const t = this.tgt;
    for (const k in pose) t[k] = lerp(t[k], pose[k], Math.min(1, w));
  }

  impact(v) { this.squashV -= v; }

  // s: { lean, steer, tuck, brake, skid, air, charge, spin, flip, grab, grabW, speed, bump, stand, cheer, push, headYaw, switchW }
  update(dt, s) {
    this.t += dt;
    const t = this.tgt;
    for (const k of KEYS) t[k] = BASE[k];
    const T = this.t, spd = saturate(s.speed / 30);

    this.mix(P.stand, s.stand);
    this.mix(P.push, s.push);
    this.mix(P.tuck, s.tuck * (1 - s.brake) * (1 - s.air));
    this.mix(P.brake, s.brake * (1 - s.air));
    this.mix(P.crouch, s.charge * (1 - s.air));
    if (s.air > 0) {
      this.mix(P.air, s.air);
      this.mix(P.spin, s.air * saturate(Math.abs(s.spin) * 0.22));
      this.mix(P.flip, s.air * saturate(Math.abs(s.flip) * 0.3));
      if (s.grab) this.mix(GRABS[s.grab], s.grabW);
      // Arms paddle a little on long flights.
      const w = s.air * (1 - s.grabW) * 0.05;
      t.hLy += Math.sin(T * 5.1) * w; t.hRy += Math.sin(T * 5.1 + 2.4) * w;
      t.spL += 0.05 * s.air * Math.sin(T * 3.3); t.spR -= 0.05 * s.air * Math.sin(T * 3.3 + 0.6);
    }
    this.mix(P.cheer, s.cheer);

    // Carving: body inclines, outside leg extends, inside hand leads.
    const g = 1 - s.air;
    t.lean = s.lean * g;
    const L = t.lean, al = Math.abs(L);
    t.stance += al * 0.10 * (1 - s.tuck * 0.6);
    t.hipHeight -= al * 0.12 * (1 - s.tuck);
    t.hipYaw += -L * 0.22; t.chestYaw += -L * 0.40 + s.steer * -0.06;
    t.headYaw += s.headYaw; t.headRoll += L * 0.10;
    const inR = saturate(L), inL = saturate(-L);
    t.hRy += inR * 0.16 - inL * 0.10; t.hLy += inL * 0.16 - inR * 0.10;
    t.hRz -= inR * 0.10; t.hLz -= inL * 0.10;
    t.hRx += inR * 0.10; t.hLx += inL * 0.10;
    t.skiYaw += s.skid;
    t.hipYaw += s.skid * 0.45;

    // Chatter through the legs and wind on the arms at speed.
    const ch = g * spd * (0.006 + s.bump * 0.03);
    t.hipHeight += Math.sin(T * 31) * ch * 0.6 + Math.sin(T * 19.3) * ch;
    t.hLy += Math.sin(T * 7.7) * 0.012 * spd; t.hRy += Math.sin(T * 7.1 + 1) * 0.012 * spd;
    // Breathing at rest.
    t.chestPitch += Math.sin(T * 1.9) * 0.015 * s.stand;
    t.hipHeight += Math.sin(T * 1.9) * 0.004 * s.stand;

    // Landing compression: a lightly damped spring on hip height.
    const k = 210, c = 17;
    this.squashV += (-k * this.squash - c * this.squashV) * dt;
    this.squash = clamp(this.squash + this.squashV * dt, -0.34, 0.10);

    for (const key of KEYS) {
      const r = RATES[key];
      // Critically damped except the hands, which overshoot slightly.
      const damp = key[0] === 'h' && (key[1] === 'L' || key[1] === 'R') ? 1.35 : 2;
      const a = r * r * (t[key] - this.cur[key]) - damp * r * this.vel[key];
      this.vel[key] += a * dt;
      this.cur[key] += this.vel[key] * dt;
    }
    return this.params();
  }

  params() {
    const c = this.cur, o = this.out;
    for (const k of KEYS) o[k] = c[k];
    o.hipHeight = Math.max(0.40, c.hipHeight + this.squash);
    o.chestPitch = c.chestPitch - this.squash * 1.1;
    o.hipZ = c.hipZ - this.squash * 0.3;
    o.skiPitch[0] = c.spL; o.skiPitch[1] = c.spR;
    o.skiRoll[0] = c.srL; o.skiRoll[1] = c.srR;
    o.skiLift[0] = c.slL; o.skiLift[1] = c.slR;
    o.hands[0].x = c.hLx; o.hands[0].y = c.hLy; o.hands[0].z = c.hLz;
    o.hands[1].x = c.hRx; o.hands[1].y = c.hRy; o.hands[1].z = c.hRz;
    o.poleDir[0].x = c.pLx; o.poleDir[0].y = c.pLy; o.poleDir[0].z = c.pLz;
    o.poleDir[1].x = c.pRx; o.poleDir[1].y = c.pRy; o.poleDir[1].z = c.pRz;
    return o;
  }
}
export const REST = { lean: 0, steer: 0, tuck: 0, brake: 0, skid: 0, air: 0, charge: 0, spin: 0, flip: 0, grab: null, grabW: 0, speed: 0, bump: 0, stand: 0, cheer: 0, push: 0, headYaw: 0 };
