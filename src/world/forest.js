// Draws every tree and rock with three detail levels: full model, reduced model, and
// camera-facing cards baked from the full model at start-up.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, varying, vec2, vec3, vec4, float, mix, dot, pow, saturate, smoothstep, normalize, sin, cos, abs, max, select, step,
  positionGeometry, positionPrevious, positionWorld, positionViewDirection, normalGeometry, normalView, cameraViewMatrix, cameraPosition, cameraWorldMatrix, diffuseColor,
  texture, time, uniform, length, cross, uv, mrt, frontFacing, output,
} from 'three/tsl';
import { env } from './atmosphere.js';
import { noiseTexture } from '../fx/textures.js';
import { buildTreeModels } from './tree-models.js';
import { STRIDE, isRock } from './scatter.js';

// Soft-surface lighting shared by trees, rocks and snow props.
export class SoftLighting extends THREE.LightingModel {
  constructor(p) { super(); this.p = p; }
  direct({ lightDirection, lightColor, reflectedLight }) {
    const { soft, ao, through } = this.p;
    const ndl = dot(normalView, lightDirection);
    const hard = saturate(ndl);
    const wrap = saturate(ndl.add(0.4).div(1.4));
    // `through` lets some light pass from behind: backlit needles and thin snow glow.
    const back = pow(saturate(dot(positionViewDirection, lightDirection).negate()), 3.0).mul(through).mul(saturate(ndl.mul(-0.5).add(0.6)));
    const body = vec3(hard).add(vec3(0.22, 0.38, 0.62).mul(wrap.sub(hard.mul(0.9)).max(0).mul(soft)));
    reflectedLight.directDiffuse.addAssign(diffuseColor.rgb.mul(lightColor).mul(body.add(back)).mul(ao.mul(0.5).add(0.5)).mul(1 / Math.PI));
  }
  indirect(builder) {
    const { irradiance, reflectedLight } = builder.context;
    const occ = mix(vec3(0.20, 0.30, 0.46), vec3(1), this.p.ao);
    reflectedLight.indirectDiffuse.addAssign(irradiance.mul(occ).mul(diffuseColor.rgb).mul(1 / Math.PI));
  }
}
export class SoftMaterial extends THREE.NodeMaterial {
  static get type() { return 'SoftMaterial'; }
  constructor() { super(); this.lights = true; this.lightingParams = { soft: float(1), ao: float(1), through: float(0) }; }
  setupLightingModel() { return new SoftLighting(this.lightingParams); }
}

const rotY = (v, s, c) => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));

// Surface colour from the vertex `kind`, shared by models and by the card bake.
const surface = Fn(([kind, shade, tint, nW, p, up]) => {
  const n = texture(noiseTexture, p.xz.mul(0.21).add(p.y.mul(0.13))).b;
  const needles = mix(vec3(0.018, 0.050, 0.030), vec3(0.052, 0.098, 0.042), tint).mul(shade.mul(1.25));
  const snow = vec3(0.88, 0.92, 0.97).mul(shade.mul(0.35).add(0.65));
  const bark = vec3(0.085, 0.058, 0.044).mul(n.mul(0.9).add(0.5));
  const stoneBase = mix(vec3(0.085, 0.083, 0.095), vec3(0.23, 0.21, 0.205), n).mul(tint.mul(0.4).add(0.8));
  const cap = smoothstep(0.40, 0.50, up.mul(0.7).add(nW.y.mul(0.22)).add(n.sub(0.5).mul(0.5)));
  const stone = mix(stoneBase, vec3(0.88, 0.92, 0.97), cap);
  // Loose snow dusts the needles.
  const dust = smoothstep(0.55, 0.95, nW.y.mul(0.65).add(n.mul(0.55))).mul(0.34);
  const leaf = mix(needles, vec3(0.80, 0.86, 0.93), dust);
  const col = select(kind.lessThan(0.5), leaf, select(kind.lessThan(1.5), snow, select(kind.lessThan(2.5), bark, stone)));
  const white = select(kind.lessThan(0.5), dust, select(kind.lessThan(1.5), float(1), select(kind.lessThan(2.5), float(0), cap)));
  return vec4(col, white);
});

