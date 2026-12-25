// The local server can be opened to the network (npm run lan), so it must hand out the game only.
import { test, expect } from '@playwright/test';
import { request } from 'node:http';
import { PORT, BASE } from '../playwright.config.mjs';

// Raw request: fetch and browsers would tidy up "..", which is what is being tested.
const status = (path) => new Promise((resolve, reject) => { request({ host: 'localhost', port: PORT, path }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject).end(); });

test('the server gives out the game and nothing else in the folder', async () => {
  for (const p of ['', 'index.html', 'sw.js', 'src/main.js?x=1', 'assets/data/skier.bin']) expect(await status(BASE + p), p).toBe(200);
  for (const p of ['.git/config', '.git/HEAD', '.lan/key.pem', 'README.md', 'package.json', 'tickets/SKI-001-fall-line-game.md', 'tools/serve.mjs', 'src/', 'src', 'src/../.git/config', 'src/..%2f.lan/key.pem', '%2e%2e/%2e%2e/etc/hosts', '/.git/config', '%00', '%E0%A4%A']) expect(await status(BASE + p), p).toBe(404);
  expect(await status('/')).toBe(404);
});
