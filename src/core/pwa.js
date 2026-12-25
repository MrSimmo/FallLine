// Service worker registration, install prompt and update notice. Everything here is optional:
// the game runs without it, and never waits for the network.
export function registerPWA(ui) {
  const install = document.getElementById('btn-install');
  let prompt = null;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; install.hidden = false; });
  addEventListener('appinstalled', () => { install.hidden = true; });
  install.addEventListener('click', async () => { if (!prompt) return; prompt.prompt(); await prompt.userChoice.catch(() => {}); prompt = null; install.hidden = true; });

  // Ask the browser not to evict the saved game when space runs low.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url), { updateViaCache: 'none' }).then((reg) => {
    if (!reg) return;
    const offer = (w) => {
      const bar = document.getElementById('update');
      const show = () => { if (ui.screen === 'title') bar.hidden = false; else setTimeout(show, 1500); };
      show();
      document.getElementById('btn-update').onclick = () => { w.postMessage('activate'); };
    };
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); }); });
  }).catch((e) => console.warn('Offline mode unavailable:', e.message));
  const had = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloaded) { reloaded = true; location.reload(); } });
}
