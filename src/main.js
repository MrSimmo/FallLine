import * as THREE from 'three/webgpu';
import { Gfx } from './core/gfx.js';
import { detectTier } from './core/quality.js';
import { World } from './world/world.js';
import { RUN_BY_ID, ENDLESS } from './world/runs.js';
import { Rig, applyOutfit } from './player/rig.js';
import { Animator, REST } from './player/animator.js';
import { OUTFITS } from './player/outfits.js';

const q = new URLSearchParams(location.search);
const gfx = new Gfx(document.getElementById('view'));
await gfx.init({ forceWebGL: q.has('webgl') });
gfx.setTier(q.get('tier') || detectTier(gfx.isWebGPU));
const world = new World(gfx);
await world.init();
gfx.buildPipeline(world.scene, world.camera);
const size = () => { gfx.resize(innerWidth, innerHeight); world.resize(innerWidth / innerHeight); };
size(); addEventListener('resize', size);
const id = q.get('run') || 'first-light';
world.load(RUN_BY_ID[id] || ENDLESS[id]);
const s = Number(q.get('s') || 200), back = Number(q.get('back') || 6), up = Number(q.get('up') || 2.6), dd = Number(q.get('d') || 0);
const c = world.course;
const focus = new THREE.Vector3(c.center(s) + dd, 0, -s); focus.y = c.height(focus.x, focus.z);
const cam = world.camera;
cam.position.set(c.center(s - back) + dd, 0, -(s - back)); cam.position.y = c.height(cam.position.x, cam.position.z) + up;
const ls = s + 14; cam.lookAt(c.center(ls) + dd + Number(q.get('lx') || 0), c.height(c.center(ls), -ls) + 1.4 + Number(q.get('ly') || 0), -ls);
for (let i = 0; i < 90; i++) { const k = s - 20 + i * 0.5; const x = c.center(k) + dd + Math.sin(k / 6) * 3; world.trail.add(0, x - 0.22, -k, 0.1, 0.6); world.trail.add(1, x + 0.22, -k, 0.1, 0.6); }
await Rig.load(world.scene, { low: q.has('lo') });
const rig = new Rig(world.scene); applyOutfit(rig.uniforms, OUTFITS[Number(q.get('kit') || 0)]);
const an = new Animator();
const st = { ...REST, speed: 20, ...JSON.parse(q.get('st') || '{}') };
rig.root.position.copy(focus);
const nn = c.normal(focus.x, focus.z, {});
rig.root.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(nn.x, nn.y, nn.z));
for (let i = 0; i < 200; i++) an.update(0.016, st);
rig.pose(an.params());
if (q.has('orbit')) { const [yaw, pit, dist] = q.get('orbit').split(',').map(Number); const ph = pit, r = dist; cam.position.set(focus.x + Math.sin(yaw) * Math.cos(ph) * r, focus.y + 0.95 + Math.sin(ph) * r, focus.z + Math.cos(yaw) * Math.cos(ph) * r); cam.lookAt(focus.x, focus.y + 0.95, focus.z); cam.fov = 32; cam.updateProjectionMatrix(); }
let n = 0, t0 = performance.now();
gfx.renderer.setAnimationLoop(() => {
  world.update(0.016, focus);
  gfx.render();
  n++;
  if (n % 60 === 0) { window.__fps = 60000 / (performance.now() - t0); t0 = performance.now(); }
  window.__ready = world.ready;
  window.__frames = n;
});
window.__w = world; window.__gfx = gfx;
