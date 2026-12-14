/**
 * V-LIST-10: Regression Run Dialog
 *
 * REQ: REQ-5.2.1.37
 * Design Decisions: LISTRUN-1 through LISTRUN-14
 * Component: src/components/shared/dialogs/run-dialog.tsx (shared by Tests, Suites, Regressions)
 *
 * Main Purpose: Run dialog for starting regression execution with test and environment selection.
 *
 * Pass Criteria (Dialog Structure - LISTRUN-1 through LISTRUN-3):
 * 1. Modal dialog, 800px wide, centered with semi-transparent overlay
 * 2. Header: "Run Regression" title with close (×) button
 * 3. Subtitle shows regression name
 *
 * Pass Criteria (Test Selection - Regression-specific):
 * 4. "Select Tests" section header
 * 5. Select/Deselect All checkbox with "X of Y selected" counter
 * 6. Suite groups as expandable sections (collapsible)
 * 7. Each suite header: chevron + suite name + suite checkbox + "X/Y" counter
 * 8. Tests listed under each suite with individual checkboxes
 * 9. ScrollArea wraps the grouped list
 *
 * 10-12. Environment Selection (LISTRUN-4 through LISTRUN-8): a search box and one list
 *
 * Pass Criteria (Footer - LISTRUN-10 through LISTRUN-11):
 * 13. Divider above footer
 * 14. Cancel + Run buttons, right-aligned
 *
 * Entity Variations (same shared component per LISTRUN-12):
 * - Test: No test selection section (single test)
 * - Suite: Flat checkbox list for test selection
 * - Regression: Grouped by suite with expandable sections
 */

import { test, expect } from '../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../helpers/config'
import { exec } from '../../helpers/exec'
import { LOCAL_ENVIRONMENT_ID } from '../../helpers/seed-execution'
import { seedQuickTest, seedRegression, seedSuite, uniqueName, waitForRunEnd } from '../../helpers/tracked-run'

// Helper to wait for regressions page to fully load with data
async function waitForRegressionsPageLoad(page: import('@playwright/test').Page) {
  await page.waitForSelector('[data-testid="regressions-page"]', { state: 'visible' })
  // Wait for page to finish loading (aria-busy becomes false)
  await page.waitForSelector('[data-testid="regressions-page"][aria-busy="false"]', { state: 'attached' })
  // Wait for actual data rows to appear (not skeleton rows)
  await page.waitForSelector('[data-testid="regression-row"]', { state: 'visible' })
}

// Helper to open run dialog for first regression that has tests (enabled Run button)
async function openRunDialog(page: import('@playwright/test').Page) {
  // Find the first enabled Run button - some regressions have 0 tests and a disabled button
  const enabledRunButton = page.locator('[data-testid="row-action-run"]:not([disabled])').first()
  await enabledRunButton.click()
  // Wait for dialog to open
  await page.waitForSelector('[data-testid="run-dialog-content"]', { state: 'visible' })
}

type Page = import('@playwright/test').Page
type APIRequestContext = import('@playwright/test').APIRequestContext

// Environments the recent tests run on, the oldest run first
const RUN_ORDER = ['Development', 'Staging', 'Production', 'Local', 'Demo', 'Integration']
// Every environment of the v-list-10 seed and the built-in Local, from A to Z
const SEEDED_ENVIRONMENTS = ['Demo', 'Development', 'Integration', 'Local', 'Performance', 'Production', 'QA', 'Staging']

// A regression of one quick test, for the runs that fill Recent
let quick: { id: string; name: string }

const envRows = (page: Page) =>
  page.locator('[data-testid="run-dialog-content"] [data-env-option]:not([data-testid="manage-environments"])')

const envRow = (page: Page, name: string) =>
  envRows(page).filter({ hasText: new RegExp(`^${name}$`) })

const listLabel = (page: Page, label: string) =>
  page.locator('[data-testid="run-dialog-content"]').getByText(label, { exact: true })

