import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests for the build that runs inside Claude (hosted-dist/).
 *
 * Claude's runtime (database, sign-in, presence, file saving) is replaced by a small local
 * stand-in, tests/hosted/mock-server.mjs, so these tests need nothing but Node:
 *
 *   npm run test:hosted
 */
const PORT = Number(process.env.HOSTED_PORT ?? 4300);

export default defineConfig({
  testDir: 'tests/hosted',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  outputDir: 'test-results/hosted-artifacts',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    screenshot: 'only-on-failure',
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  webServer: {
    command: `node tests/hosted/mock-server.mjs ${PORT}`,
    url: `http://localhost:${PORT}/__dump`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
