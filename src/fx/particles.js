// Powder: a GPU particle pool simulated in a compute pass (transform feedback on WebGL2).
// The CPU only describes up to eight emitters per frame; everything else stays on the GPU.
import * as THREE from 'three/webgpu';
import {
  Fn, If, Loop, instancedArray, instanceIndex, uniform, uniformArray, attribute, varying, vec2, vec3, vec4, float, uint, int, mix, dot, pow, exp, saturate, smoothstep,
  normalize, max, min, abs, hash, fract, sin, cos, length, positionGeometry, positionPrevious, positionLocal, cameraPosition, cameraWorldMatrix, cameraViewMatrix, texture, select, time, mrt, step, mod, floor,
} from 'three/tsl';
import { env } from '../world/atmosphere.js';
import { noiseTexture } from './textures.js';

const EMITTERS = 8;

export class Powder {
  constructor(renderer, scene, count) {
    this.renderer = renderer;
    this.count = count;
    this.cursor = 0;
    this.queue = [];
    const u4 = () => uniformArray(Array.from({ length: EMITTERS }, () => new THREE.Vector4()), 'vec4');
    this.range = u4();   // start, count, seed, kind (0 powder, 1 chunks, 2 cloud)
    this.pos = u4();     // xyz, position jitter
    this.velo = u4();    // xyz, velocity jitter
    this.look = u4();    // size, life, drag, gravity
    this.axis = u4();    // jitter axis xyz (a ski edge or a wide front), its half length
    this.dt = uniform(0.016);
    this.planeP = uniform(new THREE.Vector3());
    this.planeN = uniform(new THREE.Vector3(0, 1, 0));

    const P = instancedArray(count, 'vec4');  // xyz, age / life (≥1 = dead)
    const V = instancedArray(count, 'vec4');  // xyz, packed: kind + size
    const L = instancedArray(count, 'vec4');  // life, drag, gravity, random
    const N = float(count);

    this.init = Fn(() => {
      P.element(instanceIndex).assign(vec4(0, -9999, 0, 2));
      V.element(instanceIndex).assign(vec4(0));
      L.element(instanceIndex).assign(vec4(1, 1, 1, 0));
    })().compute(count);

    this.sim = Fn(() => {
      const p = P.element(instanceIndex).toVar(), v = V.element(instanceIndex).toVar(), l = L.element(instanceIndex).toVar();
      const idx = float(instanceIndex);
      const dt = this.dt;
      // Integrate.
      If(p.w.lessThan(1), () => {
        p.w.addAssign(dt.div(l.x));
        const kind = floor(v.w);
        const turb = vec3(
          sin(p.y.mul(1.9).add(p.z.mul(1.3)).add(time.mul(2.1)).add(l.w.mul(9.0))),
          sin(p.x.mul(1.7).add(p.z.mul(2.1)).add(time.mul(1.7)).add(l.w.mul(17.0))),
          cos(p.x.mul(1.4).add(p.y.mul(2.3)).add(time.mul(1.9)).add(l.w.mul(5.0))),
        );
        const airy = select(kind.equal(1), float(0.15), float(1));
        v.xyz.addAssign(turb.mul(dt).mul(2.6).mul(airy));
        v.xyz.addAssign(vec3(env.wind.mul(1.6), 0, env.wind.mul(0.5)).mul(dt).mul(airy));
        v.xyz.mulAssign(exp(l.y.negate().mul(dt)));
        v.y.subAssign(l.z.mul(dt));
        p.xyz.addAssign(v.xyz.mul(dt));
        // Settle on the slope under the skier.
        const h = dot(p.xyz.sub(this.planeP), this.planeN);
        If(h.lessThan(0.02).and(kind.lessThan(2)), () => {
          p.xyz.subAssign(this.planeN.mul(h.sub(0.02)));
          v.xyz.mulAssign(0.80);
          v.y.assign(max(v.y, 0));
        });
      });
      // Emit into this frame's window of the ring.
      Loop(EMITTERS, ({ i }) => {
        const r = this.range.element(i);
        const k = mod(idx.sub(r.x).add(N), N);
        If(k.lessThan(r.y), () => {
          const h1 = hash(instanceIndex.add(uint(r.z))), h2 = hash(instanceIndex.add(uint(r.z.add(911.0)))), h3 = hash(instanceIndex.add(uint(r.z.add(3571.0))));
          const h4 = hash(instanceIndex.add(uint(r.z.add(7919.0)))), h5 = hash(instanceIndex.add(uint(r.z.add(10007.0)))), h6 = hash(instanceIndex.add(uint(r.z.add(15013.0))));
          const e = this.pos.element(i), w = this.velo.element(i), k2 = this.look.element(i), ax = this.axis.element(i);
          const dir = normalize(vec3(h1, h2, h3).sub(0.5).add(1e-4));
          const o = dir.mul(e.w).mul(h4).add(ax.xyz.mul(h5.mul(2).sub(1)).mul(ax.w));
          // Spread births over the frame so fast emitters leave a stream, not stripes.
          const back = w.xyz.mul(dt).mul(h6);
          p.assign(vec4(e.xyz.add(o).add(back), h6.mul(0.04)));
          const jit = vec3(h4, h5, h6).sub(0.5).mul(2.0).mul(w.w);
          const speed = h2.mul(0.8).add(0.45);
          v.assign(vec4(w.xyz.mul(speed).add(jit), r.w.add(min(k2.x.mul(h3.mul(0.9).add(0.55)).mul(0.1), 0.98))));
          l.assign(vec4(k2.y.mul(h1.mul(0.7).add(0.6)), k2.z, k2.w, h5));
        });
      });
      P.element(instanceIndex).assign(p); V.element(instanceIndex).assign(v); L.element(instanceIndex).assign(l);
    })().compute(count);

    renderer.compute(this.init);

    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = count;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);

