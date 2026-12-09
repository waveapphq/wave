/** V-MASS-ACTIONS-NO-RUN: the Mass Action menus of Tests, Suites and Regressions hold no Run (REQ-5.2.1.35). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import {
  cleanUpListSeeds,
  newListSeeds,
  openListFiltered,
  seedListRegression,
  seedListSuite,
  seedListTest,
  seedToken,
} from '../../../helpers/list-seed'

const seeds = newListSeeds()
const TOKEN = seedToken('zz-mass-run')

const LISTS = [
  { route: '/tests' as const, row: 'test-row', entries: ['Export', 'Duplicate', 'Add to Suite', 'Remove from Suite', 'Delete'] },
  { route: '/suites' as const, row: 'suite-row', entries: ['Export', 'Duplicate', 'Delete'] },
  { route: '/regressions' as const, row: 'regression-row', entries: ['Export', 'Duplicate', 'Delete'] },
]

/** Enter selection mode, select the one seeded row and open the menu. */
async function openMassActionMenu(page: Page, rowTestId: string): Promise<void> {
  await page.getByRole('button', { name: /Mass Action/ }).click()
  await page.getByTestId(rowTestId).first().getByTestId('row-checkbox').click()
  await expect(page.getByTestId('selection-counter')).toHaveText(/1 selected/)
  await page.getByTestId('selection-counter').click()
  await expect(page.getByTestId('bulk-actions-menu')).toBeVisible()
}

test.beforeAll(async ({ request }) => {
  const testId = await seedListTest(request, seeds, `${TOKEN} test`)
  const suiteId = await seedListSuite(request, seeds, `${TOKEN} suite`, [testId])
  await seedListRegression(request, seeds, `${TOKEN} regression`, [suiteId])
})

test.afterAll(async ({ request }) => {
  await cleanUpListSeeds(request, seeds)
})

test.describe('V-MASS-ACTIONS-NO-RUN: no Run in the Mass Action menus', () => {
  for (const { route, row, entries } of LISTS) {
    test(`the ${route.slice(1)} Mass Action menu offers no Run`, async ({ page }) => {
      await openListFiltered(page, route, TOKEN)
      await expect(page.getByTestId(row)).toHaveCount(1)
      await openMassActionMenu(page, row)

      const menu = page.getByTestId('bulk-actions-menu')
      await expect(menu.getByTestId('bulk-action-run')).toHaveCount(0)
      await expect(menu.getByRole('menuitem', { name: 'Run', exact: true })).toHaveCount(0)
      for (const entry of entries) await expect(menu.getByText(entry, { exact: true })).toBeVisible()
    })
  }
})
