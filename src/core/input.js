// Keyboard, touch, tilt and gamepad merged into one state: x (−1 left … 1 right),
// y (−1 brake/back … 1 tuck/forward), jump, boost. Menu navigation events go through onMenu.
import { clamp } from './noise.js';

const KEYS = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  Space: 'jump', ShiftLeft: 'boost', ShiftRight: 'boost', KeyF: 'boost', Enter: 'confirm',
};

export class Input {
  constructor() {
    this.codes = new Set(); this.keys = new Set();
    this.state = { x: 0, y: 0, jump: false, boost: false };
    this.touch = { x: 0, y: 0, jump: false, boost: false, active: false };
    this.tilt = { on: false, x: 0, base: null };
    this.active = false;       // true while a run is being skied
    this.device = matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys';
    this.onPause = () => {}; this.onMenu = () => {}; this.onDevice = () => {}; this.onAny = () => {};
    this.autoTuck = true;
    this.padPrev = [];
    addEventListener('keydown', (e) => this.key(e, true));
    addEventListener('keyup', (e) => this.key(e, false));
    addEventListener('blur', () => this.release());
    addEventListener('pointerdown', (e) => { this.onAny(); if (e.pointerType === 'touch') this.setDevice('touch'); }, { capture: true });
    this.tiltHandler = (e) => this.onTilt(e);
  }

  setDevice(d) { if (d !== this.device) { this.device = d; this.onDevice(d); } }

  release() {
    this.codes.clear(); this.keys.clear();
    this.touch.x = this.touch.y = 0; this.touch.jump = this.touch.boost = this.touch.active = false;
  }

