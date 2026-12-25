// Chase camera plus the scripted shots used at the start, finish, crash and title.
import * as THREE from 'three/webgpu';
import { clamp, lerp, saturate, smoothstep } from '../core/noise.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const damp = (a, b, r, dt) => lerp(a, b, 1 - Math.exp(-r * dt));

export class CameraRig {
  constructor(camera) {
    this.cam = camera;
    this.pos = V(); this.look = V(); this.vel = V(); this.prev = V();
    this.yaw = 0; this.fov = 62; this.roll = 0; this.shake = 0; this.dist = 5.4; this.height = 2.1; this.air = 0; this.t = 0;
    this.mode = 'chase';
    this.reduced = false;
  }

  kick(a) { if (!this.reduced) this.shake = Math.min(1.2, this.shake + a); }

  baseFov(speed, boost) {
    const portrait = this.cam.aspect < 1;
    const base = portrait ? 72 : this.cam.aspect > 2 ? 48 : 52;
    return base + (this.reduced ? 5 : 13) * smoothstep(8, 36, speed) + boost * (this.reduced ? 2 : 8);
  }

  snap(player) {
    this.yaw = player.phys.yaw * 0.6;
    this.ideal(player, this.pos, this.look, 0);
    this.pos.copy(this.pos); this.fov = this.baseFov(0, 0); this.roll = 0; this.shake = 0; this.air = 0;
    this.prev.copy(this.pos);
  }

  ideal(player, outPos, outLook) {
    const p = player.visual, sp = player.phys.speed;
    const portrait = this.cam.aspect < 1;
    const dist = (portrait ? 5.4 : 4.15) + smoothstep(6, 36, sp) * 0.7 + this.air * 2.0;
    const h = (portrait ? 2.3 : 1.72) + this.air * 0.85;
    const sx = Math.sin(this.yaw), sz = -Math.cos(this.yaw);
    outPos.set(p.x - sx * dist, p.y + h, p.z - sz * dist);
    const slope = player.phys.n;
    const fall = -(sx * slope.x + sz * slope.z) / Math.max(0.3, slope.y); // rise per metre ahead
    const ahead = 7.5;
    outLook.set(p.x + sx * ahead, p.y + 1.15 + fall * ahead * (0.62 - this.air * 0.2), p.z + sz * ahead);
    // Sit on the slope behind the skier rather than at a fixed world height.
    outPos.y += -fall * dist * 0.72;
  }

  update(dt, player, course) {
    this.t += dt;
    const ph = player.phys, c = this.cam;
    const targetPos = V(), targetLook = V();
    if (this.mode === 'chase') {
      const airborne = !ph.grounded && ph.airTime > 0.18 ? saturate((ph.airTime - 0.18) * 1.6) : 0;
      this.air = damp(this.air, airborne, airborne > this.air ? 3 : 4.5, dt);
      this.yaw = damp(this.yaw, ph.yaw * 0.74, ph.grounded ? 4.6 : 2.2, dt);
      this.ideal(player, targetPos, targetLook);
      // Rigid along the travel direction, looser sideways and up: hides lag at speed, keeps swing.
      this.pos.x = damp(this.pos.x, targetPos.x, 11, dt);
      this.pos.z = damp(this.pos.z, targetPos.z, 30, dt);
      this.pos.y = damp(this.pos.y, targetPos.y, 14, dt);
      this.look.x = damp(this.look.x, targetLook.x, 13, dt); this.look.z = damp(this.look.z, targetLook.z, 30, dt); this.look.y = damp(this.look.y, targetLook.y, 11, dt);
      this.fov = damp(this.fov, this.baseFov(ph.speed, ph.boost > 0 ? 1 : 0), 3.2, dt);
      this.roll = damp(this.roll, this.reduced ? 0 : -ph.lean * 0.085, 5, dt);
    } else if (this.mode === 'crash') {
      const f = player.focus;
      this.orbit = (this.orbit || 0) + dt * 0.35;
      targetPos.set(f.x - Math.sin(this.yaw + this.orbit) * 5.2, f.y + 2.4, f.z + Math.cos(this.yaw + this.orbit) * 5.2);
      this.pos.lerp(targetPos, 1 - Math.exp(-dt * 3.4)); this.look.lerp(V(f.x, f.y + 0.2, f.z), 1 - Math.exp(-dt * 7));
      this.fov = damp(this.fov, this.cam.aspect < 1 ? 70 : 50, 2.5, dt); this.roll = damp(this.roll, 0, 4, dt);
    } else if (this.shot) {
      this.shot(this, dt, player, targetPos, targetLook);
    }

    // Never under the snow.
    const g = course.height(this.pos.x, this.pos.z) + 0.75;
    if (this.pos.y < g) this.pos.y = damp(this.pos.y, g + 0.05, 26, dt) < g - 0.35 ? g - 0.35 : damp(this.pos.y, g + 0.05, 26, dt);

    this.shake = Math.max(0, this.shake - dt * 2.4);
    const speedShake = this.reduced || this.mode !== 'chase' ? 0 : smoothstep(24, 42, ph.speed) * (ph.grounded ? 1 : 0.35) * 0.018 + (ph.boost > 0 ? 0.012 : 0);
    const a = this.shake * this.shake * 0.20 + speedShake, t = this.t * 34;
    c.position.set(this.pos.x + Math.sin(t) * a * 0.6, this.pos.y + Math.sin(t * 1.31 + 1) * a, this.pos.z);
    c.up.set(Math.sin(this.roll), Math.cos(this.roll), 0);
    c.lookAt(this.look.x + Math.sin(t * 0.83 + 2) * a * 0.8, this.look.y + Math.cos(t * 0.71) * a * 0.8, this.look.z);
    if (Math.abs(c.fov - this.fov) > 0.02) { c.fov = this.fov; c.updateProjectionMatrix(); }
    c.updateMatrixWorld();
    this.vel.subVectors(c.position, this.prev).divideScalar(Math.max(dt, 1e-3)); this.prev.copy(c.position);
  }

