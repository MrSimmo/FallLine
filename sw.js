// Offline support. Every file of one version is stored together at install, and requests are
// answered from that store first, always. Nothing expires and nothing is revalidated, so an
// installed copy keeps working for as long as the browser keeps its data.
/* precache:start */
const VERSION = '80dbe317d51f';
const FILES = [
 "index.html",
 "manifest.webmanifest",
 "css/main.css",
 "src/audio/audio.js",
 "src/audio/music.js",
 "src/boot-guard.js",
 "src/core/assets.js",
 "src/core/gfx.js",
 "src/core/governor.js",
 "src/core/input.js",
 "src/core/noise.js",
 "src/core/pwa.js",
 "src/core/quality.js",
 "src/core/storage.js",
 "src/fx/particles.js",
 "src/fx/textures.js",
 "src/fx/trail.js",
 "src/game/avalanche.js",
 "src/game/bot.js",
 "src/game/camera.js",
 "src/game/game.js",
 "src/game/ghost.js",
 "src/game/scoring.js",
 "src/main.js",
 "src/player/animator.js",
 "src/player/outfits.js",
 "src/player/physics.js",
 "src/player/player.js",
 "src/player/ragdoll.js",
 "src/player/rig.js",
 "src/player/skeleton.js",
 "src/ui/ui.js",
 "src/world/atmosphere.js",
 "src/world/backdrop.js",
 "src/world/course.js",
 "src/world/environments.js",
 "src/world/forest.js",
 "src/world/props.js",
 "src/world/runs.js",
 "src/world/scatter.js",
 "src/world/snow-material.js",
 "src/world/terrain-worker.js",
 "src/world/terrain.js",
 "src/world/tree-models.js",
 "src/world/world.js",
 "vendor/three/addons/csm/CSMFrustum.js",
 "vendor/three/addons/csm/CSMShadowNode.js",
 "vendor/three/addons/math/Halton.js",
 "vendor/three/addons/tsl/display/BloomNode.js",
 "vendor/three/addons/tsl/display/GTAONode.js",
 "vendor/three/addons/tsl/display/TAAUNode.js",
 "vendor/three/addons/tsl/display/TRAANode.js",
 "vendor/three/addons/tsl/utils/TAAUtils.js",
 "vendor/three/addons/utils/Reprojection.js",
 "vendor/three/three.core.js",
 "vendor/three/three.nodes.js",
 "vendor/three/three.tsl.js",
 "vendor/three/three.webgpu.js",
 "assets/data/mountains.bin",
 "assets/data/skier-lo.bin",
 "assets/data/skier.bin",
 "assets/fonts/archivo-wdth-wght.woff2",
 "assets/icons/apple-touch-icon.png",
 "assets/icons/icon-192.png",
 "assets/icons/icon-512.png",
 "assets/icons/icon-maskable-512.png",
 "assets/icons/icon.svg"
];
/* precache:end */
const PREFIX = 'fall-line-';
const CACHE = PREFIX + VERSION;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // All or nothing: a half-filled cache would break offline play, so any failure aborts.
    await cache.addAll(FILES.map((f) => new Request(new URL(f, self.registration.scope), { cache: 'reload' })));
    // First install takes over at once. Updates wait until the player accepts them.
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => { if (e.data === 'activate') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Any navigation inside the scope is the game, whatever its query string.
    const hit = await cache.match(req.mode === 'navigate' ? new URL('index.html', self.registration.scope).href : req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      // Repairs the cache if the browser dropped a single entry.
      const name = req.mode === 'navigate' ? 'index.html' : url.pathname.slice(new URL(self.registration.scope).pathname.length);
      if (res.ok && FILES.includes(name)) cache.put(new URL(name, self.registration.scope).href, res.clone());
      return res;
    } catch { return new Response('Offline', { status: 503, statusText: 'Offline' }); }
  })());
});
