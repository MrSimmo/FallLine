// Ski tracks. Track segments are drawn top-down into a height map that follows the player;
// the snow material reads it for relief and packed-snow colour.
import * as THREE from 'three/webgpu';
import { Fn, attribute, varying, vec2, vec3, vec4, float, abs, smoothstep, mix, uv, positionGeometry, saturate, texture, sin } from 'three/tsl';
import { snowUniforms } from '../world/snow-material.js';
import { noiseTexture } from './textures.js';

const SEGMENTS = 1600;
const SIZE = 56; // metres covered by the map

export class TrailMap {
  constructor(renderer, resolution) {
    this.renderer = renderer;
    this.rt = new THREE.RenderTarget(resolution, resolution, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });
    this.rt.texture.name = 'trail';
    this.resolution = resolution;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-SIZE / 2, SIZE / 2, SIZE / 2, -SIZE / 2, 0.1, 10);
    this.head = 0;
    this.last = [null, null];

    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(SEGMENTS * 4), 4).setUsage(THREE.DynamicDrawUsage); // xA zA xB zB
    this.b = new THREE.InstancedBufferAttribute(new Float32Array(SEGMENTS * 4), 4).setUsage(THREE.DynamicDrawUsage); // widthA widthB depthA depthB
    g.setAttribute('tA', this.a);
    g.setAttribute('tB', this.b);
    g.instanceCount = 0;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
    this.geometry = g;

    const m = new THREE.NodeMaterial();
    m.transparent = true; m.depthTest = false; m.depthWrite = false; m.side = THREE.DoubleSide; m.fog = false; m.lights = false;
    const A = attribute('tA', 'vec4'), B = attribute('tB', 'vec4');
    const side = varying(positionGeometry.x), depth = varying(mix(B.z, B.w, positionGeometry.y)), width = varying(mix(B.x, B.y, positionGeometry.y));
    const wpos = varying(Fn(() => {
      const dir = A.zw.sub(A.xy);
      const n = dir.div(dir.length().max(1e-4));
      const along = mix(A.xy.sub(n.mul(0.03)), A.zw.add(n.mul(0.03)), positionGeometry.y);
      return along.add(vec2(n.y.negate(), n.x).mul(positionGeometry.x).mul(mix(B.x, B.y, positionGeometry.y)));
    })());
    // Render-target v runs downward, so z is negated to make v increase with +z.
    m.positionNode = vec3(wpos.x.sub(snowUniforms.trailCenter.x), wpos.y.sub(snowUniforms.trailCenter.y).negate(), 0);
    m.colorNode = Fn(() => {
      const e = abs(side);
      const wide = smoothstep(0.24, 0.7, width);
      const streaks = texture(noiseTexture, wpos.mul(1.7)).b.sub(0.5).mul(0.5).mul(wide);
      const floorH = smoothstep(0.80, mix(float(0.52), float(0.7), wide), e).negate().mul(streaks.add(1.0));
      const berm = smoothstep(0.62, 0.84, e).mul(smoothstep(1.0, 0.88, e)).mul(0.55);
      return vec4(floorH.add(berm).mul(depth), saturate(depth.mul(3.0)), 0, smoothstep(1.0, 0.86, e));
    })();
    m.blending = THREE.NormalBlending;
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    this.clearColor = new THREE.Color(0, 0, 0);
    snowUniforms.trailSize.value = SIZE;
    snowUniforms.trailTexel.value = 1 / resolution;
  }

  // Adds the piece of track ski `i` made since the last call. depth is in decimetres.
  add(i, x, z, halfWidth, depth) {
    const l = this.last[i];
    if (!l) { this.last[i] = { x, z, w: halfWidth, d: depth }; return; }
    const dist = Math.hypot(x - l.x, z - l.z);
    if (dist < 0.22) return;
    if (dist < 6) {
      const k = this.head * 4;
      const A = this.a.array, B = this.b.array;
      A[k] = l.x; A[k + 1] = l.z; A[k + 2] = x; A[k + 3] = z;
      B[k] = l.w; B[k + 1] = halfWidth; B[k + 2] = l.d; B[k + 3] = depth;
      this.head = (this.head + 1) % SEGMENTS;
      this.geometry.instanceCount = Math.max(this.geometry.instanceCount, this.head === 0 ? SEGMENTS : this.head);
      this.a.needsUpdate = this.b.needsUpdate = true;
    }
    l.x = x; l.z = z; l.w = halfWidth; l.d = depth;
  }

  lift(i) { this.last[i] = null; }

  clear() {
    this.head = 0;
    this.geometry.instanceCount = 0;
    this.last = [null, null];
  }

  render(cx, cz) {
    // Snap to whole texels so existing tracks do not shimmer as the map moves.
    const t = SIZE / this.resolution;
    cx = Math.round(cx / t) * t; cz = Math.round(cz / t) * t;
    snowUniforms.trailCenter.value.set(cx, cz);
    const r = this.renderer;
    const rt = r.getRenderTarget();
    r.getClearColor(this._cc || (this._cc = new THREE.Color()));
    const ca = r.getClearAlpha();
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(this.rt);
    this.camera.position.set(0, 0, 5);
    r.render(this.scene, this.camera);
    r.setRenderTarget(rt);
    r.setClearColor(this._cc, ca);
  }
}
