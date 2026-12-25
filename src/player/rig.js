// The skier's body, skis and poles, and the pose solver that drives them.
// Bones are a flat list in root space: joints are solved directly (IK), so there is no FK chain,
// and the ragdoll can drive the same bones.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, varying, vec2, vec3, vec4, float, mix, dot, pow, saturate, smoothstep, normalize, abs, max, min, select, texture, uniform, sin, step, fract, reflect,
  positionGeometry, normalView, normalWorld, positionViewDirection, positionWorld, cameraPosition, cameraViewMatrix, diffuseColor, normalGeometry, clamp, uv, atan, cos, length, mrt,
} from 'three/tsl';
import { loadBinary } from '../core/assets.js';
import { SoftLighting, SoftMaterial } from '../world/forest.js';
import { env, skyColor } from '../world/atmosphere.js';
import { noiseTexture } from '../fx/textures.js';
import { BONES, BIND } from './skeleton.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// --- materials ----------------------------------------------------------------

class GearLighting extends SoftLighting {
  direct(data, builder) {
    super.direct(data, builder);
    const { rough, f0 } = this.p;
    const h = normalize(data.lightDirection.add(positionViewDirection));
    const ndh = saturate(dot(normalView, h)), ndl = saturate(dot(normalView, data.lightDirection));
    const a = rough.mul(rough).max(0.002), a2 = a.mul(a);
    const den = ndh.mul(ndh).mul(a2.sub(1)).add(1);
    const D = a2.div(den.mul(den).mul(Math.PI));
    const F = f0.add(f0.oneMinus().mul(pow(saturate(dot(positionViewDirection, h)).oneMinus(), 5.0)));
    data.reflectedLight.directSpecular.addAssign(data.lightColor.mul(F).mul(D.mul(0.25).min(40.0)).mul(ndl));
  }
  indirect(builder) {
    super.indirect(builder);
    // Reflect the analytic sky above and sunlit snow below instead of keeping an environment map.
    const { rough, f0, ao } = this.p;
    const v = normalize(positionWorld.sub(cameraPosition));
    const r = reflect(v, normalWorld);
    const up = smoothstep(-0.25, 0.22, r.y);
    const ground = env.sunColor.mul(0.16).add(env.ambient.mul(0.24));
    const sky = skyColor(normalize(vec3(r.x, max(r.y, 0.02), r.z)));
    const fr = f0.add(max(vec3(rough.oneMinus()), f0).sub(f0).mul(pow(saturate(dot(normalView, positionViewDirection)).oneMinus(), 5.0)));
    builder.context.reflectedLight.indirectSpecular.addAssign(mix(ground, sky, up).mul(fr).mul(rough.oneMinus().mul(0.85).add(0.15)).mul(ao));
  }
}
class GearMaterial extends SoftMaterial {
  static get type() { return 'GearMaterial'; }
  setupLightingModel() { return new GearLighting(this.lightingParams); }
}

const col = (hex) => new THREE.Color(hex);
export function outfitUniforms() {
  const o = {};
  for (const k of ['jacketA', 'jacketB', 'accent', 'pants', 'helmet', 'dark', 'pack', 'skiA', 'skiB', 'lensA', 'lensB']) o[k] = uniform(new THREE.Color());
  o.snow = uniform(0);
  o.ghost = uniform(0);
  return o;
}
export function applyOutfit(u, o) { for (const k of Object.keys(o.colors)) u[k].value.copy(col(o.colors[k])); }

function ghostify(m, u) {
  // Ghost of the best run: a cool rim-lit shell, dithered so it needs no sorting.
  m.transparent = true;
  m.depthWrite = false;
  const rim = pow(saturate(dot(normalView, positionViewDirection)).oneMinus(), 1.6);
  m.colorNode = vec4(vec3(0.02, 0.05, 0.1), rim.mul(0.62).add(0.10));
  m.mrtNode = mrt({ velocity: vec4(0), normal: vec4(0) });
  m.emissiveNode = vec3(0.35, 0.75, 1.25).mul(rim.mul(0.85).add(0.1));
}

