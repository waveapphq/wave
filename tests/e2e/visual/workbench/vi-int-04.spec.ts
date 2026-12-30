/**
 * VI-INT-04: Debug Split Button and Runtime Options (Idle State)
 *
 * Design Decisions: DEBUG-1 to DEBUG-6, RUN-5, RUN-6, RUN-10, RUN-11, RUN-12
 * REQ: REQ-3.2.1.2 (Debug mode entry + options), REQ-3.2.1.5 (Debug Scope label)
 *
 * Pass Criteria:
 * 1. Debug split button is rendered in the idle canvas toolbar (DEBUG-1)
 * 2. Debug split button caret opens a dropdown with "Debug Scope" + "Debug All" (RUN-6 / DEBUG-2)
 * 3-6. Runtime Options stands between Debug and Run, holds exactly three checkboxes, all off at first, and is blue when one is on (RUN-10, RUN-11, DEBUG-4, DEBUG-5, DEBUG-6)
 */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../helpers/canvas'
import { BACKEND_PORT, ensureEnvironment } from '../../helpers/config'
import { rectOf } from '../../helpers/list-fields'
import { selectEnvironment } from '../../helpers/workbench'

const optionsButton = (page: Page): Locator => page.getByRole('button', { name: 'Runtime Options', exact: true })
const optionsMenu = (page: Page): Locator => page.getByRole('dialog', { name: 'Runtime Options', exact: true })

async function openWorkbench(page: Page): Promise<void> {
  // Ensure the shared E2E environment exists so the Debug split button's
  // caret can be enabled (caret is disabled when no environment is selected).
  await page.request
    .delete(`http://localhost:${BACKEND_PORT}/workbench/session/`)
    .catch(() => {})
  await ensureEnvironment(page.request)

  await page.goto('/workbench')
  await page.evaluate(() => localStorage.clear())
  await page.goto('/workbench')
  await waitForCanvasLoad(page)
}

test.describe('VI-INT-04: Debug Split Button and Runtime Options', () => {
  test('VI-INT-04-S1: Debug split button renders in idle toolbar', async ({ page }) => {
    await openWorkbench(page)

    const debugPrimary = page.locator('[data-testid="debug-button"]')
    await expect(debugPrimary).toBeVisible()
    await expect(debugPrimary).toContainText('Debug')

    const debugCaret = page.locator('[data-testid="debug-button-dropdown"]')
    await expect(debugCaret).toBeVisible()
  })

  test('VI-INT-04-S2: Debug caret dropdown exposes "Debug Scope" and "Debug All"', async ({
    page,
  }) => {
    await openWorkbench(page)
    // The caret is `caretDisabled` while no environment is selected; select
    // the shared E2E environment first to enable it.
    await selectEnvironment(page)

    await page.locator('[data-testid="debug-button-dropdown"]').click()

    // Per the split-button contract: option testids follow
    // `${testIdPrefix}-${option.id}-option`. Prefix "debug", ids "current" and "all".
    await expect(page.locator('[data-testid="debug-current-option"]')).toBeVisible()
    await expect(page.locator('[data-testid="debug-current-option"]')).toContainText(
      'Debug Scope',
    )
    await expect(page.locator('[data-testid="debug-all-option"]')).toBeVisible()
    await expect(page.locator('[data-testid="debug-all-option"]')).toContainText('Debug All')

    // Close the menu to avoid leaking it into subsequent assertions.
    await page.keyboard.press('Escape')
  })

  test('VI-INT-04-S3: Runtime Options renders between Debug and Run', async ({ page }) => {
    await openWorkbench(page)

    const options = optionsButton(page)
    await expect(options).toBeVisible()
    const debugCaret = await rectOf(page.getByTestId('debug-button-dropdown'), 'the Debug caret')
    const box = await rectOf(options, 'Runtime Options')
    const run = await rectOf(page.getByTestId('run-button'), 'Run')
    expect(debugCaret.x + debugCaret.width, 'after Debug').toBeLessThanOrEqual(box.x + 1)
    expect(box.x + box.width, 'before Run').toBeLessThanOrEqual(run.x + 1)
  })

  test('VI-INT-04-S4: Runtime Options has three checkboxes, all off by default', async ({
    page,
  }) => {
    await openWorkbench(page)

    await optionsButton(page).click()
    const menu = optionsMenu(page)
    await expect(menu).toBeVisible()
    await expect(menu.getByRole('checkbox')).toHaveCount(3)
    for (const name of ['Reset State on Run', 'Pause on Errors', 'Pause on First Block']) {
      const option = menu.getByRole('checkbox', { name, exact: true })
      await expect(option).toBeVisible()
      await expect(option).toHaveAttribute('data-state', 'unchecked')
    }
  })

  test('VI-INT-04-S5: Runtime Options shows the primary accent when an option is active', async ({
    page,
  }) => {
    await openWorkbench(page)

    const options = optionsButton(page)
    await expect(options).toBeVisible()
    // With every option off, the button must NOT have text-primary.
    await expect(options).not.toHaveClass(/text-primary/)

    await options.click()
    const menu = optionsMenu(page)
    await expect(menu).toBeVisible()
    await menu.getByRole('checkbox', { name: 'Pause on First Block', exact: true }).click()

    // Close the menu, re-read the button's class.
    await page.keyboard.press('Escape')
    await expect(menu).not.toBeVisible()
    await expect(options).toHaveClass(/text-primary/)
  })
})
