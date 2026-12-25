// The snow surface: grooming, wind texture, ski tracks, sparkle, shaded light transport.
import * as THREE from 'three/webgpu';
import {
  Fn, uniform, uniformArray, attribute, varying, vec2, vec3, vec4, float, int, mix, dot, pow, exp, saturate, smoothstep, normalize, max, abs, sin, cos,
  positionWorld, positionLocal, positionPrevious, positionViewDirection, cameraPosition, cameraViewMatrix, cameraWorldMatrix, normalView, diffuseColor,
  texture, fract, floor, length, fwidth, log2, exp2, Loop, clamp, step, positionGeometry, select,
} from 'three/tsl';
import { env } from './atmosphere.js';
import { noiseTexture } from '../fx/textures.js';

export const snowUniforms = {
  focus: uniform(new THREE.Vector2()),        // LOD morph centre (camera xz)
  trailCenter: uniform(new THREE.Vector2()),
  trailSize: uniform(56),
  trailTexel: uniform(1 / 1024),
  bakedFrom: uniform(170),                    // distance where baked tree shadows take over from shadow maps
  sparkle: uniform(1),
  glow: uniformArray(Array.from({ length: 6 }, () => new THREE.Vector4()), 'vec4'),       // xyz, radius
  glowColor: uniformArray(Array.from({ length: 6 }, () => new THREE.Vector4()), 'vec4'),
};

const hash3 = Fn(([p]) => {
  const q = fract(vec3(p.x, p.y, p.x).mul(vec3(0.1031, 0.1030, 0.0973))).toVar();
  q.addAssign(dot(q, q.yzx.add(33.33)));
  return fract(q.xxy.add(q.yzz).mul(q.zyx));
});

// Discrete ice facets: each ground cell holds one mirror with a random tilt. The cell size
// follows distance so the density on screen stays about constant instead of turning to noise.
const glints = Fn(([wp, N, H, dist]) => {
  const lod = log2(max(dist, 1.5).mul(0.42)).toVar();
  const l0 = floor(lod);
  const f = lod.sub(l0);
  const layer = (l) => {
    const cell = exp2(l).mul(0.021);
    const p = wp.xz.div(cell);
    const id = floor(p);
    const r = hash3(id.add(l.mul(17.0)));
    const q = fract(p).sub(0.5).sub(r.xy.sub(0.5).mul(0.5));
    const spot = smoothstep(0.24, 0.05, length(q));
    const facet = normalize(N.add(r.sub(0.5).mul(1.5)));
    return pow(saturate(dot(facet, H)), 260.0).mul(spot).mul(r.z.mul(1.4).add(0.3));
  };
  return mix(layer(l0), layer(l0.add(1.0)), f).mul(smoothstep(150.0, 40.0, dist));
});

class SnowLighting extends THREE.LightingModel {
  constructor(p) { super(); this.p = p; }

  direct({ lightDirection, lightColor, reflectedLight, lightNode }) {
    const { ao, rock, bakedSun, worldN, sparkle } = this.p;
    const isSun = lightNode.light.isDirectionalLight === true;
    const N = normalView, V = positionViewDirection;
    const ndl = dot(N, lightDirection).toVar();
    const light = (isSun ? lightColor.mul(bakedSun) : lightColor).toVar();
    const hard = saturate(ndl);
    // Light that enters snow comes out nearby and bluer, which softens the terminator.
    const wrap = saturate(ndl.add(0.34).div(1.34));
    const soft = wrap.sub(hard.mul(0.93)).max(0).mul(rock.oneMinus());
    const body = vec3(hard).add(vec3(0.20, 0.36, 0.62).mul(soft));
    reflectedLight.directDiffuse.addAssign(diffuseColor.rgb.mul(light).mul(body).mul(1 / Math.PI));

    const H = normalize(lightDirection.add(V));
    const ndh = saturate(dot(N, H)), ndv = saturate(dot(N, V));
    // Grazing sheen toward the light: strong forward scatter off crust.
    const forward = pow(saturate(dot(V, lightDirection).negate()), 4.0);
    const sheen = pow(ndv.oneMinus(), 4.0).mul(forward).mul(0.55).add(pow(ndh, 34.0).mul(0.16)).mul(rock.oneMinus());
    reflectedLight.directSpecular.addAssign(light.mul(sheen).mul(hard.mul(0.8).add(0.2)).mul(ao));
    if (isSun) {
      const Hw = cameraWorldMatrix.mul(vec4(H, 0)).xyz;
      const g = glints(positionWorld, worldN, normalize(Hw), length(positionWorld.sub(cameraPosition)));
      reflectedLight.directSpecular.addAssign(light.mul(g).mul(sparkle).mul(snowUniforms.sparkle).mul(7.5));
    }
  }

