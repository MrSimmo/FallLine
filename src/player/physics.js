// Arcade ski physics at a fixed step. Position is the point on the snow between the feet.
import { clamp, lerp, saturate, smoothstep } from '../core/noise.js';
import { OUT_OF_BOUNDS } from '../world/course.js';
import { TILE, STRIDE, TRUNK_RADIUS, isRock } from '../world/scatter.js';

export const STEP = 1 / 120;
const G = 10.6;          // slightly heavier than real: jumps read faster on a small screen
const PI = Math.PI, TAU = PI * 2;
export const wrapPi = (a) => { a = (a + PI) % TAU; return (a < 0 ? a + TAU : a) - PI; };

export class SkierPhysics {
  constructor() {
    this.pos = { x: 0, y: 0, z: 0 };
    this.vel = { x: 0, y: 0, z: 0 };
    this.n = { x: 0, y: 1, z: 0 };
    this._n = { x: 0, y: 1, z: 0 };
    this.events = [];
    this.reset(null, 0, 0);
  }

  reset(course, s, d = 0) {
    this.course = course;
    this.yaw = 0; this.steer = 0; this.speed = 0;
    this.grounded = true; this.airTime = 0; this.airStart = 0;
    this.spin = 0; this.spinV = 0; this.flip = 0; this.flipV = 0;
    this.charge = 0; this.wasJump = false; this.coyote = 0;
    this.tuck = 0; this.brake = 0; this.skid = 0; this.lean = 0; this.boost = 0; this.switchYaw = 0; this.switchT = 0;
    this.grab = null; this.grabT = 0; this.bump = 0; this.deep = 0; this.stun = 0;
    this.crashed = false; this.frozen = false; this.onKicker = false; this.launchKicker = false;
    this.lastTree = null; this.loose = false; this.grace = 0;
    this.vel.x = this.vel.y = this.vel.z = 0;
    this.events.length = 0;
    if (course) {
      this.pos.x = course.center(s) + d; this.pos.z = -s;
      this.pos.y = course.ground(this.pos.x, this.pos.z);
      course.groundNormal(this.pos.x, this.pos.z, this.n);
    }
  }

  // Back on the skis after a fall, already moving.
  respawn(s, speed = 9) {
    const c = this.course;
    this.reset(c, s, c.line(s));
    const n = this.n;
    const fz = -1, fy = -(fz * n.z) / n.y, l = Math.hypot(fz, fy);
    this.vel.z = (fz / l) * speed; this.vel.y = (fy / l) * speed; this.speed = speed;
    this.yaw = Math.atan(c.lineX(s + 8) - c.lineX(s)) * 0.12;
    this.grace = 1.4;
  }

  emit(type, data = {}) { this.events.push({ type, ...data }); }
  get s() { return -this.pos.z; }

  // input: { x, y, jump, boost } ; world: { tileAt(ix, iz) → scatter array | null }
  step(input, world) {
    const dt = STEP, c = this.course, p = this.pos, v = this.vel;
    if (this.frozen || this.crashed || !c) return;
    this.steer += (input.x - this.steer) * (1 - Math.exp(-dt * (Math.abs(input.x) > Math.abs(this.steer) ? 9 : 12)));
    if (Math.abs(this.steer) < 1e-4) this.steer = 0;
    if (this.stun > 0) this.stun -= dt;
    if (this.boost > 0) this.boost = Math.max(0, this.boost - dt);
    if (this.grounded) this.groundStep(input, dt); else this.airStep(input, dt);
    this.wasJump = input.jump; this.lastX = input.x; this.lastY = input.y;

    p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
    const g = c.ground(p.x, p.z);
    const lift = c.kickerLift(p.x, p.z);
    if (this.grounded) {
      // A small gap is still contact: the legs reach for the snow. Beyond it the skis are flying.
      this.loose = p.y > g;
      if (p.y > g + 0.035) {
        this.leaveGround(false);
      } else if (!this.loose) {
        // Stay on the snow: drop the part of the velocity that points into it.
        const drop = g - p.y;
        p.y = g;
        c.groundNormal(p.x, p.z, this._n);
        const k = lift > 0 || this.onKicker ? 1 : 1 - Math.exp(-dt * 26);
        const n = this.n, m = this._n;
        n.x += (m.x - n.x) * k; n.y += (m.y - n.y) * k; n.z += (m.z - n.z) * k;
        const l = 1 / Math.hypot(n.x, n.y, n.z); n.x *= l; n.y *= l; n.z *= l;
        const vn = v.x * m.x + v.y * m.y + v.z * m.z;
        if (vn < 0) { v.x -= m.x * vn; v.y -= m.y * vn; v.z -= m.z * vn; }
        this.bump = lerp(this.bump, saturate(Math.abs(vn) * 1.6 + Math.abs(drop) * 4), 0.08);
      }
      this.onKicker = lift > 0.05;
    } else if (p.y <= g) {
      this.land(g);
    }
    this.speed = Math.hypot(v.x, v.y, v.z);
    this.collide(world);
    this.bounds();
  }

