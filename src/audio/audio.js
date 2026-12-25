// All sound is synthesised here: wind and edge noise that follow the skier, one-shot effects,
// and the bus layout shared with music.js.
import { clamp, lerp, saturate } from '../core/noise.js';
import { Music } from './music.js';

const now = (c) => c.currentTime;

export class AudioEngine {
  constructor() { this.ctx = null; this.vol = { music: 0.7, sound: 0.9 }; this.ready = false; this.muted = false; }

  // Must be called from a user gesture on most browsers; safe to call again.
  unlock() {
    if (!this.ctx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return;
      try { this.ctx = new C({ latencyHint: 'interactive' }); } catch { return; }
      this.build();
    }
    if (this.ctx.state !== 'running' && !document.hidden) this.ctx.resume().catch(() => {});
  }

  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {}); }

  build() {
    const c = this.ctx;
    this.master = c.createGain();
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.18;
    this.master.connect(comp).connect(c.destination);
    this.music = c.createGain(); this.sfx = c.createGain(); this.verb = c.createConvolver(); this.send = c.createGain();
    // Ducks and filters the music while paused or buried.
    this.musicTone = c.createBiquadFilter(); this.musicTone.type = 'lowpass'; this.musicTone.frequency.value = 20000;
    this.music.connect(this.musicTone).connect(this.master); this.sfx.connect(this.master);
    this.verb.buffer = this.impulse(2.6, 2.4);
    const wet = c.createGain(); wet.gain.value = 0.55;
    this.send.connect(this.verb).connect(wet).connect(this.master);

    this.noise = this.noiseBuffer(3, false); this.brown = this.noiseBuffer(4, true);
    this.wind = this.loop(this.noise, 'bandpass', 420, 0.6); this.whistle = this.loop(this.noise, 'bandpass', 1900, 5);
    this.glide = this.loop(this.brown, 'lowpass', 900, 0.5); this.carve = this.loop(this.noise, 'bandpass', 3200, 0.8); this.scrape = this.loop(this.noise, 'bandpass', 900, 0.7);
    this.rumble = this.loop(this.brown, 'lowpass', 130, 0.7);
    this.setVolume(this.vol.music, this.vol.sound);
    this.score = new Music(this);
    this.ready = true;
    if (this.pending) this.score.play(this.pending);
  }

  setVolume(music, sound) {
    this.vol = { music, sound };
    if (!this.ctx) return;
    this.music.gain.setTargetAtTime(music * music * 2.1, now(this.ctx), 0.05);
    this.sfx.gain.setTargetAtTime(sound * sound * 1.15, now(this.ctx), 0.05);
    this.send.gain.setTargetAtTime(Math.max(music * music * 0.6, sound * sound), now(this.ctx), 0.05);
  }

  playMusic(track) { this.pending = track; if (this.ready) this.score.play(track); }
  duck(on) { if (this.ctx) this.musicTone.frequency.setTargetAtTime(on ? 620 : 20000, now(this.ctx), on ? 0.12 : 0.35); }

  impulse(sec, decay) {
    const c = this.ctx, n = Math.floor(c.sampleRate * sec), b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); let lp = 0; for (let i = 0; i < n; i++) { const t = i / n; lp += ((Math.random() * 2 - 1) - lp) * (0.75 - 0.6 * t); d[i] = lp * Math.pow(1 - t, decay) * (i < 400 ? i / 400 : 1); } }
    return b;
  }
  noiseBuffer(sec, brown) {
    const c = this.ctx, n = Math.floor(c.sampleRate * sec), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
    let l = 0;
    for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; if (brown) { l = (l + 0.02 * w) / 1.02; d[i] = l * 3.4; } else d[i] = w; }
    // Crossfade the ends so the loop has no click.
    const f = 2000; for (let i = 0; i < f; i++) { const k = i / f; d[n - f + i] = d[n - f + i] * (1 - k) + d[i] * k; }
    return b;
  }
  loop(buffer, type, freq, q) {
    const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), p = c.createStereoPanner();
    s.buffer = buffer; s.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0;
    s.connect(f).connect(g).connect(p).connect(this.sfx); s.start(0, Math.random() * 2);
    return { f, g, p };
  }

  // Continuous sounds, called every frame. All values 0..1 unless noted.
  frame({ speed, air, lean, brake, deep, boost, avalanche, active }) {
    if (!this.ready) return;
    const t = now(this.ctx), k = active ? 1 : 0, set = (p, v, tc = 0.06) => p.setTargetAtTime(v, t, tc);
    const v = saturate(speed / 38);
    set(this.wind.g.gain, k * (0.02 + v * v * 0.34) * (1 + air * 0.45), 0.12); set(this.wind.f.frequency, 260 + v * 900 + air * 220, 0.12);
    set(this.whistle.g.gain, k * v * v * v * 0.05 * (1 + boost)); set(this.whistle.f.frequency, 1300 + v * 1500 + boost * 700, 0.2);
    const g = (1 - air) * k;
    set(this.glide.g.gain, g * saturate(speed / 14) * lerp(0.30, 0.5, deep), 0.05); set(this.glide.f.frequency, 380 + speed * 22 - deep * 160);
    const e = saturate(Math.abs(lean) * 1.3 - 0.12) * saturate(speed / 16);
    set(this.carve.g.gain, g * e * lerp(0.17, 0.09, deep), 0.035); set(this.carve.f.frequency, lerp(2300, 4600, e) - deep * 1200); set(this.carve.p.pan, clamp(lean * 0.5, -0.6, 0.6));
    set(this.scrape.g.gain, g * brake * saturate(speed / 9) * 0.46, 0.03); set(this.scrape.f.frequency, 620 + speed * 46);
    set(this.rumble.g.gain, avalanche * 1.0, 0.25); set(this.rumble.f.frequency, 70 + avalanche * 170, 0.25);
  }

  // --- one-shot building blocks ---
  tone({ f, f2 = f, t = 0, a = 0.004, d = 0.3, g = 0.2, type = 'sine', send = 0, pan = 0 }) {
    const c = this.ctx, s = now(c) + t, o = c.createOscillator(), v = c.createGain(), p = c.createStereoPanner();
    o.type = type; o.frequency.setValueAtTime(f, s); if (f2 !== f) o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), s + d);
    v.gain.setValueAtTime(0, s); v.gain.linearRampToValueAtTime(g, s + a); v.gain.exponentialRampToValueAtTime(0.0001, s + a + d);
    p.pan.value = pan; o.connect(v).connect(p).connect(this.sfx);
    if (send) { const w = c.createGain(); w.gain.value = send; p.connect(w).connect(this.send); }
    o.start(s); o.stop(s + a + d + 0.05);
  }
  burst({ t = 0, a = 0.003, d = 0.2, g = 0.3, type = 'bandpass', f = 1200, f2 = f, q = 0.8, pan = 0, send = 0, brown = false }) {
    const c = this.ctx, s = now(c) + t, n = c.createBufferSource(), fl = c.createBiquadFilter(), v = c.createGain(), p = c.createStereoPanner();
    n.buffer = brown ? this.brown : this.noise; fl.type = type; fl.Q.value = q; fl.frequency.setValueAtTime(f, s); if (f2 !== f) fl.frequency.exponentialRampToValueAtTime(f2, s + d);
    v.gain.setValueAtTime(0, s); v.gain.linearRampToValueAtTime(g, s + a); v.gain.exponentialRampToValueAtTime(0.0001, s + a + d);
    p.pan.value = pan; n.connect(fl).connect(v).connect(p).connect(this.sfx);
    if (send) { const w = c.createGain(); w.gain.value = send; p.connect(w).connect(this.send); }
    n.start(s, Math.random() * 2); n.stop(s + a + d + 0.05);
  }
  bell(f, g0 = 0.15, t = 0, send = 0.4) { const g = g0 * 1.9; this.tone({ f, d: 0.9, g, t, send }); this.tone({ f: f * 2.01, d: 0.45, g: g * 0.45, t, send }); this.tone({ f: f * 5.4, d: 0.09, g: g * 0.22, t }); }

  play(name, a = {}) {
    if (!this.ready || this.ctx.state !== 'running') return;
    const penta = [0, 2, 4, 7, 9];
    switch (name) {
      case 'move': this.tone({ f: 620, d: 0.05, g: 0.12, type: 'triangle' }); break;
      case 'select': this.tone({ f: 392, d: 0.10, g: 0.24, type: 'triangle' }); this.tone({ f: 587, d: 0.16, g: 0.24, t: 0.055, type: 'triangle', send: 0.2 }); this.burst({ f: 2600, d: 0.05, g: 0.05 }); break;
      case 'back': this.tone({ f: 440, f2: 300, d: 0.12, g: 0.18, type: 'triangle' }); break;
      case 'count': this.tone({ f: 440, d: 0.16, g: 0.24, type: 'square' }); this.tone({ f: 440, d: 0.3, g: 0.2, send: 0.2 }); break;
      case 'go': this.tone({ f: 880, d: 0.5, g: 0.2, type: 'square', send: 0.3 }); this.tone({ f: 880, d: 0.7, g: 0.22, send: 0.3 }); break;
      case 'pop': this.burst({ f: 500, f2: 1700, d: 0.17, g: 0.26 }); this.tone({ f: 130, f2: 260, d: 0.11, g: 0.18 }); if (a.perfect) this.bell(1046, 0.10); break;
      case 'land': { const k = saturate(a.impact / 13); this.tone({ f: 120, f2: 42, d: 0.22, g: 0.30 + k * 0.40 }); this.burst({ f: 900, f2: 300, d: 0.24 + k * 0.2, g: 0.20 + k * 0.32, q: 0.4 }); break; }
      case 'gate': this.bell(a.blue ? 784 : 659, 0.12); this.burst({ f: 3400, d: 0.05, g: 0.05 }); break;
      case 'clack': this.burst({ f: 1500, d: 0.05, g: 0.4, q: 2.5, pan: a.pan || 0 }); this.tone({ f: 340, f2: 210, d: 0.06, g: 0.2, type: 'square', pan: a.pan || 0 }); break;
      case 'miss': this.tone({ f: 196, f2: 147, d: 0.34, g: 0.30, type: 'sawtooth' }); break;
      case 'crystal': { const n = a.n || 0; this.bell(784 * Math.pow(2, (penta[n % 5] + 12 * Math.min(1, Math.floor(n / 5))) / 12), 0.085, 0, 0.5); break; }
      case 'near': this.burst({ f: 700, f2: 2300, a: 0.05, d: 0.26, g: 0.85, q: 0.5, pan: (a.side || 0) * -0.7 }); break;
      case 'trick': { const r = a.big ? [0, 4, 7, 11, 14] : [0, 4, 7]; r.forEach((s, i) => this.bell(523 * Math.pow(2, s / 12), 0.08, i * 0.055, 0.5)); break; }
      case 'boost': this.burst({ f: 300, f2: 3600, a: 0.12, d: 0.55, g: 0.75, q: 0.5, send: 0.2 }); this.tone({ f: 110, f2: 330, d: 0.5, g: 0.22, type: 'sawtooth', send: 0.2 }); break;
      case 'crash': this.tone({ f: 95, f2: 32, d: 0.4, g: 0.6 }); this.burst({ f: 700, f2: 180, d: 0.6, g: 0.55, q: 0.4, send: 0.2 }); this.burst({ f: 2100, d: 0.10, g: 0.35, q: 3, t: 0.03 }); this.burst({ f: 500, d: 0.3, g: 0.3, t: 0.30 }); this.burst({ f: 420, d: 0.3, g: 0.22, t: 0.62 }); break;
      case 'bump': this.burst({ f: 420, d: 0.12, g: 0.3 }); this.tone({ f: 150, f2: 70, d: 0.1, g: 0.25 }); break;
      case 'brush': this.burst({ f: 3000, f2: 1400, d: 0.2, g: 0.22 }); break;
      case 'net': this.burst({ f: 1100, d: 0.18, g: 0.28 }); this.tone({ f: 170, f2: 320, d: 0.16, g: 0.12, type: 'triangle' }); break;
      case 'finish': [0, 4, 7, 12, 16].forEach((s, i) => this.bell(392 * Math.pow(2, s / 12), 0.13, i * 0.09, 0.6)); this.cheer(); break;
      case 'medal': [0, 7, 12].forEach((s, i) => this.bell(587 * Math.pow(2, s / 12), 0.12, i * 0.12, 0.6)); break;
      case 'unlock': [0, 5, 9, 12].forEach((s, i) => this.bell(698 * Math.pow(2, s / 12), 0.10, i * 0.08, 0.6)); break;
      case 'buried': this.burst({ f: 240, f2: 70, d: 1.6, g: 0.9, q: 0.3, brown: true, type: 'lowpass' }); this.tone({ f: 60, f2: 28, d: 1.2, g: 0.6 }); break;
    }
  }

  // A small crowd at the finish: overlapping formant noise plus cowbells.
  cheer() {
    for (let i = 0; i < 7; i++) this.burst({ f: 620 + Math.random() * 700, f2: 700 + Math.random() * 700, a: 0.25 + Math.random() * 0.3, d: 1.5 + Math.random(), g: 0.07, q: 3.5, t: Math.random() * 0.3, pan: Math.random() * 1.6 - 0.8, send: 0.25 });
    for (let i = 0; i < 16; i++) this.tone({ f: 790 + (i % 3) * 60, d: 0.10, g: 0.035, type: 'square', t: 0.2 + i * 0.115 + Math.random() * 0.03, pan: (i % 2) * 1.2 - 0.6, send: 0.2 });
  }
}
