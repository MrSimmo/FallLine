// The skier in the world: runs the physics, poses the rig, cuts tracks and throws snow.
import * as THREE from 'three/webgpu';
import { SkierPhysics, STEP } from './physics.js';
import { Animator, REST } from './animator.js';
import { Rig, SKI_LENGTH } from './rig.js';
import { Ragdoll } from './ragdoll.js';
import { clamp, lerp, saturate, smoothstep } from '../core/noise.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0), X = V(1, 0, 0);
const COM = 0.86; // flips turn about the body, not the skis

export class Player {
  constructor(scene, world, powder) {
    this.world = world;
    this.powder = powder;
    this.phys = new SkierPhysics();
    this.rig = new Rig(scene);
    this.anim = new Animator();
    this.ragdoll = new Ragdoll();
    this.visual = V(); this.prevPos = V(); this.focus = V();
    this.acc = 0;
    this.qGround = new THREE.Quaternion();
    this.state = { ...REST };
    this.stand = 0; this.cheer = 0; this.push = 0;
    this.sprayL = 0;
    this.events = [];
  }

  reset(course, s, d = 0) {
    this.phys.reset(course, s, d);
    this.ragdoll.active = false;
    const p = this.phys.pos;
    this.visual.set(p.x, p.y, p.z); this.prevPos.copy(this.visual); this.focus.copy(this.visual); this.focus.y += 0.9;
    this.acc = 0; this.airW = 0; this.grabW = 0; this.stand = 0; this.cheer = 0;
    this.lastGrab = null; this.sinkY = 0;
    this.world.trail.lift(0); this.world.trail.lift(1);
    this.rig.uniforms.snow.value = 0;
    this.qGround.copy(this.groundQuat());
    this.poseNow(0.016, { x: 0, y: 0 });
    this.anim.snap();
    this.poseNow(0, { x: 0, y: 0 });
  }

  groundQuat() {
    const n = this.phys.n;
    return new THREE.Quaternion().setFromUnitVectors(UP, V(n.x, n.y, n.z));
  }

  update(dt, input) {
    const ph = this.phys;
    this.events = [];
    // The game can end a run by burying the skier, outside a physics step.
    if (ph.crashed && !this.ragdoll.active) this.fall(dt, input);
    if (ph.crashed) {
      if (ph.events.length) { this.events.push(...ph.events); ph.events.length = 0; }
      this.ragdoll.step(dt, ph.course);
      this.ragdoll.apply(this.rig);
      this.ragdoll.center(this.focus);
      this.visual.copy(this.focus); this.visual.y -= 0.6;
      const v = this.ragdoll.speed();
      if (v > 3 && this.ragdoll.time < 2.2) {
        const q = this.ragdoll.p.hips.pos;
        if (q.y - ph.course.height(q.x, q.z) < 0.5) this.powder.emit({ n: 260 * dt * v * 0.35, x: q.x, y: q.y - 0.1, z: q.z, jitter: 0.5, vx: ph.crashVel.x * 0.16, vy: 2.0, vz: ph.crashVel.z * 0.16, spread: 1.9, size: 0.15, life: 1.1, drag: 1.7, gravity: 2.2 });
      }
      this.rig.uniforms.snow.value = Math.min(1, this.rig.uniforms.snow.value + dt * 1.3);
      return;
    }
    this.acc += Math.min(dt, 0.05);
    while (this.acc >= STEP) {
      this.prevPos.set(ph.pos.x, ph.pos.y, ph.pos.z);
      ph.step(input, this.world);
      this.acc -= STEP;
      if (ph.events.length) { this.events.push(...ph.events); ph.events.length = 0; }
      if (ph.crashed) break;
    }
    const a = this.acc / STEP;
    this.visual.lerpVectors(this.prevPos, _a.set(ph.pos.x, ph.pos.y, ph.pos.z), a);
    if (ph.crashed) { this.fall(dt, input); return; }
    for (const e of this.events) {
      if (e.type === 'land' && e.air > 0.25) { this.anim.impact(clamp(e.impact * 0.42, 0.8, 5.2)); this.burst(saturate(e.impact / 13)); }
      else if (e.type === 'pop') this.anim.impact(-1.6);
      else if (e.type === 'bump') this.anim.impact(1.4);
    }
    this.poseNow(dt, input);
    this.focus.copy(this.visual); this.focus.y += 0.9;
    this.snowEffects(dt);
  }

