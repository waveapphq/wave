/**
 * V-CANVAS-14: Workbench Execution Controls
 *
 * Design Decisions: RUN-1 to RUN-15, ENV-1 to ENV-18, DEBUG-1 to DEBUG-8
 * REQ: REQ-3.2.1.1 (Normal execution - run to completion)
 *
 * Main Purpose: Verify the Environment button and window and the run/debug controls.
 *
 * Pass Criteria:
 * 1-4. The Environment button, Run and Debug open one Environment window (RUN-1, RUN-2, RUN-4)
 * 5. Run split button with dropdown menu (RUN-5, RUN-7, RUN-8)
 * 6. Debug split button with dropdown menu (RUN-6, DEBUG-1, DEBUG-2)
 * 7. Debug options gear with checkboxes (RUN-10 to RUN-12, DEBUG-4 to DEBUG-8)
 * 8. Run/Debug enabled after environment selection
 * 9. The window's search filters environments
 * 10. Reset disabled in idle state, enabled in terminal states
 * 11. Idle controls visible in idle/terminal states
 */

import { test, expect, type Locator } from '../../helpers/playwright-fixtures'
import { waitForCanvasLoad, waitForCanvasToolbar } from '../../helpers/canvas'
import { exec } from '../../helpers/exec'
import { BACKEND_PORT } from '../../helpers/config'
import { openEnvironmentWindow, selectEnvironment } from '../../helpers/workbench'

// The five seeded environments and the built-in Local, from A to Z
const ENVIRONMENTS = ['Development', 'Integration', 'Local', 'Production', 'QA', 'Staging']

/** The Environment rows of the window, without Manage Environments. */
function environmentRows(envWindow: Locator): Locator {
  return envWindow.locator('[data-env-option]:not([data-testid="manage-environments"])')
}

