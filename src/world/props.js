// Course furniture: gates, jumps, piste markers, nets, lift, chalets, start, finish, crystals.
// Everything repeated is instanced and refilled as 100 m cells stream past.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, varying, vec2, vec3, vec4, float, mix, dot, pow, saturate, smoothstep, normalize, sin, cos, abs, max, min, select, step, fract, fwidth, floor, length,
  positionGeometry, positionPrevious, positionWorld, positionViewDirection, normalGeometry, normalView, cameraViewMatrix, texture, time, uniform, mrt, frontFacing, reflect, cameraPosition,
} from 'three/tsl';
import { SoftMaterial } from './forest.js';
import { env, skyColor } from './atmosphere.js';
import { noiseTexture } from '../fx/textures.js';
import { hash2, lerp, smoothstep as sstep, clamp } from '../core/noise.js';
import { snowUniforms } from './snow-material.js';
import { chaletSites } from './scatter.js';

export const GRADE_COLORS = { green: '#1f9d55', blue: '#1261d6', red: '#d81f36', black: '#12161f' };
const RED = [0.80, 0.025, 0.06], BLUE = [0.012, 0.13, 0.78], ORANGE = [1.0, 0.21, 0.02], WOOD = [0.17, 0.085, 0.042], WOOD2 = [0.26, 0.145, 0.075], SNOW = [0.88, 0.92, 0.97], STEEL = [0.20, 0.22, 0.25], DARK = [0.03, 0.035, 0.05], STONE = [0.19, 0.18, 0.18], WARM = [1.0, 0.52, 0.16];

// --- geometry helpers ---------------------------------------------------------

class Shape {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; }
  add(geo, color, glow = 0, m = null, flex = 0) {
    const g = geo.clone();
    if (m) g.applyMatrix4(m);
    const base = this.p.length / 3, P = g.attributes.position, N = g.attributes.normal;
    for (let i = 0; i < P.count; i++) { this.p.push(P.getX(i), P.getY(i), P.getZ(i)); this.n.push(N.getX(i), N.getY(i), N.getZ(i)); this.c.push(color[0], color[1], color[2], glow); }
    if (g.index) for (const k of g.index.array) this.i.push(k + base); else for (let k = 0; k < P.count; k++) this.i.push(k + base);
    return this;
  }
  box(w, h, d, x, y, z, color, glow = 0, rx = 0, ry = 0, rz = 0) { return this.add(new THREE.BoxGeometry(w, h, d), color, glow, new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1))); }
  cyl(r0, r1, h, x, y, z, color, glow = 0, seg = 8, rx = 0, rz = 0) { return this.add(new THREE.CylinderGeometry(r0, r1, h, seg), color, glow, new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz)), new THREE.Vector3(1, 1, 1))); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.c, 4));
    g.setIndex(this.i);
    return g;
  }
}

// Rounded slab of snow, for roofs and tops.
function snowSlab(w, h, d, seg = 6) {
  const g = new THREE.BoxGeometry(w, h, d, seg, 2, seg), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) / (w / 2), y = p.getY(i) / (h / 2), z = p.getZ(i) / (d / 2);
    const e = Math.max(Math.abs(x), Math.abs(z));
    if (y > 0) p.setY(i, (h / 2) * (1 - 0.85 * Math.pow(e, 5)) + 0.05 * h * Math.sin(x * 5 + z * 3));
    p.setX(i, p.getX(i) * (y > 0 ? 0.985 : 1.015)); p.setZ(i, p.getZ(i) * (y > 0 ? 0.985 : 1.015));
  }
  g.computeVertexNormals();
  return g;
}

// --- shared prop material -------------------------------------------------------

// iA = xyz, scale · iB = heading, bend, colour choice, phase
function propMaterial({ instanced = true, cloth = false } = {}) {
  const m = new SoftMaterial();
  m.name = 'props';
  m.side = THREE.DoubleSide;
  const col = varying(attribute('aCol', 'vec4'));
  if (instanced) {
    const iA = attribute('iA', 'vec4'), iB = attribute('iB', 'vec4');
    const s = sin(iB.x), c = cos(iB.x);
    const rot = (v) => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
    m.positionNode = Fn((builder) => {
      const g = positionGeometry.toVar();
      if (cloth) g.z.addAssign(sin(g.x.mul(5.0).add(time.mul(9.0)).add(iB.w.mul(7.0))).mul(0.05).mul(env.wind.add(0.5)).mul(smoothstep(0.0, 0.5, abs(g.x))));
      // Poles bend from the base when a skier brushes them.
      g.z.subAssign(iB.y.mul(g.y).mul(g.y).mul(0.30));
      g.y.subAssign(abs(iB.y).mul(g.y).mul(0.10));
      const p = rot(g.mul(iA.w)).add(iA.xyz);
      if (builder.needsPreviousData()) positionPrevious.assign(p);
      return p;
    })();
    m.normalNode = normalize(cameraViewMatrix.mul(vec4(varying(rot(normalGeometry)), 0)).xyz).mul(select(frontFacing, float(1), float(-1)));
    // Colour choice recolours the red template: 0 as built, 1 blue, 2 passed (green).
    const pick = varying(iB.z);
    const isRed = step(0.5, col.r).mul(step(col.g, 0.1));
    const re = mix(col.rgb, select(pick.lessThan(0.5), col.rgb, select(pick.lessThan(1.5), vec3(...BLUE), vec3(0.03, 0.55, 0.20))), isRed);
    const pulse = varying(iB.w);
    m.colorNode = vec4(re, 1);
    m.emissiveNode = re.mul(col.w).mul(env.lamp.mul(2.4).add(select(pulse.greaterThan(1.5), sin(time.mul(7.0)).mul(0.22).add(0.42), float(0.05))));
  } else {
    m.normalNode = normalView.mul(select(frontFacing, float(1), float(-1)));
    m.colorNode = vec4(col.rgb, 1);
    m.emissiveNode = col.rgb.mul(col.w).mul(env.lamp.mul(1.7).add(0.10));
  }
  const white = smoothstep(0.7, 0.85, min(col.r, col.b));
  m.lightingParams = { soft: white.mul(0.9), ao: float(1), through: cloth ? float(0.6) : white.mul(0.2) };
  return m;
}