function modelMaterial() {
  const m = new SoftMaterial();
  m.side = THREE.DoubleSide;
  const iA = attribute('iA', 'vec4'), iB = attribute('iB', 'vec4'), aC = attribute('aC', 'vec3');
  const s = sin(iB.x), c = cos(iB.x);
  m.positionNode = Fn((builder) => {
    const p = rotY(positionGeometry.mul(iA.w), s, c).toVar();
    const gust = sin(time.mul(1.3).add(iB.z.mul(6.28)).add(iA.x.mul(0.05))).mul(0.6).add(sin(time.mul(3.1).add(iB.z.mul(20.0))).mul(0.25));
    p.x.addAssign(gust.mul(select(aC.x.lessThan(2.5), aC.z, float(0))).mul(env.wind).mul(0.26));
    p.addAssign(iA.xyz);
    if (builder.needsPreviousData()) positionPrevious.assign(p);
    return p;
  })();
  const nW = varying(rotY(normalGeometry, s, c));
  const kind = varying(aC.x), shade = varying(aC.y), tint = varying(iB.y);
  const face = select(frontFacing, float(1), float(-1));
  // Needles keep their sculpted normal on both faces so boughs shade as one soft volume.
  const n = normalize(nW).mul(select(kind.lessThan(2.5), float(1), face)).toVar();
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(n, 0)).xyz);
  const surf = surface(kind, shade, tint, n, positionWorld, varying(aC.z)).toVar();
  m.colorNode = vec4(surf.rgb, 1);
  m.lightingParams = { soft: surf.a, ao: saturate(shade), through: select(kind.lessThan(1.5), mix(float(0.55), float(0.35), surf.a), float(0)) };
  return m;
}

// --- cards -------------------------------------------------------------------

const VIEWS = 4, CELL_W = 128, CELL_H = 256;
const CARD_KINDS = [0, 1, 2, 3, 4, 5];
const CARD_SIZE = { 0: [5.6, 12], 1: [5.2, 14.6], 2: [6.0, 9.4], 3: [2.7, 3.9], 4: [3.4, 8.6], 5: [4.4, 6.4] };

function bakeCards(renderer, models) {
  const W = CARD_KINDS.length * CELL_W, H = VIEWS * CELL_H;
  const mk = () => {
    const rt = new THREE.RenderTarget(W, H, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, samples: 4 });
    rt.texture.anisotropy = 4;
    return rt;
  };
  const rtColor = mk(), rtNormal = mk();
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(0, W, H, 0, -400, 400);
  const aC = attribute('aC', 'vec3');
  const mat = (kind) => { const m = new THREE.NodeMaterial(); m.lights = false; m.fog = false; m.side = THREE.DoubleSide; return m; };
  const nW = varying(uniform(new THREE.Matrix3()).onObjectUpdate(({ object }, self) => { self.value.setFromMatrix4(object.userData.rot); }).mul(normalGeometry));
  const cm = mat();
  const surf = surface(varying(aC.x), varying(aC.y), float(0.5), normalize(nW), positionGeometry.mul(0.9), float(0)).toVar();
  // Alpha is pushed toward 1 so mipmaps thin the crown gradually rather than dissolving it.
  cm.colorNode = vec4(surf.rgb.mul(varying(aC.y).mul(0.35).add(0.65)), 1);
  const nm = mat();
  nm.colorNode = vec4(normalize(nW).mul(0.5).add(0.5), 1);
  const meshes = [];
  CARD_KINDS.forEach((k, ki) => {
    for (let v = 0; v < VIEWS; v++) {
      const mesh = new THREE.Mesh(models[k][0], cm);
      const [sw, sh] = CARD_SIZE[k];
      mesh.rotation.y = (v / VIEWS) * Math.PI * 2;
      mesh.scale.set(CELL_W / sw, CELL_H / sh, CELL_W / sw);
      mesh.position.set((ki + 0.5) * CELL_W, v * CELL_H + (0.25 / sh) * CELL_H, 0);
      mesh.userData.rot = new THREE.Matrix4().makeRotationY(mesh.rotation.y);
      mesh.frustumCulled = false;
      scene.add(mesh); meshes.push(mesh);
    }
  });
  cam.position.z = 0;
  const cc = renderer.getClearColor(new THREE.Color()).clone(), ca = renderer.getClearAlpha();
  const draw = (rt, m, r, g, b) => { for (const x of meshes) x.material = m; renderer.setClearColor(new THREE.Color(r, g, b), 0); renderer.setRenderTarget(rt); renderer.render(scene, cam); };
  // Clear to the mean needle colour so filtered edges do not pick up a dark or light fringe.
  draw(rtColor, cm, 0.10, 0.14, 0.13);
  draw(rtNormal, nm, 0.5, 0.7, 0.8);
  renderer.setRenderTarget(null);
  renderer.setClearColor(cc, ca);
  return { color: rtColor.texture, normal: rtNormal.texture };
}

