/** Opens each Environment picker the way a person does: the Workbench picker, the selection dialog and the Run dialogs of the lists. */

import { expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { settled } from '../../../helpers/list-fields'

export const MANAGE = 'Manage Environments'

/** The Workbench's Environment picker, open. */
export async function openWorkbenchPicker(page: Page): Promise<Locator> {
  const selector = page.getByTestId('environment-selector')
  const popover = page.getByTestId('environment-popover')
  await expect(selector).toBeEnabled({ timeout: 10_000 })
  await expect(async () => {
    await selector.click({ timeout: 5_000 })
    await expect(popover).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  return popover
}

/** Pick an Environment in the Workbench picker by its id. */
export async function pickInWorkbench(page: Page, envId: string): Promise<void> {
  const popover = await openWorkbenchPicker(page)
  await popover.getByTestId(`env-${envId}`).click()
  await expect(popover).toBeHidden()
}

/** The ids of the Workbench picker's Recent rows, top to bottom. */
export async function workbenchRecentIds(page: Page): Promise<string[]> {
  const popover = await openWorkbenchPicker(page)
  const ids = await popover
    .locator('[data-testid^="env-recent-"]')
    .evaluateAll((els) => els.map((el) => (el.getAttribute('data-testid') ?? '').replace('env-recent-', '')))
  await page.keyboard.press('Escape')
  await expect(popover).toBeHidden()
  return ids
}

/** Open the Workbench on a Test, with no Environment picked yet and no session left by an earlier spec. */
export async function openWorkbenchOn(page: Page, testId: string): Promise<void> {
  await page.request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await page.goto(`/workbench?editTest=${testId}`)
  await waitForCanvasLoad(page)
}

/** The Run dialog of one row of the Tests, Suites or Regressions list, open. */
export async function openListRunDialog(
  page: Page,
  list: 'tests' | 'suites' | 'regressions',
  entityId: string,
  name: string,
): Promise<Locator> {
  const rowTestId = { tests: 'test-row', suites: 'suite-row', regressions: 'regression-row' }[list]
  const runTestId = list === 'tests' ? 'action-run' : 'row-action-run'
  await page.goto(`/${list}?search=${encodeURIComponent(name)}`)
  const row = page.locator(`[data-testid="${rowTestId}"][data-row-id="${entityId}"]`)
  await expect(row, `the ${list} list shows ${name}`).toBeVisible({ timeout: 15_000 })
  await row.getByTestId(runTestId).click()
  const dialog = page.getByTestId('run-dialog-content')
  await expect(dialog).toBeVisible()
  return dialog
}

/** The re-run dialog of one Executions row, open. */
export async function openExecutionRerunDialog(page: Page, executionId: string): Promise<Locator> {
  await page.goto('/executions')
  const row = page.locator(`[data-testid="execution-row"][data-row-id="${executionId}"]`)
  await expect(row, 'the Executions list shows the seeded run').toBeVisible({ timeout: 15_000 })
  await row.getByTestId('row-action-rerun').click()
  const dialog = page.getByTestId('run-dialog-content')
  await expect(dialog).toBeVisible()
  return dialog
}

/** The ids of a Run dialog's Recent rows, top to bottom. */
export async function dialogRecentIds(dialog: Locator): Promise<string[]> {
  return dialog
    .locator('[data-testid="recent-environments"] [data-testid="run-dialog-recent-env"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-env-id') ?? ''))
}

/** Expect Manage Environments as the last row, under every Environment row the picker lists. */
export async function expectManageLast(picker: Locator, envRows: Locator, what: string): Promise<Locator> {
  const manage = picker.getByRole('button', { name: MANAGE, exact: true })
  await expect(manage, `${what} shows ${MANAGE}`).toBeVisible()
  // The Run dialog slides in for 200 ms; both reads come after it stops moving.
  await settled(picker)
  const manageBox = await manage.boundingBox()
  const rowBoxes = await envRows.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().bottom))
  expect(manageBox, `${what}: ${MANAGE} has a box`).toBeTruthy()
  for (const bottom of rowBoxes) {
    expect(manageBox!.y, `${what}: ${MANAGE} sits under every Environment row`).toBeGreaterThanOrEqual(bottom - 1)
  }
  return manage
}

/** Click Manage Environments and expect Settings, Environments in the same tab, the picker closed. */
export async function expectOpensEnvironments(page: Page, manage: Locator, picker: Locator, what: string): Promise<void> {
  const pagesBefore = page.context().pages().length
  await manage.click()
  await expect(page, `${what} opens Settings, Environments`).toHaveURL(/\/settings\/environments(\?|$)/)
  await expect(page.getByTestId('environments-table')).toBeVisible({ timeout: 15_000 })
  await expect(picker, `${what} closes`).toBeHidden()
  expect(page.context().pages().length, `${what} opens no new tab`).toBe(pagesBefore)
}
