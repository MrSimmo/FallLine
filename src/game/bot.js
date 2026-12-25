// Autopilot. Skis the racing line, takes jumps and throws simple tricks. Used behind the title
// screen and by the automated tests, so it only ever produces the same inputs a player can.
import { clamp, hash2 } from '../core/noise.js';

export class Bot {
  constructor({ tricks = true, skill = 1 } = {}) { this.tricks = tricks; this.skill = skill; this.out = { x: 0, y: 0, jump: false, boost: false }; }

  read(phys, world) {
    const o = this.out, c = phys.course, s = phys.s, p = phys.pos;
    o.jump = false; o.boost = false;
    if (!phys.grounded) {
      const seed = Math.floor(phys.airStart.z);
      const t = phys.heightAhead();
      const pick = hash2(seed, 3, 7);
      o.x = o.y = 0;
      if (this.tricks && phys.airTime + t > 1.25 && t > 0.62) {
        if (pick < 0.45) o.x = pick < 0.22 ? 1 : -1; else if (pick < 0.8) o.y = pick < 0.62 ? -1 : 1;
        o.jump = pick > 0.3 && phys.airTime > 0.3;
      }
      return o;
    }
    const look = clamp(phys.speed * 0.85, 9, 30);
    let tx = c.lineX(s + look);
    // Aim straight at the next gate once it is within reach.
    for (let i = Math.max(0, Math.floor(s / 100)); i <= Math.floor((s + look * 1.7) / 100); i++) {
      const g = c.features(i).gates.find((q) => q.s > s + 1 && q.s < s + look * 1.7);
      if (g) { const k = Math.min(1, look / (g.s - s)); tx = p.x + (c.center(g.s) + g.d - p.x) * k; break; }
    }
    // Aim for a jump once it is close, otherwise the line.
    let ramp = null;
    for (let i = Math.floor(s / 100); i <= Math.floor((s + 60) / 100); i++) for (const k of c.features(Math.max(0, i)).kickers) if (k.s + k.len > s && k.s - s < 55) ramp = k;
    if (ramp && ramp.s - s < 34) tx = c.center(ramp.s) + ramp.d;
    // Trees near the path push the aim point aside.
    let push = 0;
    for (const t of world.obstaclesNear(p.x, p.z - look * 0.6, 7)) {
      const ahead = p.z - t.z;
      if (ahead < 0 || ahead > look * 1.2) continue;
      const path = p.x + (tx - p.x) * (ahead / look);
      const gap = path - t.x, need = t.r + 1.9;
      if (Math.abs(gap) < need) push += (gap >= 0 ? 1 : -1) * (need - Math.abs(gap)) * 1.3;
    }
    tx += push;
    const want = Math.atan2(tx - p.x, look);
    const err = want - phys.yaw;
    o.x = clamp(err * 3.4, -1, 1);
    if (Math.abs(o.x) < 0.05) o.x = 0;
    o.y = Math.abs(o.x) < 0.4 ? this.skill : 0;
    if (ramp && s > ramp.s - 6) { const u = (s - ramp.s) / ramp.len; o.jump = u < 0.82; o.x = 0; }
    o.boost = !ramp && Math.abs(o.x) < 0.3;
    return o;
  }
}
