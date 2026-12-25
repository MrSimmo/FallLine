import { defineConfig } from '@playwright/test';
import { chromiumArgs, executable } from './tools/browser.mjs';

// Served from a sub-path, as GitHub Pages serves a project site.
export const PORT = 8124, BASE = '/fall-line/';

export default defineConfig({
  testDir: './tests',
  testMatch: '*.spec.mjs',
  fullyParallel: true,
  // Every browser test drives the real GPU; many more workers than this starve each other.
  workers: 6,
  timeout: 45_000,
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: `http://localhost:${PORT}${BASE}`,
    browserName: 'chromium',
    viewport: { width: 1280, height: 720 },
    serviceWorkers: 'block',
    launchOptions: { executablePath: executable('chromium'), args: chromiumArgs },
    trace: 'retain-on-failure',
  },
  webServer: { command: `"${process.execPath}" tools/serve.mjs ${PORT} ${BASE}`, url: `http://localhost:${PORT}${BASE}`, reuseExistingServer: true },
});
