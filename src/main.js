// Entry point: starts the renderer, loads assets, builds the game and runs the frame loop.
import { Gfx } from './core/gfx.js';
import { detectTier, TIERS } from './core/quality.js';
import { Governor } from './core/governor.js';
import { Save } from './core/storage.js';
import { Input } from './core/input.js';
import { AudioEngine } from './audio/audio.js';
import { World } from './world/world.js';
import { Rig, applyOutfit } from './player/rig.js';
import { Player } from './player/player.js';
import { OUTFITS } from './player/outfits.js';
import { Ghost } from './game/ghost.js';
import { CameraRig } from './game/camera.js';
import { Game } from './game/game.js';
import { UI } from './ui/ui.js';
import { registerPWA } from './core/pwa.js';

const query = new URLSearchParams(location.search);

async function start() {
  const save = new Save(), input = new Input(), audio = new AudioEngine();
  const ui = new UI(save, audio, input);
  const canvas = document.getElementById('view');
  const gfx = new Gfx(canvas);
  await gfx.init({ forceWebGL: query.has('webgl') });
  const wanted = query.get('tier') || save.data.settings.quality;
  gfx.setTier(TIERS[wanted] ? wanted : detectTier(gfx.isWebGPU));
  ui.progress(0.15);

  await Promise.all([Rig.load(null, { low: gfx.tier.order === 0 }), document.fonts ? document.fonts.load('800 40px Archivo').catch(() => {}) : null]);
  ui.progress(0.35, 'Raising the mountains');
  await nextFrame();
  const world = new World(gfx);
  await world.init();
  ui.progress(0.55, 'Planting the forest');
  await nextFrame();
  gfx.buildPipeline(world.scene, world.camera);

  const player = new Player(world.scene, world, world.powder);
  const ghostRig = new Rig(world.scene, { ghost: true });
  applyOutfit(ghostRig.uniforms, OUTFITS[0]);
  const ghost = new Ghost(ghostRig), cam = new CameraRig(world.camera);
  const game = new Game({ gfx, world, player, ghost, cam, input, audio, save, ui });
  ui.bind(game);

  const resize = () => { const w = innerWidth, h = innerHeight; gfx.resize(w, h); world.resize(w / h); };
  resize();
  addEventListener('resize', resize);
  addEventListener('orientationchange', () => setTimeout(resize, 250));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { game.keep(); if (!game.paused && game.ui.screen === 'hud') game.togglePause(); audio.suspend(); } else if (audio.ctx) audio.unlock();
  });
  addEventListener('pagehide', () => game.keep());
  gfx.renderer.onDeviceLost = (info) => {
    // Nothing on the GPU survives; progress is already saved, so start afresh once.
    console.warn('GPU device lost', info && info.message);
    game.keep();
    let again = true;
    try { again = !!sessionStorage.getItem('fall-line/lost'); sessionStorage.setItem('fall-line/lost', '1'); } catch { /* no storage: do not risk a reload loop */ }
    if (!again) location.reload();
    else window.__bootFail('The graphics system stopped working. Your progress is saved. Reload to carry on.', true);
  };
  // A minute without trouble means the last loss was a one-off.
  setTimeout(() => { try { sessionStorage.removeItem('fall-line/lost'); } catch { /* as above */ } }, 60_000);

  if (save.data.settings.tilt) {
    // iOS only grants motion access from a tap, so ask again on the first one.
    const needsTap = typeof window.DeviceOrientationEvent?.requestPermission === 'function';
    if (needsTap) addEventListener('click', () => input.setTilt(true), { once: true }); else input.setTilt(true);
  }
  const governor = new Governor(gfx, world);
  game.title();

  let last = performance.now(), shown = false;
  const timing = { frames: 0, t0: last, fps: 0 };
  gfx.renderer.setAnimationLoop(() => {
    const now = performance.now(), raw = (now - last) / 1000, dt = Math.min(0.05, raw);
    last = now;
    game.frame(dt);
    gfx.render();
    governor.sample(raw, game.state === 'play' && !game.paused);
    if (++timing.frames % 30 === 0) { timing.fps = 30000 / (now - timing.t0); timing.t0 = now; }
    if (!shown) {
      ui.progress(0.6 + 0.4 * Math.min(1, world.ready || 0));
      if (!game.loading) { shown = true; window.__booted = true; ui.bootDone(); }
    }
  });

  registerPWA(ui);
  // Handle for the automated tests and for poking about in the console.
  window.fallLine = { game, world, gfx, save, ui, input, audio, governor, timing };
}
const nextFrame = () => new Promise((r) => { requestAnimationFrame(() => r()); });

start().catch((e) => {
  console.error(e);
  window.__bootFail(/webgl|webgpu|context|adapter/i.test(String(e && e.message)) ? window.__bootOld : 'The game could not start. Reload to try again.');
});
