import { defineConfig } from '@playwright/test';

/** The built app in a real browser (npm run test:browser, after npm run build), on its own database on the server of TEST_DATABASE_URL. */
const port = 3210;
export default defineConfig({
  testDir: 'tests/browser',
  outputDir: 'node_modules/.cache/playwright',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: 'list',
  // BROWSER=msedge or chrome uses the browser that is installed.
  use: { baseURL: `http://localhost:${port}`, channel: process.env.BROWSER || undefined, screenshot: 'only-on-failure' },
  webServer: { command: `node tests/browser/server.mjs ${port}`, url: `http://localhost:${port}/api/health`, timeout: 120_000, reuseExistingServer: false },
});