function bodyMaterial(u, ghost) {
  const m = new GearMaterial();
  m.name = 'skier';
  const part = varying(attribute('aPart', 'float'));
  const b = varying(positionGeometry), bn = varying(normalGeometry);
  if (ghost) { ghostify(m, u); m.lightingParams = { soft: float(0), ao: float(1), through: float(0), rough: float(0.6), f0: vec3(0.03) }; return m; }
  const is = (i) => part.sub(i).abs().lessThan(0.5);
  const ax = abs(b.x);

  // Colour is decided from bind-pose position, so panel edges stay crisp at any mesh density.
  const data = Fn(() => {
    const c = vec3(0.5).toVar(), rough = float(0.75).toVar(), f0 = float(0.035).toVar();
    // Jacket: diagonal yoke, a band of accent between, dark front zip.
    const cut = b.y.add(ax.mul(0.42)).toVar();
    const yoke = smoothstep(1.4395, 1.4415, cut), band = smoothstep(1.4055, 1.4075, cut).mul(yoke.oneMinus());
    const jk = mix(mix(u.jacketA, u.jacketB, yoke), u.accent, band).toVar();
    const zip = smoothstep(0.0075, 0.0055, ax).mul(step(b.z, 0.0));
    jk.assign(mix(jk, u.dark, zip));
    const hem = smoothstep(0.906, 0.902, b.y).mul(step(ax, 0.30));
    jk.assign(mix(jk, u.dark, hem));
    // Pants: side stripe and dark gaiter.
    const pt = u.pants.toVar();
    const seam = smoothstep(0.018, 0.015, abs(b.z.add(0.004))).mul(step(0.10, ax)).mul(smoothstep(0.165, 0.175, ax.add(b.y.mul(0.028))));
    pt.assign(mix(pt, u.accent, seam.mul(0.9)));
    pt.assign(mix(pt, u.dark, smoothstep(0.262, 0.256, b.y)));
    // Helmet: goggle strap, centre stripe.
    const strap = smoothstep(0.0205, 0.0190, abs(b.y.sub(1.672).sub(b.z.mul(0.09)))).mul(step(-0.085, b.z)).mul(smoothstep(0.118, 0.124, length(vec2(ax, b.z.mul(0.86)))));
    const strapLine = smoothstep(0.0058, 0.0045, abs(b.y.sub(1.672).sub(b.z.mul(0.09))));
    const hs = smoothstep(0.022, 0.0205, ax).mul(step(1.74, b.y));
    const hm = mix(u.helmet, u.accent, hs).toVar();
    hm.assign(mix(hm, mix(u.dark, u.accent, strapLine), strap));
    const cuffBand = smoothstep(0.010, 0.008, abs(ax.sub(0.502).mul(0.577).sub(b.y.sub(0.976).mul(0.817)).sub(0.012)));
    const buckle = smoothstep(0.036, 0.034, abs(b.y.sub(0.10))).mul(step(0.043, abs(ax.sub(0.12)))).mul(0.85);
    const packStrap = smoothstep(0.0105, 0.009, min(abs(b.y.sub(1.09)), abs(b.y.sub(1.31)))).mul(step(0.10, b.z));
    const byPart = [
      jk, pt, mix(u.dark, u.accent, cuffBand), hm, u.dark, u.lensA,
      mix(u.accent, u.dark, step(0.5, fract(b.y.mul(26.0)))), mix(u.dark, u.accent, buckle), mix(u.pack, u.accent, packStrap),
    ];
    c.assign(byPart.reduceRight((rest, v, i) => (rest === null ? v : select(is(i), v, rest)), null));
    rough.assign(select(is(3), mix(float(0.24), float(0.8), strap), select(is(5), float(0.06), select(is(7), float(0.34), select(is(4), float(0.4), float(0.72))))));
    f0.assign(select(is(5), float(0.55), select(is(3), float(0.05), select(is(7), float(0.05), float(0.03)))));
    return vec4(c, rough);
  })().toVar();
  const isLens = select(is(5), float(1), float(0));
  const cloth = select(is(3).or(is(4)).or(is(5)).or(is(7)), float(0), float(1));

  // Woven texture and fine creases.
  const w1 = texture(noiseTexture, vec2(b.x.add(b.z.mul(0.8)), b.y.add(b.z.mul(0.3))).mul(1.7)).xy.mul(2).sub(1);
  const w2 = texture(noiseTexture, vec2(b.x.sub(b.z), b.y).mul(6.3)).xy.mul(2).sub(1);
  m.normalNode = normalize(normalView.add(vec3(w1.x.mul(0.35).add(w2.x.mul(0.16)), w1.y.mul(0.35).add(w2.y.mul(0.16)), 0).mul(cloth).mul(0.55)));

  const fres = pow(saturate(dot(normalView, positionViewDirection)).oneMinus(), 1.4);
  const lensCol = mix(u.lensA, u.lensB, saturate(fres.mul(1.3).add(b.y.sub(1.66).mul(5.0))));
  const powder = smoothstep(0.35, 0.85, normalWorld.y.add(texture(noiseTexture, b.xy.mul(2.3)).b.sub(0.5))).mul(u.snow).mul(isLens.oneMinus());
  m.colorNode = vec4(mix(mix(data.rgb, lensCol.mul(0.25), isLens), vec3(0.9, 0.94, 0.98), powder), 1);
  const crease = float(1);
  m.lightingParams = {
    soft: mix(cloth.mul(0.35), float(1), powder), through: float(0),
    ao: crease.mul(smoothstep(0.0, 0.55, normalWorld.y.mul(0.5).add(0.85))),
    rough: mix(data.w, float(0.9), powder), f0: mix(vec3(0.035), lensCol.mul(0.9).add(0.1), isLens),
  };
  // Night kit: a thin reflective glow on accent panels keeps the skier readable.
  m.emissiveNode = u.accent.mul(env.lamp).mul(0.012).add(vec3(0.25, 0.32, 0.4).mul(pow(saturate(dot(normalView, positionViewDirection)).oneMinus(), 3.0)).mul(env.ambient).mul(0.35));
  return m;
}