  groundStep(input, dt) {
    const c = this.course, v = this.vel, n = this.n, s = this.s;
    const speed = this.speed;
    const d = this.pos.x - c.center(s), W = c.width(s);
    const off = smoothstep(W - 1, W + 5, Math.abs(d));
    const groom = c.sample('groom', s) * (1 - off);
    this.deep += ((1 - groom) - this.deep) * (1 - Math.exp(-dt * 6));

    const wantBrake = saturate(-input.y * 1.25 - 0.15);
    const wantTuck = saturate(input.y * 1.25 - 0.15) * (1 - Math.abs(this.steer) * 0.55);
    this.brake += (wantBrake - this.brake) * (1 - Math.exp(-dt * 9));
    this.tuck += (wantTuck - this.tuck) * (1 - Math.exp(-dt * 7));

    // Heading. Turning is quicker when slow; without input the skis drift back to the fall line.
    const rate = lerp(2.5, 1.32, saturate(speed / 33)) * (1 - this.tuck * 0.36) * (1 + this.brake * 0.35);
    this.yaw += this.steer * rate * dt;
    this.yaw -= this.yaw * (0.55 + this.tuck * 0.35) * (1 - Math.abs(this.steer)) * dt;
    this.yaw = clamp(this.yaw, -1.42, 1.42);

    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    // Forward and right in the slope plane.
    let fx = sy, fz = -cy, fy = -(fx * n.x + fz * n.z) / n.y;
    const fl = 1 / Math.hypot(fx, fy, fz); fx *= fl; fy *= fl; fz *= fl;
    const rx = fy * n.z - fz * n.y, ry = fz * n.x - fx * n.z, rz = fx * n.y - fy * n.x;

    // Gravity along the slope. The part into the slope is added back below with the leg pull.
    const gn = G * n.y * dt;
    v.x += gn * n.x; v.y += gn * n.y - G * dt; v.z += gn * n.z;

    let vf = v.x * fx + v.y * fy + v.z * fz;
    let vr = v.x * rx + v.y * ry + v.z * rz;
    const lift = this.loose ? v.x * n.x + v.y * n.y + v.z * n.z : 0;
    const grip = lerp(7.6, 4.2, this.deep) * (1 - this.brake * 0.55);
    const vr2 = vr * Math.exp(-dt * grip);
    // A carved turn redirects most of the sideways motion instead of scrubbing it off.
    const lost = vr * vr - vr2 * vr2;
    vf = Math.sign(vf || 1) * Math.sqrt(vf * vf + lost * lerp(0.93, 0.80, this.deep) * (1 - this.brake));
    vr = vr2;

    const boosting = this.boost > 0 ? 1 : 0;
    const mu = lerp(0.030, 0.062, this.deep);
    const cd = lerp(0.0060, 0.0034, this.tuck) * (1 - boosting * 0.45);
    let acc = -(mu * G + cd * vf * vf + Math.abs(this.steer) * speed * 0.012) * Math.sign(vf);
    if (boosting) acc += 7.5 * saturate((43 - speed) / 12);
    acc -= this.brake * (6.8 + 0.28 * speed) * saturate(speed / 2.5) * Math.sign(vf);
    // Skating push: never leaves the player stuck on a flat.
    if (speed < 6.5 && this.brake < 0.1) acc += 3.2 * (1 - speed / 6.5);
    vf += acc * dt;
    if (vf < 0) vf = 0;

    v.x = fx * vf + rx * vr; v.y = fy * vf + ry * vr; v.z = fz * vf + rz * vr;
    // Knees soak up this much crest before the skis leave the snow. None while loading a jump or on a ramp.
    const soak = this.onKicker ? 0 : input.jump ? 0.5 : 5.2;
    const down = lift - (G * n.y + soak) * dt;
    v.x += n.x * down; v.y += n.y * down; v.z += n.z * down;

    this.skid += (this.brake * (this.steer < -0.05 ? -1 : 1) * 1.15 - this.skid) * (1 - Math.exp(-dt * 8));
    const leanTo = clamp(this.steer * (0.30 + 0.75 * saturate(speed / 24)), -1.05, 1.05) * (1 - this.brake * 0.7) + this.skid * -0.28 * this.brake;
    this.lean += (leanTo - this.lean) * (1 - Math.exp(-dt * 10));

    // Hold to load, release to pop.
    if (input.jump) this.charge = Math.min(1, this.charge + dt / 0.55);
    else if (this.wasJump && this.charge > 0) this.pop();
    else this.charge = 0;
    if (this.switchYaw !== 0) {
      this.switchT += dt;
      if (this.switchT > 0.7 || Math.abs(this.steer) > 0.5) {
        const k = Math.exp(-dt * 9);
        this.switchYaw *= k;
        if (Math.abs(this.switchYaw) < 0.03) this.switchYaw = 0;
      }
    }
  }

