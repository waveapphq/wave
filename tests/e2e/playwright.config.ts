/** Visual Playwright config; run it through scripts/e2e/e2e-targeted-local.sh or scripts/e2e/e2e-visual.sh. */

import { defineConfig } from '@playwright/test'
import { darkSettings, runSettings, workflowSettings } from './setup/projects'

/** Tests that MUST run on a clean (empty) database. */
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

/** Tests in the light theme with the long timeouts. */
const workflowTests = [
  'block-settings/v-binding-assign-hint-functional.spec.ts',
  'block-settings/v-entry-look-advisory-functional.spec.ts',
  'block-settings/v-entry-look-boxes-functional.spec.ts',
  'block-settings/v-entry-look-toggles-functional.spec.ts',
  'block-settings/v-entry-look-type-pill-functional.spec.ts',
]

export default defineConfig({
  ...runSettings,
  testDir: './visual',
  reporter: [
    ['html', { open: 'never' }],
    ['list'],
  ],

  // Store all test artifacts in tests/e2e/playwright-artifacts/ (gitignored)
  outputDir: './playwright-artifacts/test-results',

  projects: [
    // Step 1: empty-DB tests, which need a clean database
    {
      ...darkSettings,
      name: 'empty-db-dark',
      testMatch: emptyDbTests,
    },

    // Step 2: every other spec under visual/
    {
      ...darkSettings,
      name: 'fixture-dark',
      testIgnore: [...emptyDbTests, ...workflowTests],
      dependencies: ['empty-db-dark'],
    },

    // Step 3: the light specs; each seeds its own data.
    {
      ...workflowSettings,
      name: 'visual-workflow',
      testMatch: workflowTests,
    },
  ],
})
