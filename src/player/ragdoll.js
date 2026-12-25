// Crash body: verlet points joined by sticks, tumbling on the real terrain, driving the same
// bones as the animated rig.
import * as THREE from 'three/webgpu';
import { BIND } from './skeleton.js';

const PTS = ['hips', 'neck', 'head', 'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR', 'thighL', 'shinL', 'bootL', 'thighR', 'shinR', 'bootR'];
const REST = { ...BIND, neck: [0, 1.46, 0.01], head: [0, 1.72, 0] };
const STICKS = [
  ['hips', 'neck'], ['neck', 'head'], ['armL', 'neck'], ['armR', 'neck'], ['armL', 'armR'], ['armL', 'hips'], ['armR', 'hips'], ['thighL', 'hips'], ['thighR', 'hips'], ['thighL', 'thighR'],
  ['thighL', 'armL'], ['thighR', 'armR'], ['head', 'armL'], ['head', 'armR'],
  ['armL', 'foreL'], ['foreL', 'handL'], ['armR', 'foreR'], ['foreR', 'handR'], ['thighL', 'shinL'], ['shinL', 'bootL'], ['thighR', 'shinR'], ['shinR', 'bootR'],
];
const RADIUS = { hips: 0.15, neck: 0.10, head: 0.15, armL: 0.09, armR: 0.09, thighL: 0.11, thighR: 0.11 };
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export class Ragdoll {
  constructor() {
    this.p = Object.fromEntries(PTS.map((k) => [k, { pos: V(), prev: V(), r: RADIUS[k] || 0.07 }]));
    const d = (a, b) => V(...REST[a]).distanceTo(V(...REST[b]));
    this.sticks = STICKS.map(([a, b]) => ({ a: this.p[a], b: this.p[b], len: d(a, b) }));
    // Keeps knees, elbows and torso from folding flat.
    this.limits = [['bootL', 'thighL', 0.42], ['bootR', 'thighR', 0.42], ['handL', 'armL', 0.24], ['handR', 'armR', 0.24], ['head', 'hips', 0.58], ['shinL', 'neck', 0.42], ['shinR', 'neck', 0.42], ['shinL', 'shinR', 0.16], ['bootL', 'bootR', 0.18]].map(([a, b, min]) => ({ a: this.p[a], b: this.p[b], min }));
    this.active = false;
    this.skis = [0, 1].map(() => ({ pos: V(), vel: V(), q: new THREE.Quaternion(), spin: V() }));
    this.acc = 0;
  }

  // Starts from the current pose with the crash velocity plus a tumble.
  start(rig, vel, dt = 1 / 120) {
    this.active = true; this.time = 0; this.acc = 0; this.impact = 0;
    const w = V();
    const dir = V(vel.x, 0, vel.z);
    const speed = dir.length();
    dir.normalize();
    const side = V(-dir.z, 0, dir.x);
    for (const k of PTS) {
      const p = this.p[k];
      const bone = rig.b[k === 'neck' ? 'chest' : k];
      bone.getWorldPosition(w);
      if (k === 'neck') w.y += 0.16;
      if (k === 'head') w.y += 0.16;
      p.pos.copy(w);
      const up = w.y - rig.root.position.y;
      // Feet stop, body carries on: forward pitch grows with height.
      const f = 0.30 + 0.42 * up;
      const v = V(vel.x * f, Math.max(0, vel.y) * 0.4 + Math.min(4.2, speed * 0.15) * (0.6 + up * 0.5), vel.z * f);
      v.addScaledVector(side, (Math.random() - 0.5) * 2.2);
      p.prev.copy(p.pos).addScaledVector(v, -dt);
    }
    rig.skis.forEach((s, i) => {
      const k = this.skis[i];
      s.getWorldPosition(k.pos); s.getWorldQuaternion(k.q);
      k.vel.set(vel.x * (0.35 + Math.random() * 0.3), 2.6 + Math.random() * 2.6, vel.z * (0.35 + Math.random() * 0.3)).addScaledVector(side, (i ? 1 : -1) * (1.5 + Math.random() * 2.5));
      k.spin.set(Math.random() * 9 - 4.5, Math.random() * 10 - 5, Math.random() * 9 - 4.5);
      k.rest = false;
    });
  }

  step(dt, ground) {
    const h = 1 / 120, g = 10.6;
    this.acc = Math.min(this.acc + dt, 0.06);
    while (this.acc >= h) {
      this.acc -= h; this.time += h;
      for (const k of PTS) {
        const p = this.p[k];
        const vx = p.pos.x - p.prev.x, vy = p.pos.y - p.prev.y, vz = p.pos.z - p.prev.z;
        p.prev.copy(p.pos);
        p.pos.x += vx * 0.9992; p.pos.y += vy * 0.9992 - g * h * h; p.pos.z += vz * 0.9992;
      }
      for (let it = 0; it < 6; it++) {
        for (const s of this.sticks) this.solve(s.a, s.b, s.len);
        for (const l of this.limits) if (l.a.pos.distanceToSquared(l.b.pos) < l.min * l.min) this.solve(l.a, l.b, l.min);
      }
      for (const k of PTS) {
        const p = this.p[k];
        const y = ground.height(p.pos.x, p.pos.z) + p.r * 0.72;
        if (p.pos.y < y) {
          const down = p.prev.y - p.pos.y;
          if (down > 0.02) this.impact = Math.max(this.impact, down / h);
          p.pos.y = y;
          // Snow drag: slides, then grips as the body slows.
          const f = 0.045;
          p.prev.x += (p.pos.x - p.prev.x) * f; p.prev.z += (p.pos.z - p.prev.z) * f;
          p.prev.y = y + Math.min(0, p.prev.y - y) * 0.3;
        }
      }
    }
    for (const s of this.skis) {
      if (s.rest) continue;
      s.vel.y -= g * dt;
      s.pos.addScaledVector(s.vel, dt);
      const l = s.spin.length();
      if (l > 0.01) s.q.premultiply(_q.setFromAxisAngle(_v.copy(s.spin).divideScalar(l), l * dt));
      const y = ground.height(s.pos.x, s.pos.z) + 0.05;
      if (s.pos.y < y) {
        s.pos.y = y; s.vel.y = Math.abs(s.vel.y) * 0.25; s.vel.x *= 0.72; s.vel.z *= 0.72; s.spin.multiplyScalar(0.55);
        if (s.vel.lengthSq() < 1.2) s.rest = true;
      }
    }
  }

  solve(a, b, len) {
    const d = _v.copy(b.pos).sub(a.pos), l = d.length() || 1e-6, k = ((l - len) / l) * 0.5;
    a.pos.addScaledVector(d, k); b.pos.addScaledVector(d, -k);
  }

  center(out) { return out.copy(this.p.hips.pos).lerp(this.p.neck.pos, 0.4); }
  speed() { return this.p.hips.pos.distanceTo(this.p.hips.prev) * 120; }

  // Writes bones in world space; the rig root must be at the origin with no rotation.
  apply(rig) {
    const P = this.p, b = rig.b;
    rig.root.position.set(0, 0, 0); rig.root.quaternion.identity();
    const basis = (right, up) => { const x = _x.copy(right).normalize(), y = _y.copy(up).addScaledVector(x, -up.dot(x)).normalize(), z = _z.crossVectors(x, y); return _q.setFromRotationMatrix(_m.makeBasis(x, y, z)); };
    const spine = V().copy(P.neck.pos).sub(P.hips.pos);
    const hr = V().copy(P.thighR.pos).sub(P.thighL.pos), sr = V().copy(P.armR.pos).sub(P.armL.pos);
    b.hips.quaternion.copy(basis(hr, spine)); b.hips.position.copy(P.hips.pos);
    b.chest.quaternion.copy(basis(sr, spine));
    b.spine.quaternion.copy(b.hips.quaternion).slerp(b.chest.quaternion, 0.5);
    b.spine.position.copy(P.hips.pos).addScaledVector(spine, 0.29);
    b.chest.position.copy(P.hips.pos).addScaledVector(spine, 0.65);
    b.head.quaternion.copy(basis(sr, V().copy(P.head.pos).sub(P.neck.pos)));
    b.head.position.copy(P.neck.pos).addScaledVector(V().copy(P.head.pos).sub(P.neck.pos).normalize(), 0.095);
    const back = V(0, 0, 1).applyQuaternion(b.chest.quaternion), fwd = V(0, 0, -1).applyQuaternion(b.hips.quaternion);
    for (const s of ['L', 'R']) {
      rig.aim('arm' + s, P['arm' + s].pos, P['fore' + s].pos, back);
      rig.aim('fore' + s, P['fore' + s].pos, P['hand' + s].pos, back);
      b['hand' + s].position.copy(P['hand' + s].pos); b['hand' + s].quaternion.copy(b['fore' + s].quaternion);
      rig.aim('thigh' + s, P['thigh' + s].pos, P['shin' + s].pos, fwd);
      rig.aim('shin' + s, P['shin' + s].pos, P['boot' + s].pos, fwd);
      b['boot' + s].position.copy(P['boot' + s].pos); b['boot' + s].quaternion.copy(b['shin' + s].quaternion);
    }
    rig.skis.forEach((m, i) => { m.position.copy(this.skis[i].pos); m.quaternion.copy(this.skis[i].q); });
    rig.poles.forEach((m, i) => { const h = b[i ? 'handR' : 'handL']; m.position.copy(h.position); m.quaternion.copy(h.quaternion); });
  }
}
const _q = new THREE.Quaternion(), _v = V(), _x = V(), _y = V(), _z = V(), _m = new THREE.Matrix4();