function cardMaterial(cards) {
  const m = new SoftMaterial();
  m.side = THREE.DoubleSide;
  const iA = attribute('iA', 'vec4'), iB = attribute('iB', 'vec4'); // iB: view, tint, kind column, phase
  const iC = attribute('iC', 'vec2'); // card size
  const toCam = normalize(vec3(cameraPosition.x.sub(iA.x), 0, cameraPosition.z.sub(iA.z)));
  const right = vec3(toCam.z, 0, toCam.x.negate());
  m.positionNode = Fn((builder) => {
    const p = iA.xyz.add(right.mul(positionGeometry.x.mul(iC.x).mul(iA.w))).add(vec3(0, positionGeometry.y.mul(iC.y).sub(0.25).mul(iA.w), 0)).toVar();
    if (builder.needsPreviousData()) positionPrevious.assign(p);
    return p;
  })();
  const cu = varying(vec2(iB.z.add(positionGeometry.x.add(0.5)).div(CARD_KINDS.length), iB.x.add(positionGeometry.y).div(VIEWS)));
  const st = vec2(cu.x, cu.y.oneMinus());
  const col = texture(cards.color, st).toVar();
  const nTex = texture(cards.normal, st).xyz.mul(2).sub(1);
  const vr = varying(right), vf = varying(toCam);
  const n = normalize(vr.mul(nTex.x).add(vec3(0, 1, 0).mul(nTex.y)).add(vf.mul(nTex.z)));
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(n, 0)).xyz);
  const tint = varying(iB.y);
  m.colorNode = vec4(col.rgb.div(max(col.a, 0.25)).mul(tint.mul(0.3).add(0.85)), col.a);
  m.alphaTestNode = float(0.36);
  m.lightingParams = { soft: smoothstep(0.2, 0.7, col.g), ao: float(0.86), through: float(0.3) };
  return m;
}

export const SHADOW_LAYER = 1;

// --- instancing --------------------------------------------------------------

class Batch {
  constructor(scene, geometry, material, cap, card = false) {
    this.cap = cap;
    const g = new THREE.InstancedBufferGeometry();
    g.index = geometry.index;
    for (const k of Object.keys(geometry.attributes)) g.setAttribute(k, geometry.attributes[k]);
    this.A = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.B = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iA', this.A); g.setAttribute('iB', this.B);
    if (card) { this.C = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2).setUsage(THREE.DynamicDrawUsage); g.setAttribute('iC', this.C); }
    g.instanceCount = 0;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
    this.geometry = g;
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.n = 0;
    scene.add(this.mesh);
  }
  add(x, y, z, s, a, b, c, d) {
    if (this.n >= this.cap) return false;
    const k = this.n++ * 4, A = this.A.array, B = this.B.array;
    A[k] = x; A[k + 1] = y; A[k + 2] = z; A[k + 3] = s;
    B[k] = a; B[k + 1] = b; B[k + 2] = c; B[k + 3] = d;
    return true;
  }
  flush() {
    this.geometry.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    for (const a of [this.A, this.B, this.C]) if (a) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
  }
}