class Batch {
  constructor(scene, geometry, material, cap, shadow = true) {
    const g = new THREE.InstancedBufferGeometry();
    g.index = geometry.index;
    for (const k of Object.keys(geometry.attributes)) g.setAttribute(k, geometry.attributes[k]);
    this.A = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.B = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iA', this.A); g.setAttribute('iB', this.B);
    g.instanceCount = 0;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false;
    this.mesh.castShadow = shadow; this.mesh.receiveShadow = shadow;
    this.mesh.visible = false;
    this.cap = cap; this.n = 0; this.g = g;
    scene.add(this.mesh);
  }
  begin() { this.n = 0; }
  add(x, y, z, scale, heading, bend = 0, pick = 0, phase = 0) {
    if (this.n >= this.cap) return -1;
    const k = this.n * 4, A = this.A.array, B = this.B.array;
    A[k] = x; A[k + 1] = y; A[k + 2] = z; A[k + 3] = scale; B[k] = heading; B[k + 1] = bend; B[k + 2] = pick; B[k + 3] = phase;
    return this.n++;
  }
  end() { this.g.instanceCount = this.n; this.mesh.visible = this.n > 0; this.A.needsUpdate = this.B.needsUpdate = true; }
}

// --- models -----------------------------------------------------------------------

function gateFlag() {
  // Giant-slalom flag: a panel stretched between two hinged poles. Built red; recoloured per gate.
  const s = new Shape();
  for (const x of [-0.42, 0.42]) { s.cyl(0.024, 0.024, 1.9, x, 0.85, 0, RED, 0.25, 7); s.cyl(0.030, 0.034, 0.16, x, 0.05, 0, DARK, 0, 7); }
  s.add(new THREE.PlaneGeometry(0.82, 0.74, 6, 3), RED, 0.9, new THREE.Matrix4().makeTranslation(0, 1.30, 0));
  s.box(0.82, 0.09, 0.012, 0, 1.30, 0, SNOW, 0.5);
  return s.build();
}
function markerPole() {
  const s = new Shape();
  s.cyl(0.026, 0.026, 2.5, 0, 1.05, 0, [0.9, 0.35, 0.03], 0, 6);
  s.cyl(0.030, 0.030, 0.30, 0, 2.1, 0, DARK, 0, 6);
  s.box(0.17, 0.20, 0.17, 0, 2.44, 0, WARM, 1.6);
  s.add(snowSlab(0.24, 0.10, 0.24, 2), SNOW, 0, new THREE.Matrix4().makeTranslation(0, 2.59, 0));
  return s.build();
}
function netPanel() {
  const g = new THREE.PlaneGeometry(5, 1.5, 10, 1);
  g.translate(0, 0.72, 0);
  return g;
}
function pylon() {
  const s = new Shape(), H = 11;
  s.cyl(0.24, 0.42, H + 3, 0, H / 2 - 1.5, 0, STEEL, 0, 10);
  s.box(5.4, 0.30, 0.34, 0, H, 0, STEEL); s.box(0.9, 0.5, 0.5, 0, H, 0, DARK);
  for (const x of [-2.4, 2.4]) { s.box(0.18, 0.22, 2.2, x, H + 0.22, 0, DARK); for (const z of [-0.8, -0.27, 0.27, 0.8]) s.cyl(0.17, 0.17, 0.08, x, H + 0.36, z, STEEL, 0, 10, 0, Math.PI / 2); }
  s.add(snowSlab(5.5, 0.22, 0.44), SNOW, 0, new THREE.Matrix4().makeTranslation(0, H + 0.23, 0));
  s.box(0.5, 0.36, 0.12, 0, 3.0, 0.38, [0.9, 0.6, 0.04]);
  return s.build();
}
function chair() {
  // Hangs from y = 0 (the cable).
  const s = new Shape();
  s.cyl(0.03, 0.03, 2.3, 0, -1.15, 0.0, STEEL, 0, 6);
  s.box(1.9, 0.06, 0.06, 0, -2.28, 0.02, STEEL);
  for (const x of [-0.92, 0.92]) { s.cyl(0.022, 0.022, 1.0, x, -2.76, 0.12, STEEL, 0, 5, 0.18); s.cyl(0.018, 0.018, 0.62, x, -3.02, -0.24, STEEL, 0, 5, Math.PI / 2); }
  s.box(1.86, 0.08, 0.50, 0, -3.24, -0.05, DARK); s.box(1.86, 0.56, 0.07, 0, -2.92, 0.22, [0.55, 0.05, 0.07]);
  s.add(snowSlab(1.8, 0.10, 0.46, 3), SNOW, 0, new THREE.Matrix4().makeTranslation(0, -3.16, -0.04));
  return s.build();
}
function chalet() {
  const s = new Shape(), W = 8.4, D = 7.2, H = 3.4, R = 2.9;
  s.box(W + 0.5, 7.0, D + 0.5, 0, -2.6, 0, STONE);
  s.box(W, H, D, 0, 0.9 + H / 2, 0, WOOD);
  for (let y = 1.2; y < 4.2; y += 0.42) { s.box(W + 0.05, 0.035, D + 0.05, 0, y, 0, DARK); }
  // Gables and roof.
  const tri = new THREE.Shape([new THREE.Vector2(-W / 2, 0), new THREE.Vector2(W / 2, 0), new THREE.Vector2(0, R)]);
  const ge = new THREE.ExtrudeGeometry(tri, { depth: D, bevelEnabled: false });
  s.add(ge, WOOD2, 0, new THREE.Matrix4().makeTranslation(0, 0.9 + H, -D / 2));
  const a = Math.atan2(R, W / 2), L = Math.hypot(R, W / 2) + 1.5;
  for (const sx of [-1, 1]) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(sx * (L / 2 - 0.05) * Math.cos(a), 0.9 + H + R - (L / 2) * Math.sin(a) + 0.12, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -sx * a)), new THREE.Vector3(1, 1, 1));
    s.add(new THREE.BoxGeometry(L, 0.16, D + 2.0), DARK, 0, m);
    s.add(snowSlab(L + 0.1, 0.62, D + 2.15, 8), SNOW, 0, m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.36, 0)));
  }
  s.box(0.9, 2.2, 0.9, 2.0, 0.9 + H + R - 0.2, -1.2, STONE); s.add(snowSlab(1.1, 0.3, 1.1, 3), SNOW, 0, new THREE.Matrix4().makeTranslation(2.0, 0.9 + H + R + 1.0, -1.2));
  // Windows, lit from inside, with shutters.
  const win = (x, y, z, ry, w = 0.95, h = 1.0) => {
    const c = Math.cos(ry), n = Math.sin(ry);
    const put = (ox, oy, oz, bw, bh, bd, col, gl) => s.box(bw, bh, bd, x + ox * c + oz * n, y + oy, z - ox * n + oz * c, col, gl, 0, ry);
    put(0, 0, 0.02, w, h, 0.05, WARM, 1.5); put(0, 0, 0.05, w, 0.06, 0.05, WOOD2, 0); put(0, 0, 0.05, 0.06, h, 0.05, WOOD2, 0);
    put(0, h / 2 + 0.06, 0.04, w + 0.24, 0.10, 0.10, WOOD2, 0); put(0, -h / 2 - 0.06, 0.07, w + 0.24, 0.10, 0.18, WOOD2, 0); put(0, -h / 2 + 0.04, 0.10, w + 0.2, 0.10, 0.16, SNOW, 0);
    for (const q of [-1, 1]) put(q * (w / 2 + 0.24), 0, 0.03, 0.40, h, 0.05, [0.32, 0.03, 0.04], 0);
  };
  for (const x of [-2.5, 0, 2.5]) { win(x, 2.7, D / 2, 0); win(x, 2.7, -D / 2, Math.PI); }
  win(0, 5.4, D / 2, 0, 1.2, 1.1); win(0, 5.4, -D / 2, Math.PI, 1.2, 1.1);
  for (const z of [-1.8, 1.8]) { win(W / 2, 2.7, z, Math.PI / 2); win(-W / 2, 2.7, z, -Math.PI / 2); }
  // Balcony.
  for (const q of [-1, 1]) {
    s.box(W + 0.4, 0.14, 1.2, 0, 4.25, q * (D / 2 + 0.6), WOOD2); s.box(W + 0.4, 0.09, 0.09, 0, 5.15, q * (D / 2 + 1.16), WOOD2);
    for (let x = -W / 2; x <= W / 2; x += 0.42) s.box(0.07, 0.85, 0.05, x, 4.70, q * (D / 2 + 1.16), WOOD2);
    s.add(snowSlab(W + 0.4, 0.14, 0.2, 4), SNOW, 0, new THREE.Matrix4().makeTranslation(0, 5.24, q * (D / 2 + 1.16)));
  }
  return s.build();
}
function crystalGeometry() {
  const g = new THREE.OctahedronGeometry(0.30, 0);
  g.scale(0.72, 1.25, 0.72);
  g.deleteAttribute('uv');
  return g;
}