async function openQuickRunDialog(page: Page) {
  await page.goto(`/regressions?search=${encodeURIComponent(quick.name)}`)
  await waitForRegressionsPageLoad(page)
  await page.locator(`[data-testid="regression-row"][data-row-id="${quick.id}"] [data-testid="row-action-run"]`).click()
  await page.waitForSelector('[data-testid="run-dialog-content"]', { state: 'visible' })
}

// Runs the quick regression once on each environment, then opens its dialog again after a reload
async function runReloadAndReopen(page: Page, request: APIRequestContext, names: string[]) {
  for (const name of names) {
    await openQuickRunDialog(page)
    await envRow(page, name).click()
    await page.locator('[data-testid="run-dialog-run"]').click()
    await page.waitForURL(/\/executions\/[0-9a-f-]+/)
    const runId = new URL(page.url()).pathname.split('/').pop()!
    expect(await waitForRunEnd(request, runId, 30_000), `the run on ${name}`).toBe('passed')
  }
  await page.reload()
  await openQuickRunDialog(page)
}

// Single reset+seed for ALL tests in this file
test.beforeAll(async ({ request }) => {
  // The seed keeps the environments of earlier specs, so they go first.
  exec('./tests/e2e/scripts/reset.sh')
  exec('./tests/e2e/fixtures/lists/v-list-10/01-seed.sh')
  const readEnvironments = async () =>
    (await (await request.get(`${BACKEND_URL}/environments/names`)).json()).data as Array<{ id: string; name: string }>
  for (const env of (await readEnvironments()).filter((one) => one.name === 'Local' && one.id !== LOCAL_ENVIRONMENT_ID)) {
    await request.delete(`${BACKEND_URL}/environments/${env.id}`)
  }
  const names = (await readEnvironments()).map((env) => env.name)
  expect(names.sort(), 'the seeded environments read back, with one Local').toEqual(SEEDED_ENVIRONMENTS)

  const name = uniqueName('V-LIST-10 quick regression')
  const testId = await seedQuickTest(request, uniqueName('V-LIST-10 quick test'))
  const suiteId = await seedSuite(request, uniqueName('V-LIST-10 quick suite'), [testId])
  quick = { id: await seedRegression(request, name, [suiteId]), name }
})

