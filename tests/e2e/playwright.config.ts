/** Phased E2E config; run it through scripts/e2e/e2e-targeted-local.sh or scripts/gate/15-playwright.sh. */

import { defineConfig, devices } from '@playwright/test'

const isCI = !!process.env.CI

// Each shard container runs one stack, so every project runs one worker.
const WORKERS = 1

const FRONTEND_PORT = Number(process.env.WAVE_E2E_FRONTEND_PORT || '3000')

// Common device settings
const desktopChrome = {
  ...devices['Desktop Chrome'],
  viewport: { width: 1280, height: 800 },
}

/** Tests that MUST run on a clean (empty) database; every other spec under visual/ is a fixture test. */
const emptyDbTests = [
  'dashboard/v-dash-01.spec.ts',
  'lists/v-list-02.spec.ts',
  'lists/v-list-03.spec.ts',
  'lists/v-list-04.spec.ts',
  'lists/v-list-08.spec.ts',
  'lists/v-list-09-empty.spec.ts',
  'settings/v-set-01-empty.spec.ts',
  // Opens the env create dialog from a clean DB - independent of any seed.
  'settings/v-form-overflow-environments.spec.ts',
  // V-TESTDATA-02 (TDATA-6): creates and deletes its own Test, so the DB stays clean.
  'testdata/v-testdata-02.spec.ts',
]

export default defineConfig({
  testDir: './visual',
  forbidOnly: isCI,
  // No retries: a retry hides races; fix flaky tests at the root.
  retries: 0,
  workers: WORKERS,
  reporter: [
    ['html', { open: 'never' }],
    ['list'],
  ],

  // Global setup: resets database before all tests
  globalSetup: './setup/global-setup.ts',

  // Store all test artifacts in tests/e2e/playwright-artifacts/ (gitignored)
  outputDir: './playwright-artifacts/test-results',

  // The shard's own frontend.
  use: {
    baseURL: `http://localhost:${FRONTEND_PORT}`,
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },

  projects: [
    // Step 1: empty-DB tests, which need a clean database
    {
      name: 'empty-db-dark',
      testMatch: emptyDbTests,
      fullyParallel: true,
      workers: WORKERS,
      use: { ...desktopChrome, colorScheme: 'dark' },
    },

    // Step 2: every other spec
    {
      name: 'fixture-dark',
      testIgnore: emptyDbTests,
      dependencies: ['empty-db-dark'],
      fullyParallel: true,
      workers: WORKERS,
      use: { ...desktopChrome, colorScheme: 'dark' },
    },
  ],
})