function crystalMaterial() {
  const m = new THREE.NodeMaterial();
  m.name = 'crystal'; m.lights = false; m.fog = true;
  const iA = attribute('iA', 'vec4'), iB = attribute('iB', 'vec4');
  const a = time.mul(1.9).add(iB.w), s = sin(a), c = cos(a);
  const rot = (v) => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
  m.positionNode = Fn((builder) => {
    const p = rot(positionGeometry.mul(iA.w)).add(iA.xyz).add(vec3(0, sin(time.mul(2.4).add(iB.w)).mul(0.09), 0));
    if (builder.needsPreviousData()) positionPrevious.assign(p);
    return p;
  })();
  const n = varying(rot(normalGeometry));
  m.colorNode = Fn(() => {
    const N = normalize(n), v = normalize(positionWorld.sub(cameraPosition));
    const f = pow(saturate(dot(N, v).negate()).oneMinus(), 2.0);
    const r = reflect(v, N);
    const sky = skyColor(normalize(vec3(r.x, max(r.y, 0.03), r.z)));
    const core = mix(vec3(0.05, 0.50, 0.95), vec3(0.45, 1.0, 1.0), saturate(N.y.mul(0.5).add(0.5)));
    const glint = pow(saturate(dot(r, env.sunDir)), 60.0).mul(6.0);
    return vec4(core.mul(env.lamp.mul(0.5).add(1.05)).add(sky.mul(f.mul(0.6).add(0.15))).add(vec3(0.5, 0.9, 1.0).mul(f).mul(0.7)).add(env.sunColor.mul(glint)), 1);
  })();
  return m;
}

