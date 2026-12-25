// Generative score. Each environment has a progression, tempo and arrangement; layers come in
// with `intensity` (speed and flow), and a motif is composed per section so tunes repeat.
import { mulberry32 } from '../core/noise.js';

const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
// Chords as MIDI notes; the first is the bass root.
const TRACKS = {
  menu: { gain: 1.9, bpm: 84, chords: [[38, 57, 61, 64, 66], [35, 57, 62, 64, 66], [43, 59, 62, 66, 69], [45, 57, 61, 64, 71]], scale: [62, 64, 66, 69, 71, 74, 76, 78], drums: null, pad: 0.9, pluck: 0.6, lead: 0.35, seed: 3, swing: 0 },
  dawn: { bpm: 96, chords: [[38, 57, 61, 64, 66], [35, 57, 62, 64, 66], [43, 59, 62, 66, 69], [45, 57, 61, 64, 71]], scale: [62, 64, 66, 69, 71, 74, 76, 78], drums: 'soft', pad: 0.9, pluck: 0.8, lead: 0.55, seed: 11, swing: 0.10 },
  bluebird: { bpm: 120, chords: [[40, 56, 59, 63, 66], [37, 56, 59, 64, 68], [45, 57, 61, 64, 68], [47, 57, 59, 63, 66]], scale: [64, 66, 68, 71, 73, 76, 78, 80], drums: 'house', pad: 0.6, pluck: 0.9, lead: 0.6, seed: 23, swing: 0.06 },
  storm: { bpm: 86, chords: [[36, 55, 58, 62, 63], [44, 55, 60, 63, 67], [41, 56, 60, 63, 67], [43, 55, 58, 62, 65]], scale: [60, 62, 63, 67, 70, 72, 74, 75], drums: 'trip', pad: 1.0, pluck: 0.55, lead: 0.5, seed: 31, swing: 0.14 },
  sunset: { bpm: 106, chords: [[42, 57, 61, 64, 68], [38, 57, 61, 66, 69], [45, 57, 61, 64, 71], [40, 56, 59, 64, 66]], scale: [66, 69, 71, 73, 76, 78, 81], drums: 'wave', pad: 0.85, pluck: 0.85, lead: 0.7, seed: 47, swing: 0 },
  night: { bpm: 100, chords: [[33, 57, 60, 64, 71], [41, 57, 60, 64, 67], [36, 55, 60, 64, 71], [40, 55, 59, 62, 67]], scale: [69, 71, 72, 76, 79, 81, 83], drums: 'pulse', pad: 1.0, pluck: 0.8, lead: 0.5, seed: 59, swing: 0 },
  avalanche: { bpm: 140, chords: [[38, 57, 62, 65, 69], [34, 58, 62, 65, 69], [36, 55, 60, 64, 67], [33, 57, 60, 64, 67]], scale: [62, 65, 67, 69, 72, 74, 77], drums: 'drive', pad: 0.55, pluck: 0.9, lead: 0.6, seed: 71, swing: 0 },
};
// 16-step patterns: k kick, s snare/clap, h hat (o = open).
const DRUMS = {
  soft: { k: 'x.....x.x.......', s: '....x.......x...', h: '..x...x...x...x.', kg: 0.7, sg: 0.4 },
  house: { k: 'x...x...x...x...', s: '....x.......x..x', h: '..o...o...o...o.', kg: 0.9, sg: 0.5 },
  trip: { k: 'x..x......x.....', s: '....x.......x...', h: 'x.x.x.xxx.x.x.x.', kg: 0.95, sg: 0.65 },
  wave: { k: 'x...x...x...x.x.', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.', kg: 0.9, sg: 0.8 },
  pulse: { k: 'x...x...x...x...', s: '............x...', h: '..x...x...x..xx.', kg: 0.75, sg: 0.45 },
  drive: { k: 'x..x..x.x..x..x.', s: '....x.......x..x', h: 'xxxxxxxxxxxxxxxx', kg: 1.0, sg: 0.8 },
};

export class Music {
  constructor(engine) {
    this.e = engine; this.c = engine.ctx; this.intensity = 0; this.level = 0; this.name = null; this.timer = null;
    const c = this.c;
    this.out = c.createGain(); this.out.gain.value = 0; this.out.connect(engine.music);
    this.pump = c.createGain(); this.pump.connect(this.out);       // side-chained by the kick
    this.dry = c.createGain(); this.dry.connect(this.out);
    this.delay = c.createDelay(1.5); const fb = c.createGain(), dl = c.createBiquadFilter(); fb.gain.value = 0.42; dl.type = 'lowpass'; dl.frequency.value = 2600;
    this.delay.connect(dl).connect(fb).connect(this.delay); this.echo = c.createGain(); this.echo.gain.value = 0.36; dl.connect(this.echo).connect(this.pump);
    this.space = c.createGain(); this.space.gain.value = 0.55; this.space.connect(engine.verb);
  }

  play(name) {
    if (this.name === name) return;
    const c = this.c, t = c.currentTime;
    this.out.gain.cancelScheduledValues(t); this.out.gain.setTargetAtTime(0, t, 0.25);
    clearTimeout(this.swap);
    this.name = name;
    this.swap = setTimeout(() => {
      this.track = TRACKS[name];
      if (!this.track) return;
      this.step = 0; this.next = c.currentTime + 0.08;
      this.delay.delayTime.value = (60 / this.track.bpm) * 0.75;
      this.compose();
      this.out.gain.cancelScheduledValues(c.currentTime); this.out.gain.setTargetAtTime(this.track.gain || 1, c.currentTime, 0.5);
      if (!this.timer) this.timer = setInterval(() => this.schedule(), 30);
    }, 700);
  }

  // Writes a two-bar motif and its variations by a weighted walk over the scale.
  compose() {
    const T = this.track, r = mulberry32(T.seed * 7919), n = T.scale.length;
    const phrase = () => { const out = []; let i = 2 + Math.floor(r() * 3); for (let s = 0; s < 32; s++) { const on = s % 4 === 0 ? 0.55 : s % 2 === 0 ? 0.38 : 0.08; if (r() < on) { i = Math.max(0, Math.min(n - 1, i + [-2, -1, -1, 0, 1, 1, 2][Math.floor(r() * 7)])); out.push({ s, i, l: r() < 0.3 ? 3 : 1 }); } } return out; };
    const a = phrase(), b = phrase();
    const vary = (p) => p.map((x, k) => (k > p.length - 3 ? { ...x, i: Math.max(0, x.i - 1) } : x));
    this.motif = [a, vary(a), a, b];
    this.arp = Array.from({ length: 16 }, (_, s) => [0, 2, 1, 3, 2, 1, 3, 2, 0, 3, 1, 2, 3, 1, 2, 3][s]);
    this.arpGate = Array.from({ length: 16 }, () => r() > 0.28);
  }

  setIntensity(x) { this.intensity = x; }

  schedule() {
    const c = this.c;
    if (!this.track || c.state !== 'running') return;
    this.level += (this.intensity - this.level) * 0.03;
    // After a suspend the clock has moved on; skip ahead rather than playing the backlog at once.
    if (this.next < c.currentTime - 0.2) this.next = c.currentTime + 0.05;
    const s16 = 60 / this.track.bpm / 4;
    while (this.next < c.currentTime + 0.16) {
      const sw = this.step % 2 ? s16 * this.track.swing : 0;
      this.tick(this.step, this.next + sw, s16);
      this.step++; this.next += s16;
    }
  }

  tick(step, t, s16) {
    const T = this.track, L = this.level, bar = Math.floor(step / 16), i = step % 16, menu = T.drums === null;
    const chord = T.chords[Math.floor(bar / 2) % T.chords.length], sect = Math.floor(bar / 8) % 4;
    if (step % 32 === 0) this.pad(chord, t, s16 * 32, T.pad * (0.55 + 0.25 * (1 - L)));
    // Bass.
    const drive = this.name === 'avalanche' || this.name === 'bluebird' || this.name === 'sunset';
    if (!menu || sect > 0) {
      const hit = drive ? (this.name === 'avalanche' ? i % 2 === 0 : i % 4 === 2 || i === 0 || (L > 0.5 && i % 4 === 3)) : i === 0 || i === 7 || (i === 10 && L > 0.3);
      if (hit) this.bass(chord[0] + (drive && i % 8 === 6 ? 12 : 0), t, s16 * (drive ? 1.6 : 5), 0.19 + L * 0.07);
    }
    // Plucked arpeggio, busier with intensity.
    const dens = menu ? (i % 4 === 0 || i === 6 || i === 11) : L > 0.45 ? this.arpGate[i] : i % 2 === 0 && this.arpGate[i];
    if (dens && !(menu && sect === 0 && i % 8)) this.pluck(chord[1 + (this.arp[i] % (chord.length - 1))] + (i % 8 > 5 ? 12 : 0) + (L > 0.7 ? 12 : 0), t, T.pluck * (0.085 + 0.065 * L) * (i % 4 === 0 ? 1.25 : 1), 1300 + L * 4600);
    // Lead: absent in the first eight bars, then the motif.
    if (sect > 0 || L > 0.6) for (const n of this.motif[Math.floor(bar / 2) % 4]) if (n.s === step % 32) this.lead(T.scale[n.i], t, s16 * (n.l + 1.2), T.lead * (0.075 + 0.06 * L));
    if (menu) return;
    const D = DRUMS[T.drums], fill = bar % 8 === 7 && i >= 12;
    const intro = bar < 2 && L < 0.35;
    if (D.k[i] === 'x' && !fill) this.kick(t, D.kg * (0.55 + 0.35 * L));
    if (!intro) {
      if (D.s[i] === 'x' || (fill && L > 0.3)) this.snare(t, D.sg * (0.40 + 0.34 * L) * (fill ? 0.7 : 1));
      if (D.h[i] !== '.' && (L > 0.15 || i % 4 === 2)) this.hat(t, D.h[i] === 'o' ? 0.16 : 0.045, (0.09 + 0.10 * L) * (i % 4 === 2 ? 1.3 : 0.8));
    }
  }

  env(g, t, a, peak, d, curve = 0.0001) { g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(curve, t + a + d); }
  osc(type, f, t, end, det = 0) { const o = this.c.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det; o.start(t); o.stop(end); return o; }

  pad(chord, t, len, g) {
    const c = this.c, f = c.createBiquadFilter(), v = c.createGain(), end = t + len + 1.6;
    f.type = 'lowpass'; f.Q.value = 0.6; f.frequency.setValueAtTime(420, t); f.frequency.linearRampToValueAtTime(1100 + this.level * 1500, t + len * 0.5); f.frequency.linearRampToValueAtTime(480, end);
    v.gain.setValueAtTime(0.0001, t); v.gain.linearRampToValueAtTime(g * 0.085, t + 1.1); v.gain.setValueAtTime(g * 0.085, t + len - 0.4); v.gain.linearRampToValueAtTime(0.0001, end);
    for (const m of chord.slice(1)) for (const d of [-9, 8]) { const o = this.osc('sawtooth', hz(m), t, end, d), p = c.createStereoPanner(); p.pan.value = d / 16; o.connect(p).connect(f); }
    f.connect(v); v.connect(this.pump); v.connect(this.space);
  }
  bass(m, t, len, g) {
    const c = this.c, f = c.createBiquadFilter(), v = c.createGain(), end = t + len + 0.1;
    f.type = 'lowpass'; f.Q.value = 3; f.frequency.setValueAtTime(260 + this.level * 900, t); f.frequency.exponentialRampToValueAtTime(110, t + len);
    this.env(v, t, 0.008, g, len);
    this.osc('sawtooth', hz(m), t, end).connect(f); const s = this.osc('sine', hz(m), t, end); s.connect(v); f.connect(v); v.connect(this.pump);
  }
  pluck(m, t, g, cut) {
    const c = this.c, f = c.createBiquadFilter(), v = c.createGain(), end = t + 0.6;
    f.type = 'lowpass'; f.Q.value = 2; f.frequency.setValueAtTime(cut, t); f.frequency.exponentialRampToValueAtTime(300, t + 0.35);
    this.env(v, t, 0.004, g, 0.42);
    this.osc('sawtooth', hz(m), t, end, 5).connect(f); this.osc('triangle', hz(m), t, end, -5).connect(f);
    f.connect(v); v.connect(this.pump); v.connect(this.delay); const w = c.createGain(); w.gain.value = 0.4; v.connect(w).connect(this.space);
  }
  lead(m, t, len, g) {
    const c = this.c, v = c.createGain(), end = t + len + 0.5, o = this.osc('triangle', hz(m), t, end), o2 = this.osc('sine', hz(m) * 2, t, end), g2 = c.createGain();
    const lfo = this.osc('sine', 5.2, t, end), lg = c.createGain(); lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(5, t + len); lfo.connect(lg); lg.connect(o.detune);
    this.env(v, t, 0.02, g, len + 0.35); g2.gain.value = 0.25; o.connect(v); o2.connect(g2).connect(v); v.connect(this.dry); v.connect(this.delay); v.connect(this.space);
  }
  kick(t, g) {
    const c = this.c, o = c.createOscillator(), v = c.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(44, t + 0.11); this.env(v, t, 0.002, g * 0.42, 0.24); o.connect(v).connect(this.dry); o.start(t); o.stop(t + 0.32);
    this.pump.gain.cancelScheduledValues(t); this.pump.gain.setValueAtTime(1 - 0.5 * g, t); this.pump.gain.linearRampToValueAtTime(1, t + 0.24);
  }
  hit(t, type, f, q, d, g, send) { const c = this.c, n = c.createBufferSource(), fl = c.createBiquadFilter(), v = c.createGain(); n.buffer = this.e.noise; fl.type = type; fl.frequency.value = f; fl.Q.value = q; this.env(v, t, 0.001, g, d); n.connect(fl).connect(v).connect(this.dry); if (send) { const w = c.createGain(); w.gain.value = send; v.connect(w).connect(this.space); } n.start(t, Math.random() * 2); n.stop(t + d + 0.05); }
  snare(t, g) { this.hit(t, 'bandpass', 1900, 0.7, 0.16, g, 0.5); const c = this.c, o = c.createOscillator(), v = c.createGain(); o.frequency.setValueAtTime(230, t); o.frequency.exponentialRampToValueAtTime(150, t + 0.08); this.env(v, t, 0.001, g * 0.5, 0.10); o.connect(v).connect(this.dry); o.start(t); o.stop(t + 0.15); }
  hat(t, d, g) { this.hit(t, 'highpass', 8200, 0.8, d, g, 0.1); }
}
