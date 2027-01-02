/** What the three Playwright configs share: the run settings and the two families of test settings. */

import { devices, type PlaywrightTestConfig } from '@playwright/test'

const FRONTEND_PORT = Number(process.env.WAVE_E2E_FRONTEND_PORT || '3000')

/** The settings of every run. */
export const runSettings = {
  forbidOnly: !!process.env.CI,
  // No retries: a retry hides races; fix flaky tests at the root.
  retries: 0,
  // Each shard container runs one stack.
  workers: 1,
  // Resets the database before all tests.
  globalSetup: './setup/global-setup.ts',
} satisfies PlaywrightTestConfig

const desktopChrome = {
  ...devices['Desktop Chrome'],
  viewport: { width: 1280, height: 800 },
  // The shard's own frontend.
  baseURL: `http://localhost:${FRONTEND_PORT}`,
  actionTimeout: 15_000,
  navigationTimeout: 30_000,
  trace: 'on-first-retry' as const,
  screenshot: 'only-on-failure' as const,
}

/** Dark theme, with Playwright's own 30 s test and 5 s expect timeouts. */
export const darkSettings = {
  fullyParallel: true,
  workers: 1,
  use: { ...desktopChrome, colorScheme: 'dark' as const },
}

/** Light theme, with timeouts long enough for a Test run (10 nodes + config + 2 runs). */
export const workflowSettings = {
  timeout: 300_000,
  expect: { timeout: 10_000 },
  use: {
    ...desktopChrome,
    // Allow self-signed certs from the stack's HTTPS services
    ignoreHTTPSErrors: true,
  },
}