test.describe('V-LIST-10: Regression Run Dialog', () => {
  // Pass Criterion 1 & 2: Modal structure per LISTRUN-1, LISTRUN-2
  test('V-LIST-10-S1: dialog structure per LISTRUN-1 and LISTRUN-2', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    // Per LISTRUN-1: Modal with semi-transparent overlay
    const dialog = page.locator('[data-testid="run-dialog-content"]')
    await expect(dialog, 'Run dialog should be visible').toBeVisible()

    // Verify overlay exists (backdrop)
    const overlay = page.locator('[data-testid="dialog-overlay"]')
    await expect(overlay, 'Dialog overlay should be visible').toBeVisible()

    // Per LISTRUN-2: Modal width varies by entity type - regression with test selection uses 800px
    const dialogContent = page.locator('[data-testid="run-dialog-content"]')
    const box = await dialogContent.boundingBox()
    expect(box).toBeTruthy()
    // Regression dialogs are wider (800px) for horizontal layout with test selection
    expect(box!.width, 'Regression dialog width should be ~800px').toBeGreaterThan(700)
    expect(box!.width, 'Regression dialog width should be ~800px').toBeLessThan(900)
  })

  // Pass Criterion 2 & 3: Header per LISTRUN-3
  test('V-LIST-10-S2: header shows title, subtitle, and close button per LISTRUN-3', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    // Per LISTRUN-3: Header with "Run Regression" title
    const dialogTitle = page.locator('[data-testid="run-dialog-title"]')
    await expect(dialogTitle, 'Dialog title should be visible').toBeVisible()
    await expect(dialogTitle).toContainText(/Run Regression/i)

    // Subtitle with regression name
    const dialogSubtitle = page.locator('[data-testid="run-dialog-subtitle"]')
    await expect(dialogSubtitle, 'Dialog subtitle should be visible').toBeVisible()
    // Should contain the regression name (e.g., "WAVE 25.12")
    const subtitleText = await dialogSubtitle.textContent()
    expect(subtitleText?.length, 'Subtitle should have content').toBeGreaterThan(0)

    // Close button (×)
    const closeButton = page.locator('[data-testid="run-dialog-close"]')
    await expect(closeButton, 'Close button should be visible').toBeVisible()
  })

  // Pass Criterion 4 & 5: Test selection header
  test('V-LIST-10-S3: test selection section with Select All per design', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    // Test selection section header
    const selectTestsHeader = page.locator('[data-testid="run-dialog-test-selection-header"]')
    await expect(
      selectTestsHeader,
      'Test selection section header should be visible'
    ).toBeVisible()
    await expect(selectTestsHeader).toContainText(/Test Selection|Tests/i)

    // Select/Deselect All checkbox
    const selectAllCheckbox = page.locator('[data-testid="run-dialog-select-all"]')
    await expect(
      selectAllCheckbox,
      'Select All checkbox should be visible'
    ).toBeVisible()

    // "X/Y tests in N suites" counter for regression
    const selectedCounter = page.locator('[data-testid="run-dialog-selected-count"]')
    await expect(
      selectedCounter,
      'Selected count should be visible'
    ).toBeVisible()
    await expect(selectedCounter).toContainText(/\d+\/\d+ tests in \d+ suite/i)
  })

  // Pass Criterion 6 & 7: Suite groups as collapsible sections
  test('V-LIST-10-S4: suite groups are expandable sections for regression', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    // Suite groups should be present (collapsible sections)
    const suiteGroups = page.locator('[data-suite-group]')
    const groupCount = await suiteGroups.count()
    expect(groupCount, 'Should have at least one suite group').toBeGreaterThan(0)

    // First suite group should have chevron, name, checkbox, counter
    const firstGroup = suiteGroups.first()

    // Chevron for expand/collapse
    const chevron = firstGroup.locator('[data-testid="suite-group-chevron"]')
    await expect(chevron, 'Suite group chevron should be visible').toBeVisible()

    // Suite name
    const suiteName = firstGroup.locator('[data-testid="suite-group-name"]')
    await expect(suiteName, 'Suite name should be visible').toBeVisible()

    // Suite checkbox (select all in suite)
    const suiteCheckbox = firstGroup.locator('[data-testid="suite-group-checkbox"]')
    await expect(suiteCheckbox, 'Suite group checkbox should be visible').toBeVisible()

    // Suite counter (X/Y)
    const suiteCounter = firstGroup.locator('[data-testid="suite-group-counter"]')
    await expect(suiteCounter, 'Suite counter should be visible').toBeVisible()
  })

  // Pass Criterion 8: Tests listed under each suite with checkboxes
  test('V-LIST-10-S5: tests listed under suite with individual checkboxes', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    // Expand first suite group if collapsed by clicking the chevron
    const firstGroup = page.locator('[data-suite-group]').first()
    const chevron = firstGroup.locator('[data-testid="suite-group-chevron"]')

    // Suite might already be expanded, check data-state
    const isExpanded = await firstGroup.getAttribute('data-state')
    if (isExpanded !== 'open') {
      await chevron.click()
    }
    // Wait for expansion animation
    await expect(firstGroup).toHaveAttribute('data-state', 'open', { timeout: 5000 })

    // Tests should be visible under the suite
    const testItems = firstGroup.locator('[data-testid="run-dialog-test-item"]')
    await expect(testItems.first()).toBeVisible({ timeout: 5000 })
    const testCount = await testItems.count()
    expect(testCount, 'Should have at least one test in suite').toBeGreaterThan(0)

    // Each test should have a checkbox
    const firstTestCheckbox = testItems.first().locator('[role="checkbox"]')
    await expect(firstTestCheckbox, 'Test checkbox should be visible').toBeVisible()
  })

  // Pass Criterion 9: ScrollArea for grouped list
  test('V-LIST-10-S6: test selection area has scroll capability', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    // Test selection area should have scroll container
    const scrollArea = page.locator('[data-testid="run-dialog-test-scroll-area"]')
    await expect(scrollArea, 'Scroll area should be visible').toBeVisible()
  })

  // Pass Criterion 10: Environment search input per LISTRUN-5
  test('V-LIST-10-S7: environment search input per LISTRUN-5', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    const searchInput = page.getByRole('searchbox', { name: 'Search environments' })
    await expect(searchInput, 'Environment search input should be visible').toBeVisible()
    await expect(searchInput).toHaveAttribute('placeholder', 'Search…')
  })

  // Pass Criterion 10a: Recent per LISTRUN-6
  test('V-LIST-10-S8: Recent shows the last 5 environments a run started with per LISTRUN-6', async ({
    page,
    request,
  }) => {
    test.setTimeout(150_000)
    await openQuickRunDialog(page)
    await expect(envRow(page, 'QA'), 'each environment is listed once').toHaveCount(1)
    await expect(page.getByText(/^all environments$/i), 'the list is one list').toHaveCount(0)

    // A pick that starts no run is no use
    await envRow(page, 'QA').click()
    await page.locator('[data-testid="run-dialog-cancel"]').click()
    await openQuickRunDialog(page)
    await expect(listLabel(page, 'Recent'), 'a canceled pick puts nothing under Recent').toHaveCount(0)

    await runReloadAndReopen(page, request, RUN_ORDER)

    await expect(listLabel(page, 'Recent'), 'Recent is there after a reload').toBeVisible()
    await expect(listLabel(page, 'Others')).toBeVisible()
    await expect(envRows(page), 'the last 5 used, newest run first, then the others from A to Z').toHaveText([
      'Integration',
      'Demo',
      'Local',
      'Production',
      'Staging',
      'Development',
      'Performance',
      'QA',
    ])
    const others = (await listLabel(page, 'Others').boundingBox())!
    const fifth = (await envRow(page, 'Staging').boundingBox())!
    const sixth = (await envRow(page, 'Development').boundingBox())!
    expect(others.y, 'Others starts after the fifth recent one').toBeGreaterThanOrEqual(fifth.y + fifth.height - 1)
    expect(others.y + others.height, 'Others starts above the rest').toBeLessThanOrEqual(sixth.y + 1)
  })

  // Pass Criterion 11: one list per LISTRUN-8
  test('V-LIST-10-S9: one list shows each environment once, from A to Z with no labels, per LISTRUN-8', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    await expect(page.getByText(/^all environments$/i), 'the list has no All Environments label').toHaveCount(0)
    await expect(listLabel(page, 'Recent'), 'no Recent label with nothing used yet').toHaveCount(0)
    await expect(listLabel(page, 'Others'), 'no Others label with nothing used yet').toHaveCount(0)
    await expect(envRows(page), 'each once, from A to Z').toHaveText(SEEDED_ENVIRONMENTS)
  })

  // Pass Criterion 11a: Selected environment styling per LISTRUN-7
  test('V-LIST-10-S10: the selected environment is filled and keeps its place per LISTRUN-7', async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000)
    await openQuickRunDialog(page)
    await expect(page.getByText(/^all environments$/i), 'the list is one list').toHaveCount(0)

    await runReloadAndReopen(page, request, ['Development'])
    const development = envRow(page, 'Development')
    await expect(development, 'a used environment shows once').toHaveCount(1)
    await expect(listLabel(page, 'Recent')).toBeVisible()
    const order = await envRows(page).allTextContents()
    expect(order[0], 'the used environment is under Recent').toBe('Development')

    await development.click()
    await expect(development).toHaveAttribute('aria-current', 'true')
    await expect(development).toHaveClass(/\bbg-primary\b/)
    await expect(development.locator('svg'), 'the selected environment has the checkmark').toHaveCount(1)
    await envRow(page, 'Production').click()
    await expect(envRow(page, 'Production')).toHaveAttribute('aria-current', 'true')
    await expect(envRow(page, 'Production')).toHaveClass(/\bbg-primary\b/)
    expect(await envRows(page).allTextContents(), 'a click moves no row').toEqual(order)
  })

  // Pass Criterion 12: No "Remember selection" checkbox
  test('V-LIST-10-S11: NO "Remember selection" checkbox', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    const rememberCheckbox = page.locator('text=Remember').or(
      page.locator('[data-testid="run-dialog-remember-selection"]')
    )
    await expect(
      rememberCheckbox,
      '"Remember selection" checkbox should NOT be present'
    ).not.toBeVisible()
  })

  // Pass Criterion 13 & 14: Footer with Cancel + Run buttons per LISTRUN-10, LISTRUN-11
  test('V-LIST-10-S12: footer with divider and buttons per LISTRUN-10, LISTRUN-11', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    // Per LISTRUN-10: Footer divider (visual separation)
    const footer = page.locator('[data-testid="run-dialog-footer"]')
    await expect(footer, 'Dialog footer should be visible').toBeVisible()

    // Per LISTRUN-11: Cancel button
    const cancelButton = page.getByRole('button', { name: /Cancel/i })
    await expect(cancelButton, 'Cancel button should be visible').toBeVisible()

    // Per LISTRUN-11: Run button (primary action)
    const runButton = page.getByRole('button', { name: /^Run$/i })
    await expect(runButton, 'Run button should be visible').toBeVisible()

    // Buttons should be right-aligned (verify by checking button positions)
    const footerBox = await footer.boundingBox()
    const runButtonBox = await runButton.boundingBox()
    expect(footerBox).toBeTruthy()
    expect(runButtonBox).toBeTruthy()

    // Run button should be near the right edge of footer
    const rightEdge = footerBox!.x + footerBox!.width
    const runButtonRight = runButtonBox!.x + runButtonBox!.width
    expect(
      rightEdge - runButtonRight,
      'Run button should be near right edge (right-aligned)'
    ).toBeLessThan(50)
  })

  // Interaction: Close button closes dialog
  test('V-LIST-10-S13: close button closes dialog', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    const dialog = page.locator('[data-testid="run-dialog-content"]')
    await expect(dialog, 'Dialog should be open').toBeVisible()

    // Click close button
    const closeButton = page.locator('[data-testid="run-dialog-close"]')
    await closeButton.click()

    // Dialog should be closed
    await expect(dialog, 'Dialog should be closed after clicking X').not.toBeVisible()
  })

  // Interaction: Cancel button closes dialog
  test('V-LIST-10-S14: Cancel button closes dialog', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    const dialog = page.locator('[data-testid="run-dialog-content"]')
    await expect(dialog, 'Dialog should be open').toBeVisible()

    // Click Cancel button
    const cancelButton = page.getByRole('button', { name: /Cancel/i })
    await cancelButton.click()

    // Dialog should be closed
    await expect(dialog, 'Dialog should be closed after clicking Cancel').not.toBeVisible()
  })

  // Interaction: Escape key closes dialog
  test('V-LIST-10-S15: Escape key closes dialog', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    const dialog = page.locator('[data-testid="run-dialog-content"]')
    await expect(dialog, 'Dialog should be open').toBeVisible()

    // Press Escape
    await page.keyboard.press('Escape')

    // Dialog should be closed
    await expect(dialog, 'Dialog should be closed after pressing Escape').not.toBeVisible()
  })

  // Accessibility: Dialog has proper ARIA attributes
  test('V-LIST-10-S16: dialog has proper accessibility attributes', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    const dialog = page.locator('[data-testid="run-dialog-content"]')

    // Dialog should have role="dialog" or be inside an element with role="dialog"
    const hasDialogRole = await dialog.evaluate((el) => {
      return (
        el.getAttribute('role') === 'dialog' ||
        el.closest('[role="dialog"]') !== null
      )
    })
    expect(hasDialogRole, 'Dialog should have role="dialog"').toBeTruthy()

    // Dialog should have aria-modal="true"
    const isModal = await dialog.evaluate((el) => {
      const dialogEl = el.getAttribute('role') === 'dialog' ? el : el.closest('[role="dialog"]')
      return dialogEl?.getAttribute('aria-modal') === 'true'
    })
    expect(isModal, 'Dialog should be modal').toBeTruthy()
  })
})