export class Forest {
  constructor(scene, renderer, tier) {
    this.tiles = new Map();
    this.tier = tier;
    const models = buildTreeModels();
    const cards = bakeCards(renderer, models);
    const mat = modelMaterial();
    // Shadows are drawn from the reduced models on their own layer, so the detailed trees near
    // the camera are not drawn again for every shadow cascade.
    this.near = {}; this.mid = {}; this.shade = {};
    for (const k of Object.keys(models)) {
      const rock = isRock(+k);
      this.near[k] = new Batch(scene, models[k][0], mat, rock ? 220 : 260);
      this.mid[k] = new Batch(scene, models[k][1], mat, rock ? 1600 : 1100);
      this.near[k].mesh.receiveShadow = this.mid[k].mesh.receiveShadow = true;
      this.shade[k] = new Batch(scene, models[k][1], mat, rock ? 300 : 420);
      this.shade[k].mesh.castShadow = true;
      this.shade[k].mesh.layers.set(SHADOW_LAYER);
    }
    const quad = new THREE.BufferGeometry();
    quad.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    quad.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    this.cards = new Batch(scene, quad, cardMaterial(cards), 22000, true);
    this.last = new THREE.Vector3(1e9, 0, 0);
    this.lastDir = new THREE.Vector3();
    this.dirty = true;
  }

  addTile(t) { this.tiles.set(t.key, t); this.dirty = true; }
  removeTile(t) { this.tiles.delete(t.key); this.dirty = true; }

  update(camera) {
    const p = camera.position;
    const dir = this._d || (this._d = new THREE.Vector3());
    camera.getWorldDirection(dir);
    if (!this.dirty && p.distanceToSquared(this.last) < 9 && dir.dot(this.lastDir) > 0.995) return;
    this.dirty = false;
    this.last.copy(p); this.lastDir.copy(dir);
    const { treeNear, treeMid, treeFar } = this.tier;
    const n2 = treeNear * treeNear, m2 = treeMid * treeMid, f2 = treeFar * treeFar;
    const batches = [...Object.values(this.near), ...Object.values(this.mid), ...Object.values(this.shade), this.cards];
    for (const b of batches) b.n = 0;
    const s2 = (this.tier.shadow.far * 0.9) ** 2;
    const l = Math.hypot(dir.x, dir.z) || 1, fx = dir.x / l, fz = dir.z / l;
    const half = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) + 0.16;
    const cosHalf = Math.cos(Math.min(half, 1.5)), sinHalf = Math.sin(Math.min(half, 1.5));
    for (const t of this.tiles.values()) {
      const s = t.scatter;
      for (let k = 0; k < s.length; k += STRIDE) {
        const x = s[k], z = s[k + 2], dx = x - p.x, dz = z - p.z, d2 = dx * dx + dz * dz;
        if (d2 > f2) continue;
        // Outside the view wedge only nearby trees matter: their shadows can still fall in view.
        if (d2 > 4900) {
          const f = dx * fx + dz * fz, r = Math.abs(dx * fz - dz * fx);
          if (r * cosHalf - f * sinHalf > 8) continue;
        }
        const kind = s[k + 5], scale = s[k + 3];
        if (d2 < s2) this.shade[kind].add(x, s[k + 1], z, scale, s[k + 4], s[k + 6], (s[k + 6] * 7.13) % 1, 0);
        if (d2 < n2 && this.near[kind].add(x, s[k + 1], z, scale, s[k + 4], s[k + 6], (s[k + 6] * 7.13) % 1, 0)) continue;
        if (d2 < m2 || isRock(kind)) {
          if (isRock(kind) && d2 > m2 && scale < 1.1) continue;
          if (this.mid[kind].add(x, s[k + 1], z, scale, s[k + 4], s[k + 6], (s[k + 6] * 7.13) % 1, 0)) continue;
        }
        if (isRock(kind) || kind === 4) continue; // bare snags are too thin to survive as cards
        const c = this.cards;
        const j = c.n;
        if (c.add(x, s[k + 1], z, scale, Math.floor(s[k + 4] / 6.2832 * VIEWS) % VIEWS, s[k + 6], CARD_KINDS.indexOf(kind), 0)) {
          c.C.array[j * 2] = CARD_SIZE[kind][0]; c.C.array[j * 2 + 1] = CARD_SIZE[kind][1];
        }
      }
    }
    for (const b of batches) b.flush();
  }
}
