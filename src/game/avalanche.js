// The wave behind the skier in Avalanche mode.
import { clamp, saturate, smoothstep } from '../core/noise.js';

export class Avalanche {
  constructor(powder) { this.powder = powder; this.active = false; }
  start(s) { this.active = true; this.s = s - 88; this.t = 0; this.gap = 88; this.speed = 0; }
  stop() { this.active = false; this.gap = 999; }

  update(dt, playerS, course, held) {
    if (!this.active) return;
    if (held) this.speed = 6;
    else {
      this.t += dt;
      // Builds for ninety seconds, then keeps creeping up so every run ends eventually.
      let v = 15.5 + 9.5 * (1 - Math.exp(-this.t / 42)) + this.t * 0.022;
      const gap = playerS - this.s;
      v += Math.max(0, gap - 95) * 0.16;            // never lets a good skier forget it
      v -= smoothstep(30, 8, gap) * 2.6;            // eases when close: tension, not a coin flip
      this.speed += (v - this.speed) * (1 - Math.exp(-dt * 1.6));
      this.s += this.speed * dt;
    }
    this.gap = playerS - this.s;
    this.emit(dt, course, playerS);
  }

  get threat() { return this.active ? saturate(1 - this.gap / 130) : 0; }

  emit(dt, c, ps) {
    const P = this.powder, W = c.width(this.s) + 16, cx = c.center(this.s), n = P.count * dt;
    if (this.gap < 170) {
      for (const k of [-0.55, 0.55]) {
        const x = cx + k * W, z = -this.s;
        P.emit({ n: n * 0.055, x, y: c.height(x, z) + 1.5, z, jitter: 3, vx: 0, vy: 5.5, vz: -this.speed * 0.95, spread: 6, size: 3.6, life: 2.6, drag: 0.5, gravity: 1.2, kind: 2, ax: 1, span: W * 0.55 });
      }
      P.emit({ n: n * 0.03, x: cx, y: c.height(cx, -this.s) + 0.5, z: -this.s - 3, jitter: 1.5, vx: 0, vy: 4, vz: -this.speed * 1.15, spread: 5, size: 0.05, life: 1.4, drag: 0.2, gravity: 9.8, kind: 1, ax: 1, span: W });
    }
    // Once close it runs down both flanks, so it is seen without looking back.
    const close = saturate(1 - this.gap / 58);
    if (close > 0) {
      const ahead = ps + 4 + 16 * close;
      for (const side of [-1, 1]) {
        const x = c.center(ahead) + side * (c.width(ahead) * (1.0 - close * 0.35) + 5), z = -ahead;
        P.emit({ n: n * 0.035 * close, x, y: c.height(x, z) + 0.8, z, jitter: 2.5, vx: -side * 2.2, vy: 4.5, vz: -this.speed * 1.02, spread: 4, size: 1.7 + close * 1.3, life: 1.7, drag: 0.6, gravity: 1.2, kind: 2, az: 1, span: 6 });
      }
    }
  }
}