function gearMaterial(u, ghost) {
  const m = new GearMaterial();
  m.name = 'gear';
  m.side = THREE.DoubleSide;
  if (ghost) { ghostify(m, u); m.lightingParams = { soft: float(0), ao: float(1), through: float(0), rough: float(0.5), f0: vec3(0.03) }; return m; }
  const g = varying(attribute('aG', 'vec3')); // kind, across, along
  const kind = g.x;
  const is = (i) => kind.sub(i).abs().lessThan(0.5);
  // Top sheet: two-colour split on a long diagonal with an accent chevron near the tip.
  const split = smoothstep(-0.004, 0.004, g.y.mul(0.35).add(g.z.sub(0.42).mul(0.10)));
  const chev = smoothstep(0.013, 0.010, abs(abs(g.y).mul(0.9).add(g.z).sub(0.80).abs().sub(0.035)));
  const top = mix(mix(u.skiA, u.skiB, split), u.accent, chev);
  const snow = smoothstep(0.35, 0.7, texture(noiseTexture, vec2(g.y.mul(1.5), g.z.mul(2.0))).b).mul(0.55).mul(smoothstep(0.02, 0.05, abs(g.y)));
  const c = select(is(0), mix(top, vec3(0.88, 0.92, 0.97), snow), select(is(1), vec3(0.30, 0.31, 0.33), select(is(2), u.dark, select(is(3), u.accent, select(is(4), vec3(0.45, 0.46, 0.48), u.skiB)))));
  m.colorNode = vec4(c, 1);
  m.lightingParams = { soft: float(0), through: float(0), ao: float(1), rough: select(is(0), float(0.28), select(is(1).or(is(4)), float(0.22), float(0.55))), f0: select(is(1).or(is(4)), vec3(0.55), vec3(0.045)) };
  m.emissiveNode = u.accent.mul(env.lamp).mul(select(is(3), float(0.10), float(0.01)));
  return m;
}