    const m = new THREE.NodeMaterial();
    m.name = 'powder';
    m.lights = false; m.transparent = true; m.depthWrite = false; m.side = THREE.DoubleSide;
    const ip = P.toAttribute(), iv = V.toAttribute(), il = L.toAttribute();
    const kind = floor(iv.w), size = fract(iv.w).mul(10.0);
    const age = saturate(ip.w);
    const right = cameraWorldMatrix.element(0).xyz, up = cameraWorldMatrix.element(1).xyz;
    const near = length(ip.xyz.sub(cameraPosition));
    const grow = select(kind.equal(1), float(1), select(kind.equal(2), pow(age, 0.55).mul(2.4).add(0.45), pow(age, 0.6).mul(2.0).add(0.4)));
    // Clumps stay small; clouds and powder swell as they thin out.
    const s = size.mul(grow).mul(step(ip.w, 0.999));
    m.positionNode = Fn((builder) => {
      const a = il.w.mul(6.28).add(age.mul(il.w.sub(0.5)).mul(2.2));
      const q = vec2(positionGeometry.x.mul(cos(a)).sub(positionGeometry.y.mul(sin(a))), positionGeometry.x.mul(sin(a)).add(positionGeometry.y.mul(cos(a)))).mul(s);
      const w = ip.xyz.add(right.mul(q.x)).add(up.mul(q.y));
      if (builder.needsPreviousData()) positionPrevious.assign(w);
      return w;
    })();
    const vuv = varying(positionGeometry.xy), vAge = varying(age), vKind = varying(kind), vRnd = varying(il.w), vNear = varying(near), vSize = varying(s);
    const vWorld = varying(ip.xyz);
    m.colorNode = Fn(() => {
      const r = length(vuv);
      const puff = texture(noiseTexture, vuv.mul(0.10).add(vec2(vRnd, vRnd.mul(7.3)))).b;
      const soft = smoothstep(1.0, 0.0, r.add(puff.sub(0.5).mul(0.85)));
      const hard = smoothstep(1.0, 0.55, r);
      const fadeIn = smoothstep(0.0, 0.07, vAge), fadeOut = pow(vAge.oneMinus(), 1.35);
      // Nothing large or bright right against the lens.
      const cam = select(vKind.equal(1), smoothstep(1.2, 3.4, vNear), smoothstep(0.35, vSize.mul(1.1).add(0.9), vNear));
      const a = select(vKind.equal(1), hard.mul(0.95), select(vKind.equal(2), soft.mul(0.50), soft.mul(0.40))).mul(fadeIn).mul(fadeOut).mul(cam);
      // Lit like a small volume: top and sun side bright, underside in sky light, strong glow when backlit.
      const V3 = normalize(vWorld.sub(cameraPosition));
      const toSun = saturate(dot(V3, env.sunDir));
      const up3 = vuv.y.mul(0.5).add(0.5);
      const n = normalize(cameraWorldMatrix.mul(vec4(vuv.x, vuv.y, 0.7, 0)).xyz);
      const d = saturate(dot(n, env.sunDir).mul(0.5).add(0.5));
      const c = env.ambient.mul(up3.mul(0.16).add(0.27)).add(env.sunColor.mul(d.mul(0.24).add(0.17).add(pow(toSun, 6.0).mul(0.34))));
      return vec4(c.mul(0.98), a);
    })();
    // Leave motion vectors and normals of whatever is behind untouched.
    m.mrtNode = mrt({ velocity: vec4(0), normal: vec4(0) });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    scene.add(this.mesh);
  }

  // e: { n, x,y,z, jitter, vx,vy,vz, spread, size, life, drag, gravity, kind, ax,ay,az, span }
  emit(e) { if (e.n >= 1 && this.queue.length < 48) this.queue.push(e); }

  setPlane(p, n) { this.planeP.value.set(p.x, p.y, p.z); this.planeN.value.set(n.x, n.y, n.z); }

  update(dt) {
    this.dt.value = Math.min(dt, 0.05);
    const batch = this.queue.splice(0, EMITTERS);
    for (let i = 0; i < EMITTERS; i++) {
      const e = batch[i], R = this.range.array[i];
      if (!e) { R.y = 0; continue; }
      const n = Math.min(Math.floor(e.n), this.count >> 2);
      R.set(this.cursor, n, Math.floor(Math.random() * 1e6), e.kind || 0);
      this.cursor = (this.cursor + n) % this.count;
      this.pos.array[i].set(e.x, e.y, e.z, e.jitter || 0);
      this.velo.array[i].set(e.vx || 0, e.vy || 0, e.vz || 0, e.spread || 0);
      this.look.array[i].set(e.size, e.life, e.drag ?? 1.4, e.gravity ?? 3);
      this.axis.array[i].set(e.ax || 0, e.ay || 0, e.az || 0, e.span || 0);
    }
    this.renderer.compute(this.sim);
  }

  clear() { this.queue.length = 0; this.renderer.compute(this.init); }
}

