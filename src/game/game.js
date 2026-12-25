// Game flow: title, runs, avalanche, free ride, pause, results. Owns no rendering detail.
import { Bot } from './bot.js';
import { Score } from './scoring.js';
import { Recorder, decodeGhost } from './ghost.js';
import { Avalanche } from './avalanche.js';
import { attractShot, introShot, finishShot } from './camera.js';
import { RUNS, RUN_BY_ID, ENDLESS } from '../world/runs.js';
import { OUTFITS } from '../player/outfits.js';
import { applyOutfit } from '../player/rig.js';
import { fx } from '../core/gfx.js';
import { clamp, lerp, saturate, smoothstep } from '../core/noise.js';

export const MISS_PENALTY = 1.5;
const IDLE = { x: 0, y: 0, jump: false, boost: false };

export class Game {
  constructor(o) {
    Object.assign(this, o); // gfx, world, player, ghost, cam, input, audio, save, ui
    this.state = 'boot';
    this.score = new Score();
    this.rec = new Recorder();
    this.avalanche = new Avalanche(this.world.powder);
    this.bot = new Bot({});
    this.autopilot = null;      // tests can hand the controls to a bot
    this.fade = 1; this.fadeTo = 1; this.frost = 0; this.slow = 1;
    this.mode = null; this.def = null;
    this.input.onPause = () => this.togglePause();
    this.outfit(this.save.data.kit);
  }

  outfit(id) { const o = OUTFITS.find((x) => x.id === id) || OUTFITS[0]; applyOutfit(this.player.rig.uniforms, o); return o; }

  // --- changing course -------------------------------------------------------

  // Whites out, swaps the mountain, waits for terrain, then calls `then`.
  load(def, then) {
    this.loading = { def, then, stage: 0, t: 0 };
    this.fadeTo = 1;
  }

  stepLoad(dt) {
    const l = this.loading;
    l.t += dt;
    if (l.stage === 0 && this.fade > 0.985) {
      const same = this.def && this.def.id === l.def.id && this.def.env === l.def.env;
      this.ghost.set(null);
      this.avalanche.stop();
      if (!same) { this.world.load(l.def); this.def = l.def; } else { this.world.props.setCourse(this.world.course, l.def); this.world.trail.clear(); this.world.powder.clear(); }
      this.player.reset(this.world.course, 4);
      this.cam.cut('chase'); this.cam.snap(this.player);
      l.stage = 1; l.settled = 0;
    } else if (l.stage === 1) {
      // Two drawn frames after the last tile: enough for new pipelines and shadow maps to settle.
      l.settled = this.world.ready >= 0.999 ? l.settled + 1 : 0;
      if (l.settled > 3) { this.loading = null; this.fadeTo = 0; l.then(); }
    }
  }

  // --- screens ----------------------------------------------------------------

  title() {
    const def = this.def && !this.def.endless ? this.def : RUN_BY_ID[this.lastRun] || RUNS[0];
    this.load(def, () => this.attract());
    this.leavePlay();
    this.state = 'title';
    this.ui.show('title');
    this.audio.playMusic('menu');
  }

  // Shows a run behind the menus with the autopilot skiing it.
  preview(id) {
    clearTimeout(this.previewT);
    if (this.def && this.def.id === id && !this.loading) return;
    this.previewT = setTimeout(() => { if (this.state === 'title') this.load(RUN_BY_ID[id], () => this.attract()); }, 260);
  }

  attract() {
    if (this.state !== 'title') return;
    this.world.props.hideGates = true; // the title camera flies where gates would stand
    this.player.phys.respawn(60, 14);
    this.player.visual.set(this.player.phys.pos.x, this.player.phys.pos.y, this.player.phys.pos.z);
    this.cam.cut('shot', attractShot());
  }

  leavePlay() {
    clearTimeout(this.previewT);
    this.input.active = false; this.input.release();
    this.paused = false; this.mode = null; this.slow = 1;
    this.audio.duck(false);
    this.ghost.set(null);
  }

  // --- starting ------------------------------------------------------------------