/**
 * Test Selection Behavior Tests
 *
 * Tests for the test selection functionality specific to regressions.
 */
test.describe('V-LIST-10: Test Selection Behavior', () => {
  // Select All toggles all tests
  test('V-LIST-10-T1: Select All toggles all tests', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    const selectAllCheckbox = page.locator('[data-testid="run-dialog-select-all"] [role="checkbox"]')
    const initialChecked = await selectAllCheckbox.isChecked()

    // Toggle Select All
    await selectAllCheckbox.click()
    const afterToggle = await selectAllCheckbox.isChecked()
    expect(afterToggle, 'Select All should toggle').not.toBe(initialChecked)
  })

  // Suite checkbox toggles all tests in suite
  test('V-LIST-10-T2: suite checkbox toggles all tests in that suite', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    // Expand first suite
    const firstGroup = page.locator('[data-suite-group]').first()
    const chevron = firstGroup.locator('[data-testid="suite-group-chevron"]')
    await chevron.click()

    // Get suite checkbox (the testid is on the element with role=checkbox)
    const suiteCheckbox = firstGroup.locator('[data-testid="suite-group-checkbox"]')
    const initialChecked = await suiteCheckbox.isChecked()

    // Toggle suite checkbox
    await suiteCheckbox.click()
    const afterToggle = await suiteCheckbox.isChecked()
    expect(afterToggle, 'Suite checkbox should toggle').not.toBe(initialChecked)
  })

  // Selected count updates when toggling
  test('V-LIST-10-T3: selected count updates when toggling tests', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    const selectedCounter = page.locator('[data-testid="run-dialog-selected-count"]')
    const initialText = await selectedCounter.textContent()

    // Toggle Select All
    const selectAllCheckbox = page.locator('[data-testid="run-dialog-select-all"] [role="checkbox"]')
    await selectAllCheckbox.click()

    // Counter should have changed
    const afterText = await selectedCounter.textContent()
    expect(afterText, 'Selected count should change after toggle').not.toBe(initialText)
  })
})

