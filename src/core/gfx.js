// Renderer, post-processing chain and dynamic resolution.
import * as THREE from 'three/webgpu';
import {
  Fn, pass, mrt, output, velocity, normalView, uniform, uv, vec2, vec3, vec4, float, mix, dot, pow, saturate, smoothstep, max, min, length,
  sRGBTransferOETF, screenUV, fract, sin, time, Loop, int, convertToTexture, interleavedGradientNoise, screenCoordinate, luminance, normalize, packNormalToRGB, unpackRGBToNormal, sample, step, abs,
} from 'three/tsl';
import { bloom } from '../../vendor/three/addons/tsl/display/BloomNode.js';
import { ao } from '../../vendor/three/addons/tsl/display/GTAONode.js';
import { taau } from '../../vendor/three/addons/tsl/display/TAAUNode.js';
import { TIERS } from './quality.js';

export const fx = {
  exposure: uniform(1), saturation: uniform(1), contrast: uniform(1),
  tint: uniform(new THREE.Vector3(1, 1, 1)), shadowTint: uniform(new THREE.Vector3(1, 1, 1)),
  speed: uniform(0),        // 0..1 edge streaking
  boost: uniform(0),        // 0..1 flow boost look
  frost: uniform(0),        // 0..1 powder on the lens
  fade: uniform(0),         // 0..1 to white
  sunScreen: uniform(new THREE.Vector3(0.5, 0.5, 0)), // uv + visibility
  shaftColor: uniform(new THREE.Vector3(1, 1, 1)),
  aspect: uniform(1),
  blur: uniform(1),
};

// ACES-style shoulder with less of its contrast, so sunlit snow keeps texture near white.
const filmic = Fn(([x0]) => {
  const x = x0.mul(0.72);
  return saturate(x.mul(x.mul(2.35).add(0.06)).div(x.mul(x.mul(2.18).add(0.62)).add(0.115)));
});

export class Gfx {
  constructor(canvas) {
    this.canvas = canvas;
    this.dynamicScale = 1;
  }

  async init({ forceWebGL = false } = {}) {
    try {
      this.renderer = new THREE.WebGPURenderer({ canvas: this.canvas, antialias: false, forceWebGL, powerPreference: 'high-performance' });
      await this.renderer.init();
    } catch (e) { throw new Error('No WebGPU adapter or WebGL 2 context', { cause: e }); }
    this.isWebGPU = this.renderer.backend.isWebGPUBackend === true;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = true;
  }

  setTier(name) { this.tierName = name; this.tier = TIERS[name]; }

  resize(w, h) {
    this.width = Math.max(1, w); this.height = Math.max(1, h);
    const t = this.tier;
    let r = Math.min(devicePixelRatio || 1, t.maxRatio);
    const px = this.width * this.height * r * r;
    if (px > t.maxPixels) r *= Math.sqrt(t.maxPixels / px);
    // Tiers without temporal upscaling shed load through output resolution instead.
    if (!t.taa) r *= this.dynamicScale;
    this.renderer.setPixelRatio(r);
    this.renderer.setSize(this.width, this.height, false);
    fx.aspect.value = this.width / this.height;
    if (this.scenePass && t.taa) this.scenePass.setResolutionScale(t.scale * this.dynamicScale);
  }

  setDynamicScale(s) {
    if (Math.abs(s - this.dynamicScale) < 0.01) return;
    this.dynamicScale = s;
    this.resize(this.width, this.height);
  }

  applyEnvironment(p) {
    fx.exposure.value = p.exposure; fx.saturation.value = p.saturation; fx.contrast.value = p.contrast;
    fx.tint.value.set(...p.tint); fx.shadowTint.value.set(...p.shadowTint);
    fx.shaftColor.value.set(...p.sun).multiplyScalar(p.glow * (p.aurora ? 0.1 : 1));
  }