  fall(dt, input) {
    this.poseNow(dt, input);
    this.rig.root.updateMatrixWorld(true);
    this.ragdoll.start(this.rig, this.phys.crashVel);
    this.burst(1.8);
  }

  poseNow(dt, input) {
    const ph = this.phys, s = this.state;
    // Hops too short to matter keep the skiing pose.
    const airT = !ph.grounded && (ph.airTime > 0.12 || ph.popped) ? 1 : 0;
    this.airW = lerp(this.airW || 0, airT, 1 - Math.exp(-dt * (airT ? 9 : 14)));
    if (ph.grab) this.lastGrab = ph.grab;
    this.grabW = lerp(this.grabW || 0, ph.grab ? 1 : 0, 1 - Math.exp(-dt * 13));
    s.lean = ph.lean; s.steer = ph.steer; s.tuck = ph.tuck; s.brake = ph.brake; s.skid = -ph.skid;
    s.air = this.airW; s.charge = ph.charge; s.spin = ph.spinV; s.flip = ph.flipV; s.grab = this.lastGrab; s.grabW = this.grabW;
    s.speed = ph.speed; s.bump = ph.bump; s.stand = this.stand; s.cheer = this.cheer; s.push = this.push;
    s.headYaw = clamp(-ph.steer * 0.35, -0.4, 0.4) + (ph.grounded ? 0 : clamp(-ph.spinV * 0.10, -0.6, 0.6));
    const p = this.anim.update(dt, s);

    const q = this.groundQuat();
    this.qGround.slerp(q, 1 - Math.exp(-dt * (ph.grounded ? 22 : 5)));
    const root = this.rig.root;
    root.quaternion.copy(this.qGround);
    root.quaternion.multiply(_q.setFromAxisAngle(UP, -ph.yaw));
    const spin = ph.grounded ? ph.switchYaw : ph.spin;
    if (!ph.grounded && ph.flip !== 0) root.quaternion.multiply(_q.setFromAxisAngle(X, -ph.flip));
    root.quaternion.multiply(_q.setFromAxisAngle(UP, -spin));
    this.sinkY = lerp(this.sinkY || 0, ph.grounded ? ph.deep * 0.055 : 0, 1 - Math.exp(-dt * 12));
    root.position.copy(this.visual);
    root.position.y -= this.sinkY;
    if (!ph.grounded) {
      // Re-centre the rotation on the body.
      const n = _a.set(0, COM, 0).applyQuaternion(this.qGround);
      const r = _b.set(0, COM, 0).applyQuaternion(root.quaternion);
      root.position.add(n).sub(r);
    }
    this.rig.pose(p);
    const u = this.rig.uniforms.snow;
    if (u.value > 0) u.value = Math.max(0, u.value - dt * 0.10);
    root.updateMatrixWorld(true);
  }