test.describe('V-CANVAS-14: Workbench Execution Controls', () => {
  test.beforeAll(() => {
    // Reset and seed environments for testing
    exec('chmod +x ./tests/e2e/fixtures/canvas/v-canvas-14/01-seed.sh')
    exec('./tests/e2e/fixtures/canvas/v-canvas-14/01-seed.sh')
  })

  test.beforeEach(async ({ page }) => {
    // Clear any backend execution session from previous tests
    // to ensure clean execution state for each test
    await page.request.delete(`http://localhost:${BACKEND_PORT}/workbench/session`).catch(() => {
      // Ignore errors - session may not exist
    })
  })

  // ============================================================================
  // Environment Window Tests (ENV-1 to ENV-18)
  // ============================================================================

  test('V-CANVAS-14-S1: Environment button opens the Environment window', async ({ page }) => {
    // Per ENV-1, ENV-2: no chevron, and a window over a dimmed Workbench
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    const envSelector = page.locator('[data-testid="environment-selector"]')
    await expect(envSelector).toBeVisible()
    await expect(envSelector).toContainText('Select Environment')
    await expect(envSelector.locator('svg'), 'the button has no chevron').toHaveCount(0)

    await openEnvironmentWindow(page)
    await expect(page.getByRole('dialog', { name: 'Select Environment' })).toBeVisible()
    await expect(page.locator('[data-testid="dialog-overlay"]')).toBeVisible()
  })

  test('V-CANVAS-14-S2: Environment window has search input', async ({ page }) => {
    // Per ENV-4: Search: "Search…", search icon, clear icon once there is text
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    const envWindow = await openEnvironmentWindow(page)
    const searchInput = envWindow.getByRole('searchbox', { name: 'Search environments' })
    await expect(searchInput).toBeVisible()
    await expect(searchInput).toHaveAttribute('placeholder', 'Search…')
    await expect(envWindow.getByRole('button', { name: 'Clear search' })).toHaveCount(0)
    await searchInput.fill('Prod')
    await expect(envWindow.getByRole('button', { name: 'Clear search' })).toBeVisible()
  })

  test('V-CANVAS-14-S3: Environment window shows one list from A to Z', async ({ page }) => {
    // Per ENV-5, ENV-11: no labels with no recent environment, A to Z
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    const envWindow = await openEnvironmentWindow(page)
    await expect(environmentRows(envWindow)).toHaveText(ENVIRONMENTS)
    await expect(envWindow.getByText(/^(all environments|recent|others)$/i)).toHaveCount(0)
  })

  test('V-CANVAS-14-S4: Environment window search filters results', async ({ page }) => {
    // Per ENV-4: Search filters environments
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    const envWindow = await openEnvironmentWindow(page)
    await envWindow.getByRole('searchbox', { name: 'Search environments' }).fill('Prod')

    // Production should be the only one left
    await expect(environmentRows(envWindow)).toHaveText(['Production'])
  })

  test('V-CANVAS-14-S5: Environment window has no Remember selection checkbox', async ({ page }) => {
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    const envWindow = await openEnvironmentWindow(page)
    await expect(environmentRows(envWindow)).toHaveText(ENVIRONMENTS)
    await expect(envWindow.getByRole('checkbox')).toHaveCount(0)
    await expect(envWindow.getByText('Remember selection')).toHaveCount(0)
  })

  test('V-CANVAS-14-S6: Selecting environment updates selector button', async ({ page }) => {
    // Per ENV-7: the chosen one shows on the button and is the first, filled row at the next opening
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    const envWindow = await openEnvironmentWindow(page)
    await envWindow.getByRole('button', { name: 'Production', exact: true }).click()

    // A click picks and closes the window
    await expect(envWindow).toBeHidden()
    await expect(page.locator('[data-testid="environment-selector"]')).toHaveText('Production')

    await openEnvironmentWindow(page)
    const first = environmentRows(envWindow).first()
    await expect(first).toHaveText('Production')
    await expect(first).toHaveAttribute('aria-current', 'true')
    await expect(first.locator('svg'), 'the chosen one has the checkmark').toHaveCount(1)
  })

  // ============================================================================
  // Run/Debug Button Tests (RUN-5 to RUN-8, DEBUG-1 to DEBUG-3)
  // ============================================================================

  test('V-CANVAS-14-S7: Run button opens the Environment window when no environment selected', async ({ page }) => {
    // Per RUN-4: Run disabled until environment selected (first time)
    // Behavior: When no env, clicking Run opens the Environment window
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    // Verify no environment selected
    const envSelector = page.locator('[data-testid="environment-selector"]')
    await expect(envSelector).toContainText('Select Environment')

    // Click Run button (main part, not dropdown)
    const runButton = page.locator('[data-testid="run-button"]')
    await runButton.click()

    // The Environment window should appear, with Run as its button
    const envWindow = page.locator('[data-testid="run-dialog-content"]')
    await expect(envWindow).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Run Test' })).toBeVisible()
    await expect(envWindow.locator('[data-testid="run-dialog-run"]')).toHaveText('Run')
  })

  test('V-CANVAS-14-S8: Debug button opens the Environment window when no environment selected', async ({ page }) => {
    // Same behavior as Run for Debug button
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    const debugButton = page.locator('[data-testid="debug-button"]')
    await debugButton.click()

    const envWindow = page.locator('[data-testid="run-dialog-content"]')
    await expect(envWindow).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Debug Test' })).toBeVisible()
    await expect(envWindow.locator('[data-testid="run-dialog-run"]')).toHaveText('Debug')
  })

  test('V-CANVAS-14-S9: Run dropdown shows Run Scope and Run All options', async ({ page }) => {
    // Per RUN-7, RUN-8: Primary click = current scope, dropdown shows options
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    // First select an environment so dropdown is enabled
    await selectEnvironment(page, 'Development')

    // Click the Run dropdown trigger (not the main button)
    const runDropdown = page.locator('[data-testid="run-button-dropdown"]')
    await expect(runDropdown).toBeEnabled()
    await runDropdown.click()

    // Verify dropdown options
    await expect(page.locator('[data-testid="run-current-option"]')).toBeVisible()
    await expect(page.locator('[data-testid="run-all-option"]')).toBeVisible()
  })

  test('V-CANVAS-14-S10: Debug dropdown shows Debug Scope and Debug All options', async ({ page }) => {
    // Per DEBUG-1: Dropdown mirrors Run
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    // First select an environment
    await selectEnvironment(page, 'Development')

    // Click the Debug dropdown trigger
    const debugDropdown = page.locator('[data-testid="debug-button-dropdown"]')
    await expect(debugDropdown).toBeEnabled()
    await debugDropdown.click()

    // Verify dropdown options
    await expect(page.locator('[data-testid="debug-current-option"]')).toBeVisible()
    await expect(page.locator('[data-testid="debug-all-option"]')).toBeVisible()
  })

  test('V-CANVAS-14-S11: Run/Debug dropdowns disabled when no environment selected', async ({ page }) => {
    // Per design: Dropdown triggers disabled without environment
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    // Verify no environment selected
    await expect(page.locator('[data-testid="environment-selector"]')).toContainText('Select Environment')

    // Dropdown triggers should be disabled
    const runDropdown = page.locator('[data-testid="run-button-dropdown"]')
    const debugDropdown = page.locator('[data-testid="debug-button-dropdown"]')

    await expect(runDropdown).toBeDisabled()
    await expect(debugDropdown).toBeDisabled()
  })

  // ============================================================================
  // Debug Options Gear Tests (RUN-10 to RUN-12, DEBUG-4 to DEBUG-8)
  // ============================================================================

  test('V-CANVAS-14-S12: Debug options gear opens popover with checkboxes', async ({ page }) => {
    // Per DEBUG-4 to DEBUG-5: Gear triggers popover with two checkboxes
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    const debugGear = page.locator('[data-testid="debug-options-gear"]')
    await debugGear.click()

    const debugPopover = page.locator('[data-testid="debug-options-popover"]')
    await expect(debugPopover).toBeVisible()

    // Verify both checkboxes present (DEBUG-5)
    await expect(page.locator('[data-testid="pause-on-first-checkbox"]')).toBeVisible()
    await expect(page.locator('[data-testid="pause-on-errors-checkbox"]')).toBeVisible()
  })

  test('V-CANVAS-14-S13: Debug options checkboxes unchecked by default', async ({ page }) => {
    // Per DEBUG-6: Checkboxes unchecked by default
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    await page.locator('[data-testid="debug-options-gear"]').click()

    const pauseOnFirst = page.locator('[data-testid="pause-on-first-checkbox"]')
    const pauseOnErrors = page.locator('[data-testid="pause-on-errors-checkbox"]')

    // Verify checkboxes are not checked initially
    await expect(pauseOnFirst).not.toBeChecked()
    await expect(pauseOnErrors).not.toBeChecked()
  })

  test('V-CANVAS-14-S14: Debug gear highlights when options active', async ({ page }) => {
    // Per DEBUG-4: Gear $blue10 when active
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    const debugGear = page.locator('[data-testid="debug-options-gear"]')

    // Initially not highlighted (no options active)
    await expect(debugGear).not.toHaveClass(/text-primary/)

    // Click to open and check an option
    await debugGear.click()
    const pauseOnFirst = page.locator('[data-testid="pause-on-first-checkbox"]')
    await pauseOnFirst.click()

    // Close popover by clicking elsewhere
    await page.locator('[data-testid="canvas-toolbar"]').click({ position: { x: 10, y: 10 } })

    // Gear should now be highlighted
    await expect(debugGear).toHaveClass(/text-primary/)
  })

  // ============================================================================
  // Environment Window with a Starting Button
  // ============================================================================

  test('V-CANVAS-14-S15: The window of Run has search, list, and Run/Cancel buttons', async ({ page }) => {
    // Per LISTRUN-11: Cancel and Run when the window starts something
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    await page.locator('[data-testid="run-button"]').click()

    const envWindow = page.locator('[data-testid="run-dialog-content"]')
    await expect(envWindow).toBeVisible()

    await expect(envWindow.getByRole('searchbox', { name: 'Search environments' })).toBeVisible()
    await expect(environmentRows(envWindow)).toHaveText(ENVIRONMENTS)
    await expect(envWindow.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()

    // Run button (disabled initially)
    const runButton = envWindow.getByRole('button', { name: 'Run', exact: true })
    await expect(runButton).toBeVisible()
    await expect(runButton).toBeDisabled()
  })

  test('V-CANVAS-14-S16: The window\'s Run is enabled after a pick', async ({ page }) => {
    // A click on a row only picks in a window with a starting button
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    await page.locator('[data-testid="run-button"]').click()

    const envWindow = page.locator('[data-testid="run-dialog-content"]')
    await expect(envWindow).toBeVisible()

    const development = envWindow.getByRole('button', { name: 'Development', exact: true })
    await development.click()
    await expect(development).toHaveAttribute('aria-current', 'true')
    await expect(envWindow, 'the window stays open').toBeVisible()
    await expect(envWindow.getByRole('button', { name: 'Run', exact: true })).toBeEnabled()
  })

  test('V-CANVAS-14-S17: The search of the window of Run filters environments', async ({ page }) => {
    // Per ENV-4: Search filters the environment list
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    await page.locator('[data-testid="run-button"]').click()

    const envWindow = page.locator('[data-testid="run-dialog-content"]')
    await expect(envWindow).toBeVisible()
    await envWindow.getByRole('searchbox', { name: 'Search environments' }).fill('Stag')

    // Only Staging should be visible
    await expect(environmentRows(envWindow)).toHaveText(['Staging'])
  })

  test('V-CANVAS-14-S18: Cancel closes the window without action', async ({ page }) => {
    // Cancel closes the window without choosing the picked environment
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    await page.locator('[data-testid="run-button"]').click()

    const envWindow = page.locator('[data-testid="run-dialog-content"]')
    await expect(envWindow).toBeVisible()
    await envWindow.getByRole('button', { name: 'Development', exact: true }).click()
    await envWindow.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(envWindow).toBeHidden()

    // Environment button should still show placeholder, and nothing runs
    await expect(page.locator('[data-testid="environment-selector"]')).toContainText('Select Environment')
    await expect(page.locator('[data-testid="workflow-status"]')).toHaveAttribute('data-status', 'idle')
  })

  // ============================================================================
  // Reset and State Tests
  // ============================================================================

  test('V-CANVAS-14-S19: Reset link disabled in idle state', async ({ page }) => {
    // Per design: Reset disabled when status is idle
    await page.goto('/workbench')
    await waitForCanvasLoad(page)

    // Check workflow status is idle
    const statusIndicator = page.locator('[data-testid="workflow-status"]')
    await expect(statusIndicator).toHaveAttribute('data-status', 'idle')

    // Verify Reset link is disabled
    const resetLink = page.locator('[data-testid="breadcrumb-reset-link"]')
    await expect(resetLink).toBeDisabled()
  })

  test('V-CANVAS-14-S20: Idle controls visible in idle state', async ({ page }) => {
    // Per design: Idle state shows environment selector, Debug, Run
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    // Verify idle controls are visible
    await expect(page.locator('[data-testid="environment-selector"]')).toBeVisible()
    await expect(page.locator('[data-testid="debug-options-gear"]')).toBeVisible()
    await expect(page.locator('[data-testid="debug-button"]')).toBeVisible()
    await expect(page.locator('[data-testid="run-button"]')).toBeVisible()

    // Verify running controls are NOT visible
    await expect(page.locator('[data-testid="action-pause-button"]')).not.toBeVisible()
    await expect(page.locator('[data-testid="action-stop-button"]')).not.toBeVisible()
  })

  test('V-CANVAS-14-S21: Run button enabled after environment selection', async ({ page }) => {
    // Per RUN-4: Run enabled after environment selection
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    // Initially Run dropdown is disabled (no env)
    await expect(page.locator('[data-testid="run-button-dropdown"]')).toBeDisabled()

    // Select an environment
    await selectEnvironment(page, 'Development')

    // Now dropdown should be enabled
    await expect(page.locator('[data-testid="run-button-dropdown"]')).toBeEnabled()
    await expect(page.locator('[data-testid="debug-button-dropdown"]')).toBeEnabled()
  })
})
