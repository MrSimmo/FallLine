import * as THREE from 'three/webgpu';
import { Gfx, fx } from './core/gfx.js';
import { detectTier } from './core/quality.js';
import { World } from './world/world.js';
import { RUN_BY_ID, ENDLESS } from './world/runs.js';
import { Rig, applyOutfit } from './player/rig.js';
import { Player } from './player/player.js';
import { OUTFITS } from './player/outfits.js';
import { Input } from './core/input.js';
import { Bot } from './game/bot.js';
import { CameraRig } from './game/camera.js';

const q = new URLSearchParams(location.search);
const gfx = new Gfx(document.getElementById('view'));
await gfx.init({ forceWebGL: q.has('webgl') });
gfx.setTier(q.get('tier') || detectTier(gfx.isWebGPU));
await Rig.load(null, { low: gfx.tier.order === 0 });
const world = new World(gfx);
await world.init();
gfx.buildPipeline(world.scene, world.camera);
const size = () => { gfx.resize(innerWidth, innerHeight); world.resize(innerWidth / innerHeight); };
size(); addEventListener('resize', size);
const id = q.get('run') || 'first-light';
world.load(RUN_BY_ID[id] || ENDLESS[id]);
const player = new Player(world.scene, world, world.powder);
applyOutfit(player.rig.uniforms, OUTFITS[Number(q.get('kit') || 0)]);
player.reset(world.course, Number(q.get('s') || 4));
const cam = new CameraRig(world.camera); cam.snap(player);
const input = new Input(); input.active = true;
const bot = q.has('bot') ? new Bot({}) : null;
const forced = q.get('in') ? JSON.parse(q.get('in')) : null;
let n = 0, last = performance.now(), sim = 0, t0 = last;
const until = Number(q.get('until') || 1e9);
gfx.renderer.setAnimationLoop(() => {
  const now = performance.now(); let dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (world.ready >= 0.999 && sim < until) {
    // Skips straight to a moment for screenshots.
    const jumps = q.has('fast') && sim < until - 1.5 ? 6 : 1;
    for (let i = 0; i < jumps; i++) { const step = jumps > 1 ? 1 / 60 : dt; player.update(step, forced || (bot ? bot.read(player.phys, world) : input.read(player.phys.grounded))); cam.update(step, player, world.course); sim += step; if (player.phys.crashed && player.ragdoll.time > 3) player.reset(world.course, player.phys.s + 5, 0); }
  } else { if (!sim) cam.update(0.016, player, world.course); if (sim >= until) dt = 0; }
  fx.speed.value = Math.max(0, (player.phys.speed - 18) / 22);
  world.update(dt, player.visual, cam.vel);
  gfx.render();
  n++;
  if (n % 60 === 0) { window.__fps = 60000 / (performance.now() - t0); t0 = performance.now(); }
  window.__ready = sim >= Math.min(until, 1.5) || (sim === 0 && until === 1e9 && !bot) ? world.ready : 0; window.__frames = n;
});
window.__w = world; window.__gfx = gfx; window.__p = player; window.__cam = cam;
