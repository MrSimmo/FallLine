// Keeps the frame rate up: lowers render resolution first, then drops the costliest effects.
// Recovers resolution slowly when there is room.
export class Governor {
  constructor(gfx, world) { this.gfx = gfx; this.world = world; this.reset(); this.floor = 0.55; this.stage = 0; this.ceiling = 1; }
  reset() { this.sum = 0; this.n = 0; this.good = 0; }

  sample(dt, active) {
    // Long gaps are tab switches or loads, not slow frames.
    if (!active || dt > 0.25) { this.reset(); return; }
    this.sum += dt; this.n++;
    if (this.sum < 1.2) return;
    const fps = this.n / this.sum, s = this.gfx.dynamicScale;
    this.sum = 0; this.n = 0;
    if (fps < 53) {
      this.good = 0;
      if (s > this.floor) { this.gfx.setDynamicScale(Math.max(this.floor, s - (fps < 38 ? 0.16 : 0.08))); this.ceiling = Math.min(this.ceiling, s); }
      else if (this.stage === 0 && fps < 45) {
        this.stage = 1;
        this.gfx.tier = { ...this.gfx.tier, ao: false, motionBlur: false, shafts: false };
        this.gfx.buildPipeline(this.world.scene, this.world.camera);
        this.gfx.resize(this.gfx.width, this.gfx.height);
      }
    } else if (++this.good > 10 && s < this.ceiling - 0.05) { this.good = 0; this.gfx.setDynamicScale(Math.min(this.ceiling, s + 0.05)); }
  }
}
