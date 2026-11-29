/** Functional Playwright config; run specs with ./scripts/e2e/e2e-targeted-local.sh functional/<suite>/<spec>.spec.ts */

import { defineConfig, devices } from '@playwright/test'

const isCI = !!process.env.CI

const FRONTEND_PORT = Number(process.env.WAVE_E2E_FRONTEND_PORT || '3000')

const desktopChrome = {
  ...devices['Desktop Chrome'],
  viewport: { width: 1280, height: 800 },
}

/** Destructive tests; every other spec under functional/ is a workflow test. */
const destructiveTests = [
  'backup-restore/**/*.spec.ts',
  'global-variables/**/*.spec.ts',
  'suite-management/**/*.spec.ts',
  'suite-variable-collision/**/*.spec.ts',
  'suite-namespace-autocomplete/**/*.spec.ts',
  'variable-isolation/**/*.spec.ts',
  'import-export/**/*.spec.ts',
  'import-export-env/**/*.spec.ts',
  'import-export-profile/**/*.spec.ts',
  'import-export-suite/**/*.spec.ts',
  'import-export-regression/**/*.spec.ts',
  // System Variables export and import through the shared dialogs.
  'import-export-global-variables/**/*.spec.ts',
  // Per-export Secret values choice and the foreign-encrypted import warning.
  'export-secrets/**/*.spec.ts',
  'regression-management/**/*.spec.ts',
  'regression-variable-collision/**/*.spec.ts',
  'regression-namespace-autocomplete/**/*.spec.ts',
  // Pure CRUD: suite delete cascades out of regressions
  'suite-delete-cascade/**/*.spec.ts',
  // Admin endpoint inspection/teardown of the workbench session map
  'admin-workbench-session/**/*.spec.ts',
  // Profiles: usage tracking, structural lock, env cascade, alias and namespace rules.
  'profile-bugs/**/*.spec.ts',
  // Profile value editor: per-type edit and persist, secrets, per-env isolation.
  'profile-value-editor/**/*.spec.ts',
  // Suite, System and Regression variable value editing on the shared bodies.
  'entity-variable-editor/**/*.spec.ts',
  // Suite and regression secret grids: masked re-save and un-secure confirm.
  'secret-entity-grid/**/*.spec.ts',
  // Storage directories: deletes backend data files, so never beside the workflow project.
  'storage-directory-follow/**/*.spec.ts',
  // Settings saved into the config file (REQ-4.7.15 to REQ-4.7.18); changes stack-wide settings.
  'instance-config/**/*.spec.ts',
  // The number rule on stack-wide state (REQ-3.1.3.14).
  'number-rule-global/**/*.spec.ts',
]

export default defineConfig({
  testDir: './functional',
  forbidOnly: isCI,
  // No retries - flaky tests must be fixed at the source, not papered over.
  retries: 0,
  // Each shard container runs one stack.
  workers: 1,
  reporter: [
    ['html', { open: 'never', outputFolder: './playwright-artifacts/functional-report' }],
    ['list'],
  ],

  globalSetup: './setup/global-setup.ts',

  outputDir: './playwright-artifacts/functional-results',

  // Longer timeouts for execution tests (10 nodes + config + 2 runs)
  timeout: 300_000,
  expect: { timeout: 10_000 },

  use: {
    ...desktopChrome,
    // The shard's own frontend.
    baseURL: `http://localhost:${FRONTEND_PORT}`,
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    // Allow self-signed certs from the stack's HTTPS services
    ignoreHTTPSErrors: true,
  },

  projects: [
    // Step 1: destructive tests, serial within a file.
    {
      name: 'functional-destructive',
      testMatch: destructiveTests,
      use: desktopChrome,
    },
    // Step 2: workflow tests import their own fixtures, so no dependency on step 1.
    {
      name: 'functional-workflow',
      testIgnore: destructiveTests,
      use: desktopChrome,
    },
  ],
})