function netMaterial() {
  const m = new SoftMaterial();
  m.name = 'net'; m.side = THREE.DoubleSide;
  const iA = attribute('iA', 'vec4'), iB = attribute('iB', 'vec4');
  const s = sin(iB.x), c = cos(iB.x);
  const g = positionGeometry;
  // iB.y / iB.z carry the ground height difference at each end so panels follow the slope.
  const along = g.x.div(5).add(0.5);
  m.positionNode = Fn((builder) => {
    const sag = sin(along.mul(Math.PI)).mul(-0.10).mul(step(0.8, g.y));
    const p = vec3(g.x.mul(c), g.y.add(sag).add(mix(iB.y, iB.z, along)), g.x.mul(s.negate())).add(iA.xyz);
    if (builder.needsPreviousData()) positionPrevious.assign(p);
    return p;
  })();
  const q = varying(vec2(g.x, g.y));
  const line = (v, w) => { const f = fwidth(v).max(1e-4); const d = abs(fract(v.sub(0.5)).sub(0.5)); return smoothstep(f.mul(0.75).add(w), f.mul(0.2).add(w.mul(0.5)), d).mul(min(float(1), w.mul(2.4).div(f).add(0.38))); };
  const u = q.x.add(q.y).mul(4.2), v = q.x.sub(q.y).mul(4.2);
  const mesh = max(line(u, float(0.075)), line(v, float(0.075)));
  const band = max(smoothstep(0.045, 0.03, abs(q.y.sub(1.44))), smoothstep(0.045, 0.03, abs(q.y.add(0.0))));
  const post = smoothstep(0.045, 0.03, abs(abs(q.x).sub(2.47)));
  m.colorNode = vec4(mix(vec3(...ORANGE), vec3(0.75, 0.04, 0.05), max(band, post)), max(max(mesh.mul(0.95), band), post));
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(varying(vec3(s, 0.25, c)), 0)).xyz);
  m.transparent = false;
  m.alphaTestNode = float(0.36);
  m.lightingParams = { soft: float(0), ao: float(1), through: float(0.8) };
  m.emissiveNode = vec3(...ORANGE).mul(env.lamp).mul(0.10);
  return m;
}

function discMaterial(atlas) {
  const m = new SoftMaterial();
  m.name = 'disc'; m.side = THREE.DoubleSide;
  const iA = attribute('iA', 'vec4'), iB = attribute('iB', 'vec4'); // iB: heading, atlas column, atlas row
  const s = sin(iB.x), c = cos(iB.x), g = positionGeometry;
  m.positionNode = Fn((builder) => {
    const p = vec3(g.x.mul(c).add(g.z.mul(s)), g.y, g.z.mul(c).sub(g.x.mul(s))).mul(iA.w).add(iA.xyz);
    if (builder.needsPreviousData()) positionPrevious.assign(p);
    return p;
  })();
  const st = varying(vec2(iB.y.add(g.x.add(0.5)).div(8), float(1).sub(iB.z.add(float(0.5).sub(g.y)).div(8))));
  const t = texture(atlas, st);
  m.colorNode = vec4(t.rgb, t.a);
  m.alphaTestNode = float(0.5);
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(varying(vec3(s, 0, c)), 0)).xyz).mul(select(frontFacing, float(1), float(-1)));
  m.emissiveNode = t.rgb.mul(env.lamp.mul(0.75).add(0.06));
  m.lightingParams = { soft: float(0), ao: float(1), through: float(0) };
  return m;
}

const cssFont = (weight, size) => `${weight} ${size}px Archivo, "Helvetica Neue", Arial, sans-serif`;
function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

// --- props ---------------------------------------------------------------------------

export class Props {
  constructor(scene, snowMaterial) {
    this.scene = scene;
    this.snow = snowMaterial;
    const mat = propMaterial(), cloth = propMaterial({ cloth: true });
    this.staticMat = propMaterial({ instanced: false });
    this.gates = new Batch(scene, gateFlag(), cloth, 24);
    this.poles = new Batch(scene, markerPole(), mat, 90);
    this.discTex = canvasTexture(1024, 1024, () => {});
    const dg = new THREE.PlaneGeometry(1, 1);
    this.discs = new Batch(scene, dg, discMaterial(this.discTex), 90);
    this.nets = new Batch(scene, netPanel(), netMaterial(), 420);
    this.pylons = new Batch(scene, pylon(), mat, 14);
    this.chairs = new Batch(scene, chair(), mat, 90);
    this.chalets = new Batch(scene, chalet(), mat, 14);
    this.crystalMesh = new Batch(scene, crystalGeometry(), crystalMaterial(), 220, false);
    this.kickers = new Map();
    this.kickerPaint = new Map();
    this.cables = null;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.lights = [];
    this.v = new THREE.Vector3();
  }

  setCourse(course, def) {
    this.course = course; this.def = def;
    this.cell = null;
    // Batches a course does not use are never refilled, so empty them all here.
    for (const b of [this.gates, this.poles, this.discs, this.nets, this.pylons, this.chairs, this.chalets, this.crystalMesh]) { b.begin(); b.end(); }
    for (const m of this.kickers.values()) { this.scene.remove(m.snow, m.paint); m.snow.geometry.dispose(); m.paint.geometry.dispose(); }
    this.kickers.clear();
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    this.group.clear();
    this.gateState = new Map();
    this.taken = new Set();
    this.drawDiscs(def);
    this.lift = !course.endless && course.liftSide !== 0;
    this.chaletList = [];
    if (!course.endless) { this.buildStart(def); this.buildFinish(def); this.placeChalets(); }
    this.time = 0;
  }

  drawDiscs(def) {
    const c = this.discTex.image, x = c.getContext('2d'), S = 128;
    x.clearRect(0, 0, c.width, c.height);
    const color = GRADE_COLORS[def.grade] || '#d81f36';
    for (let i = 0; i < 64; i++) {
      const cx = (i % 8) * S + S / 2, cy = Math.floor(i / 8) * S + S / 2;
      x.fillStyle = '#ffffff'; x.beginPath(); x.arc(cx, cy, 62, 0, 7); x.fill();
      x.fillStyle = color; x.beginPath(); x.arc(cx, cy, 55, 0, 7); x.fill();
      x.fillStyle = '#ffffff'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.font = cssFont(800, i > 9 ? 62 : 74); x.fillText(String(i), cx, cy + 4);
    }
    this.discTex.needsUpdate = true;
  }