  startRun(id) { this.lastRun = id; this.begin('run', RUN_BY_ID[id]); }
  startAvalanche() { this.begin('avalanche', { ...ENDLESS.avalanche, seed: 5150 + Math.floor(Math.random() * 1e6) }); }
  startFree(env = 'dawn') { this.begin('free', { ...ENDLESS.free, env, seed: 8080 + Math.floor(Math.random() * 1e6) }); }
  restart() {
    this.keep();
    const m = this.mode || this.lastMode;
    if (m === 'run') this.startRun(this.def.id); else if (m === 'avalanche') this.startAvalanche(); else this.startFree(this.def.env);
  }

  begin(mode, def) {
    this.leavePlay();
    clearTimeout(this.finishT);
    this.state = 'loading'; this.mode = this.lastMode = mode; this.banked = undefined;
    this.ui.show('loading', { def });
    this.load(def, () => this.intro());
  }

  intro() {
    this.state = 'intro';
    this.world.props.hideGates = false;
    this.score.reset(); this.rec.clear();
    this.banked = 0; this.unlocked = []; this.pendingOut = false; this.crashReady = false; this.boosting = false;
    this.bestBefore = this.mode === 'run' ? 0 : this.save.data.endless[this.mode].best;
    this.time = 0; this.penalty = 0; this.gateIndex = 0; this.passed = 0; this.missed = 0; this.crystalRun = 0; this.crystalT = 0; this.falls = 0;
    const c = this.world.course;
    this.gates = [];
    if (!c.endless) for (let i = 0; i < c.length / 100; i++) this.gates.push(...c.features(i).gates);
    this.world.props.nextGate = this.gates.length ? 0 : -1;
    this.player.reset(c, 2.4); this.player.stand = 1;
    this.countT = this.mode === 'run' ? 3.0 : this.mode === 'avalanche' ? 3.4 : 2.2; this.count = 4;
    // Avalanche mode lingers on the view uphill, so the slide is seen before it is behind you.
    this.cam.cut('shot', introShot(this.countT - 0.1, this.mode === 'avalanche' ? 0.5 : 0));
    this.audio.playMusic(this.mode === 'avalanche' ? 'avalanche' : this.world.preset.music);
    this.ui.show('hud', { mode: this.mode, def: this.def, gates: this.gates.length });
    this.input.release(); this.input.active = true;
    if (this.mode === 'avalanche') this.avalanche.start(2);
    if (this.mode === 'run' && this.save.data.settings.ghost) { const g = this.save.run(this.def.id).ghost; this.ghost.set(g ? decodeGhost(g, c.length) : null); }
    this.prompt = null; this.promptT = 0;
  }

  go() {
    this.state = 'play';
    this.cam.cut('chase');
    this.player.phys.vel.z = -4.5;
    this.player.push = 1;
    this.audio.play('go');
    this.ui.count(this.mode === 'avalanche' ? 'Run!' : 'Go');
  }