// --- skis and poles -------------------------------------------------------------

function mergeGear(parts) {
  const p = [], n = [], g = [], idx = [];
  for (const { geo, kind, map } of parts) {
    const base = p.length / 3, G = geo.index ? geo : geo;
    const pa = G.attributes.position, na = G.attributes.normal;
    for (let i = 0; i < pa.count; i++) {
      p.push(pa.getX(i), pa.getY(i), pa.getZ(i)); n.push(na.getX(i), na.getY(i), na.getZ(i));
      const [a, b] = map ? map(pa.getX(i), pa.getY(i), pa.getZ(i)) : [0, 0];
      g.push(kind, a, b);
    }
    if (G.index) for (const i of G.index.array) idx.push(i + base); else for (let i = 0; i < pa.count; i++) idx.push(i + base);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  out.setAttribute('aG', new THREE.Float32BufferAttribute(g, 3));
  out.setIndex(idx);
  return out;
}

export const SKI_LENGTH = 1.78;
function skiGeometry() {
  const S = 44, rows = [];
  const L = SKI_LENGTH;
  for (let i = 0; i <= S; i++) {
    const t = i / S;                       // 0 tail → 1 tip
    const z = -(t - 0.46) * L;             // boot centre slightly behind the middle
    const wide = 0.052 + 0.011 * Math.cos((t - 0.03) * Math.PI * 2) + 0.004 * t; // side-cut
    const nose = t > 0.93 ? Math.sqrt(Math.max(0, 1 - ((t - 0.93) / 0.0705) ** 2)) : 1;
    const tail = t < 0.035 ? 0.55 + 0.45 * Math.sqrt(1 - (1 - t / 0.035) ** 2) : 1;
    const lift = 0.115 * Math.max(0, (t - 0.80) / 0.20) ** 2.1 + 0.03 * Math.max(0, (0.10 - t) / 0.10) ** 2;
    const thick = 0.005 + 0.013 * Math.sin(Math.PI * Math.min(1, Math.max(0, t))) ** 1.4;
    rows.push({ z, w: Math.max(0.002, wide * nose * tail), y: lift, th: thick, t });
  }
  const mk = (f) => { const g = new THREE.BufferGeometry(), p = [], id = []; let W = 0; rows.forEach((r) => { const q = f(r); W = q.length / 3; p.push(...q); }); for (let i = 0; i < S; i++) for (let j = 0; j < W - 1; j++) { const a = i * W + j; id.push(a, a + 1, a + W, a + 1, a + W + 1, a + W); } g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(id); g.computeVertexNormals(); return g; };
  const top = mk((r) => [-r.w * 0.94, r.y + r.th * 0.86, r.z, -r.w * 0.6, r.y + r.th, r.z, r.w * 0.6, r.y + r.th, r.z, r.w * 0.94, r.y + r.th * 0.86, r.z]);
  const base = mk((r) => [r.w, r.y, r.z, -r.w, r.y, r.z]);
  const eL = mk((r) => [-r.w, r.y, r.z, -r.w * 0.94, r.y + r.th * 0.86, r.z]);
  const eR = mk((r) => [r.w * 0.94, r.y + r.th * 0.86, r.z, r.w, r.y, r.z]);
  const map = (x, y, z) => [x / 0.06 * 0.06, -z / L + 0.46];
  const bx = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; };
  return mergeGear([
    { geo: top, kind: 0, map }, { geo: base, kind: 5, map }, { geo: eL, kind: 1, map }, { geo: eR, kind: 1, map },
    { geo: bx(0.066, 0.030, 0.085, 0, 0.034, -0.200), kind: 2 }, { geo: bx(0.050, 0.030, 0.030, 0, 0.052, -0.225), kind: 3 },
    { geo: bx(0.066, 0.030, 0.110, 0, 0.034, 0.165), kind: 2 }, { geo: bx(0.056, 0.055, 0.050, 0, 0.056, 0.175), kind: 3 },
    { geo: bx(0.060, 0.008, 0.40, 0, 0.022, -0.02), kind: 2 },
  ]);
}
const BOOT_Y = 0.030; // height of the boot sole above the ski base