  pop() {
    const n = this.n, v = this.vel;
    let j = 3.1 + 2.7 * this.charge;
    let perfect = false;
    if (this.onKicker) {
      // The last quarter of a ramp is the sweet spot.
      const k = this.kickerHere();
      const u = k ? (this.s - k.s) / k.len : 0;
      perfect = u > 0.70;
      j = perfect ? 3.3 + 1.7 * this.charge : 1.6 + this.charge;
    }
    v.x += n.x * j * 0.5; v.y += n.y * j; v.z += n.z * j * 0.5;
    this.pos.y += 0.02;
    this.emit('pop', { power: this.charge, perfect });
    this.charge = 0;
    this.leaveGround(true);
  }

  kickerHere() {
    const i = Math.floor(this.s / 100);
    for (let c = Math.max(0, i - 1); c <= i; c++) for (const k of this.course.features(c).kickers) if (this.s >= k.s - 1 && this.s <= k.s + k.len + 1.5) return k;
    return null;
  }

  leaveGround(popped) {
    this.grounded = false;
    this.airTime = 0;
    this.launchKicker = this.onKicker;
    this.popped = popped;
    this.airStart = { x: this.pos.x, y: this.pos.y, z: this.pos.z };
    this.spin = this.switchYaw; this.spin0 = this.switchYaw; this.flip = 0; this.spinV = 0; this.flipV = 0;
    this.grab = null; this.grabT = 0; this.grabbed = {};
    this.onKicker = false;
    this.charge = 0;
    this.airJumpHeld = popped ? false : this.wasJump;
    // Tuck, brake and steering held over a bump are skiing, not a trick: they count again once
    // released. Steering into a deliberate jump does carry over into the spin.
    this.heldY = Math.abs(this.lastY || 0) > 0.3 ? Math.sign(this.lastY) : 0;
    this.heldX = !popped && !this.launchKicker && Math.abs(this.lastX || 0) > 0.15 ? Math.sign(this.lastX) : 0;
    this.emit('air', { kicker: this.launchKicker });
  }