  // Escape, P and Start: pause while skiing, one step back on any menu.
  togglePause() {
    if (!['hud', 'loading', 'finish'].includes(this.ui.screen)) { this.audio.play('back'); return this.ui.back(); }
    if (this.paused) return this.resume();
    if (this.state !== 'play' && this.state !== 'intro') return;
    this.paused = true;
    this.input.active = false; this.input.release();
    this.audio.duck(true); this.audio.play('back');
    this.ui.show('pause', { mode: this.mode, def: this.def });
  }
  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.input.active = true;
    this.audio.duck(false);
    this.ui.show('hud', { keep: true });
  }

  // --- frame -----------------------------------------------------------------------

  frame(dt) {
    this.fade += clamp(this.fadeTo - this.fade, -dt * 2.6, dt * 4.5);
    fx.fade.value = this.ui.bootVisible ? 0 : smoothstep(0, 1, this.fade);
    if (this.loading) this.stepLoad(dt);
    if (this.paused || (this.state !== 'play' && this.state !== 'intro')) this.input.pollPad(); // read() polls while skiing
    if (this.paused) { this.draw(0); return; }

    const p = this.player, ph = p.phys, st = this.state;
    let input = IDLE;
    if (st === 'title' || st === 'loading') {
      if (this.cam.mode === 'shot' && !this.loading) {
        input = this.bot.read(ph, this.world); input.boost = false;
        if (ph.s > this.world.course.length - 90) this.attractAgain();
      }
    } else if (st === 'intro') {
      this.input.read(true);
      this.countT -= dt;
      const n = Math.ceil(this.countT);
      if (this.mode === 'run' && n < this.count && n > 0 && n <= 3) { this.count = n; this.ui.count(String(n)); this.audio.play('count'); }
      if (this.countT <= 0) this.go();
    } else if (st === 'play') {
      input = this.autopilot ? this.autopilot.read(ph, this.world) : this.input.read(ph.grounded);
    } else if (st === 'finish' || st === 'results') {
      input = { x: clamp(-ph.yaw * 1.5, -1, 1), y: ph.s > this.world.course.length + 6 ? -1 : 0, jump: false, boost: false };
    }

    const sdt = dt * this.slow;
    if (st === 'play') this.playStep(dt, sdt, input);
    const prev = { x: p.visual.x, y: p.visual.y, z: p.visual.z };
    const hold = st === 'intro' || (st === 'loading' && !!this.loading) || (st === 'title' && !!this.loading && this.loading.stage === 1);
    if (hold) { p.poseNow(dt, IDLE); p.focus.copy(p.visual); p.focus.y += 0.9; } else p.update(sdt, input);
    p.push = Math.max(0, p.push - dt * 1.3);
    p.stand = lerp(p.stand, st === 'intro' ? 1 : st === 'finish' && ph.speed < 2 ? 1 : 0, 1 - Math.exp(-dt * 4));
    p.cheer = lerp(p.cheer, (st === 'finish' || st === 'results') && ph.speed < 5 && this.lastMode === 'run' ? 1 : 0, 1 - Math.exp(-dt * 3));
    if (st === 'play') { this.events(p.events); this.collect(p.visual, prev); }
    else if (st === 'title') for (const e of p.events) if (e.type === 'crash' || e.type === 'out') this.attractAgain();
    if (this.mode === 'avalanche') this.avalanche.update(dt, ph.s, this.world.course, st !== 'play');
    this.draw(sdt);
  }

  attractAgain() { if (this.loading) return; this.load(this.def, () => this.attract()); }

  playStep(dt, sdt, input) {
    const ph = this.player.phys, sc = this.score, c = this.world.course;
    this.time += sdt;
    sc.tick(dt);
    sc.maxSpeed = Math.max(sc.maxSpeed, ph.speed);
    if (!ph.crashed && this.mode === 'run') this.rec.sample(this.time, ph, this.penalty);

    // Flow boost burns while held.
    if (input.boost && sc.flow > (this.boosting ? 0.004 : 0.12) && !ph.crashed) {
      if (!this.boosting) { this.audio.play('boost'); this.cam.kick(0.35); this.learn('boost'); }
      this.boosting = true; sc.flow = Math.max(0, sc.flow - dt * 0.26); ph.boost = 0.12;
    } else this.boosting = false;

    // Gates.
    while (this.gateIndex < this.gates.length && ph.s >= this.gates[this.gateIndex].s) {
      const g = this.gates[this.gateIndex], off = ph.pos.x - (c.center(g.s) + g.d), ok = Math.abs(off) < g.half + 0.1;
      const pole = Math.abs(Math.abs(off) - (g.half + 0.4));
      if (pole < 0.95) { this.world.props.hitPole(g.index, off > 0 ? 1 : 0); this.audio.play('clack', { pan: Math.sign(off) * 0.4 }); this.cam.kick(0.15); }
      this.world.props.passGate(g.index, ok);
      if (ok) { this.passed++; sc.addFlow(0.055); this.audio.play('gate', { blue: g.index % 2 }); this.split(g); }
      else { this.missed++; this.penalty += MISS_PENALTY; this.audio.play('miss'); this.ui.toast(`Missed gate, +${MISS_PENALTY} s`, 'bad'); }
      this.gateIndex++;
      this.world.props.nextGate = this.gateIndex;
    }
    if (this.mode === 'run' && ph.s >= c.length && !ph.crashed) return this.finish();
    if (this.mode === 'avalanche' && this.avalanche.gap < 1.5) return this.buried();

    if (ph.crashed) this.recover(dt);
    this.tutorial(dt, input);
    this.crystalT -= dt;
    if (this.crystalT <= 0) this.crystalRun = 0;
  }

  split(g) {
    if (!this.ghost.data) return;
    const t = this.ghost.timeAt(g.s);
    if (t !== null) this.ui.delta(this.time + this.penalty - t);
  }

  events(list) {
    const p = this.player, sc = this.score, a = this.audio;
    for (const e of list) {
      if (e.type === 'land') {
        if (e.air > 0.22) a.play('land', e);
        if (e.quality === 'crash') continue;
        this.cam.kick(saturate(e.impact / 16) * 0.5);
        if (e.impact > 13) this.frost = Math.max(this.frost, 0.25);
        const t = sc.land(e);
        if (t) { this.ui.trick(t); a.play('trick', { big: t.points > 700 }); this.learn('trick'); }
      } else if (e.type === 'pop') { a.play('pop', e); if (e.power > 0.15 || e.perfect) this.learn('jump'); }
      else if (e.type === 'near') { const pts = sc.nearMiss(e.gap); a.play('near', e); this.ui.toast(`Close call +${pts}`, 'good'); }
      else if (e.type === 'brush') a.play('brush');
      else if (e.type === 'bump') { a.play('bump'); this.cam.kick(0.4); }
      else if (e.type === 'net') { a.play('net'); this.cam.kick(0.3); }
      else if (e.type === 'crash') this.crashed(e);
      else if (e.type === 'out' && !p.phys.crashed && !this.pendingOut) { this.pendingOut = true; this.ui.toast('Back to the piste'); this.fadeTo = 1; this.outT = 0.3; }
    }
    if (this.pendingOut && (this.outT -= 1 / 60) <= 0) { this.pendingOut = false; this.putBack(); }
  }

  crashed() {
    this.falls++;
    this.audio.play('crash'); this.cam.cut('crash'); this.cam.kick(0.9);
    this.frost = 0.85; this.crashT = 0; this.score.combo = 0; this.score.flow *= 0.5;
    this.boosting = false;
  }

  // Tumble, then a short white-out and back on the skis. Jump skips the wait.
  recover(dt) {
    this.crashT += dt;
    const jump = !this.autopilot && this.input.state.jump;
    if (!jump) this.crashReady = true;
    const skip = this.crashReady && jump && this.crashT > 0.5;
    if ((this.crashT > 1.75 || skip) && this.fadeTo === 0) this.fadeTo = 1;
    if (this.fadeTo === 1 && this.fade > 0.98) { this.crashReady = false; this.putBack(); }
  }

  putBack() {
    const ph = this.player.phys, c = this.world.course;
    let s = Math.max(6, ph.s - 3);
    if (this.player.ragdoll.active) s = Math.max(s, -this.player.focus.z - 2);
    if (this.mode === 'run') s = Math.min(s, c.length - 25);
    // Step down the hill until the spot is clear of trees and jumps.
    for (let k = 0; k < 14; k++) {
      const x = c.lineX(s);
      const tree = this.world.obstaclesNear(x, -s, 0).some((o) => Math.hypot(o.x - x, o.z + s) < o.r + 2.4);
      if (!tree && c.kickerLift(x, -s) === 0) break;
      s += 3;
    }
    if (this.mode === 'run') { while (this.gateIndex < this.gates.length && this.gates[this.gateIndex].s < s) s = Math.min(s, this.gates[this.gateIndex].s - 4); }
    this.player.reset(c, s); ph.respawn(s, 10);
    this.player.visual.set(ph.pos.x, ph.pos.y, ph.pos.z); this.player.prevPos.copy(this.player.visual);
    this.cam.cut('chase'); this.cam.snap(this.player);
    this.fade = 1; this.fadeTo = 0; this.frost = 0;
  }

  collect(p, prev) {
    for (const q of this.world.props.collect(p, prev)) {
      this.score.crystals++; this.score.addFlow(0.014);
      this.audio.play('crystal', { n: this.crystalRun++ }); this.crystalT = 1.2;
      this.world.powder.emit({ n: 26, x: q.x, y: q.y, z: q.z, jitter: 0.25, vx: 0, vy: 1.4, vz: this.player.phys.vel.z * 0.75, spread: 2.6, size: 0.022, life: 0.7, drag: 0.8, gravity: 4, kind: 1 });
      this.ui.crystal(this.score.crystals);
    }
  }

  // --- endings -------------------------------------------------------------------------

  finish() {
    this.state = 'finish';
    const total = this.time + this.penalty, r = this.save.run(this.def.id), d = this.save.data, sc = this.score;
    const medal = this.def.medals.reduce((m, t, i) => (total <= t ? i + 1 : m), 0);
    const prevBest = r.best ? r.best / 1000 : 0, isBest = !prevBest || total < prevBest, prevMedal = r.medal;
    if (isBest) { r.best = Math.round(total * 1000); r.ghost = this.rec.encode(); }
    r.medal = Math.max(r.medal, medal); r.style = Math.max(r.style, sc.style);
    const unlocked = this.bank();
    this.save.write();
    this.result = { mode: 'run', def: this.def, total, time: this.time, penalty: this.penalty, medal, newMedal: medal > prevMedal, isBest, prevBest, passed: this.passed, gates: this.gates.length, score: sc, falls: this.falls, unlocked };
    this.audio.play('finish');
    this.input.active = false; this.input.release();
    this.world.props.nextGate = -1;
    this.cam.cut('shot', finishShot());
    // Snow cannons either side of the arch.
    const f = this.world.props.finishPos, W = this.world.props.finishW;
    if (f) for (const q of [-1, 1]) for (let i = 0; i < 2; i++) this.world.powder.emit({ n: this.world.powder.count * 0.05, x: f.x + q * W, y: f.y + 1 + i * 5, z: f.z - 1, jitter: 0.5, vx: -q * 5, vy: 11 - i * 6, vz: -9, spread: 4, size: 0.55, life: 2.8, drag: 0.9, gravity: 4 });
    this.ui.show('finish', this.result);
    this.finishT = setTimeout(() => this.results(), 2300);
  }

  buried() {
    this.state = 'finish';
    const m = this.player.phys.s - 2.4, sc = this.score, prev = this.bestBefore;
    const isBest = m > prev, unlocked = this.keep();
    this.result = { mode: 'avalanche', def: this.def, metres: m, isBest, prevBest: prev, score: sc, time: this.time, falls: this.falls, unlocked };
    this.audio.play('buried'); this.cam.kick(1.2); this.frost = 1; this.fadeTo = 0.55;
    this.input.active = false; this.input.release();
    if (!this.player.phys.crashed) this.player.phys.crash('avalanche');
    this.finishT = setTimeout(() => { this.avalanche.stop(); this.results(); }, 1500);
  }

  // Saves what the run has earned so far. Leaving, restarting or losing the tab never costs
  // crystals or distance, and calling this twice never counts them twice.
  keep() {
    if (!this.mode || this.banked === undefined) return [];
    if (this.mode !== 'run') {
      const e = this.save.data.endless[this.mode];
      e.best = Math.max(e.best, this.player.phys.s - 2.4); e.style = Math.max(e.style, this.score.style);
    }
    const u = this.bank();
    this.save.write();
    return u;
  }

  bank() {
    const d = this.save.data, before = d.crystals;
    d.crystals += this.score.crystals - this.banked;
    this.banked = this.score.crystals;
    this.unlocked.push(...OUTFITS.filter((o) => o.need > before && o.need <= d.crystals));
    return this.unlocked;
  }

  results() {
    if (this.state !== 'finish') return;
    this.state = 'results'; this.mode = null;
    this.fadeTo = 0; this.frost = Math.min(this.frost, 0.3);
    if (this.result.newMedal) this.audio.play('medal'); else if (this.result.unlocked.length) this.audio.play('unlock');
    this.audio.playMusic('menu');
    this.ui.show('results', this.result);
  }

  quit() {
    clearTimeout(this.finishT);
    this.keep();
    this.title();
  }

  // --- first-run prompts -----------------------------------------------------------------

  learn(k) { if (!this.save.data.learned[k]) { this.save.data.learned[k] = true; this.save.write(); if (this.prompt === k) { this.prompt = null; this.ui.prompt(null); } } }

  tutorial(dt, input) {
    const L = this.save.data.learned, ph = this.player.phys;
    if (L.steer && L.tuck && L.jump && L.trick && L.boost) return;
    let want = null;
    if (!L.steer) { want = 'steer'; if (Math.abs(input.x) > 0.4) this.steerT = (this.steerT || 0) + dt; if (this.steerT > 0.7) this.learn('steer'); }
    else if (!ph.grounded && ph.airTime > 0.2 && !L.trick) want = 'trick';
    else if (!L.jump && this.rampAhead(38)) want = 'jump';
    else if (!L.boost && this.score.flow > 0.3) want = 'boost';
    else if (!L.tuck && this.time > 7) { want = 'tuck'; if (ph.tuck > 0.8 && ph.speed > 15) this.learn('tuck'); }
    if (want !== this.prompt && (this.promptT -= dt) <= 0) { this.prompt = want; this.promptT = want ? 0.9 : 0.2; this.ui.prompt(want); }
  }

  rampAhead(m) {
    const c = this.world.course, ph = this.player.phys;
    for (let i = Math.floor(ph.s / 100); i <= Math.floor((ph.s + m) / 100); i++) for (const k of c.features(Math.max(0, i)).kickers) if (k.s + k.len > ph.s && k.s - ph.s < m && Math.abs(ph.pos.x - c.center(k.s) - k.d) < 9) return true;
    return false;
  }

  // --- presentation -------------------------------------------------------------------------

  draw(dt) {
    const p = this.player, ph = p.phys, c = this.world.course, play = this.state === 'play';
    if (!c) return;
    this.cam.update(Math.max(dt, 0), p, c);
    if (this.ghost.data && (play || this.state === 'intro')) this.ghost.update(dt, this.time, c, p.visual);
    const reduced = this.cam.reduced ? 0 : 1;
    const lively = play || this.state === 'title' ? 1 : 0;
    fx.speed.value = lerp(fx.speed.value, lively * reduced * smoothstep(20, 40, ph.speed) * (this.state === 'title' ? 0.3 : 1), 0.1);
    fx.boost.value = lerp(fx.boost.value, reduced * (this.boosting && play ? 1 : 0), 0.12);
    fx.blur.value = reduced;
    this.frost = Math.max(0, this.frost - dt * 0.55);
    if (this.mode === 'avalanche' && play) this.frost = Math.max(this.frost, smoothstep(24, 4, this.avalanche.gap) * 0.5);
    fx.frost.value = lerp(fx.frost.value, this.frost, 0.2);
    if (this.mode === 'avalanche' && play && this.avalanche.gap < 60) this.cam.shake = Math.max(this.cam.shake, (reduced * (60 - this.avalanche.gap)) / 60 * 0.42);
    this.world.update(dt, p.visual, this.cam.vel);
    this.audio.frame({ speed: ph.crashed ? 0 : ph.speed, air: ph.grounded ? 0 : 1, lean: ph.lean, brake: ph.brake, deep: ph.deep, boost: this.boosting ? 1 : 0, avalanche: this.mode === 'avalanche' && this.avalanche.active ? this.avalanche.threat : 0, active: !this.paused && (play || this.state === 'finish') });
    if (this.audio.score) this.audio.score.setIntensity(play ? saturate(0.25 + smoothstep(8, 34, ph.speed) * 0.45 + this.score.flow * 0.35 + (this.boosting ? 0.3 : 0)) : 0.1);
    if (play || this.state === 'intro') this.ui.hud(this);
  }
}