  ground(x, z) { return this.course.height(x, z); }

  // --- streamed cells ---
  update(dt, s, camera) {
    const c = this.course;
    if (!c) return;
    this.time += dt;
    const cell = Math.floor(s / 25);
    if (cell !== this.cell) { this.cell = cell; this.refill(s); }
    this.animateGates(dt);
    if (this.lift) this.moveChairs(s);
    this.fillCrystals(s);
    if (env.lamp.value > 0) this.nightLights(s);
  }

  refill(s) {
    const c = this.course, near = s - 70, far = s + 720;
    // Kickers.
    const keep = new Set();
    this.activeGates = [];
    for (let i = Math.max(0, Math.floor(near / 100)); i <= Math.floor(far / 100); i++) {
      const f = c.features(i);
      for (const k of f.kickers) { keep.add(k.id); if (!this.kickers.has(k.id)) this.kickers.set(k.id, this.buildKicker(k)); }
      for (const g of f.gates) if (g.s > near && g.s < s + 520) this.activeGates.push(g);
    }
    for (const [id, m] of this.kickers) if (!keep.has(id)) { this.scene.remove(m.snow, m.paint); m.snow.geometry.dispose(); m.paint.geometry.dispose(); this.kickers.delete(id); }

    // Piste markers every 50 m on both sides, numbered down to the finish as on a real piste.
    this.poles.begin(); this.discs.begin();
    const L = c.length;
    for (let m = Math.max(1, Math.ceil(near / 50)); m * 50 < Math.min(far, c.endless ? far : L - 20); m++) {
      const ms = m * 50, W = c.width(ms) + 1.6, cx = c.center(ms), z = -ms;
      const num = c.endless ? m % 64 : Math.ceil((L - ms) / 50);
      for (const side of [-1, 1]) {
        const x = cx + side * W, y = this.ground(x, z);
        this.poles.add(x, y, z, 1, 0, 0, 0, 0);
        this.discs.add(x, y + 1.72, z + 0.06, 0.62, 0, num % 8, Math.floor(num / 8), 0);
      }
    }
    this.poles.end(); this.discs.end();

    // Nets where the ground falls away.
    this.nets.begin();
    for (let q = Math.max(0, Math.floor(near / 5)); q * 5 < s + 420; q++) {
      const a = q * 5, b = a + 5;
      if (a < 20 || (!c.endless && b > L - 5)) continue;
      for (const side of [-1, 1]) {
        const ch = side < 0 ? 'sideL' : 'sideR';
        if (c.sample(ch, a) > -0.30 || c.sample(ch, b) > -0.30) continue;
        const xa = c.center(a) + side * (c.width(a) + 3), xb = c.center(b) + side * (c.width(b) + 3);
        const ya = this.ground(xa, -a), yb = this.ground(xb, -b), mx = (xa + xb) / 2, mz = -(a + b) / 2;
        const heading = Math.atan2(b - a, xb - xa);
        this.nets.add(mx, 0, mz, Math.hypot(xb - xa, 5) / 5, heading, ya, yb, 0);
      }
    }
    this.nets.end();

    // Chalets.
    this.chalets.begin();
    for (const h of this.chaletList) if (h.s > near - 40 && h.s < far + 200) this.chalets.add(h.x, h.y, h.z, h.scale, h.heading, 0, 0, 0);
    this.chalets.end();

    if (this.lift) this.placePylons(near, far);
  }

  // --- gates ---
  gate(index) { let g = this.gateState.get(index); if (!g) { g = { bend: [0, 0], v: [0, 0], state: 0 }; this.gateState.set(index, g); } return g; }

  animateGates(dt) {
    this.gates.begin();
    for (const g of (this.hideGates ? [] : this.activeGates) || []) {
      const st = this.gate(g.index), c = this.course;
      const x = c.center(g.s) + g.d, z = -g.s;
      for (const i of [0, 1]) {
        st.v[i] += (-260 * st.bend[i] - 7 * st.v[i]) * dt; st.bend[i] += st.v[i] * dt;
        const px = x + (i ? 1 : -1) * (g.half + 0.42);
        this.gates.add(px, this.ground(px, z), z, 1.12, 0, clamp(st.bend[i], -1.6, 1.6), st.state === 1 ? 2 : g.index % 2, g.index === this.nextGate ? 2 : 0.3 + i);
      }
    }
    this.gates.end();
  }
  hitPole(index, side) { const g = this.gate(index); g.v[side] += 22; }
  passGate(index, ok) { this.gate(index).state = ok ? 1 : 3; }

  // --- crystals ---
  fillCrystals(s) {
    const c = this.course, b = this.crystalMesh;
    b.begin();
    this.liveCrystals = this.liveCrystals || [];
    this.liveCrystals.length = 0;
    for (let i = Math.max(0, Math.floor((s - 12) / 100)); i <= Math.floor((s + 300) / 100); i++) {
      const list = c.features(i).crystals;
      for (let k = 0; k < list.length; k++) {
        const q = list[k];
        if (q.s < s - 10 || q.s > s + 300) continue;
        const id = i * 100 + k;
        if (this.taken.has(id)) continue;
        if (q.y === undefined) { q.x = c.center(q.s) + q.d; q.y = c.ground(q.x, -q.s) + q.lift; }
        b.add(q.x, q.y, -q.s, 1, 0, 0, 0, q.s * 0.35);
        if (q.s < s + 8) this.liveCrystals.push({ id, x: q.x, y: q.y, z: -q.s });
      }
    }
    b.end();
  }