  buildPipeline(scene, camera) {
    const t = this.tier;
    this.camera = camera;
    if (this.pipeline) { this.pipeline.dispose(); for (const n of this.nodes) n.dispose(); }
    this.nodes = [];
    const scenePass = pass(scene, camera, { samples: t.taa ? 0 : t.msaa });
    this.scenePass = scenePass;
    this.nodes.push(scenePass);
    const targets = { output };
    if (t.taa) targets.velocity = velocity;
    if (t.ao) targets.normal = packNormalToRGB(normalView);
    if (t.taa || t.ao) {
      // Transparent materials output alpha 0 here, which keeps the motion and normals behind them.
      const m = mrt(targets), keep = new THREE.BlendMode(THREE.NormalBlending);
      scenePass.setMRT(m.setBlendMode('velocity', keep).setBlendMode('normal', keep));
    }
    if (t.ao) scenePass.getTexture('normal').type = THREE.UnsignedByteType;
    if (t.taa) scenePass.setResolutionScale(t.scale * this.dynamicScale);

    const color = scenePass.getTextureNode('output');
    const depth = scenePass.getTextureNode('depth');
    let hdr = color;

    if (t.ao) {
      const n = scenePass.getTextureNode('normal');
      const aoPass = ao(depth, sample((u) => unpackRGBToNormal(n.sample(u).rgb)), camera);
      this.nodes.push(aoPass);
      aoPass.resolutionScale = 0.5;
      aoPass.radius.value = 1.1;
      aoPass.scale.value = 1.15;
      aoPass.samples.value = t.order > 2 ? 14 : 8;
      aoPass.useTemporalFiltering = t.taa;
      const occ = aoPass.getTextureNode().r;
      // Distant occlusion is already in the haze; bluish so shadows on snow stay clean.
      const vz = scenePass.getViewZNode().negate();
      const k = smoothstep(160.0, 40.0, vz);
      hdr = vec4(color.rgb.mul(mix(vec3(1), mix(vec3(0.30, 0.40, 0.58), vec3(1), occ), k)), 1);
    }

    if (t.taa) {
      const taaNode = taau(hdr, depth, scenePass.getTextureNode('velocity'), camera);
      this.nodes.push(taaNode);
      hdr = taaNode.getTextureNode ? taaNode.getTextureNode() : taaNode;
    }

    const base = convertToTexture(hdr);
    const shaftSource = depth;

    const composed = Fn(() => {
      const u = uv().toVar();
      const c = u.sub(0.5);
      const r2 = dot(c, c);
      const col = base.sample(u).rgb.toVar();

      if (t.motionBlur) {
        const vel = scenePass.getTextureNode('velocity').sample(u).xy.mul(vec2(0.5, -0.5)).mul(0.42).mul(fx.blur);
        const len = length(vel);
        const v = vel.mul(min(1.0, float(0.035).div(max(len, 1e-5))));
        const j = interleavedGradientNoise(screenCoordinate.xy).sub(0.5);
        const acc = col.toVar();
        Loop(7, ({ i }) => { acc.addAssign(base.sample(u.add(v.mul(float(i).add(j).div(7.0).sub(0.5)))).rgb); });
        col.assign(acc.div(8.0));
      }

      // Radial streaking at speed, strongest at the frame edge.
      const streak = fx.speed.mul(0.028).add(fx.boost.mul(0.045)).mul(smoothstep(0.05, 0.42, r2));
      const sAcc = col.toVar();
      const jj = interleavedGradientNoise(screenCoordinate.xy.add(17.0));
      const taps = t.order > 1 ? 6 : 3;
      Loop(taps, ({ i }) => {
        const k = float(i).add(jj).div(taps).mul(streak);
        const shift = fx.boost.mul(0.004).mul(r2.mul(4.0));
        const q = u.sub(c.mul(k));
        sAcc.addAssign(vec3(base.sample(q.sub(c.mul(shift))).r, base.sample(q).g, base.sample(q.add(c.mul(shift))).b));
      });
      col.assign(mix(col, sAcc.div(taps + 1), smoothstep(0.0005, 0.004, streak)));

      if (t.shafts) {
        // Light shafts: march toward the sun and count how much open sky is on the way.
        const toSun = fx.sunScreen.xy.sub(u);
        const acc = float(0).toVar();
        const N = t.order > 2 ? 20 : t.order > 1 ? 14 : 8;
        const j2 = interleavedGradientNoise(screenCoordinate.xy.add(5.0));
        Loop(N, ({ i }) => {
          const f = float(i).add(j2).div(N);
          const d = shaftSource.sample(u.add(toSun.mul(f.mul(0.92)))).r;
          acc.addAssign(step(0.99999, d).mul(f.oneMinus().mul(0.6).add(0.4)));
        });
        const near = length(toSun.mul(vec2(fx.aspect, 1)));
        const fall = pow(saturate(near.mul(0.85).oneMinus()), 2.4);
        col.addAssign(fx.shaftColor.mul(acc.div(N)).mul(fall).mul(fx.sunScreen.z).mul(0.30));
      }
      return vec4(col, 1);
    })();

    let final = composed;
    if (t.bloom) {
      const tex = convertToTexture(composed);
      this.bloom = bloom(tex, 0.32, 0.55, 1.05);
      this.nodes.push(this.bloom);
      final = tex.add(this.bloom);
    }

    const graded = Fn(() => {
      const u = uv();
      const c = u.sub(0.5).mul(vec2(min(fx.aspect, 1.9), 1));
      const r = dot(c, c);
      const col = final.rgb.mul(fx.exposure).toVar();
      col.mulAssign(mix(float(1), smoothstep(1.05, 0.12, r), 0.30));
      col.assign(filmic(col));
      const l = luminance(col);
      col.mulAssign(mix(fx.shadowTint, fx.tint, smoothstep(0.0, 0.7, l)));
      col.assign(mix(vec3(luminance(col)), col, fx.saturation));
      col.assign(saturate(col.sub(0.42).mul(fx.contrast).add(0.42)));
      // Powder on the lens after a crash or heavy landing.
      const frostMask = smoothstep(fx.frost.oneMinus().mul(0.62), 0.75, r.add(fract(sin(dot(u.mul(90.0).floor(), vec2(12.98, 78.23))).mul(43758.5)).mul(0.05)));
      col.assign(mix(col, vec3(0.93, 0.96, 1.0), frostMask.mul(fx.frost).mul(0.75)));
      col.assign(mix(col, vec3(0.955, 0.975, 0.99), fx.fade));
      const grain = fract(sin(dot(screenCoordinate.xy.add(fract(time).mul(61.0)), vec2(12.9898, 78.233))).mul(43758.5453)).sub(0.5);
      const srgb = sRGBTransferOETF(saturate(col));
      return vec4(srgb.add(grain.mul(0.012)), 1);
    })();

    this.pipeline = new THREE.RenderPipeline(this.renderer, graded);
    this.pipeline.outputColorTransform = false;
  }

  updateSun(sunDir) {
    const v = this._v || (this._v = new THREE.Vector3());
    v.copy(this.camera.position).addScaledVector(sunDir, 1000).project(this.camera);
    const facing = this._f || (this._f = new THREE.Vector3());
    this.camera.getWorldDirection(facing);
    const f = facing.dot(sunDir);
    const edge = 1 - Math.min(1, Math.max(0, (Math.max(Math.abs(v.x), Math.abs(v.y)) - 1) / 0.6));
    fx.sunScreen.value.set(v.x * 0.5 + 0.5, 0.5 - v.y * 0.5, f > 0.05 ? edge * Math.min(1, f * 1.6) : 0);
  }

  render() { this.pipeline.render(); }
}