// Falling snow and drifting ice crystals. Stateless: positions wrap in a box around the camera,
// and each flake is stretched along its motion relative to the camera, so speed is visible.
export class Snowfall {
  constructor(scene, count) {
    this.max = count;
    const BOX = 44;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    g.setAttribute('iS', new THREE.InstancedBufferAttribute(seed, 4));
    g.instanceCount = count;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
    this.geometry = g;
    this.offset = uniform(new THREE.Vector3());
    this.rel = uniform(new THREE.Vector3());
    this.level = uniform(0);
    const S = attribute('iS', 'vec4');
    const m = new THREE.NodeMaterial();
    m.name = 'snowfall'; m.lights = false; m.transparent = true; m.depthWrite = false; m.fog = false; m.side = THREE.DoubleSide;
    const local = fract(S.xyz.add(this.offset.div(BOX))).sub(0.5).mul(BOX);
    const wob = vec3(sin(time.mul(1.3).add(S.w.mul(40))), 0, cos(time.mul(1.1).add(S.w.mul(70)))).mul(0.25);
    const c = cameraPosition.add(local).add(wob);
    const dist = length(local);
    const size = mix(0.008, 0.024, S.w).mul(mix(0.75, 1.35, this.level));
    const view = normalize(local);
    const streak = this.rel.mul(0.016);
    const along = streak.sub(view.mul(dot(streak, view)));
    const len = length(along);
    const dir = select(len.greaterThan(0.004), along.div(max(len, 1e-4)), cameraWorldMatrix.element(1).xyz);
    const side = normalize(view.cross(dir));
    m.positionNode = Fn((builder) => {
      const w = c.add(side.mul(positionGeometry.x).mul(size)).add(dir.mul(positionGeometry.y).mul(size.add(len.mul(0.5))));
      if (builder.needsPreviousData()) positionPrevious.assign(w);
      return w;
    })();
    const vuv = varying(positionGeometry.xy);
    const vA = varying(smoothstep(BOX * 0.5, BOX * 0.30, dist).mul(smoothstep(0.6, 2.2, dist)).mul(size.div(size.add(len.mul(0.35)))));
    const glint = varying(pow(saturate(sin(time.mul(S.w.mul(5).add(3)).add(S.x.mul(90)))), 14.0));
    const toSun = varying(pow(saturate(dot(view, env.sunDir)), 5.0));
    m.colorNode = Fn(() => {
      const a = smoothstep(1.0, 0.25, length(vuv)).mul(vA);
      const flake = env.ambient.mul(0.34).add(env.sunColor.mul(toSun.mul(0.5).add(0.16)));
      const crystal = env.sunColor.mul(toSun.mul(2.2).add(0.35)).add(env.ambient.mul(0.3));
      const col = mix(crystal, flake, smoothstep(0.1, 0.5, this.level));
      const vis = mix(glint.mul(0.9), float(0.85), smoothstep(0.1, 0.5, this.level));
      return vec4(col, a.mul(vis));
    })();
    m.mrtNode = mrt({ velocity: vec4(0), normal: vec4(0) });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 11;
    scene.add(this.mesh);
    this._o = new THREE.Vector3();
  }

  set(level) { this.level.value = level; this.geometry.instanceCount = Math.floor(this.max * Math.min(1, 0.22 + level)); }

  update(dt, camPos, camVel, wind) {
    // Offset holds −camera + drift, so flakes hold their place in the world as the camera moves.
    const o = this._o, B = 44;
    this.t = (this.t || 0) + dt;
    const fall = 1.5 + this.level.value * 0.9, wx = wind * 4.2, wz = wind * 1.4;
    this.dx = ((this.dx || 0) + wx * dt) % B; this.dy = ((this.dy || 0) - fall * dt) % B; this.dz = ((this.dz || 0) + wz * dt) % B;
    o.set(this.dx - camPos.x, this.dy - camPos.y, this.dz - camPos.z);
    this.offset.value.set(((o.x % B) + B) % B, ((o.y % B) + B) % B, ((o.z % B) + B) % B);
    this.rel.value.set(wx - camVel.x, -fall - camVel.y, wz - camVel.z);
  }
}