  // Returns crystals touched by a body at p moving since the last frame.
  collect(p, prev) {
    const got = [];
    for (const q of this.liveCrystals || []) {
      if (this.taken.has(q.id)) continue;
      const zlo = Math.min(p.z, prev.z) - 1.2, zhi = Math.max(p.z, prev.z) + 1.2;
      if (q.z < zlo || q.z > zhi) continue;
      if (Math.abs(q.x - p.x) < 1.75 && Math.abs(q.y - (p.y + 0.9)) < 2.1) { this.taken.add(q.id); got.push(q); }
    }
    return got;
  }

  // --- jump ramps ---
  buildKicker(k) {
    const c = this.course, x0 = c.center(k.s) + k.d, hw = k.width / 2 + 0.95, NX = 18, NZ = 26;
    const p = [], H = [], N = [], M = [], idx = [], n = {};
    const put = (x, z, y, nx, ny, nz) => { p.push(x - x0, 0, z + k.s); H.push(y, y, 5.4 * 0.25 + (x - x0)); const l = 32767 / Math.hypot(nx, ny, nz); N.push(nx * l, ny * l, nz * l, 0); M.push(150, 255, 255, 255); return p.length / 3 - 1; };
    for (let j = 0; j <= NZ; j++) {
      const s = k.s + (j / NZ) * (k.len - 0.001);
      for (let i = 0; i <= NX; i++) {
        const x = x0 - hw + (i / NX) * hw * 2;
        const e = 0.12;
        const up = c.ground(x, -s), hx = c.ground(x - e, -s) - c.ground(x + e, -s), hz = (up - c.ground(x, -s + e)) * 2;
        put(x, -s, up + 0.015, hx, 2 * e, hz);
      }
    }
    const W = NX + 1;
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const a = j * W + i; idx.push(a, a + 1, a + W + 1, a, a + W + 1, a + W); }
    // Lip face.
    const top = NZ * W, z = -(k.s + k.len);
    const lo = [], hi = [];
    for (let i = 0; i <= NX; i++) { const x = x0 - hw + (i / NX) * hw * 2; hi.push(put(x, z, H[(top + i) * 3], 0, 0.25, -1)); lo.push(put(x, z - 0.25, c.height(x, z - 0.25) - 0.1, 0, 0.35, -1)); }
    for (let i = 0; i < NX; i++) idx.push(hi[i], hi[i + 1], lo[i + 1], hi[i], lo[i + 1], lo[i]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('aH', new THREE.Float32BufferAttribute(H, 3));
    g.setAttribute('aN', new THREE.BufferAttribute(new Int16Array(N), 4, true));
    g.setAttribute('aM', new THREE.BufferAttribute(new Uint8Array(M), 4, true));
    g.setIndex(idx);
    const ym = c.height(x0, -k.s - k.len / 2);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, ym, -k.len / 2), k.len + 4);
    const snow = new THREE.Mesh(g, this.snow);
    snow.material.side = THREE.DoubleSide;
    snow.position.set(x0, 0, -k.s); snow.receiveShadow = true; snow.castShadow = true;
    snow.userData.morph = new THREE.Vector2(1e6, 1e6 + 1);

    // Blue dye: both edges, the lip, and chevrons pointing down the ramp; flags at the lip.
    const S = new Shape(), strip = (pts, w) => {
      const q = [], id = [];
      pts.forEach(([u, v], i) => {
        const [un, vn] = pts[Math.min(i + 1, pts.length - 1)], [up, vp] = pts[Math.max(i - 1, 0)];
        const l = Math.hypot(un - up, vn - vp) || 1, du = (un - up) / l, dv = (vn - vp) / l;
        for (const q2 of [-1, 1]) { const uu = u + dv * w * q2, vv = v - du * w * q2; const X = x0 + vv, Z = -(k.s + Math.min(uu, k.len - 0.02)); q.push(X - x0, c.ground(X, Z) + 0.045, Z + k.s); }
        if (i) { const b = i * 2; id.push(b - 2, b - 1, b, b - 1, b + 1, b); }
      });
      const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(q, 3)); gg.setIndex(id); gg.computeVertexNormals();
      for (let i = 0; i < gg.attributes.normal.count; i++) if (gg.attributes.normal.getY(i) < 0) gg.attributes.normal.setXYZ(i, -gg.attributes.normal.getX(i), -gg.attributes.normal.getY(i), -gg.attributes.normal.getZ(i));
      S.add(gg, [0.01, 0.16, 0.72], 0.8);
    };
    const e = k.width / 2 - 0.25, seq = (a, b, m) => Array.from({ length: m + 1 }, (_, i) => a + ((b - a) * i) / m);
    for (const v of [-e, e]) strip(seq(0.3, k.len, 14).map((u) => [u, v]), 0.09);
    strip(seq(-e, e, 10).map((v) => [k.len - 0.16, v]), 0.13);
    for (const u0 of [0.34, 0.56, 0.78]) strip(seq(-1.3, 1.3, 8).map((v) => [k.len * u0 + 0.9 - Math.abs(v) * 0.75, v]), 0.10);
    for (const q of [-1, 1]) {
      const X = x0 + q * (k.width / 2 + 0.55), Z = -(k.s + k.len - 0.3), y = c.ground(X, Z);
      S.cyl(0.03, 0.03, 2.3, X - x0, y + 1.0, Z + k.s, ORANGE, 0.4, 6);
      S.box(0.05, 0.42, 0.62, X - x0, y + 1.9, Z + k.s + 0.33, ORANGE, 0.9);
    }
    const paint = new THREE.Mesh(S.build(), this.staticMat);
    paint.position.copy(snow.position); paint.castShadow = false; paint.receiveShadow = true;
    this.scene.add(snow, paint);
    return { snow, paint };
  }

  // --- start, finish, chalets, lift ---
  banner(text, w, h, color, repeat = 1) {
    const tex = canvasTexture(2048, Math.round((2048 * h) / w), (x, W, H) => {
      x.fillStyle = color; x.fillRect(0, 0, W, H);
      x.fillStyle = 'rgba(255,255,255,.14)';
      for (let i = -4; i < 28; i++) { x.beginPath(); x.moveTo(i * 120, H); x.lineTo(i * 120 + 46, H); x.lineTo(i * 120 + 46 + H * 0.5, 0); x.lineTo(i * 120 + H * 0.5, 0); x.fill(); }
      x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.font = cssFont(900, H * 0.78);
      if ('fontStretch' in x) x.fontStretch = 'expanded';
      for (let i = 0; i < repeat; i++) x.fillText(text, (W * (i + 0.5)) / repeat, H * 0.55, (W * 0.92) / repeat);
    });
    const m = new SoftMaterial();
    const t = texture(tex);
    m.colorNode = vec4(t.rgb, 1); m.emissiveNode = t.rgb.mul(env.lamp.mul(0.7).add(0.05));
    m.lightingParams = { soft: float(0), ao: float(1), through: float(0.3) };
    // Printed on both sides, so it reads the right way round from below too.
    const front = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m), back = new THREE.Mesh(front.geometry, m);
    back.rotation.y = Math.PI; back.position.z = -0.02;
    front.add(back);
    return front;
  }

  buildStart(def) {
    const c = this.course, s0 = 1.5, x = c.center(s0), z = -s0, y = c.height(x, z);
    const S = new Shape();
    for (const q of [-1, 1]) { S.box(0.34, 6.2, 0.34, q * 3.6, 2.1, 0, WOOD); S.box(0.24, 0.24, 2.0, q * 3.6, 4.6, 0.7, WOOD2, 0, 0.7); S.box(0.26, 0.34, 0.26, q * 3.6, 3.2, -0.34, WARM, 1.6); }
    S.box(8.4, 0.36, 0.42, 0, 5.2, 0, WOOD); S.box(8.8, 0.14, 2.6, 0, 5.62, 0.4, WOOD2, 0, 0.12);
    S.add(snowSlab(9.0, 0.5, 2.8, 8), SNOW, 0, new THREE.Matrix4().makeRotationX(0.12).setPosition(0, 5.92, 0.4));
    // Rope rails leading to the gate.
    for (const q of [-1, 1]) for (let i = 0; i < 5; i++) { const pz = 1.5 + i * 2.6, px = q * (2.3 + i * 0.25), gy = c.height(x + px, z + pz) - y; S.cyl(0.05, 0.05, 1.3, px, gy + 0.5, pz, WOOD2, 0, 6); if (i) S.box(0.03, 0.03, 2.65, q * (2.3 + (i - 0.5) * 0.25), gy + 0.98 - 0.5, pz - 1.3, RED, 0, 0.38); }
    const m = new THREE.Mesh(S.build(), this.staticMat);
    m.position.set(x, y, z); m.castShadow = m.receiveShadow = true;
    const b = this.banner(def.name, 6.8, 0.95, GRADE_COLORS[def.grade]);
    b.position.set(x, y + 4.45, z + 0.10); b.castShadow = true;
    this.group.add(m, b);
  }

  buildFinish(def) {
    const c = this.course, s0 = c.length, x = c.center(s0), z = -s0, y = c.height(x, z), W = Math.min(c.width(s0) - 4, 15);
    const S = new Shape();
    // Truss arch.
    const post = (px) => { for (const [a, b] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) S.cyl(0.06, 0.06, 9, px + a, 3.2, b, STEEL, 0, 6); for (let i = 0; i < 9; i++) S.box(0.95, 0.05, 0.05, px, -0.6 + i, 0.4, STEEL, 0, 0, 0, i % 2 ? 0.75 : -0.75); S.box(1.5, 0.8, 1.5, px, -0.1, 0, DARK); };
    post(-W); post(W);
    for (const yy of [6.6, 7.9]) for (const zz of [-0.4, 0.4]) S.box(W * 2 + 1, 0.10, 0.10, 0, yy, zz, STEEL);
    for (let i = 0; i < W * 2; i++) S.box(0.06, 1.7, 0.06, -W + 0.5 + i, 7.25, 0.4, STEEL, 0, 0, 0, i % 2 ? 0.62 : -0.62);
    S.add(snowSlab(W * 2 + 1.4, 0.35, 1.2, 10), SNOW, 0, new THREE.Matrix4().makeTranslation(0, 8.1, 0));
    for (let i = -4; i <= 4; i++) S.box(0.34, 0.20, 0.3, (i * W) / 4.6, 6.42, 0.5, [1, 0.93, 0.8], 2.2);
    // Dye line on the snow, chequered.
    for (let i = 0; i < W * 2; i++) for (let j = 0; j < 2; j++) { const px = -W + 0.5 + i, pz = -0.5 + j; const gy = c.height(x + px, z + pz) - y; S.box(1, 0.03, 1, px, gy + 0.02, pz, (i + j) % 2 ? [0.85, 0.03, 0.07] : SNOW, 0.2, Math.atan(0.12)); }
    // Crowd fence with flags funnelling to the run-out.
    for (const q of [-1, 1]) for (let i = 0; i < 16; i++) {
      const pz = 34 - i * 6, px = q * (W + 3 + Math.max(0, pz) * 0.12), gy = c.height(x + px, z + pz) - y;
      S.box(0.10, 1.15, 5.7, px, gy + 0.55, pz, i % 2 ? RED : [0.012, 0.13, 0.78], 0.35);
      S.cyl(0.035, 0.035, 5, px + q * 0.3, gy + 2.2, pz + 3, STEEL, 0, 6);
      S.box(0.03, 0.85, 1.35, px + q * 0.3, gy + 4.2, pz + 2.3, i % 3 === 0 ? [1.0, 0.60, 0.02] : i % 3 === 1 ? RED : SNOW, 0.45);
    }
    const m = new THREE.Mesh(S.build(), this.staticMat);
    m.position.set(x, y, z); m.castShadow = m.receiveShadow = true;
    const b = this.banner('Finish', W * 1.96, 1.55, '#0c1d38', 3);
    b.position.set(x, y + 7.25, z + 0.58); b.castShadow = true;
    this.group.add(m, b);
    this.finishPos = new THREE.Vector3(x, y, z); this.finishW = W;
  }

  placeChalets() {
    const c = this.course;
    this.chaletList = chaletSites(c).map((h) => {
      let y = c.height(h.x, h.z);
      for (const [a, b] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) y = Math.max(y, c.height(h.x + a, h.z + b) - 0.6);
      return { ...h, y: y - 0.55 };
    });
  }

  liftX(s) { const c = this.course; return c.center(s) + c.liftSide * (c.width(s) + 15); }
  liftPoints() {
    if (this._lp && this._lp.course === this.course) return this._lp.list;
    const c = this.course, list = [];
    for (let s = -40; s < c.length + 60; s += 78) { const x = this.liftX(s); list.push({ x, z: -s, y: c.height(x, -s) + 11.36, s }); }
    this._lp = { course: c, list };
    return list;
  }
  placePylons(near, far) {
    const pts = this.liftPoints();
    this.pylons.begin();
    pts.forEach((p, i) => { if (p.s < near - 60 || p.s > far) return; const q = pts[Math.min(i + 1, pts.length - 1)], r = pts[Math.max(0, i - 1)]; this.pylons.add(p.x, p.y - 11.36, p.z, 1, Math.atan2(-(q.x - r.x), -(q.z - r.z)), 0, 0, 0); });
    this.pylons.end();
    if (!this.cableFor || this.cableFor !== this.course) {
      this.cableFor = this.course;
      const v = [], id = [], nn = [], cc = [];
      for (const side of [-2.4, 2.4]) {
        const base0 = v.length / 3; let n = 0;
        for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < 12; j++) {
          const q = this.cableAt(i + j / 12, side);
          for (let e = 0; e < 3; e++) { const a = (e / 3) * 6.283; v.push(q.x + Math.cos(a) * 0.03, q.y + Math.sin(a) * 0.03, q.z); nn.push(Math.cos(a), Math.sin(a), 0); cc.push(...DARK, 0); }
          if (n) for (let e = 0; e < 3; e++) { const b = base0 + n * 3, f = (e + 1) % 3; id.push(b - 3 + e, b + e, b + f, b - 3 + e, b + f, b - 3 + f); }
          n++;
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3)); g.setAttribute('aCol', new THREE.Float32BufferAttribute(cc, 4)); g.setIndex(id);
      const m = new THREE.Mesh(g, this.staticMat); m.frustumCulled = false;
      this.group.add(m);
    }
  }
  cableAt(t, side) {
    const pts = this.liftPoints(), i = clamp(Math.floor(t), 0, pts.length - 2), f = t - i, a = pts[i], b = pts[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz);
    return { x: lerp(a.x, b.x, f) + (-dz / l) * side, y: lerp(a.y, b.y, f) - 4 * f * (1 - f) * 2.1 + 0.2, z: lerp(a.z, b.z, f) + (dx / l) * side, h: Math.atan2(-dx, -dz) };
  }
  moveChairs(s) {
    const pts = this.liftPoints(), per = 0.30, move = (this.time * 0.045) % per;
    const t0 = Math.max(0, (s + 40 - 90) / 78), t1 = Math.min(pts.length - 1.001, (s + 40 + 560) / 78);
    this.chairs.begin();
    for (const side of [-2.4, 2.4]) for (let k = Math.floor(t0 / per); k * per < t1; k++) {
      const t = k * per + (side > 0 ? move : per - move);
      if (t < t0 || t > t1) continue;
      const q = this.cableAt(t, side);
      this.chairs.add(q.x, q.y, q.z, 1, side > 0 ? q.h : q.h + Math.PI, 0, 0, 0);
    }
    this.chairs.end();
  }

  // Feeds the snow shader the six closest lights: the next gates, then marker lanterns.
  nightLights(s) {
    const g = snowUniforms.glow.array, col = snowUniforms.glowColor.array, c = this.course;
    let n = 0;
    const put = (x, y, z, r, cr, cg, cb, p) => { if (n < 6) { g[n].set(x, y, z, r); col[n].set(cr, cg, cb, p); n++; } };
    for (const a of this.activeGates || []) {
      if (a.s < s - 4 || a.s > s + 130 || n >= 4) continue;
      const x = c.center(a.s) + a.d, z = -a.s, k = a.index % 2;
      for (const q of [-1, 1]) put(x + q * a.half, c.height(x + q * a.half, z) + 1.3, z, 17, k ? 0.05 : 1, k ? 0.25 : 0.08, k ? 1 : 0.12, 2.3);
    }
    for (let m = Math.floor(s / 50); n < 6 && m < s / 50 + 4; m++) {
      if (m < 1) continue;
      for (const q of [-1, 1]) { const ms = m * 50, x = c.center(ms) + q * (c.width(ms) + 1.6); put(x, c.height(x, -ms) + 2.4, -ms, 19, 1, 0.55, 0.2, 1.6); }
    }
    while (n < 6) { g[n].set(0, -9999, 0, 1); col[n].set(0, 0, 0, 0); n++; }
  }
}
