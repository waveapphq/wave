/** Integration Playwright config; run specs with ./scripts/e2e/e2e-targeted-local.sh integration/<area>/<topic>/<spec>.spec.ts */

import { defineConfig } from '@playwright/test'
import { darkSettings, runSettings, workflowSettings } from './setup/projects'

/** Destructive tests: they change stack-wide state. */
const destructiveTests = [
  // The foreign-encrypted import warning and masked secrets in an import.
  'import-export/export-secrets/**/*.spec.ts',
  // The default host key action set in Settings (REQ-4.5.14); changes stack-wide settings.
  'settings/number-rule-global/**/*.spec.ts',
]

/** Tests in the dark theme with Playwright's own timeouts. */
const darkTests = [
  'opensearch/opensearch-editor-states/v-plugin-opensearch-02.spec.ts',
  'settings/ssh-hosts-page/v-network-ssh-hosts-01.spec.ts',
  'sql/sql-editor-states/v-plugin-sql-02.spec.ts',
]

export default defineConfig({
  ...runSettings,
  testDir: './integration',
  reporter: [
    ['html', { open: 'never', outputFolder: './playwright-artifacts/integration-report' }],
    ['list'],
  ],

  outputDir: './playwright-artifacts/integration-results',

  projects: [
    // Step 1: destructive tests, serial within a file.
    {
      ...workflowSettings,
      name: 'integration-destructive',
      testMatch: destructiveTests,
    },
    // Step 2: every other spec under integration/; workflow tests import their own fixtures, so no dependency on step 1.
    {
      ...workflowSettings,
      name: 'integration-workflow',
      testIgnore: [...destructiveTests, ...darkTests],
    },
    // Step 3: the dark specs.
    {
      ...darkSettings,
      name: 'integration-dark',
      testMatch: darkTests,
    },
  ],
})
