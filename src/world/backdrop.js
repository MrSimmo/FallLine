// Distant range and the sea of cloud below it. Both stay centred on the camera; the range rises
// slowly as the skier descends, which sells the drop without real multi-kilometre terrain.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, varying, vec2, vec3, vec4, float, mix, dot, pow, saturate, smoothstep, normalize, abs, max, exp, texture, time, uniform, length,
  positionGeometry, positionLocal, positionPrevious, positionWorld, cameraPosition,
} from 'three/tsl';
import { loadBinary } from '../core/assets.js';
import { env, skyColor } from './atmosphere.js';
import { noiseTexture } from '../fx/textures.js';

const SPAN = 9600, HMAX = 1240, BASE = -600, CLOUD_Y = -395;

export class Backdrop {
  async init(scene, tier) {
    const raw = new Uint8Array(await loadBinary('mountains.bin'));
    const len = raw.length / 2;
    const v = (i) => raw[i] | (raw[len + i] << 8);
    const N = v(0);
    const h = new Float32Array(N * N);
    for (let y = 0; y < N; y++) {
      let prev = 0;
      for (let x = 0; x < N; x++) { prev = (prev + v(1 + y * N + x)) & 0xffff; h[y * N + x] = (prev / 16383) * HMAX; }
    }
    this.N = N; this.h = h;
    this.group = new THREE.Group();
    this.group.name = 'backdrop';
    scene.add(this.group);
    this.buildNormals();
    this.buildMesh(tier.backdrop);
    this.buildClouds();
  }

