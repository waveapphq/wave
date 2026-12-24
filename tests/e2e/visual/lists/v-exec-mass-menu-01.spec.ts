/** V-EXEC-MASS-MENU-01: the Executions Mass Action menu sets Delete apart from Export with a divider (BULK-3). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../helpers/config'
import { seedFinishedRun } from '../../helpers/seed-execution'
import { deleteEntities, seedQuickTest, uniqueName } from '../../helpers/tracked-run'

let seeded: { testId: string; name: string; runId: string }

const row = (page: Page): Locator => page.getByTestId('execution-row').filter({ hasText: seeded.name })

async function startSelecting(page: Page): Promise<void> {
  await page.goto('/executions')
  await expect(row(page)).toHaveCount(1)
  await page.getByRole('button', { name: /Mass Action/ }).click()
}

async function openMenu(page: Page): Promise<Locator> {
  await page.getByTestId('selection-counter').click()
  const menu = page.getByTestId('bulk-actions-menu')
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem')).toHaveText(['Export', 'Delete'])
  return menu
}

/** The divider stands between Export and Delete and runs from one side of the menu to the other. */
async function expectDivider(menu: Locator): Promise<void> {
  const divider = (await menu.getByTestId('bulk-actions-separator').boundingBox())!
  const frame = (await menu.boundingBox())!
  const above = (await menu.getByTestId('bulk-action-export').boundingBox())!
  const below = (await menu.getByTestId('bulk-action-delete').boundingBox())!
  expect(divider.y, 'the divider stands under Export').toBeGreaterThanOrEqual(above.y + above.height)
  expect(divider.y + divider.height, 'the divider stands above Delete').toBeLessThanOrEqual(below.y)
  expect(divider.width, 'the divider runs across the menu').toBeGreaterThan(frame.width * 0.9)
}

test.beforeAll(async ({ request }) => {
  const name = uniqueName('zz-exec-menu')
  const testId = await seedQuickTest(request, name)
  const run = await seedFinishedRun(request, { entityType: 'test', entityId: testId, name, startedHoursAgo: 0.02, endedHoursAgo: 0.01 })
  seeded = { testId, name, runId: run.id }
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/executions/${seeded.runId}`)
  await deleteEntities(request, { tests: [seeded.testId] })
})

test.describe('V-EXEC-MASS-MENU-01: the Executions Mass Action menu', () => {
  test('one Execution selected: Export, a divider, Delete in red', async ({ page }) => {
    await startSelecting(page)
    await row(page).getByTestId('row-checkbox').click()
    await expect(page.getByTestId('selection-counter')).toHaveText(/selected/)
    const menu = await openMenu(page)
    const colorOf = (item: string): Promise<string> => menu.getByTestId(item).evaluate((el) => getComputedStyle(el).color)
    expect(await colorOf('bulk-action-delete'), 'Delete has its own color').not.toBe(await colorOf('bulk-action-export'))

    await expect(menu.getByTestId('bulk-actions-separator'), 'one divider').toHaveCount(1)
    await expectDivider(menu)
  })

  test('nothing selected: the same menu, both entries not available', async ({ page }) => {
    await startSelecting(page)
    const menu = await openMenu(page)
    for (const item of ['bulk-action-export', 'bulk-action-delete']) {
      await expect(menu.getByTestId(item)).toHaveAttribute('aria-disabled', 'true')
    }

    await expect(menu.getByTestId('bulk-actions-separator'), 'one divider').toHaveCount(1)
    await expectDivider(menu)
  })
})
