/** Functional Playwright config; run specs with ./scripts/e2e/e2e-targeted-local.sh functional/<area>/<topic>/<spec>.spec.ts */

import { defineConfig } from '@playwright/test'
import { darkSettings, runSettings, workflowSettings } from './setup/projects'

/** Destructive tests: they change stack-wide state. */
const destructiveTests = [
  'import-export/backup-restore/**/*.spec.ts',
  'variables/global-variables/**/*.spec.ts',
  'suites/suite-management/**/*.spec.ts',
  'suites/suite-namespace-autocomplete/**/*.spec.ts',
  'variables/variable-isolation/**/*.spec.ts',
  'import-export/import-export/**/*.spec.ts',
  'import-export/import-export-env/**/*.spec.ts',
  'import-export/import-export-profile/**/*.spec.ts',
  'import-export/import-export-suite/**/*.spec.ts',
  'import-export/import-export-regression/**/*.spec.ts',
  // System Variables export and import through the shared dialogs.
  'import-export/import-export-global-variables/**/*.spec.ts',
  // Per-export Secret values choice and the foreign-encrypted import warning.
  'import-export/export-secrets/**/*.spec.ts',
  'regressions/regression-management/**/*.spec.ts',
  'regressions/regression-variable-collision/**/*.spec.ts',
  'regressions/regression-namespace-autocomplete/**/*.spec.ts',
  // Admin endpoint inspection/teardown of the workbench session map
  'workbench/admin-workbench-session/**/*.spec.ts',
  // Profiles: usage tracking, structural lock, env cascade, alias and namespace rules.
  'profiles/profile-usage-rules/**/*.spec.ts',
  // Profile value editor: per-type edit and persist, secrets, per-env isolation.
  'profiles/profile-value-editor/**/*.spec.ts',
  // Suite, System and Regression variable value editing on the shared bodies.
  'variables/entity-variable-editor/**/*.spec.ts',
  // Suite and regression secret grids: masked re-save and un-secure confirm.
  'secrets/secret-entity-grid/**/*.spec.ts',
  // Storage directories: deletes backend data files, so never beside the workflow project.
  'settings/storage-directory-follow/**/*.spec.ts',
  // Settings saved into the config file (REQ-4.7.15 to REQ-4.7.18); changes stack-wide settings.
  'settings/instance-config/**/*.spec.ts',
  // The number rule on stack-wide state (REQ-3.1.3.14).
  'settings/number-rule-global/**/*.spec.ts',
  // The stack-wide host key policy and the start-up policy read (REQ-4.5.14).
  'settings/ssh-host-policy-reread/**/*.spec.ts',
  // The admin reset of the Environments that the built-in Local outlives (REQ-4.7.10).
  'settings/environments-page/v-env-local-builtin-functional.spec.ts',
  // The admin reset clears the whole store, the Functions library included (REQ-5.2.6.3).
  'settings/admin-reset/**/*.spec.ts',
  // The stack-wide secret-reveal flags and the start-up masking read (REQ-3.1.3.17).
  'settings/secret-masking/**/*.spec.ts',
]

/** Tests in the dark theme with Playwright's own timeouts. */
const darkTests = [
  'artifacts/artifact-list/v-artif-01.spec.ts',
  'console/console-panel/v-canvas-06.spec.ts',
  'console/console-panel/v-canvas-console-behavioral.spec.ts',
  'console/running-toolbar/v-canvas-05.spec.ts',
  'control-blocks/parallel-node/v-ctrl-parallel-01.spec.ts',
  'control-blocks/wait-until-node/v-ctrl-wait-01.spec.ts',
  'functions/canvas-function-debug/v-canvas-fn-debug-01.spec.ts',
  'http/http-profile-binding/v-plugin-http-02.spec.ts',
  'lists/tests-delete-running/v-tests-delete-running-01.spec.ts',
  'regressions/regression-delete-running/v-regression-delete-running-01.spec.ts',
  'reports/report-viewer/v-report-02.spec.ts',
  'reports/report-viewer/v-report-03.spec.ts',
  'runs/paused-canvas/v-canvas-15.spec.ts',
  'runs/paused-canvas/v-canvas-16.spec.ts',
  'runs/paused-canvas/v-canvas-17.spec.ts',
  'runs/paused-canvas/v-debug-paused-toolbar-01.spec.ts',
  'suites/suite-delete-running/v-suite-delete-running-01.spec.ts',
  'testdata/testdata-chip/v-testdata-01.spec.ts',
  'variables/variable-manager-live/v-vmgr-02.spec.ts',
  'variables/variable-manager-live/v-vmgr-03-live.spec.ts',
  'variables/variable-manager-live/v-vmgr-04-live.spec.ts',
  'variables/variable-manager-live/v-vmgr-05-live.spec.ts',
  'variables/variable-manager-live/v-vmgr-06-live.spec.ts',
  'variables/variable-manager-live/v-vmgr-current-edit-visual.spec.ts',
  'variables/variable-setter-live/v-plugin-varset-03.spec.ts',
  'workbench/canvas-node/v-canvas-node-04.spec.ts',
  'workbench/canvas-node/v-canvas-node-12.spec.ts',
  'workbench/canvas-reset/v-canvas-03-canvas-reset.spec.ts',
  'workbench/running-state/v-canvas-04.spec.ts',
]

export default defineConfig({
  ...runSettings,
  testDir: './functional',
  reporter: [
    ['html', { open: 'never', outputFolder: './playwright-artifacts/functional-report' }],
    ['list'],
  ],

  outputDir: './playwright-artifacts/functional-results',

  projects: [
    // Step 1: destructive tests, serial within a file.
    {
      ...workflowSettings,
      name: 'functional-destructive',
      timeout: 120_000,
      testMatch: destructiveTests,
    },
    // Step 2: every other spec under functional/; workflow tests import their own fixtures, so no dependency on step 1.
    {
      ...workflowSettings,
      name: 'functional-workflow',
      timeout: 120_000,
      testIgnore: [...destructiveTests, ...darkTests],
    },
    // Step 3: the dark specs.
    {
      ...darkSettings,
      name: 'functional-dark',
      testMatch: darkTests,
    },
  ],
})
