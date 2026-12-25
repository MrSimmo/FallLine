// Sky, fog and the global light uniforms every material reads.
import * as THREE from 'three/webgpu';
import {
  Fn, uniform, vec2, vec3, vec4, float, mix, dot, pow, exp, saturate, smoothstep, normalize, max, min, abs, sin, cos,
  positionWorldDirection, positionWorld, cameraPosition, fog, texture, Loop, fract, floor, length, step, time,
} from 'three/tsl';
import { ENVIRONMENTS, sunVector } from './environments.js';
import { noiseTexture } from '../fx/textures.js';

const V3 = () => uniform(new THREE.Vector3());

export const env = {
  sunDir: V3(), sunColor: V3(),
  zenith: V3(), mid: V3(), horizon: V3(), sunHorizon: V3(),
  ambient: V3(), bounce: V3(),
  glow: uniform(1), disc: uniform(1), fogDensity: uniform(0.0004),
  cloud: uniform(0.4), cloudSea: uniform(1), stars: uniform(0), aurora: uniform(0),
  wind: uniform(0.3), lamp: uniform(0),
};

// Clear-sky colour in a direction, without sun disc or clouds. Fog uses it too, so distant
// ground always fades into the sky behind it.
export const skyColor = Fn(([dir]) => {
  const y = dir.y.toVar();
  const up = saturate(y);
  const flatDir = normalize(vec2(dir.x, dir.z).add(vec2(1e-4, 0)));
  const flatSun = normalize(env.sunDir.xz);
  const toward = pow(saturate(dot(flatDir, flatSun).mul(0.5).add(0.5)), 3.0);
  const hor = mix(env.horizon, env.sunHorizon, toward.mul(0.85));
  const a = mix(hor, env.mid, smoothstep(0.0, 0.20, up));
  const c = mix(a, env.zenith, smoothstep(0.06, 0.60, up)).toVar();
  const m = saturate(dot(dir, env.sunDir));
  const glow = pow(m, 5.0).mul(0.05).add(pow(m, 28.0).mul(0.28)).add(pow(m, 180.0).mul(0.8));
  c.addAssign(env.sunColor.mul(glow).mul(env.glow).mul(0.28));
  return c;
});

const cloudLayer = Fn(([dir]) => {
  // High cloud: two octave pairs of tiling noise on a plane overhead, stretched along the wind.
  const p = dir.xz.div(dir.y.max(0.02).add(0.09)).toVar();
  const t = time.mul(0.0016);
  const n1 = texture(noiseTexture, p.mul(vec2(0.052, 0.035)).add(vec2(t, 0))).b;
  const n2 = texture(noiseTexture, p.mul(vec2(0.19, 0.11)).add(vec2(t.mul(1.7), 0.31))).b;
  const n3 = texture(noiseTexture, p.mul(vec2(0.61, 0.37)).add(vec2(0.7, t))).b;
  const n = n1.mul(0.58).add(n2.mul(0.29)).add(n3.mul(0.13));
  const cover = env.cloud;
  return smoothstep(cover.oneMinus().mul(0.62).add(0.12), cover.oneMinus().mul(0.62).add(0.52), n);
});

const starField = Fn(([dir]) => {
  // Cube-ish cell noise: one star per cell, kept away from cell edges so none are cut.
  const q = dir.mul(120.0);
  const c = floor(q), f = fract(q).sub(0.5);
  const h = fract(sin(dot(c, vec3(127.1, 311.7, 74.7))).mul(43758.5453));
  const h2 = fract(h.mul(917.31));
  const on = step(0.972, h);
  const d = length(f.sub(vec3(h2.sub(0.5), fract(h2.mul(31.7)).sub(0.5), fract(h2.mul(71.3)).sub(0.5)).mul(0.5)));
  const tw = sin(time.mul(h2.mul(3).add(1)).add(h2.mul(40))).mul(0.25).add(0.75);
  return on.mul(smoothstep(0.17, 0.0, d)).mul(h2.mul(h2).mul(1.6).add(0.25)).mul(tw);
});

// Aurora: curtains traced through a slab above the viewer. Each step samples a folded noise
// line; vertical extent comes from accumulating steps along the view ray.
const auroraLight = Fn(([dir]) => {
  const sum = vec3(0).toVar();
  const up = dir.y.max(0.04);
  const base = dir.xz.div(up);
  Loop(22, ({ i }) => {
    const k = float(i).div(22.0);
    const h = float(0.9).add(k.mul(1.15));
    const p = base.mul(h).mul(0.085).add(vec2(time.mul(0.0011), 0.2));
    const w = texture(noiseTexture, p.mul(0.55).add(vec2(0, time.mul(0.0008)))).b.sub(0.5);
    const n = texture(noiseTexture, p.add(vec2(w.mul(0.42), w.mul(-0.3)))).b;
    const line = pow(saturate(float(1.0).sub(abs(n.sub(0.52)).mul(11.0))), 2.2);
    const ray = texture(noiseTexture, p.mul(vec2(7.0, 1.3)).add(vec2(time.mul(0.002), 0))).b;
    const col = mix(vec3(0.05, 1.0, 0.42), mix(vec3(0.10, 0.45, 0.95), vec3(0.85, 0.16, 0.75), smoothstep(0.45, 1.0, k)), smoothstep(0.08, 0.62, k));
    sum.addAssign(col.mul(line).mul(ray.mul(0.9).add(0.35)).mul(exp(k.mul(-2.3))));
  });
  return sum.mul(0.105).mul(smoothstep(0.03, 0.22, dir.y));
});