  cut(mode, shot = null) { this.mode = mode; this.shot = shot; this.shotT = 0; this.orbit = 0; }
}

// Title-screen shots: each frames the auto-skier differently and hands over after a few seconds.
export function attractShot() {
  let k = 0, t = 0;
  const kinds = ['side', 'front', 'low', 'wide', 'chase'];
  return (rig, dt, player, tp, tl) => {
    t += dt;
    const first = rig.shotT === 0; rig.shotT += dt;
    const hold = 7.5;
    let cut = first;
    if (t > hold) { t = 0; k = (k + 1) % kinds.length; cut = true; }
    const p = player.visual, kind = kinds[k];
    const portrait = rig.cam.aspect < 1;
    // On wide screens the skier rides right of centre, leaving the left for the menu.
    const off = portrait ? 0 : 2.4;
    if (kind === 'side') { tp.set(p.x + 6.8 + off * 0.2, p.y + 1.5, p.z - 3.6 + t * 0.5); tl.set(p.x - 0.4, p.y + 0.9, p.z + (portrait ? 0 : 1.5)); }
    else if (kind === 'front') { tp.set(p.x + 1.8 - t * 0.35, p.y + 0.6, p.z - 8.5); tl.set(p.x + off * 0.55, p.y + 1.1, p.z); }
    else if (kind === 'low') { tp.set(p.x - 2.6, p.y + 1.3, p.z + 4.6); tl.set(p.x - off * 0.75, p.y - 0.4, p.z - 7); }
    else if (kind === 'wide') { tp.set(p.x - 9, p.y + 9.5, p.z + 15); tl.set(p.x - off * 1.6, p.y - 4, p.z - 16); }
    else { tp.set(p.x - 0.6, p.y + 2.5, p.z + 6.4); tl.set(p.x - off * 0.8, p.y - 1.2, p.z - 9); }
    const fov = kind === 'wide' ? 52 : kind === 'front' ? 38 : 46;
    if (cut) { rig.pos.copy(tp); rig.look.copy(tl); rig.fov = portrait ? fov + 16 : fov; rig.roll = 0; }
    else { rig.pos.lerp(tp, 1 - Math.exp(-dt * 9)); rig.look.lerp(tl, 1 - Math.exp(-dt * 10)); rig.fov = damp(rig.fov, portrait ? fov + 16 : fov, 2, dt); }
  };
}

// Swoop from ahead of the skier round to the chase position.
export function introShot(duration, hold = 0) {
  let t = 0;
  return (rig, dt, player, tp, tl) => {
    t += dt;
    const k = smoothstep(hold, 1, t / duration), p = player.visual;
    // With a hold, the shot first looks up the slope past the skier.
    const up = hold ? 1 - smoothstep(hold * 0.8, 0.85, t / duration) : 0;
    const a = lerp(2.55, 0, k), r = lerp(7.0 + up * 1.5, 5.0, k), h = lerp(1.0, 1.9, k);
    tp.set(p.x + Math.sin(a) * r, p.y + h - up * 1.2, p.z + Math.cos(a) * r);
    tl.set(p.x, p.y + lerp(1.15, 0.9, k) + up * 2.1, p.z - lerp(0, 7, k * k));
    tl.y -= lerp(0, 1.6, k * k);
    rig.pos.copy(tp); rig.look.copy(tl); rig.fov = lerp(rig.cam.aspect < 1 ? 62 : 40 + up * 16, rig.baseFov(0, 0), k); rig.roll = 0; rig.yaw = 0;
  };
}

export function finishShot() {
  let t = 0, a0 = null;
  return (rig, dt, player, tp, tl) => {
    t += dt;
    const p = player.visual;
    if (a0 === null) a0 = Math.atan2(rig.pos.x - p.x, rig.pos.z - p.z);
    const a = a0 + smoothstep(0, 4, t) * 2.45 + t * 0.05, r = lerp(7.5, 4.4, smoothstep(0, 3.5, t));
    const portrait = rig.cam.aspect < 1;
    tp.set(p.x + Math.sin(a) * r, p.y + lerp(2.2, 1.35, smoothstep(0, 3, t)), p.z + Math.cos(a) * r);
    const off = portrait ? 0 : 1.15;
    tl.set(p.x + Math.cos(a) * -off, p.y + (portrait ? 0.35 : 1.0), p.z + Math.sin(a) * off);
    rig.pos.lerp(tp, 1 - Math.exp(-dt * 5)); rig.look.lerp(tl, 1 - Math.exp(-dt * 6));
    rig.fov = damp(rig.fov, portrait ? 62 : 42, 1.6, dt); rig.roll = damp(rig.roll, 0, 3, dt);
  };
}