/**
 * Environment Selection Behavior Tests
 */
test.describe('V-LIST-10: Environment Selection Behavior', () => {
  // Environment search filters list
  test('V-LIST-10-E1: environment search filters the list', async ({
    page,
  }) => {
    await page.goto('/regressions')
    await waitForRegressionsPageLoad(page)
    await openRunDialog(page)

    const allEnvs = envRows(page)
    await expect(allEnvs.filter({ hasText: 'Development' })).toHaveCount(1)
    await expect(allEnvs.filter({ hasText: 'Staging' })).toHaveCount(1)

    // Type in search
    const searchInput = page.getByRole('searchbox', { name: 'Search environments' })
    await searchInput.fill('Dev')

    await expect(allEnvs.filter({ hasText: 'Staging' }), 'Staging does not match').toHaveCount(0)
    await expect(allEnvs.filter({ hasNotText: /Dev/i }), 'only matches are left').toHaveCount(0)
    await expect(allEnvs.filter({ hasText: 'Development' }), 'Development matches').toHaveCount(1)
  })

  // Only one environment can be selected (radio behavior)
  test('V-LIST-10-E2: only one environment can be selected at a time', async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000)
    await openQuickRunDialog(page)
    await expect(page.getByText(/^all environments$/i), 'the list is one list').toHaveCount(0)

    await runReloadAndReopen(page, request, ['Staging', 'Development'])

    const selected = page.locator('[data-testid="run-dialog-content"] [data-env-option][aria-current="true"]')
    const first = envRow(page, 'Development')
    const second = envRow(page, 'QA')
    await expect(first, 'a recent environment shows once').toHaveCount(1)
    await expect(second, 'another environment shows once').toHaveCount(1)
    await expect(selected, 'nothing is selected at opening').toHaveCount(0)

    // Select a recent environment
    await first.click()
    await expect(selected).toHaveText(['Development'])
    await expect(first.locator('svg')).toHaveCount(1)

    // Select one of the others
    await second.click()
    await expect(selected, 'Second environment should be the only one selected').toHaveText(['QA'])
    await expect(second.locator('svg')).toHaveCount(1)

    // First is no longer selected
    await expect(first, 'First environment should lose the selection').not.toHaveClass(/\bbg-primary\b/)
    await expect(first.locator('svg')).toHaveCount(0)
  })
})