  buildNormals() {
    const { N, h } = this, cell = SPAN / N, d = new Uint8Array(N * N * 4);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = y * N + x;
        const a = h[y * N + Math.max(0, x - 1)], b = h[y * N + Math.min(N - 1, x + 1)], c = h[Math.max(0, y - 1) * N + x], e = h[Math.min(N - 1, y + 1) * N + x];
        const nx = a - b, nz = c - e, ny = 2 * cell, l = 1 / Math.hypot(nx, ny, nz);
        d[i * 4] = 127.5 + 127.5 * nx * l; d[i * 4 + 1] = 127.5 + 127.5 * nz * l;
        // Curvature: gullies hold snow and shade, ribs shed it.
        d[i * 4 + 2] = Math.min(255, Math.max(0, 128 + ((a + b + c + e) / 4 - h[i]) * 5));
        d[i * 4 + 3] = 255;
      }
    }
    this.data = d;
    this.tex = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
    this.tex.magFilter = THREE.LinearFilter; this.tex.minFilter = THREE.LinearMipmapLinearFilter;
    this.tex.generateMipmaps = true; this.tex.anisotropy = 8;
  }

  // Bakes sun visibility into the alpha channel by marching the height field toward the sun.
  setSun(s) {
    const { N, h, data } = this, cell = SPAN / N, l = Math.hypot(s.x, s.z) || 1e-3;
    const dx = s.x / l, dz = s.z / l, tan = s.y / l;
    for (let y = 0; y < N; y += 2) {
      for (let x = 0; x < N; x += 2) {
        const h0 = h[y * N + x] + 6;
        let vis = 1;
        for (let k = 1.5; k < 90; k *= 1.17) {
          const px = Math.round(x + dx * k), py = Math.round(y + dz * k);
          if (px < 0 || py < 0 || px >= N || py >= N) break;
          const o = (h[py * N + px] - h0) / (k * cell) - tan;
          vis = Math.min(vis, 1 - Math.min(1, Math.max(0, o * 9 + 0.4)));
          if (vis <= 0) break;
        }
        const q = vis * 255;
        data[(y * N + x) * 4 + 3] = q;
        if (x + 1 < N) data[(y * N + x + 1) * 4 + 3] = q;
        if (y + 1 < N) { data[((y + 1) * N + x) * 4 + 3] = q; if (x + 1 < N) data[((y + 1) * N + x + 1) * 4 + 3] = q; }
      }
    }
    this.tex.needsUpdate = true;
  }

  buildMesh(M) {
    const { N, h } = this;
    const pos = new Float32Array((M + 1) * (M + 1) * 3), uvs = new Float32Array((M + 1) * (M + 1) * 2);
    for (let j = 0; j <= M; j++) {
      for (let i = 0; i <= M; i++) {
        const k = j * (M + 1) + i, x = Math.min(N - 1, Math.round((i / M) * (N - 1))), y = Math.min(N - 1, Math.round((j / M) * (N - 1)));
        pos[k * 3] = (x / N - 0.5) * SPAN; pos[k * 3 + 1] = h[y * N + x] + BASE; pos[k * 3 + 2] = (y / N - 0.5) * SPAN;
        uvs[k * 2] = (x + 0.5) / N; uvs[k * 2 + 1] = (y + 0.5) / N;
      }
    }
    const idx = [];
    for (let j = 0; j < M; j++) {
      for (let i = 0; i < M; i++) {
        const a = j * (M + 1) + i, b = a + 1, c = a + M + 1, d = c + 1;
        const cx = pos[a * 3], cz = pos[a * 3 + 2];
        if (Math.hypot(cx, cz) < 1150) continue; // hidden behind the foreground slope
        if (Math.max(pos[a * 3 + 1], pos[b * 3 + 1], pos[c * 3 + 1], pos[d * 3 + 1]) < CLOUD_Y - 60) continue;
        idx.push(a, c, d, a, d, b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));

    const m = new THREE.NodeMaterial();
    m.name = 'mountains';
    m.lights = false; m.fog = false;
    const st = attribute('uv', 'vec2'), lp = varying(positionGeometry);
    m.colorNode = Fn(() => {
      const t = texture(this.tex, st);
      const d1 = texture(noiseTexture, lp.xz.mul(1 / 620)).xyz, d2 = texture(noiseTexture, lp.xz.mul(1 / 170)).xyz;
      const nx = t.x.mul(2).sub(1), nz = t.y.mul(2).sub(1);
      const ny = float(1).sub(nx.mul(nx)).sub(nz.mul(nz)).max(0.02).sqrt();
      const n = normalize(vec3(nx, ny, nz).add(vec3(d1.x.add(d2.x.mul(0.8)).sub(0.9), 0, d1.y.add(d2.y.mul(0.8)).sub(0.9)).mul(0.42)));
      const hold = ny.add(t.z.sub(0.5).mul(0.55)).add(d2.z.sub(0.5).mul(0.26)).add(d1.z.sub(0.5).mul(0.18));
      const snow = smoothstep(0.60, 0.72, hold);
      const rock = mix(vec3(0.055, 0.056, 0.070), vec3(0.15, 0.135, 0.135), d1.z);
      const alb = mix(rock, vec3(0.88, 0.92, 0.97), snow);
      const ndl = dot(n, env.sunDir);
      const sun = saturate(ndl).mul(0.92).add(saturate(ndl.add(0.3).div(1.3)).mul(0.10).mul(snow)).mul(t.w);
      const amb = mix(env.bounce, env.ambient, n.y.mul(0.5).add(0.5)).mul(t.z.oneMinus().mul(0.5).add(0.62).min(1.0));
      const lit = alb.mul(env.sunColor.mul(sun).add(amb)).mul(1 / Math.PI).toVar();
      // Aerial perspective, plus a soft bank where the range meets the cloud.
      const v = positionWorld.sub(cameraPosition), dist = length(v), dir = v.div(dist);
      const haze = skyColor(normalize(vec3(dir.x, max(dir.y.mul(0.5), 0.02), dir.z)));
      const f = float(1).sub(exp(dist.negate().mul(env.fogDensity.mul(0.30).add(0.000035))));
      const bank = smoothstep(CLOUD_Y + 210, CLOUD_Y - 15, lp.y.add(d1.z.sub(0.5).mul(190.0))).mul(0.92);
      const mist = env.sunColor.mul(0.10).add(env.ambient.mul(0.20)).add(haze.mul(0.42));
      lit.assign(mix(lit, haze, f));
      lit.assign(mix(lit, mist, bank.mul(env.cloudSea.mul(0.8).add(0.2))));
      return vec4(lit, 1);
    })();
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
  }

  buildClouds() {
    const g = new THREE.RingGeometry(500, 8600, 96, 10);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.NodeMaterial();
    m.name = 'cloudsea';
    m.lights = false; m.fog = false;
    this.drift = uniform(new THREE.Vector2());
    const wpos = positionGeometry.xz.add(this.drift);
    const sampleH = (p) => {
      const a = texture(noiseTexture, p.mul(1 / 5200).add(time.mul(0.00035))).b;
      const b = texture(noiseTexture, p.mul(1 / 1500).add(vec2(time.mul(-0.0006), 0.4))).b;
      const c = texture(noiseTexture, p.mul(1 / 430).add(vec2(0.2, time.mul(0.0011)))).b;
      return a.mul(0.52).add(b.mul(0.33)).add(c.mul(0.15));
    };
    m.colorNode = Fn(() => {
      const p = varying(wpos).toVar();
      const h0 = sampleH(p).toVar();
      const L = normalize(env.sunDir.xz);
      const e = 90.0;
      const h1 = sampleH(p.add(L.mul(e))), h2 = sampleH(p.add(L.mul(e * 3.2)));
      // Billows: slope toward the sun lights them, taller cloud up-sun shades them.
      const shade = saturate(h0.sub(h1).mul(7.0).add(h0.sub(h2).mul(4.5)).add(0.52));
      const v = positionWorld.sub(cameraPosition), dist = length(v), dir = v.div(dist);
      const top = env.sunColor.mul(0.27).add(env.ambient.mul(0.24));
      const low = env.ambient.mul(0.24).add(env.horizon.mul(0.10));
      const c = mix(low, top, shade.mul(smoothstep(0.30, 0.62, h0).mul(0.6).add(0.4))).toVar();
      const deep = mix(env.mid, env.ambient, 0.4).mul(0.18);
      const cover = smoothstep(env.cloudSea.oneMinus().mul(0.55).add(0.16), env.cloudSea.oneMinus().mul(0.55).add(0.36), h0);
      c.assign(mix(deep, c, cover));
      const haze = skyColor(normalize(vec3(dir.x, max(dir.y.mul(0.2), 0.015), dir.z)));
      c.addAssign(env.sunColor.mul(pow(saturate(dot(dir, env.sunDir)), 9.0)).mul(0.10).mul(cover));
      const f = float(1).sub(exp(dist.negate().mul(env.fogDensity.mul(0.34).add(0.00011))));
      return vec4(mix(c, haze, f), 1);
    })();
    this.clouds = new THREE.Mesh(g, m);
    this.clouds.position.y = CLOUD_Y;
    this.clouds.frustumCulled = false;
    this.group.add(this.clouds);
  }

  update(camera, dropped) {
    const c = camera.position;
    this.group.position.set(c.x, c.y + Math.min(300, Math.max(0, dropped) * 0.22), c.z);
    // Clouds keep a little parallax so speed is felt even at the horizon.
    this.drift.value.set(c.x * 0.6, c.z * 0.6);
  }
}