  snowEffects(dt) {
    const ph = this.phys, trail = this.world.trail;
    if (!ph.grounded || this.airW > 0.6) { trail.lift(0); trail.lift(1); return; }
    const speed = ph.speed;
    const slip = Math.abs(Math.sin(ph.skid)) * ph.brake;
    const half = lerp(0.075, SKI_LENGTH * 0.46, slip) + Math.abs(ph.lean) * 0.03;
    const depth = lerp(0.34, 1.15, ph.deep) * (1 + Math.abs(ph.lean) * 0.55);
    for (let i = 0; i < 2; i++) {
      const w = this.rig.skis[i].getWorldPosition(_a);
      const outer = (i ? 1 : -1) * ph.lean < 0 ? 1 : 0.7;
      trail.add(i, w.x, w.z, half, depth * outer);
    }
    this.powder.setPlane(this.visual, ph.n);

    // Spray: thrown to the outside of the turn, from the length of the edge.
    const carve = Math.max(0, Math.abs(ph.lean) - 0.22) * saturate((speed - 6) / 16);
    const amount = carve * 1.5 + slip * saturate(speed / 9) * 2.6 + ph.deep * saturate((speed - 5) / 20) * 0.26;
    if (amount > 0.02) {
      const side = slip > 0.2 ? Math.sign(ph.skid || 1) : Math.sign(ph.lean || 1);
      const sy = Math.sin(ph.yaw), cy = Math.cos(ph.yaw);
      const rx = cy, rz = sy; // right of travel
      const fwd = lerp(0.42, 0.70, slip);
      const v = ph.vel;
      const pos = this.visual;
      const rate = this.powder.count * 0.30 * amount * (0.35 + speed / 45);
      const out = -side * (1.4 + speed * 0.13 * (carve + slip));
      const y = pos.y + 0.05;
      const ex = sy, ez = -cy;
      this.powder.emit({ n: rate * dt * 0.70, x: pos.x - rx * side * 0.16 * -1 + ex * -0.35, y, z: pos.z - rz * side * 0.16 * -1 + ez * -0.35, jitter: 0.10, vx: v.x * fwd + rx * out, vy: v.y * fwd + 1.1 + speed * 0.075 * (amount * 0.5 + 0.4), vz: v.z * fwd + rz * out, spread: 0.9 + speed * 0.02, size: 0.085 + ph.deep * 0.035, life: 0.85 + ph.deep * 0.25, drag: 1.9, gravity: 3.6, ax: ex, az: ez, span: 0.8 });
      this.powder.emit({ n: rate * dt * 0.20, x: pos.x, y, z: pos.z, jitter: 0.10, vx: v.x * fwd + rx * out * 1.2, vy: v.y * fwd + 1.7 + speed * 0.06, vz: v.z * fwd + rz * out * 1.2, spread: 1.6, size: 0.011, life: 0.8, drag: 0.35, gravity: 9.8, kind: 1, ax: ex, az: ez, span: 0.8 });
    }
    if (speed > 9) {
      // A low haze behind the tails ties the skier to the ground.
      this.powder.emit({ n: this.powder.count * 0.0035 * saturate(speed / 30) * dt * 3, x: this.visual.x, y: this.visual.y + 0.04, z: this.visual.z + 0.5, jitter: 0.22, vx: ph.vel.x * 0.25, vy: ph.vel.y * 0.25 + 0.4, vz: ph.vel.z * 0.25, spread: 0.6, size: 0.07, life: 0.55, drag: 1.2, gravity: 1.0 });
    }
  }

  burst(k) {
    const p = this.visual, v = this.phys.vel, c = this.powder.count;
    this.powder.setPlane(p, this.phys.n);
    this.powder.emit({ n: c * 0.020 * k, x: p.x, y: p.y + 0.06, z: p.z, jitter: 0.45, vx: v.x * 0.62, vy: v.y * 0.5 + 1.6 + k * 1.4, vz: v.z * 0.62, spread: 2.8, size: 0.11 + k * 0.05, life: 0.95, drag: 2.0, gravity: 3.2 });
    this.powder.emit({ n: c * 0.012 * k, x: p.x, y: p.y + 0.05, z: p.z, jitter: 0.4, vx: v.x * 0.6, vy: v.y * 0.4 + 3.2, vz: v.z * 0.6, spread: 3.4, size: 0.013, life: 0.9, drag: 0.3, gravity: 9.8, kind: 1 });
  }
}
const _a = V(), _b = V(), _q = new THREE.Quaternion();
