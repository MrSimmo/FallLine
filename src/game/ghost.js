// Records a run at 12 samples a second and plays it back through a second rig.
import * as THREE from 'three/webgpu';
import { Animator, REST } from '../player/animator.js';
import { lerp } from '../core/noise.js';

const HZ = 12, F = 11; // samples per second, numbers per sample
const LIMIT = HZ * F * 400; // six minutes is far beyond any real run
const UP = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);

export const SAMPLE = F;

export class Recorder {
  constructor() { this.clear(); }
  clear() { this.data = []; this.next = 0; }
  sample(t, ph, penalty) {
    while (t >= this.next && this.data.length < LIMIT) {
      const spin = ph.grounded ? ph.switchYaw : ph.spin;
      this.data.push(ph.pos.x, ph.pos.y, ph.pos.z, ph.yaw, ph.lean, spin, ph.flip, ph.tuck, ph.brake, ph.grounded ? 0 : 1, penalty);
      this.next += 1 / HZ;
    }
  }
  encode() {
    const u8 = new Uint8Array(new Float32Array(this.data).buffer);
    let s = '';
    for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192));
    return btoa(s);
  }
}

// Returns null for anything that could not have been recorded on this course: a wild position
// would make the height tables grow without limit.
export function decodeGhost(str, length) {
  try {
    const bin = atob(str), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const f = new Float32Array(u8.buffer);
    if (f.length < F * 10 || f.length % F !== 0 || f.some((v) => !Number.isFinite(v))) return null;
    for (let i = 0; i < f.length; i += F) {
      if (Math.abs(f[i]) > 2000 || Math.abs(f[i + 1]) > 5000 || f[i + 2] > 60 || f[i + 2] < -(length + 400)) return null;
      for (let k = 3; k < F; k++) if (Math.abs(f[i + k]) > 1000) return null;
    }
    return f;
  } catch { return null; }
}

export class Ghost {
  constructor(rig) { this.rig = rig; this.anim = new Animator(); this.data = null; this.rig.visible = false; this.state = { ...REST }; }
  set(data) { this.data = data; this.rig.visible = !!data; this.air = 0; }

  // The ghost's clock when it passed distance s, including its penalties up to there.
  timeAt(s) {
    const d = this.data;
    if (!d) return null;
    for (let i = 1; i * F < d.length; i++) {
      const b = -d[i * F + 2];
      if (b >= s) { const a = -d[(i - 1) * F + 2]; return (i - 1 + (s - a) / Math.max(1e-3, b - a)) / HZ + d[i * F + 10]; }
    }
    return null;
  }

  update(dt, t, course, near) {
    const d = this.data;
    if (!d) return;
    const f = t * HZ, i = Math.floor(f), k = f - i, n = d.length / F;
    if (i >= n - 1) { this.rig.visible = false; return; }
    const at = (j) => lerp(d[i * F + j], d[(i + 1) * F + j], k);
    const x = at(0), y = at(1), z = at(2), yaw = at(3);
    this.rig.visible = Math.hypot(x - near.x, z - near.z) > 1.6;
    const flying = d[i * F + 9];
    this.air = lerp(this.air, flying, 1 - Math.exp(-dt * 10));
    const s = this.state;
    const dx = d[(i + 1) * F] - d[i * F], dz = d[(i + 1) * F + 2] - d[i * F + 2];
    s.lean = at(4); s.steer = at(4); s.tuck = at(7); s.brake = at(8); s.air = this.air; s.speed = Math.hypot(dx, dz) * HZ;
    const p = this.anim.update(dt, s), q = this.rig.root.quaternion;
    const m = course.normal(x, z, {}, 0.8);
    q.setFromUnitVectors(UP, new THREE.Vector3(m.x, m.y, m.z)).multiply(new THREE.Quaternion().setFromAxisAngle(UP, -yaw));
    this.rig.root.position.set(x, y, z);
    if (flying) {
      const c = new THREE.Vector3(0, 0.86, 0), before = c.clone().applyQuaternion(q);
      q.multiply(new THREE.Quaternion().setFromAxisAngle(X, -at(6)));
      this.rig.root.position.add(before).sub(c.applyQuaternion(q));
    }
    q.multiply(new THREE.Quaternion().setFromAxisAngle(UP, -(Math.abs(d[(i + 1) * F + 5] - d[i * F + 5]) > 2.5 ? d[i * F + 5] : at(5))));
    this.rig.pose(p);
  }
}