const fullSky = (withAurora) => Fn(() => {
  const dir = normalize(positionWorldDirection).toVar();
  const c = skyColor(dir).toVar();
  const m = saturate(dot(dir, env.sunDir));
  const above = smoothstep(-0.02, 0.05, dir.y);
  if (withAurora) {
    c.addAssign(vec3(0.75, 0.85, 1.0).mul(starField(dir)).mul(env.stars).mul(above));
    c.addAssign(auroraLight(dir).mul(env.aurora));
  }
  const cl = cloudLayer(dir).mul(smoothstep(0.015, 0.16, dir.y)).mul(0.85).toVar();
  // Lit from the sun side, silver-lined near it.
  const lit = mix(env.ambient.mul(0.62).add(env.horizon.mul(0.30)), env.sunColor.mul(0.23).add(env.horizon.mul(0.4)), saturate(m.mul(0.6).add(0.35)));
  const cloudCol = lit.add(env.sunColor.mul(pow(m, 14.0)).mul(0.35));
  c.assign(mix(c, cloudCol, cl));
  const disc = smoothstep(0.99955, 0.99985, m).mul(cl.mul(0.85).oneMinus());
  c.addAssign(env.sunColor.mul(disc).mul(env.disc));
  return vec4(max(c, vec3(0)), 1);
})();

// Distance haze plus a layer that thickens toward the valley floor.
export const fogAmount = Fn(([worldPos]) => {
  const v = worldPos.sub(cameraPosition);
  const dist = length(v);
  const below = saturate(v.y.negate().sub(40.0).mul(0.0035));
  const x = dist.mul(env.fogDensity).mul(below.mul(1.3).add(1.0));
  return float(1.0).sub(exp(x.negate().mul(smoothstep(0.0, 1.0, x.mul(3.0)).mul(0.35).add(0.75))));
});

export const fogColorFor = Fn(([dir]) => {
  const d = normalize(vec3(dir.x, max(dir.y.mul(0.35).add(0.03), 0.015), dir.z));
  return skyColor(d);
});

export class Atmosphere {
  constructor(scene) {
    this.scene = scene;
    this.name = null;
    this.daySky = fullSky(false);
    this.nightSky = fullSky(true);
    scene.fogNode = fog(fogColorFor(normalize(positionWorld.sub(cameraPosition))), fogAmount(positionWorld));
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
    this.hemi.position.set(0, 1, 0);
    scene.add(this.sun, this.sun.target, this.hemi);
  }

  set(name) {
    const p = ENVIRONMENTS[name];
    this.name = name;
    this.preset = p;
    const s = sunVector(p);
    env.sunDir.value.set(s.x, s.y, s.z);
    env.sunColor.value.set(...p.sun).multiplyScalar(p.sunPower);
    env.zenith.value.set(...p.zenith);
    env.mid.value.set(...p.mid);
    env.horizon.value.set(...p.horizon);
    env.sunHorizon.value.set(...p.sunHorizon);
    env.ambient.value.set(...p.ambient).multiplyScalar(p.ambientPower);
    env.bounce.value.set(...p.bounce).multiplyScalar(p.ambientPower * 0.8);
    env.glow.value = p.glow; env.disc.value = p.disc; env.fogDensity.value = p.fog;
    env.cloud.value = p.cloud; env.cloudSea.value = p.cloudSea; env.stars.value = p.stars; env.aurora.value = p.aurora;
    env.wind.value = p.wind; env.lamp.value = p.lamp;
    this.scene.backgroundNode = p.aurora ? this.nightSky : this.daySky;

    this.sun.color.setRGB(p.sun[0], p.sun[1], p.sun[2]);
    this.sun.intensity = p.sunPower;
    this.hemi.color.setRGB(...p.ambient);
    this.hemi.groundColor.setRGB(...p.bounce);
    this.hemi.intensity = p.ambientPower;
    return p;
  }

  // The light follows the focus point; direction never changes within a run.
  follow(p) {
    const s = env.sunDir.value;
    this.sun.target.position.copy(p);
    this.sun.position.set(p.x + s.x * 200, p.y + s.y * 200, p.z + s.z * 200);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
  }
}
