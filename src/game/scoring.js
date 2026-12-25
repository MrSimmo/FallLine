// Names and values tricks, and tracks combos and the flow meter.
import { GRAB_NAMES } from '../player/animator.js';

export function describeTrick(e) {
  const spins = Math.abs(e.halfSpins) * 180, flips = Math.abs(e.flips);
  const grab = Object.entries(e.grabs).sort((a, b) => b[1] - a[1])[0];
  const parts = [];
  let base = 0;
  if (flips && spins >= 360) { parts.push(flips > 1 ? 'Double cork' : 'Cork', String(spins)); base = flips * 550 + spins * 1.15; }
  else if (flips) {
    const dir = e.flips > 0 ? 'front flip' : 'backflip';
    parts.push((flips === 2 ? 'Double ' : flips > 2 ? 'Triple ' : '') + dir);
    if (spins) parts.push('180');
    base = flips * flips * 260 + 240 + spins * 0.8;
  } else if (spins) { parts.push(String(spins)); base = spins * 1.1 + Math.max(0, spins - 360) * 0.6; }
  if (grab && grab[1] > 0.18) { parts.push(GRAB_NAMES[grab[0]].toLowerCase()); base += 120 + Math.min(300, grab[1] * 220); }
  if (!parts.length) {
    if (e.air < 1.15) return null;
    parts.push(e.air > 2.1 ? 'Huge air' : 'Big air');
    base = 60 + e.air * 90;
  }
  const name = parts.join(' ');
  return { name: name[0].toUpperCase() + name.slice(1), points: Math.round(base / 10) * 10 };
}

export class Score {
  constructor() { this.reset(); }
  reset() { this.style = 0; this.combo = 0; this.comboT = 0; this.flow = 0; this.best = null; this.crystals = 0; this.near = 0; this.tricks = 0; this.maxSpeed = 0; this.longest = 0; }

  tick(dt) { if (this.comboT > 0) { this.comboT -= dt; if (this.comboT <= 0) this.combo = 0; } }
  addFlow(f) { this.flow = Math.max(0, Math.min(1, this.flow + f)); }

  land(e) {
    this.longest = Math.max(this.longest, e.air);
    const t = describeTrick(e);
    if (!t) return null;
    const q = e.quality === 'perfect' ? 1.5 : e.quality === 'sketchy' ? 0.5 : 1;
    this.combo = Math.min(9, this.combo + 1);
    this.comboT = 7;
    const points = Math.round((t.points * q * (1 + (this.combo - 1) * 0.25)) / 10) * 10;
    this.style += points; this.tricks++;
    this.addFlow(Math.min(0.5, points / 1800));
    if (!this.best || points > this.best.points) this.best = { name: t.name, points };
    return { ...t, points, quality: e.quality, combo: this.combo };
  }

  nearMiss(gap) {
    const points = Math.round((40 + (2 - Math.min(2, gap)) * 45) / 10) * 10;
    this.style += points; this.near++;
    if (this.combo) this.comboT = Math.max(this.comboT, 4);
    this.addFlow(0.06);
    return points;
  }
}
