// Saved progress. Works in memory only if storage is blocked, full or corrupt.
const KEY = 'fall-line/save';
const VERSION = 1;

const DEFAULTS = () => ({
  v: VERSION,
  runs: {},            // id → { best: ms, medal: 0..3, style, ghost: base64 }
  endless: { avalanche: { best: 0, style: 0 }, free: { best: 0, style: 0 } },
  crystals: 0,
  kit: 'patrol',
  learned: {},         // tutorial prompts already shown
  settings: { quality: 'auto', music: 0.7, sound: 0.9, reduced: null, units: 'kmh', autoTuck: true, tilt: false, ghost: true },
});

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const num = (x, d, lo = -Infinity, hi = Infinity) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);

// Copies only known fields of the right type, so a damaged save cannot break the game.
function clean(raw) {
  const d = DEFAULTS();
  if (!isObj(raw)) return d;
  if (isObj(raw.runs)) {
    for (const [id, r] of Object.entries(raw.runs)) {
      if (!isObj(r) || !/^[a-z-]{1,40}$/.test(id)) continue;
      const best = num(r.best, 0, 0, 36e5);
      d.runs[id] = { best, medal: num(r.medal, 0, 0, 3) | 0, style: num(r.style, 0, 0, 1e9), ghost: typeof r.ghost === 'string' && r.ghost.length < 4e5 ? r.ghost : null };
    }
  }
  if (isObj(raw.endless)) for (const k of ['avalanche', 'free']) if (isObj(raw.endless[k])) { d.endless[k].best = num(raw.endless[k].best, 0, 0, 1e7); d.endless[k].style = num(raw.endless[k].style, 0, 0, 1e9); }
  d.crystals = Math.floor(num(raw.crystals, 0, 0, 1e9));
  if (typeof raw.kit === 'string') d.kit = raw.kit;
  if (isObj(raw.learned)) for (const k of Object.keys(raw.learned)) if (/^[a-z]{1,20}$/.test(k)) d.learned[k] = !!raw.learned[k];
  if (isObj(raw.settings)) {
    const s = raw.settings, t = d.settings;
    if (['auto', 'low', 'medium', 'high', 'ultra'].includes(s.quality)) t.quality = s.quality;
    t.music = num(s.music, t.music, 0, 1); t.sound = num(s.sound, t.sound, 0, 1);
    if (typeof s.reduced === 'boolean') t.reduced = s.reduced;
    if (s.units === 'mph') t.units = 'mph';
    for (const k of ['autoTuck', 'tilt', 'ghost']) if (typeof s[k] === 'boolean') t[k] = s[k];
  }
  return d;
}

export class Save {
  constructor() {
    this.ok = true;
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY)); } catch { raw = null; }
    this.data = clean(raw);
    // Another tab saved: take its copy, or this tab would later write an old one over it.
    addEventListener('storage', (e) => { if (e.key === KEY) { try { this.data = clean(JSON.parse(e.newValue)); } catch { /* keep ours */ } } });
  }

  write() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); this.ok = true; } catch {
      // Full: ghosts are the only large part, so drop them and keep the times.
      try {
        const slim = { ...this.data, runs: Object.fromEntries(Object.entries(this.data.runs).map(([k, r]) => [k, { ...r, ghost: null }])) };
        localStorage.setItem(KEY, JSON.stringify(slim));
      } catch { this.ok = false; }
    }
  }

  run(id) { return this.data.runs[id] || (this.data.runs[id] = { best: 0, medal: 0, style: 0, ghost: null }); }
  reset() { const s = this.data.settings; this.data = DEFAULTS(); this.data.settings = s; this.write(); }
}