  indirect(builder) {
    const { irradiance, reflectedLight } = builder.context;
    const { ao } = this.p;
    // Bounced light inside hollows stays blue rather than going grey.
    const occ = mix(vec3(0.24, 0.36, 0.60), vec3(1), ao);
    reflectedLight.indirectDiffuse.addAssign(irradiance.mul(occ).mul(diffuseColor.rgb).mul(1 / Math.PI));
  }
}

class SnowMaterial extends THREE.NodeMaterial {
  static get type() { return 'SnowMaterial'; }
  constructor() { super(); this.lights = true; this.lightingParams = null; }
  setupLightingModel() { return new SnowLighting(this.lightingParams); }
}

export function createSnowMaterial({ trailTexture, detail = 2 }) {
  const m = new SnowMaterial();
  m.name = 'snow';
  const aH = attribute('aH', 'vec3');       // height, coarse height, lateral offset d
  const aN = attribute('aN', 'vec4');       // normal, rockiness
  const aM = attribute('aM', 'vec4');       // groomed, tree sun, terrain sun, ambient
  const morph = uniform(new THREE.Vector2(1e6, 1e6 + 1)).onObjectUpdate(({ object }, self) => { self.value = object.userData.morph || self.value; });
  const tileOrigin = uniform(new THREE.Vector2()).onObjectUpdate(({ object }, self) => { self.value.set(object.position.x, object.position.z); });

  m.positionNode = Fn((builder) => {
    const wxz = positionGeometry.xz.add(tileOrigin);
    const k = smoothstep(morph.x, morph.y, length(wxz.sub(snowUniforms.focus)));
    const p = vec3(positionGeometry.x, mix(aH.x, aH.y, k), positionGeometry.z);
    if (builder.needsPreviousData()) positionPrevious.assign(p);
    return p;
  })();

  const vN = varying(aN), vM = varying(aM), vD = varying(aH.z);
  const wp = positionWorld;
  const dist = varying(length(wp.sub(cameraPosition)));
  const baseN = normalize(vN.xyz);
  const groom = vM.x;

  // Rock shows where it is too steep for snow to hold.
  const n1 = texture(noiseTexture, wp.xz.mul(0.021)).b;
  const n2 = texture(noiseTexture, wp.xz.mul(0.13).add(wp.y.mul(0.05))).b;
  const steep = baseN.y.add(n1.sub(0.5).mul(0.22)).add(n2.sub(0.5).mul(0.20));
  const rock = smoothstep(0.735, 0.64, steep).mul(saturate(vN.w.mul(1.6).add(0.25)));

  // Ski tracks from the trail map (R = signed height, G = scraped amount).
  const tuv = wp.xz.sub(snowUniforms.trailCenter).div(snowUniforms.trailSize).add(0.5);
  const inside = smoothstep(0.5, 0.44, abs(tuv.x.sub(0.5))).mul(smoothstep(0.5, 0.44, abs(tuv.y.sub(0.5))));
  const tx = snowUniforms.trailTexel;
  const tAt = (dx, dy) => texture(trailTexture, tuv.add(vec2(dx, dy).mul(tx)));
  const t0 = tAt(0, 0);
  const trail = t0.r.mul(inside), scraped = saturate(t0.g).mul(inside);
  const tdx = tAt(-1, 0).r.sub(tAt(1, 0).r).mul(inside);
  const tdz = tAt(0, -1).r.sub(tAt(0, 1).r).mul(inside);

  const nrm = Fn(() => {
    const n = baseN.toVar();
    // Wind texture at two scales, almost absent on groomed snow.
    const wa = texture(noiseTexture, wp.xz.mul(0.33)).xy.mul(2).sub(1);
    const wb = texture(noiseTexture, wp.zx.mul(0.073).add(0.37)).xy.mul(2).sub(1);
    const amt = mix(float(0.42), float(0.10), groom).mul(scraped.oneMinus().mul(0.7).add(0.3));
    n.addAssign(vec3(wa.x.add(wb.x.mul(0.8)), 0, wa.y.add(wb.y.mul(0.8))).mul(amt));
    if (detail > 0) {
      // Corduroy: 8 cm ridges along the hill, faded out before they can alias.
      const ph = vD.mul(1 / 0.115);
      const fade = smoothstep(0.42, 0.12, fwidth(ph)).mul(groom).mul(scraped.oneMinus());
      n.x.addAssign(cos(ph.mul(Math.PI * 2)).mul(0.34).mul(fade));
      // Seams between groomer passes.
      const seam = abs(fract(vD.mul(1 / 5.4)).sub(0.5));
      n.x.addAssign(smoothstep(0.022, 0.0, seam).mul(0.22).mul(groom).mul(smoothstep(120.0, 20.0, dist)));
    }
    // Track heights are in decimetres; this is their true slope.
    n.addAssign(vec3(tdx, 0, tdz).mul(float(0.05).div(snowUniforms.trailSize.mul(tx))));
    // Rock faces get blocky relief.
    const ra = texture(noiseTexture, vec2(wp.x.add(wp.z), wp.y).mul(0.09)).xy.mul(2).sub(1);
    const rb = texture(noiseTexture, vec2(wp.x.sub(wp.z), wp.y.mul(1.7)).mul(0.31)).xy.mul(2).sub(1);
    n.addAssign(vec3(ra.x.add(rb.x), ra.y.mul(0.4), ra.y.add(rb.y)).mul(rock).mul(0.85));
    return normalize(n);
  })().toVar();

  m.normalNode = normalize(cameraViewMatrix.mul(vec4(nrm, 0)).xyz);

  m.colorNode = Fn(() => {
    const tint = n1.sub(0.5).mul(0.05);
    // Alternate groomer passes reflect differently, like a mown lawn.
    const pass = step(0.5, fract(vD.mul(1 / 10.8))).sub(0.5).mul(0.05).mul(groom);
    const snow = vec3(0.90, 0.935, 0.975).add(tint).add(pass).toVar();
    const packed = saturate(trail.negate().mul(1.3));
    snow.mulAssign(mix(vec3(1), vec3(0.74, 0.83, 0.95), packed));
    snow.mulAssign(mix(vec3(1), vec3(0.93, 0.96, 0.99), scraped));
    const strata = texture(noiseTexture, vec2(wp.x.add(wp.z).mul(0.012), wp.y.mul(0.085))).b;
    const stone = mix(vec3(0.105, 0.10, 0.112), vec3(0.25, 0.225, 0.215), strata).mul(n2.mul(0.8).add(0.55));
    return vec4(mix(snow, stone, rock), 1);
  })();

  // Coloured light from gates and lamps at night.
  m.emissiveNode = Fn(() => {
    const sum = vec3(0).toVar();
    Loop(6, ({ i }) => {
      const g = snowUniforms.glow.element(i), c = snowUniforms.glowColor.element(i);
      const v = g.xyz.sub(wp);
      const d2 = dot(v, v);
      const w = c.w.div(d2.mul(0.55).add(1.0)).mul(saturate(dot(normalize(v), nrm).mul(0.7).add(0.3)));
      sum.addAssign(c.rgb.mul(w).mul(smoothstep(g.w, 0.0, d2.sqrt())));
    });
    return sum.mul(env.lamp).mul(rock.mul(0.7).oneMinus());
  })();

  const farBake = smoothstep(snowUniforms.bakedFrom.mul(0.72), snowUniforms.bakedFrom, dist);
  m.lightingParams = {
    rock,
    worldN: nrm,
    ao: vM.w.mul(saturate(trail.negate().mul(1.6)).mul(0.45).oneMinus()),
    bakedSun: vM.z.mul(mix(float(1), vM.y, farBake)),
    sparkle: rock.oneMinus().mul(groom.mul(0.45).oneMinus()).mul(scraped.mul(0.6).oneMinus()),
  };
  return m;
}
