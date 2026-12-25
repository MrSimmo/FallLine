// DOM interface: screens, HUD, settings. Talks to the game only through its public methods.
import { RUNS, RUN_BY_ID, runLength } from '../world/runs.js';
import { ENVIRONMENTS } from '../world/environments.js';
import { Course } from '../world/course.js';
import { SAMPLE } from '../game/ghost.js';
import { OUTFITS } from '../player/outfits.js';
import { TIERS, TIER_NAMES } from '../core/quality.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const GRADE = { green: 'var(--green)', blue: 'var(--blue)', red: 'var(--red)', black: 'var(--piste-black)' };
const MEDALS = ['', 'bronze', 'silver', 'gold'];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function formatTime(t) {
  const cs = Math.round(Math.max(0, t) * 100), m = Math.floor(cs / 6000), s = Math.floor(cs / 100) % 60;
  return `${m}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}
const metres = (m) => `${Math.floor(Math.max(0, m)).toLocaleString('en-GB')} m`;

export class UI {
  constructor(save, audio, input) {
    this.save = save; this.audio = audio; this.input = input;
    this.bootVisible = true;
    this.screen = null;
    this.selected = RUNS[0].id;
    this.freeEnv = 'dawn';
    this.cache = {};
    this.el = Object.fromEntries(['hud', 'touch', 'hud-time', 'hud-sub', 'hud-delta', 'hud-kmh', 'hud-unit', 'hud-flow', 'hud-crystals', 'hud-course', 'hud-wave', 'hud-trick', 'hud-toast', 'hud-count', 'hud-prompt', 'run-card', 'piste-map', 'kit-list', 'kit-count', 'free-env', 'settings-body', 'title-note', 'pause-keys', 't-boost', 't-jump'].map((id) => [id, document.getElementById(id)]));
  }

  bind(game) {
    this.game = game;
    const g = game;
    // The second half of a double click or tap must not press whatever the new screen put under
    // it. Same spot, just after a screen change: a quick press elsewhere is deliberate.
    let last = null;
    document.addEventListener('click', (e) => {
      if (e.detail === 0) return; // keyboard and gamepad
      const t = performance.now(), again = last && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 30;
      if (again && t - last.t < 450 && this.changedAt >= last.t) { e.stopPropagation(); e.preventDefault(); return; }
      last = { x: e.clientX, y: e.clientY, t };
    }, true);
    document.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      this.audio.unlock();
      if (!b.closest('#touch') && b.id !== 'btn-pause') this.audio.play(b.classList.contains('text') ? 'back' : 'select');
      const go = b.dataset.go;
      if (go === 'avalanche') g.startAvalanche();
      else if (go) this.show(go);
    });
    document.addEventListener('focusin', (e) => { if (e.target.matches('button') && this.keyNav) this.audio.play('move'); });
    $('#btn-pause').onclick = () => g.togglePause();
    $('#p-resume').onclick = () => g.resume();
    $('#p-restart').onclick = () => { g.paused = false; g.restart(); };
    $('#p-quit').onclick = () => { g.paused = false; g.quit(); };
    $('#p-settings').onclick = () => { this.settingsFrom = 'pause'; this.show('settings'); };
    $('#settings-back').onclick = () => this.back();
    $('#btn-free').onclick = () => g.startFree(this.freeEnv);
    this.input.onMenu = (d) => this.navigate(d);
    this.input.onAny = () => this.audio.unlock();
    this.input.onDevice = () => this.device();
    this.input.bindTouch({ stickZone: $('#stick-zone'), knob: $('#stick b'), ring: $('#stick'), jump: this.el['t-jump'], boost: this.el['t-boost'] });
    this.buildMap(); this.buildFree();
    this.applySettings();
    this.device();
  }

  // --- screens ---
  show(name, data = {}) {
    const from = this.screen;
    this.changedAt = performance.now();
    document.getElementById('update').hidden = !(this.updateReady && name === 'title');
    if (name === 'hud' || name === 'loading' || name === 'finish') {
      $$('.screen').forEach((s) => { s.hidden = true; });
      this.screen = name;
      this.el.hud.hidden = name === 'loading' || name === 'finish';
      if (name === 'hud' && !data.keep) this.resetHud(data);
      this.device();
      if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
      return;
    }
    this.el.hud.hidden = true;
    $$('.screen').forEach((s) => { s.hidden = s.id !== 's-' + name; });
    this.screen = name;
    if (name === 'title') this.titleNote();
    if (name === 'runs') this.pick(this.selected, false);
    if (name === 'kit') this.buildKit();
    if (name === 'settings') { if (from !== 'pause') this.settingsFrom = 'title'; this.buildSettings(); }
    if (name === 'pause') this.pauseKeys(data);
    if (name === 'results') this.results(data);
    this.device();
    const el = $('#s-' + name), first = $('[aria-checked=true]', el) || $('.flag', el) || $('button', el);
    if (first && this.input.device !== 'touch') first.focus({ preventScroll: true, focusVisible: this.keyNav === true });
    el.scrollTop = 0;
  }

  back() {
    const s = this.screen;
    if (s === 'settings') this.show(this.settingsFrom || 'title', { mode: this.game.mode, def: this.game.def });
    else if (s === 'pause') this.game.resume();
    else if (s === 'results') this.game.quit();
    else if (s !== 'title' && s !== 'hud') this.show('title');
  }

  // Spatial focus movement for arrow keys and gamepads.
  navigate(dir) {
    this.keyNav = true;
    if (this.screen === 'hud' || this.screen === 'loading' || this.screen === 'finish' || this.bootVisible) return false;
    const a = document.activeElement;
    if (dir === 'confirm') { if (a && a.matches('button')) a.click(); return true; }
    if (dir === 'back') { this.audio.play('back'); this.back(); return true; }
    if (a && a.matches('input[type=range]') && (dir === 'left' || dir === 'right')) {
      if (this.input.device === 'pad') { a.value = Number(a.value) + (dir === 'right' ? 10 : -10); a.dispatchEvent(new Event('input')); a.dispatchEvent(new Event('change')); return true; }
      return false;
    }
    const root = $('#s-' + this.screen);
    const items = $$('button, input', root).filter((e) => e.offsetParent !== null);
    if (!items.length) return true;
    if (!a || !root.contains(a)) { items[0].focus({ focusVisible: true }); return true; }
    // Candidates must lie wholly past this element's edge; centres alone would jump sideways
    // between items that are only slightly staggered.
    const A = a.getBoundingClientRect(), mid = (r) => [r.left + r.width / 2, r.top + r.height / 2], [x, y] = mid(A);
    let best = null, bd = 1e9;
    for (const e of items) {
      if (e === a) continue;
      const R = e.getBoundingClientRect(), [ex, ey] = mid(R), slack = 10;
      const past = dir === 'right' ? R.left - A.right : dir === 'left' ? A.left - R.right : dir === 'down' ? R.top - A.bottom : A.top - R.bottom;
      if (past < -slack) continue;
      const off = dir === 'left' || dir === 'right' ? Math.abs(ey - y) : Math.abs(ex - x);
      const d = Math.max(0, past) + off * (dir === 'left' || dir === 'right' ? 2.2 : 0.6);
      if (d < bd) { bd = d; best = e; }
    }
    if (best) { best.focus({ focusVisible: true }); best.scrollIntoView({ block: 'nearest' }); }
    return true;
  }

  device() {
    const touch = this.input.device === 'touch';
    this.el.touch.hidden = !(touch && this.screen === 'hud');
    document.documentElement.classList.toggle('touching', touch);
    if (this.promptKey) this.prompt(this.promptKey);
  }

  titleNote() {
    const n = this.save.data.crystals, next = OUTFITS.find((o) => o.need > n);
    this.el['title-note'].textContent = !this.save.ok ? 'This browser is not saving progress. Private browsing may be on.' : n === 0 ? '' : next ? `${n} crystals. ${next.name} kit at ${next.need}.` : `${n} crystals. Every kit unlocked.`;
  }

  // --- piste map: each line is the real centre line of the run ---
  buildMap() {
    this.el['piste-map'].innerHTML = RUNS.map((r, i) => {
      const c = new Course(r), L = c.length, pts = [];
      let lo = 1e9, hi = -1e9;
      for (let s = 0; s <= L; s += 40) { const x = c.center(s); pts.push([x, s]); lo = Math.min(lo, x); hi = Math.max(hi, x); }
      const w = Math.max(hi - lo, 60), d = pts.map(([x, s], k) => `${k ? 'L' : 'M'}${(10 + ((x - lo) / w) * 80 + (100 - 100) / 2).toFixed(1)} ${((s / L) * 200).toFixed(1)}`).join('');
      r.drop = Math.round(-c.height(c.center(L), -L)); r.metres = L;
      const x0 = 10 + ((pts[0][0] - lo) / w) * 80;
      return `<button class="run" role="radio" style="--g:${GRADE[r.grade]};--i:${i}" data-run="${r.id}" aria-label="Run ${r.number}, ${esc(r.name)}, ${r.grade}"><span class="disc" style="margin-left:${((x0 - 50) * 0.5).toFixed(0)}%">${r.number}</span><svg class="line" viewBox="0 0 100 200" preserveAspectRatio="none" aria-hidden="true"><path class="under" vector-effect="non-scaling-stroke" d="${d}"/><path class="over" vector-effect="non-scaling-stroke" d="${d}"/></svg><span class="name"><i class="medal"></i>${esc(r.name)}</span></button>`;
    }).join('');
    $$('.run', this.el['piste-map']).forEach((b) => {
      b.addEventListener('click', () => { if (this.selected === b.dataset.run && this.confirmed) { this.game.startRun(this.selected); return; } this.pick(b.dataset.run, true); });
      b.addEventListener('focus', () => { if (this.keyNav) this.pick(b.dataset.run, false); });
    });
  }

  pick(id, clicked) {
    this.selected = id; this.confirmed = clicked;
    const r = RUN_BY_ID[id], sv = this.save.data.runs[id];
    $$('.run', this.el['piste-map']).forEach((b) => { const on = b.dataset.run === id, m = (this.save.data.runs[b.dataset.run] || {}).medal || 0; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; $('.medal', b).className = 'medal m' + m; });
    const best = sv && sv.best ? formatTime(sv.best / 1000) : 'Ski it once to set a time';
    this.el['run-card'].innerHTML = `<div><h3>${esc(r.name)}</h3><p>${esc(r.blurb)}</p></div>
      <div><dl class="facts"><dt>Best</dt><dd>${best}</dd><dt>Length</dt><dd>${metres(runLength(r))}, ${metres(r.drop)} down</dd><dt>Light</dt><dd>${ENVIRONMENTS[r.env].label}</dd></dl>
      <div class="times" style="margin-top:8px">${[3, 2, 1].map((m) => `<span><i class="medal m${m}"></i>${formatTime(r.medals[m - 1])}</span>`).join('')}</div></div>
      <button class="flag red">Ski ${esc(r.name)}</button>`;
    $('.flag', this.el['run-card']).onclick = () => this.game.startRun(id);
    this.game.preview(id);
  }

  buildFree() {
    const box = this.el['free-env'];
    box.innerHTML = Object.entries(ENVIRONMENTS).map(([k, e]) => `<button class="choice" role="radio" data-env="${k}" aria-checked="${k === this.freeEnv}">${e.label}</button>`).join('');
    box.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; this.freeEnv = b.dataset.env; $$('button', box).forEach((x) => x.setAttribute('aria-checked', x === b)); };
  }

  buildKit() {
    const n = this.save.data.crystals;
    this.el['kit-count'].textContent = n ? `You have collected ${n} crystals. Kits unlock as the total grows.` : 'Collect the blue crystals on any run to unlock kits.';
    this.el['kit-list'].innerHTML = OUTFITS.map((o) => {
      const c = o.colors, open = n >= o.need;
      return `<button class="kit" role="radio" data-kit="${o.id}" aria-checked="${this.save.data.kit === o.id}" aria-disabled="${!open}"><svg viewBox="0 0 80 62" aria-hidden="true"><path fill="${c.jacketA}" d="M14 22l14-9h24l14 9 6 30-10 3-6-18v25H24V37l-6 18-10-3z"/><path fill="${c.jacketB}" d="M14 22l14-9h24l14 9 2 9-14-6H26l-14 6z"/><path fill="${c.accent}" d="M12 31l14-6h28l14 6 .8 4L54 29H26l-14.800 6z"/><circle cx="40" cy="9" r="8.500" fill="${c.helmet}"/><path fill="${c.lensA}" d="M32 8h16v5H32z"/></svg><span>${esc(o.name)}</span><small>${open ? (this.save.data.kit === o.id ? 'Wearing' : 'Ready') : `At ${o.need} crystals`}</small></button>`;
    }).join('');
    $$('.kit', this.el['kit-list']).forEach((b) => { b.onclick = () => { const o = OUTFITS.find((x) => x.id === b.dataset.kit); if (n < o.need) return; this.save.data.kit = o.id; this.save.write(); this.game.outfit(o.id); this.buildKit(); const again = $(`[data-kit=${o.id}]`); if (again) again.focus({ preventScroll: true }); }; });
  }

  // --- settings ---
  buildSettings() {
    const s = this.save.data.settings, body = this.el['settings-body'], touch = matchMedia('(pointer: coarse)').matches;
    const LABEL = { quality: 'Picture quality', units: 'Speed in', ghost: 'Race your best run as a ghost', autoTuck: 'Tuck automatically', tilt: 'Steer by tilting', reduced: 'Camera shake and speed effects' };
    const choice = (key, opts, val) => `<div class="choices" role="radiogroup" aria-label="${LABEL[key]}">${opts.map(([v, l]) => `<button class="choice" role="radio" data-key="${key}" data-val="${v}" aria-checked="${String(v) === String(val)}">${l}</button>`).join('')}</div>`;
    const auto = this.game.gfx.tier.label;
    body.innerHTML = `
      <label class="row"><span>Music</span><input type="range" min="0" max="100" value="${Math.round(s.music * 100)}" data-vol="music" aria-label="Music volume"></label>
      <label class="row"><span>Sound</span><input type="range" min="0" max="100" value="${Math.round(s.sound * 100)}" data-vol="sound" aria-label="Sound volume"></label>
      <div class="row"><span>Picture quality</span>${choice('quality', [['auto', s.quality === 'auto' ? `Auto (${auto})` : 'Auto'], ...TIER_NAMES.map((t) => [t, TIERS[t].label])], s.quality)}<p>${this.game.gfx.isWebGPU ? 'Running on WebGPU.' : 'Running on WebGL 2. A newer browser may offer WebGPU and more detail.'} Changing this restarts the game.</p></div>
      <div class="row"><span>Speed in</span>${choice('units', [['kmh', 'km/h'], ['mph', 'mph']], s.units)}</div>
      <div class="row"><span>Race your best run as a ghost</span>${choice('ghost', [[true, 'On'], [false, 'Off']], s.ghost)}</div>
      ${touch ? `<div class="row"><span>Tuck automatically when going straight</span>${choice('autoTuck', [[true, 'On'], [false, 'Off']], s.autoTuck)}</div><div class="row"><span>Steer by tilting</span>${choice('tilt', [[true, 'On'], [false, 'Off']], s.tilt)}</div>` : ''}
      <div class="row"><span>Camera shake and speed effects</span>${choice('reduced', [[false, 'On'], [true, 'Off']], this.reduced())}</div>
      <div class="row"><div class="quiet" id="reset-box"><button class="text" id="btn-reset">Erase progress</button></div><p id="reset-note" role="status"></p></div>`;
    $$('input', body).forEach((i) => { const f = () => { i.style.setProperty('--v', i.value + '%'); s[i.dataset.vol] = i.value / 100; this.audio.setVolume(s.music, s.sound); }; f(); i.oninput = f; i.onchange = () => { this.save.write(); this.audio.play('select'); }; });
    $$('.choice', body).forEach((b) => { b.onclick = () => this.setChoice(b.dataset.key, b.dataset.val); });
    $('#btn-reset').onclick = () => {
      // "Keep it" takes the place of the button just pressed, so a double click is harmless.
      $('#reset-box').innerHTML = '<button class="text" id="reset-no">Keep it</button><button class="text" id="reset-yes">Erase it all</button>';
      this.note('This removes best times, medals, crystals and kits. It cannot be undone.');
      const done = (text) => { this.buildSettings(); this.note(text); $('#btn-reset').focus({ preventScroll: true }); };
      $('#reset-no').onclick = () => done('');
      $('#reset-yes').onclick = () => { this.save.reset(); this.game.outfit(this.save.data.kit); done('Progress erased.'); };
      $('#reset-no').focus({ preventScroll: true });
    };
  }

  async setChoice(key, val) {
    const s = this.save.data.settings;
    const v = val === 'true' ? true : val === 'false' ? false : val;
    if (key === 'tilt') { const ok = await this.input.setTilt(v); s.tilt = v && ok; this.save.write(); this.buildSettings(); if (v && !ok) this.note('Tilt is not available here. Allow motion access and try again.'); return; }
    const changed = s[key] !== v;
    s[key] = v; this.save.write();
    if (key === 'quality' && changed) { location.reload(); return; }
    this.applySettings(); this.buildSettings();
    const again = $(`[data-key=${key}][data-val=${val}]`); if (again) again.focus({ preventScroll: true });
  }
  note(t) { const n = $('#reset-note'); if (n) n.textContent = t; }

  reduced() { const r = this.save.data.settings.reduced; return r === null ? matchMedia('(prefers-reduced-motion: reduce)').matches : r; }
  applySettings() {
    const s = this.save.data.settings, r = this.reduced();
    document.documentElement.classList.toggle('reduced', r);
    this.game.cam.reduced = r;
    this.input.autoTuck = s.autoTuck;
    this.audio.setVolume(s.music, s.sound);
    this.el['hud-unit'].textContent = s.units === 'mph' ? 'mph' : 'km/h';
    this.unit = s.units === 'mph' ? 2.23694 : 3.6;
  }

  // --- HUD ---
  resetHud({ mode, gates }) {
    this.mode = mode; this.cache = {};
    this.el['hud-delta'].hidden = true;
    this.el['hud-trick'].replaceChildren(); this.el['hud-toast'].replaceChildren(); this.el['hud-count'].replaceChildren();
    this.prompt(null);
    this.el['hud-wave'].hidden = mode !== 'avalanche';
    this.el.hud.classList.toggle('wave', mode === 'avalanche');
    this.el['hud-course'].hidden = mode !== 'run';
    this.el['hud-sub'].textContent = mode === 'run' ? `Gate 0 of ${gates}` : '';
    this.crystal(0);
  }

  set(id, text) { if (this.cache[id] !== text) { this.cache[id] = text; this.el[id].textContent = text; } }

  hud(g) {
    const ph = g.player.phys, run = g.mode === 'run', c = g.world.course;
    this.set('hud-kmh', String(Math.round(ph.crashed ? 0 : ph.speed * this.unit)));
    this.set('hud-time', run ? formatTime(g.time + g.penalty) : metres(ph.s - 2.4));
    if (run) {
      this.set('hud-sub', `Gate ${g.gateIndex} of ${g.gates.length}`);
      const p = Math.min(1, Math.max(0, ph.s / c.length)).toFixed(3);
      if (this.cache.p !== p) { this.cache.p = p; $('.you', this.el['hud-course']).style.setProperty('--p', p); }
      const gd = g.ghost.data, gi = $('.ghost', this.el['hud-course']);
      gi.hidden = !gd;
      if (gd) { const k = Math.min(gd.length / SAMPLE - 1, Math.floor(g.time * 12)); gi.style.setProperty('--p', Math.min(1, -gd[k * SAMPLE + 2] / c.length).toFixed(3)); }
    } else this.set('hud-sub', g.score.style ? `${g.score.style.toLocaleString('en-GB')} style` : '');
    if (g.mode === 'avalanche') {
      const w = this.el['hud-wave'], gap = Math.max(0, Math.round(g.avalanche.gap));
      if (this.cache.gap !== gap) { this.cache.gap = gap; w.firstElementChild.textContent = `Avalanche ${gap} m behind`; w.style.setProperty('--p', Math.max(0, 1 - gap / 120).toFixed(2)); w.classList.toggle('near', gap < 28); }
    }
    const f = g.score.flow.toFixed(2);
    if (this.cache.f !== f) { this.cache.f = f; this.el['hud-flow'].style.setProperty('--f', f); this.el['t-boost'].classList.toggle('full', g.score.flow > 0.12); }
    if (this.cache.hot !== g.boosting) { this.cache.hot = g.boosting; this.el['hud-flow'].classList.toggle('hot', !!g.boosting); }
  }

  pop(box, html, cls, ms) { const d = document.createElement('div'); d.className = cls || ''; d.innerHTML = html; box.replaceChildren(d); setTimeout(() => d.remove(), ms); }
  count(t) { this.pop(this.el['hud-count'], esc(t), '', 950); }
  toast(t, cls) { this.pop(this.el['hud-toast'], esc(t), cls, 1500); }
  trick(t) { this.pop(this.el['hud-trick'], `<b>${esc(t.name)}</b><span>${t.quality === 'perfect' ? 'Perfect landing, ' : t.quality === 'sketchy' ? 'Sketchy landing, ' : ''}+${t.points}${t.combo > 1 ? `, ${t.combo} in a row` : ''}</span>`, t.quality, 1900); }
  crystal(n) { this.el['hud-crystals'].lastElementChild.textContent = n; }
  delta(d) {
    const e = this.el['hud-delta'];
    e.hidden = false; e.textContent = `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}`; e.className = 'plate small ' + (d <= 0 ? 'up' : 'down');
    clearTimeout(this.deltaT); this.deltaT = setTimeout(() => { e.hidden = true; }, 2200);
  }

  prompt(key) {
    this.promptKey = key;
    const e = this.el['hud-prompt'];
    e.hidden = !key;
    if (!key) return;
    const d = this.input.device, k = (x) => `<kbd>${x}</kbd>`;
    const T = {
      steer: { keys: `Steer with ${k('←')} ${k('→')}`, touch: 'Drag your left thumb to steer', pad: 'Steer with the left stick' },
      tuck: { keys: `Hold ${k('↑')} to tuck and go faster. ${k('↓')} brakes`, touch: 'Go straight to tuck. Pull down to brake', pad: 'Push the stick up to tuck, down to brake' },
      jump: { keys: `Hold ${k('Space')} up the ramp, let go at the lip`, touch: 'Hold Jump up the ramp, let go at the lip', pad: `Hold ${k('A')} up the ramp, let go at the lip` },
      trick: { keys: `${k('←')} ${k('→')} spin, ${k('↑')} ${k('↓')} flip, ${k('Space')} grab`, touch: 'Drag sideways to spin, up or down to flip', pad: `Stick spins and flips, ${k('A')} grabs` },
      boost: { keys: `Flow is up. Hold ${k('Shift')} to boost`, touch: 'Flow is up. Hold Boost', pad: `Flow is up. Hold ${k('B')} to boost` },
    };
    e.innerHTML = T[key][d];
  }

  pauseKeys() {
    const d = this.input.device;
    const rows = d === 'touch' ? [['Left thumb', 'Steer, brake, spin and flip'], ['Jump', 'Hold and release. In the air, grab'], ['Boost', 'Spend flow for speed']]
      : d === 'pad' ? [['Left stick', 'Steer, tuck, brake'], ['A', 'Hold and release to jump. In the air, grab'], ['B or X', 'Boost'], ['Start', 'Pause']]
      : [['← →', 'Steer, spin in the air'], ['↑ ↓', 'Tuck and brake, flip in the air'], ['Space', 'Hold and release to jump. In the air, grab'], ['Shift', 'Boost'], ['Esc', 'Pause']];
    this.el['pause-keys'].innerHTML = rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
  }

  // --- results ---
  results(r) {
    const sc = r.score, best = sc.best ? `${esc(sc.best.name)}, ${sc.best.points}` : 'None landed';
    const speed = `${Math.round(sc.maxSpeed * this.unit)} ${this.el['hud-unit'].textContent}`;
    const unlock = r.unlocked.map((o) => `<p class="unlock">${esc(o.name)} kit unlocked</p>`).join('');
    let html;
    if (r.mode === 'run') {
      const i = RUNS.indexOf(r.def), next = RUNS[i + 1];
      const head = r.newMedal ? `${MEDALS[r.medal][0].toUpperCase() + MEDALS[r.medal].slice(1)} on ${esc(r.def.name)}` : r.isBest && r.prevBest ? 'New best time' : esc(r.def.name);
      const d = r.prevBest ? r.total - r.prevBest : 0;
      const cmp = r.prevBest ? `<p class="delta ${d <= 0 ? 'up' : 'down'}">${Math.abs(d).toFixed(2)} s ${d <= 0 ? 'faster' : 'slower'} than your best</p>` : r.medal < 3 ? `<p class="delta">${(r.total - r.def.medals[r.medal]).toFixed(2)} s from ${MEDALS[r.medal + 1]}</p>` : '';
      const medals = [1, 2, 3].map((m) => `<div class="${r.medal >= m ? 'won' : ''}" style="--k:${m}"><svg viewBox="0 0 60 60" aria-hidden="true"><path d="M12 4l36 52M48 4L12 56" stroke="${r.medal >= m ? '#f6fafd' : '#1c3a63'}" stroke-width="4"/><circle cx="30" cy="30" r="19" fill="${r.medal >= m ? `var(--${MEDALS[m]})` : '#0b1f3a'}" stroke="${r.medal >= m ? `var(--${MEDALS[m]})` : '#c9dcec'}" stroke-width="3"/></svg><span>${formatTime(r.def.medals[m - 1])}</span></div>`).join('');
      html = `<h2>${head}</h2><div><div class="time">${formatTime(r.total)}</div>${cmp}</div><div class="medals" role="img" aria-label="${r.medal ? MEDALS[r.medal] + ' medal' : 'No medal yet'}">${medals}</div>
        <dl class="facts"><dt>Gates</dt><dd>${r.passed} of ${r.gates}${r.penalty ? `, +${r.penalty.toFixed(1)} s` : ''}</dd><dt>Best trick</dt><dd>${best}</dd><dt>Style</dt><dd>${sc.style.toLocaleString('en-GB')}</dd><dt>Top speed</dt><dd>${speed}</dd><dt>Crystals</dt><dd>${sc.crystals}</dd></dl>${unlock}
        <div class="actions"><button class="flag red" id="r-again">Ski it again</button>${next ? `<button class="flag blue" id="r-next">Next: ${esc(next.name)}</button>` : ''}<button class="text" id="r-menu">All runs</button></div>`;
    } else {
      html = `<h2>${r.isBest && r.prevBest ? 'New best distance' : 'Caught'}</h2><div><div class="time">${metres(r.metres)}</div><p class="delta">${r.isBest ? (r.prevBest ? `${metres(r.metres - r.prevBest)} further than before` : 'First distance set') : `Your best is ${metres(r.prevBest)}`}</p></div>
        <dl class="facts"><dt>Time ahead</dt><dd>${formatTime(r.time)}</dd><dt>Best trick</dt><dd>${best}</dd><dt>Style</dt><dd>${sc.style.toLocaleString('en-GB')}</dd><dt>Top speed</dt><dd>${speed}</dd><dt>Crystals</dt><dd>${sc.crystals}</dd></dl>${unlock}
        <div class="actions"><button class="flag red" id="r-again">Try again</button><button class="text" id="r-menu">Menu</button></div>`;
    }
    const s = $('#s-results');
    s.innerHTML = `<article class="panel result">${html}</article>`;
    $('#r-again').onclick = () => this.game.restart();
    if ($('#r-next')) $('#r-next').onclick = () => { this.selected = RUNS[RUNS.indexOf(r.def) + 1].id; this.game.startRun(this.selected); };
    $('#r-menu').onclick = () => { this.game.quit(); if (r.mode === 'run') { this.selected = r.def.id; this.show('runs'); } };
  }

  // --- boot ---
  progress(p, text) { const b = $('#boot-bar'); b.style.setProperty('--p', p); b.setAttribute('aria-valuenow', Math.round(p * 100)); if (text) $('#boot-text').textContent = text; }
  bootDone() { this.bootVisible = false; const b = $('#boot'); b.classList.add('done'); setTimeout(() => { b.hidden = true; }, 520); }
}