  airStep(input, dt) {
    const v = this.vel;
    this.airTime += dt;
    v.y -= G * dt;
    const drag = 1 - 0.0016 * this.speed * dt * 4;
    v.x *= drag; v.z *= drag;
    // Slight steering in the air for lining up a landing.
    const cy = Math.cos(this.yaw);
    v.x += input.x * 2.6 * dt * cy;
    this.yaw = lerp(this.yaw, clamp(Math.atan2(v.x, -v.z), -1.4, 1.4), 1 - Math.exp(-dt * 2.5));

    if (this.heldY && input.y * this.heldY < 0.3) this.heldY = 0;
    if (this.heldX && input.x * this.heldX < 0.15) this.heldX = 0;
    const ix = this.heldX ? 0 : input.x, iy = this.heldY ? 0 : input.y;
    const tricks = this.airTime > 0.10;
    const hL = this.heightAhead();
    // Spin: hold to rotate; let go and the skier finishes the half turn already begun.
    const want = tricks ? ix * 7.4 : 0;
    if (Math.abs(ix) > 0.2 && tricks) this.spinV += (want - this.spinV) * (1 - Math.exp(-dt * 7));
    else this.settle('spin', PI, dt, hL);
    const wantF = tricks && Math.abs(iy) > 0.35 ? iy * 6.3 : 0;
    if (wantF) this.flipV += (wantF - this.flipV) * (1 - Math.exp(-dt * 6));
    else this.settle('flip', TAU, dt, hL);
    this.spin += this.spinV * dt;
    this.flip += this.flipV * dt;

    // Grab: hold jump while airborne.
    if (!input.jump) this.airJumpHeld = false;
    if (input.jump && !this.airJumpHeld && this.airTime > 0.12) {
      if (!this.grab) this.grab = iy > 0.35 ? 'mute' : iy < -0.35 ? 'tail' : 'safety';
      this.grabT += dt;
      if (this.grabT > 0.18) this.grabbed[this.grab] = (this.grabbed[this.grab] || 0) + dt;
    } else { this.grab = null; this.grabT = 0; }

    this.lean *= Math.exp(-dt * 6);
    this.brake *= Math.exp(-dt * 6); this.tuck *= Math.exp(-dt * 5); this.skid *= Math.exp(-dt * 8);
    const m = this.course.normal(this.pos.x, this.pos.z, this._n, 1.5);
    const k = 1 - Math.exp(-dt * 2.2);
    this.n.x += (m.x - this.n.x) * k; this.n.y += (m.y - this.n.y) * k; this.n.z += (m.z - this.n.z) * k;
  }

  // Seconds until touchdown, estimated by a short ballistic trace.
  heightAhead() {
    const p = this.pos, v = this.vel, c = this.course;
    for (let t = 0.12; t < 1.6; t += 0.16) {
      if (p.y + v.y * t - 0.5 * G * t * t <= c.height(p.x + v.x * t, p.z + v.z * t)) return t;
    }
    return 1.6;
  }

  settle(axis, unit, dt, tLand) {
    const a = this[axis], w = this[axis + 'V'];
    if (a === 0 && w === 0) return;
    // Target the multiple the rotation is heading for, or the nearest one when almost still.
    const lead = clamp(w * 0.16, -unit * 0.36, unit * 0.36);
    const target = Math.round((a + lead) / unit) * unit;
    const need = (target - a) / Math.max(0.12, Math.min(0.34, tLand * 0.8));
    const lim = axis === 'spin' ? 8.6 : 7.4;
    this[axis + 'V'] += (clamp(need, -lim, lim) - w) * (1 - Math.exp(-dt * 13));
  }

  land(g) {
    const c = this.course, v = this.vel, p = this.pos;
    p.y = g;
    c.groundNormal(p.x, p.z, this._n);
    const m = this._n;
    const impact = -(v.x * m.x + v.y * m.y + v.z * m.z);
    const flipErr = Math.abs(wrapPi(this.flip));
    const rel = this.spin - Math.round(this.spin / PI) * PI;
    const spinErr = Math.abs(rel);
    const half = Math.round(this.spin / PI);
    const air = this.airTime;
    const dist = Math.hypot(p.x - this.airStart.x, p.z - this.airStart.z);
    v.x += m.x * impact; v.y += m.y * impact; v.z += m.z * impact;
    Object.assign(this.n, m);
    this.grounded = true;
    this.charge = 0;
    const info = {
      air, dist, impact, flips: Math.round(this.flip / TAU), halfSpins: Math.round((this.spin - this.spin0) / PI), grabs: this.grabbed || {}, kicker: this.launchKicker,
    };
    this.grab = null; this.grabT = 0;
    if (flipErr > 1.0 || spinErr > 1.05 || impact > 21) { this.emit('land', { ...info, quality: 'crash' }); this.crash('landing'); return; }
    let quality = 'clean';
    if (flipErr > 0.5 || spinErr > 0.5 || impact > 15) {
      quality = 'sketchy';
      v.x *= 0.78; v.y *= 0.78; v.z *= 0.78;
      this.stun = 0.35;
    } else if (air > 0.7 && flipErr < 0.22 && spinErr < 0.22 && impact < 10) quality = 'perfect';
    this.switchYaw = Math.abs(half) % 2 === 1 ? PI : 0;
    this.switchT = 0;
    this.spin = 0; this.flip = 0; this.spinV = 0; this.flipV = 0;
    this.speed = Math.hypot(v.x, v.y, v.z);
    this.emit('land', { ...info, quality });
  }

