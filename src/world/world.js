// Everything that is rendered except the skier: owns the scene, terrain, forest, sky and props.
import * as THREE from 'three/webgpu';
import { CSMShadowNode } from '../../vendor/three/addons/csm/CSMShadowNode.js';
import { Atmosphere, env } from './atmosphere.js';
import { ENVIRONMENTS, sunVector } from './environments.js';
import { Course } from './course.js';
import { Terrain } from './terrain.js';
import { createSnowMaterial, snowUniforms } from './snow-material.js';
import { Backdrop } from './backdrop.js';
import { Forest } from './forest.js';
import { TrailMap } from '../fx/trail.js';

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
    this.backdrop.setSun(env.sunDir.value);
    this.backdrop.mesh.visible = this.backdrop.clouds.visible = this.preset.fog < 0.003;
    this.trail.clear();
    this.terrain.setCourse(this.course, sunVector(ENVIRONMENTS[def.env]));
  }

  // `focus` is the point of interest (the skier); LOD follows the camera.
  update(dt, focus) {
    const c = this.camera.position;
    this.ready = this.terrain.update(c.x, c.z);
    this.forest.update(this.camera);
    this.backdrop.update(this.camera, -focus.y);
    this.atmosphere.follow(focus);
    this.gfx.updateSun(env.sunDir.value);
    this.trail.render(focus.x, focus.z);
  }

  resize(aspect) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    if (this.csm.camera) this.csm.updateFrustums();
  }
}
