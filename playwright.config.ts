import { defineConfig, devices } from '@playwright/test';

/**
 * Full-stack, LOCAL-ONLY browser E2E. These drive the real app end-to-end
 * (login → chat → real agent → SSE → rendered output), so they need a running
 * dev server with real env (DATABASE_*, ANTHROPIC_API_KEY, AUTH_SECRET, and a
 * Snowflake connection for data questions). Slow + nondeterministic — NOT run in
 * CI. See e2e/README.md.
 */
const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: './e2e',
  // One agent run can take minutes; give each test room.
  timeout: 5 * 60 * 1000,
  expect: { timeout: 30 * 1000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    video: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  // Reuse a dev server you already have running; otherwise start one.
  webServer: {
    command: 'npm run dev',
    url: BASE_URL,
    reuseExistingServer: true,
    timeout: 120 * 1000,
  },
});