  key(e, down) {
    const k = KEYS[e.code];
    // Releases always count, whatever modifier is down, or a key would stick.
    if (!down) { this.codes.delete(e.code); this.syncKeys(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    this.onAny();
    if (e.code === 'Escape' || e.code === 'KeyP') { e.preventDefault(); if (!e.repeat) this.onPause(); return; }
    if (!k) return;
    if (this.active) {
      e.preventDefault();
      this.setDevice('keys');
      this.codes.add(e.code); this.syncKeys();
      return;
    }
    // A key still held from the run must not press the button that appears under it.
    if (e.repeat && (k === 'jump' || k === 'confirm')) { e.preventDefault(); return; }
    if (e.code.startsWith('Arrow') && this.onMenu(k) !== false) e.preventDefault();
  }

  // Two keys can share an action, so actions are derived from the physical keys held.
  syncKeys() { this.keys.clear(); for (const c of this.codes) this.keys.add(KEYS[c]); }

  // --- touch: the left half is a floating stick, the right side has two buttons ---
  bindTouch({ stickZone, knob, ring, jump, boost }) {
    let id = null, ox = 0, oy = 0;
    const R = 58;
    const move = (e) => {
      if (e.pointerId !== id) return;
      let dx = e.clientX - ox, dy = e.clientY - oy;
      const l = Math.hypot(dx, dy);
      // The origin follows a long drag so reversing direction is always immediate.
      if (l > R) { ox += dx * (1 - R / l); oy += dy * (1 - R / l); dx *= R / l; dy *= R / l; ring.style.transform = `translate(${ox}px,${oy}px)`; }
      knob.style.transform = `translate(${dx}px,${dy}px)`;
      const dead = (v) => (Math.abs(v) < 0.10 ? 0 : Math.sign(v) * Math.pow((Math.abs(v) - 0.10) / 0.90, 1.25));
      this.touch.x = clamp(dead(dx / R), -1, 1); this.touch.y = clamp(-dead(dy / R) * 1.1, -1, 1);
    };
    const end = (e) => { if (e.pointerId !== id) return; id = null; this.touch.x = this.touch.y = 0; this.touch.active = false; ring.classList.remove('on'); knob.style.transform = ''; };
    stickZone.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      e.preventDefault();
      id = e.pointerId; ox = e.clientX; oy = e.clientY;
      try { stickZone.setPointerCapture(id); } catch { /* the pointer may already be gone */ }
      this.touch.active = true;
      ring.style.transform = `translate(${ox}px,${oy}px)`; ring.classList.add('on');
    });
    stickZone.addEventListener('pointermove', move);
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) stickZone.addEventListener(t, end);
    for (const [el, name] of [[jump, 'jump'], [boost, 'boost']]) {
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); this.touch[name] = true; el.classList.add('down'); try { el.setPointerCapture(e.pointerId); } catch { /* as above */ } });
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, () => { this.touch[name] = false; el.classList.remove('down'); });
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  async setTilt(on) {
    if (on === this.tilt.on) return on;
    if (on) {
      const D = window.DeviceOrientationEvent;
      if (!D) return false;
      if (typeof D.requestPermission === 'function') {
        try { if ((await D.requestPermission()) !== 'granted') return false; } catch { return false; }
      }
      addEventListener('deviceorientation', this.tiltHandler);
    } else removeEventListener('deviceorientation', this.tiltHandler);
    this.tilt.on = on; this.tilt.x = 0;
    return on;
  }

  onTilt(e) {
    if (e.gamma === null) return;
    const a = screen.orientation ? screen.orientation.angle : window.orientation || 0;
    const roll = a === 90 ? e.beta : a === 270 || a === -90 ? -e.beta : e.gamma;
    this.tilt.x = clamp(roll / 24, -1, 1);
  }

  pollPad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let pad = null;
    for (const p of pads) if (p && p.connected && p.mapping === 'standard') { pad = p; break; }
    if (!pad) return null;
    const b = (i) => !!(pad.buttons[i] && pad.buttons[i].pressed);
    const press = (i) => b(i) && !this.padPrev[i];
    if (pad.buttons.some((x) => x.pressed) || Math.abs(pad.axes[0]) > 0.4) this.setDevice('pad');
    if (press(9)) this.onPause();
    if (!this.active) {
      if (press(12)) this.onMenu('up'); if (press(13)) this.onMenu('down'); if (press(14)) this.onMenu('left'); if (press(15)) this.onMenu('right');
      if (press(0)) this.onMenu('confirm'); if (press(1)) this.onMenu('back');
    }
    this.padPrev = pad.buttons.map((x) => x.pressed);
    const dz = (v) => (Math.abs(v) < 0.14 ? 0 : v);
    return {
      x: clamp(dz(pad.axes[0]) + (b(15) ? 1 : 0) - (b(14) ? 1 : 0), -1, 1),
      y: clamp(-dz(pad.axes[1]) + (b(12) ? 1 : 0) - (b(13) ? 1 : 0) + (pad.buttons[7] ? pad.buttons[7].value : 0) - (pad.buttons[6] ? pad.buttons[6].value : 0), -1, 1),
      jump: b(0), boost: b(1) || b(2) || b(5),
    };
  }

  read(grounded) {
    const k = this.keys, s = this.state, t = this.touch;
    const pad = this.pollPad();
    let x = (k.has('right') ? 1 : 0) - (k.has('left') ? 1 : 0);
    let y = (k.has('up') ? 1 : 0) - (k.has('down') ? 1 : 0);
    let jump = k.has('jump'), boost = k.has('boost');
    if (this.device === 'touch' || t.active || t.jump || t.boost) {
      x += t.x; y += t.y; jump = jump || t.jump; boost = boost || t.boost;
      if (this.tilt.on && !t.active) x += this.tilt.x;
      // With a thumb on the stick there is no spare finger for tucking, so ride it automatically.
      if (this.autoTuck && grounded && Math.abs(x) < 0.32 && y > -0.2) y = Math.max(y, 1);
    }
    if (pad) { x += pad.x; y += pad.y; jump = jump || pad.jump; boost = boost || pad.boost; }
    s.x = clamp(x, -1, 1); s.y = clamp(y, -1, 1); s.jump = jump; s.boost = boost;
    return s;
  }
}