  collide(world) {
    if (this.grace > 0) { this.grace -= STEP; return; }
    const p = this.pos;
    const ix = Math.floor(p.x / TILE), iz = Math.floor(p.z / TILE);
    for (let j = -1; j <= 1; j++) {
      if ((p.z - (iz + j) * TILE) > TILE + 4 || (p.z - (iz + j) * TILE) < -4) continue;
      for (let i = -1; i <= 1; i++) {
        if ((p.x - (ix + i) * TILE) > TILE + 4 || (p.x - (ix + i) * TILE) < -4) continue;
        const s = world.scatterAt(ix + i, iz + j);
        if (!s) continue;
        for (let k = 0; k < s.length; k += STRIDE) {
          const dz = p.z - s[k + 2];
          if (dz > 4 || dz < -4) continue;
          const dx = p.x - s[k];
          const kind = s[k + 5], scale = s[k + 3], rock = isRock(kind);
          const r = (rock ? 0.86 : TRUNK_RADIUS[kind]) * scale;
          const top = s[k + 1] + (rock ? 0.75 : 6) * scale;
          if (p.y > top) continue;
          const dist = Math.hypot(dx, dz);
          const hit = r + 0.30;
          if (dist < hit) { if (this.strike(dx / (dist || 1), dz / (dist || 1), rock ? 'rock' : 'tree', kind)) return; }
          else if (this.speed > 13 && dist < r + 2.0 && Math.abs(dz) < 0.35 && this.lastTree !== s[k]) {
            this.lastTree = s[k];
            this.emit('near', { gap: dist - hit, side: Math.sign(dx), rock });
          }
        }
      }
    }
  }

  // Head-on hits crash; glancing ones and saplings only knock the skier aside.
  strike(nx, nz, what, kind) {
    const v = this.vel, into = -(v.x * nx + v.z * nz);
    if (into <= 0) return false;
    if (kind === 3) { v.x *= 0.985; v.z *= 0.985; if (this.lastBrush !== 1) { this.lastBrush = 1; this.emit('brush'); } return false; }
    if (into > 7.5) { this.emit('hit', { what, speed: this.speed }); this.crash(what); return true; }
    v.x += nx * into * 1.25; v.z += nz * into * 1.25;
    if (into > 2.5) this.emit('bump', { force: into });
    return false;
  }

  bounds() {
    const c = this.course, s = this.s, d = this.pos.x - c.center(s), W = c.width(s);
    const out = Math.abs(d) - W;
    // Safety nets stand where the ground falls away. They catch, slow and throw the skier back.
    if (out > 2.3 && out < 7 && this.s > 20 && this.s < c.length - 5 && c.sample(d < 0 ? 'sideL' : 'sideR', s) < -0.30 && this.pos.y < c.height(this.pos.x, this.pos.z) + 1.25) {
      const side = Math.sign(d), v = this.vel, slide = (c.center(s + 2) + side * c.width(s + 2) - c.center(s) - side * W) / 2;
      const rel = v.x - slide * -v.z;
      if (rel * side > 0) {
        if (Math.abs(rel) > 1.5) this.emit('net', { force: Math.abs(rel) });
        v.x -= rel * 1.45; v.z *= 0.90; v.y *= 0.90;
        this.yaw = Math.atan2(v.x, -v.z);
      }
      this.pos.x = c.center(s) + side * (W + 2.3);
    }
    if (out > OUT_OF_BOUNDS * 0.62) this.vel.x -= Math.sign(d) * (out - OUT_OF_BOUNDS * 0.62) * 0.10 * STEP * 10;
    if (out > OUT_OF_BOUNDS) this.emit('out');
  }

  crash(why) {
    if (this.crashed) return;
    this.crashed = true;
    this.crashVel = { ...this.vel };
    this.emit('crash', { why, speed: this.speed });
  }

  boostFor(seconds) { this.boost = Math.max(this.boost, seconds); this.emit('boost'); }
}