function poleGeometry() {
  // Hangs along -y from the hand; the grip is at the origin.
  const cyl = (r0, r1, h, y, s = 8) => { const g = new THREE.CylinderGeometry(r0, r1, h, s, 1); g.translate(0, y, 0); return g; };
  return mergeGear([
    { geo: cyl(0.0085, 0.0055, 1.02, -0.56), kind: 4 },
    { geo: cyl(0.0165, 0.0145, 0.13, -0.005), kind: 2 },
    { geo: cyl(0.022, 0.019, 0.022, 0.068), kind: 2 },
    { geo: cyl(0.011, 0.046, 0.016, -1.02, 12), kind: 3 },
    { geo: cyl(0.0045, 0.001, 0.055, -1.09, 6), kind: 4 },
  ]);
}

// --- rig --------------------------------------------------------------------------

const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const _a = V(), _b = V(), _c = V(), _d = V(), _e = V(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();

function basis(dir, hint, out) {
  _a.copy(dir).normalize();
  _b.copy(hint).addScaledVector(_a, -hint.dot(_a));
  if (_b.lengthSq() < 1e-8) _b.set(0, 0, 1).addScaledVector(_a, -_a.z);
  _b.normalize();
  _c.crossVectors(_a, _b);
  _m.makeBasis(_c, _a, _b);
  return out.setFromRotationMatrix(_m);
}

const LIMBS = {};
for (const s of ['L', 'R']) {
  const mk = (a, b, hint) => {
    const A = V(...BIND[a]), B = V(...BIND[b]);
    return { len: A.distanceTo(B), inv: basis(B.clone().sub(A), hint, new THREE.Quaternion()).invert() };
  };
  LIMBS['arm' + s] = mk('arm' + s, 'fore' + s, V(0, 0, 1));
  LIMBS['fore' + s] = mk('fore' + s, 'hand' + s, V(0, 0, 1));
  LIMBS['thigh' + s] = mk('thigh' + s, 'shin' + s, V(0, 0, -1));
  LIMBS['shin' + s] = mk('shin' + s, 'boot' + s, V(0, 0, -1));
}
const SHOULDER = { L: V(...BIND.armL).sub(V(...BIND.chest)), R: V(...BIND.armR).sub(V(...BIND.chest)) };
const HIP = { L: V(...BIND.thighL).sub(V(...BIND.hips)), R: V(...BIND.thighR).sub(V(...BIND.hips)) };
const ANKLE = { L: V(0, BIND.bootL[1], 0.02), R: V(0, BIND.bootR[1], 0.02) };

export class Rig {
  static async load(scene, { low = false } = {}) {
    const raw = await loadBinary(low ? 'skier-lo.bin' : 'skier.bin');
    const [n, ni] = new Uint32Array(raw, 0, 2);
    let o = 8;
    const pos16 = new Int16Array(raw, o, n * 3); o += n * 6;
    const nor = new Int8Array(raw, o, n * 4); o += n * 4;
    const si = new Uint8Array(raw, o, n * 4); o += n * 4;
    const sw = new Uint8Array(raw, o, n * 4); o += n * 4;
    const idx = new Uint16Array(raw, o, ni);
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(n * 3), no = new Float32Array(n * 3), part = new Float32Array(n), w = new Float32Array(n * 4), sk = new Uint16Array(n * 4);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) { p[i * 3 + k] = (pos16[i * 3 + k] / 32767) * 2; no[i * 3 + k] = nor[i * 4 + k] / 127; }
      part[i] = nor[i * 4 + 3];
      for (let k = 0; k < 4; k++) { w[i * 4 + k] = sw[i * 4 + k] / 255; sk[i * 4 + k] = si[i * 4 + k]; }
    }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(no, 3));
    g.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(sk, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(w, 4));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundingSphere = new THREE.Sphere(V(0, 0.9, 0), 2.5);
    Rig.shared = { body: g, ski: skiGeometry(), pole: poleGeometry() };
  }

  constructor(scene, { ghost = false } = {}) {
    this.uniforms = outfitUniforms();
    this.root = new THREE.Group();
    this.root.name = ghost ? 'ghost' : 'skier';
    scene.add(this.root);
    const bm = bodyMaterial(this.uniforms, ghost), gm = gearMaterial(this.uniforms, ghost);
    this.bones = BONES.map((name) => { const b = new THREE.Bone(); b.name = name; b.position.set(...BIND[name]); return b; });
    this.b = Object.fromEntries(this.bones.map((b) => [b.name, b]));
    const inv = BONES.map((name) => new THREE.Matrix4().makeTranslation(-BIND[name][0], -BIND[name][1], -BIND[name][2]));
    this.mesh = new THREE.SkinnedMesh(Rig.shared.body, bm);
    for (const b of this.bones) this.root.add(b);
    this.root.add(this.mesh);
    this.root.updateMatrixWorld(true);
    this.mesh.bind(new THREE.Skeleton(this.bones, inv), new THREE.Matrix4());
    this.mesh.frustumCulled = false;
    this.skis = [0, 1].map(() => new THREE.Mesh(Rig.shared.ski, gm));
    this.poles = [0, 1].map(() => new THREE.Mesh(Rig.shared.pole, gm));
    for (const m of [...this.skis, ...this.poles]) { m.frustumCulled = false; this.root.add(m); }
    for (const m of [this.mesh, ...this.skis, ...this.poles]) { m.castShadow = !ghost; m.receiveShadow = !ghost; }
    this.foot = [V(), V()];
    this.chestQ = new THREE.Quaternion();
  }

  set visible(v) { this.root.visible = v; }

  // Two-bone IK. Writes both bones and returns the middle joint.
  limb(upper, lower, from, to, hint) {
    const L1 = LIMBS[upper].len, L2 = LIMBS[lower].len;
    const d = _d.copy(to).sub(from);
    const dist = Math.min(Math.max(d.length(), 0.08), (L1 + L2) * 0.999);
    d.normalize();
    const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    const pole = _e.copy(hint).addScaledVector(d, -hint.dot(d)).normalize();
    const mid = V().copy(from).addScaledVector(d, a).addScaledVector(pole, h);
    const end = V().copy(from).addScaledVector(d, dist);
    this.aim(upper, from, mid, hint);
    this.aim(lower, mid, end, hint);
    return { mid, end };
  }

  aim(name, from, to, hint) {
    const b = this.b[name];
    b.position.copy(from);
    basis(V().copy(to).sub(from), hint, _q2);
    b.quaternion.copy(_q2).multiply(LIMBS[name].inv);
  }

  // Poses the body from the parameter set in animator.js. Everything is in root space:
  // origin on the snow between the feet, -z along the skis, +y out of the snow.
  pose(p) {
    const lean = p.lean, s = Math.sin(lean), c = Math.cos(lean);
    const b = this.b;
    // Skis.
    const half = p.stance * 0.5;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const inner = side * Math.sign(lean) > 0 ? 1 : 0;
      const lead = inner * Math.min(1, Math.abs(lean) * 1.6) * 0.10;
      const ski = this.skis[i];
      const spread = p.wedge * side;
      ski.position.set(side * half + p.footX, p.skiLift[i] + p.footY, -lead + p.footZ + p.scissor * side * 0.22);
      _q.setFromAxisAngle(Y, p.skiYaw + spread * 0.42);
      ski.quaternion.copy(_q);
      _q.setFromAxisAngle(X, p.skiPitch[i]);
      ski.quaternion.multiply(_q);
      _q.setFromAxisAngle(Z, -(lean * p.edge) + spread * 0.30 + p.skiRoll[i]);
      ski.quaternion.multiply(_q);
      // Edging lifts the ski centre by half its width so the edge, not the centre line, is in the snow.
      ski.position.y += Math.abs(Math.sin(lean * p.edge)) * 0.05;
      const boot = b[i ? 'bootR' : 'bootL'];
      boot.quaternion.copy(ski.quaternion);
      const sole = _a.set(0, BOOT_Y, 0).applyQuaternion(ski.quaternion).add(ski.position);
      boot.position.copy(ANKLE.L).applyQuaternion(ski.quaternion).add(sole);
      this.foot[i].copy(boot.position);
    }
    // Pelvis: carried inside the turn, low when flexed.
    const hh = p.hipHeight;
    const hips = V(s * hh + p.hipX + p.footX * 0.5, c * hh + p.footY * 0.55, p.hipZ);
    b.hips.position.copy(hips);
    const qh = b.hips.quaternion.setFromEuler(new THREE.Euler(-p.hipPitch, p.hipYaw, -lean * 0.55 + p.hipRoll, 'YXZ'));
    // Spine and chest stay more upright than the legs (angulation).
    const qc = this.chestQ.setFromEuler(new THREE.Euler(-p.chestPitch, p.chestYaw, -lean * p.chestLean + p.chestRoll, 'YXZ'));
    b.spine.quaternion.copy(qh).slerp(qc, 0.5);
    b.spine.position.copy(_a.set(0, BIND.spine[1] - BIND.hips[1], 0.005).applyQuaternion(qh)).add(hips);
    b.chest.position.copy(_a.set(0, BIND.chest[1] - BIND.spine[1], 0.005).applyQuaternion(b.spine.quaternion)).add(b.spine.position);
    b.chest.quaternion.copy(qc);
    b.head.position.copy(_a.set(0, BIND.head[1] - BIND.chest[1], -0.01).applyQuaternion(qc)).add(b.chest.position);
    b.head.quaternion.setFromEuler(new THREE.Euler(-p.headPitch, p.headYaw, -lean * 0.18 + p.headRoll, 'YXZ'));

    for (let i = 0; i < 2; i++) {
      const S = i ? 'R' : 'L', side = i ? 1 : -1;
      const hj = V().copy(HIP[S]).applyQuaternion(qh).add(hips);
      const knee = V(side * (0.10 + p.kneeOut) + s * 0.35, 0.12, -1);
      this.limb('thigh' + S, 'shin' + S, hj, this.foot[i], knee);
      const sh = V().copy(SHOULDER[S]).applyQuaternion(qc).add(b.chest.position);
      const h = p.hands[i];
      // Hand targets follow the chest position but only part of its rotation: arms stay level.
      _q.identity().slerp(qc, p.handFollow);
      const target = V(side * h.x, h.y, h.z).applyQuaternion(_q).add(b.chest.position);
      const { end } = this.limb('arm' + S, 'fore' + S, sh, target, V(side * 0.9, -0.55 + p.elbowUp, 0.75).applyQuaternion(_q));
      const hand = b['hand' + S];
      hand.position.copy(end);
      hand.quaternion.copy(b['fore' + S].quaternion);
      const pole = this.poles[i];
      pole.position.copy(_a.set(side * 0.034, -0.048, 0).applyQuaternion(hand.quaternion)).add(end);
      const pd = p.poleDir[i];
      pole.quaternion.setFromUnitVectors(_b.set(0, -1, 0), _c.set(side * pd.x, pd.y, pd.z).normalize());
      pole.quaternion.premultiply(_q);
    }
  }
}
