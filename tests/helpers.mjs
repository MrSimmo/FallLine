import { expect } from '@playwright/test';

export const LEARNED = { v: 1, learned: { steer: true, tuck: true, jump: true, trick: true, boost: true } };

// Opens the game and fails the test on any page error, console error or off-origin request.
export async function open(page, { query = 'tier=low', save, wait = true } = {}) {
  const problems = [], external = [];
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.push('console: ' + m.text()); });
  page.on('request', (r) => { const u = new URL(r.url()); if (/^http/.test(u.protocol) && u.hostname !== 'localhost') external.push(r.url()); });
  if (save) await page.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('fall-line/save', s); sessionStorage.setItem('seeded', '1'); } }, typeof save === 'string' ? save : JSON.stringify(save));
  await page.goto('./?' + query);
  if (wait) await booted(page);
  return { problems, external };
}

export async function booted(page) {
  await page.waitForFunction(() => window.__booted === true, null, { timeout: 25_000 });
}

export const state = (page) => page.evaluate(() => window.fallLine.game.state);
export const waitState = (page, s, timeout = 15_000) => page.waitForFunction((x) => window.fallLine.game.state === x, s, { timeout });

// Hands the skis to the autopilot, which only uses inputs a player has.
export const autopilot = (page, on = true) => page.evaluate(async (v) => {
  const { Bot } = await import(new URL('./src/game/bot.js', document.baseURI).href);
  window.fallLine.game.autopilot = v ? new Bot({}) : null;
}, on);

// Plays the game forward faster than real time until the state changes or `sec` have passed.
export const skip = (page, sec, stop = null) => page.evaluate(async ([t, st]) => {
  const g = window.fallLine.game;
  for (let i = 0; i < t * 60; i++) {
    if (st && g.state === st) break;
    g.frame(1 / 60);
    if (i % 24 === 23) await new Promise((r) => requestAnimationFrame(r));
  }
  return g.state;
}, [sec, stop]);

export const clean = ({ problems, external }) => { expect(problems).toEqual([]); expect(external).toEqual([]); };
