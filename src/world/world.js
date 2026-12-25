// Everything that is rendered except the skier: owns the scene, terrain, forest, sky and props.
import * as THREE from 'three/webgpu';
import { CSMShadowNode } from '../../vendor/three/addons/csm/CSMShadowNode.js';
import { Atmosphere, env } from './atmosphere.js';
import { ENVIRONMENTS, sunVector } from './environments.js';
import { Course } from './course.js';
import { Terrain } from './terrain.js';
import { createSnowMaterial, snowUniforms } from './snow-material.js';
import { Backdrop } from './backdrop.js';
import { Forest, SHADOW_LAYER } from './forest.js';
import { Props } from './props.js';
import { TrailMap } from '../fx/trail.js';
import { Powder, Snowfall } from '../fx/particles.js';
import { TILE, STRIDE, TRUNK_RADIUS, isRock } from './scatter.js';

export class World {
  constructor(gfx) {
    this.gfx = gfx;
    const t = gfx.tier;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.25, 9000);
    this.atmosphere = new Atmosphere(this.scene);
    this.trail = new TrailMap(gfx.renderer, t.trail);
    this.snow = createSnowMaterial({ trailTexture: this.trail.rt.texture, detail: t.snowDetail });
    this.terrain = new Terrain(this.scene, this.snow, t);
    this.forest = new Forest(this.scene, gfx.renderer, t);
    this.terrain.listeners.add = (x) => this.forest.addTile(x);
    this.terrain.listeners.remove = (x) => this.forest.removeTile(x);
    this.setupShadows(t);
    this.powder = new Powder(gfx.renderer, this.scene, t.particles);
    this.props = new Props(this.scene, this.snow);
    this.snowfall = new Snowfall(this.scene, t.snowflakes);
  }

  async init() {
    this.backdrop = new Backdrop();
    await this.backdrop.init(this.scene, this.gfx.tier);
  }

  setupShadows(t) {
    const sun = this.atmosphere.sun;
    sun.castShadow = true;
    sun.shadow.mapSize.set(t.shadow.size, t.shadow.size);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 420;
    sun.shadow.camera.layers.enable(SHADOW_LAYER);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.05;
    sun.shadow.radius = 2.2;
    this.csm = new CSMShadowNode(sun, { cascades: t.shadow.cascades, maxFar: t.shadow.far, mode: 'practical', lightMargin: 120 });
    this.csm.fade = true;
    sun.shadow.shadowNode = this.csm;
    snowUniforms.bakedFrom.value = t.shadow.far;
  }

  load(def) {
    this.def = def;
    this.course = new Course(def);
    this.preset = this.atmosphere.set(def.env);
    this.gfx.applyEnvironment(ENVIRONMENTS[def.env]);
    this.props.setCourse(this.course, def);
    this.backdrop.setSun(env.sunDir.value);
    this.backdrop.mesh.visible = this.backdrop.clouds.visible = this.preset.fog < 0.003;
    this.trail.clear();
    this.powder.clear();
    this.snowfall.set(this.preset.snowfall);
    this.terrain.setCourse(this.course, sunVector(ENVIRONMENTS[def.env]));
  }

  scatterAt(ix, iz) { const t = this.terrain.tiles.get(ix + ',' + iz); return t ? t.scatter : null; }

  obstaclesNear(x, z, r) {
    const out = [], ix = Math.floor(x / TILE), iz = Math.floor(z / TILE);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const s = this.scatterAt(ix + i, iz + j);
      if (!s) continue;
      for (let k = 0; k < s.length; k += STRIDE) {
        if (Math.abs(s[k] - x) < r + 16 && Math.abs(s[k + 2] - z) < r + 24) out.push({ x: s[k], z: s[k + 2], r: (isRock(s[k + 5]) ? 0.86 : TRUNK_RADIUS[s[k + 5]]) * s[k + 3] });
      }
    }
    return out;
  }

  // `focus` is the point of interest (the skier); LOD follows the camera.
  update(dt, focus, camVel) {
    const c = this.camera.position;
    this.ready = this.terrain.update(c.x, c.z);
    this.forest.update(this.camera);
    this.backdrop.update(this.camera, -focus.y);
    this.props.update(dt, -focus.z, this.camera);
    this.atmosphere.follow(focus);
    this.gfx.updateSun(env.sunDir.value);
    this.trail.render(focus.x, focus.z);
    this.powder.update(dt);
    this.snowfall.update(dt, c, camVel, this.preset.wind);
  }

  resize(aspect) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    if (this.csm.camera) this.csm.updateFrustums();
  }
}
