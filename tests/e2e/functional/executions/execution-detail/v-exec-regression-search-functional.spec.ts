/** V-EXEC-REGRESSION-SEARCH: in a Regression run a search opens the Suite of each matching Test, clearing it puts the Suites back, and opened Suites are kept per run (REQ-5.2.1.40, REQ-5.2.1.50). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { leaveAndGoBack, reloadPage } from '../../../helpers/layout-kept'
import {
  deleteEntities,
  e2eEnvironmentId,
  executionsOf,
  seedQuickTest,
  seedRegression,
  seedSuite,
  startTrackedRun,
  uniqueName,
  waitForRunEnd,
} from '../../../helpers/tracked-run'

const PREFIX = 'zz-run-search'

interface Seeded {
  testIds: string[]
  regionTest: string
  priceTest: string
  pageTest: string
  orders: string
  catalog: string
  suiteIds: string[]
  regressionId: string
  runIds: string[]
}

let seeded: Seeded

test.beforeAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  const environmentId = await e2eEnvironmentId(request)
  const regionTest = uniqueName(`${PREFIX} region list`)
  const priceTest = uniqueName(`${PREFIX} price list`)
  const pageTest = uniqueName(`${PREFIX} page count`)
  const testIds = [await seedQuickTest(request, regionTest), await seedQuickTest(request, priceTest), await seedQuickTest(request, pageTest)]
  const orders = uniqueName(`${PREFIX} orders suite`)
  const catalog = uniqueName(`${PREFIX} catalog suite`)
  const suiteIds = [await seedSuite(request, orders, [testIds[0], testIds[1]]), await seedSuite(request, catalog, [testIds[2]])]
  const regressionId = await seedRegression(request, uniqueName(`${PREFIX} regression`), suiteIds)
  const runIds: string[] = []
  for (let n = 0; n < 2; n++) {
    const runId = await startTrackedRun(request, 'regression', regressionId, environmentId)
    expect(await waitForRunEnd(request, runId), 'the Regression run passes').toBe('passed')
    runIds.push(runId)
  }
  seeded = { testIds, regionTest, priceTest, pageTest, orders, catalog, suiteIds, regressionId, runIds }
})

test.afterAll(async ({ request }) => {
  for (const run of await executionsOf(request, seeded.regressionId).catch(() => [])) {
    await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
  }
  await deleteEntities(request, { regressions: [seeded.regressionId], suites: seeded.suiteIds, tests: seeded.testIds })
})

const detail = (page: Page): Locator => page.getByTestId('execution-detail-page')
const search = (page: Page): Locator => detail(page).getByLabel('Search suites')
const rowNames = (page: Page): Locator => detail(page).getByTestId('regression-suite-toggle')
const suiteButton = (page: Page, word: 'Expand' | 'Collapse', suite: string): Locator =>
  detail(page).getByRole('button', { name: `${word} ${suite}`, exact: true })

async function openRun(page: Page, runId: string): Promise<void> {
  await page.goto(`/executions/${runId}`)
  await expect(rowNames(page).first()).toBeVisible({ timeout: 15_000 })
}

/** The table shows exactly these Suites and Tests, in this order. */
async function expectRows(page: Page, names: string[], what: string): Promise<void> {
  await expect(detail(page).locator('tbody tr'), what).toHaveCount(names.length)
  for (const [at, name] of names.entries()) {
    await expect(detail(page).locator('tbody tr').nth(at), `${what}: row ${at + 1}`).toContainText(name)
  }
}

test.describe('V-EXEC-REGRESSION-SEARCH: search in a Regression run', () => {
  test("a search for a Test's name opens its Suite with the matching row, and clearing it puts every Suite back as it was", async ({ page }) => {
    const { regionTest, priceTest, pageTest, orders, catalog } = seeded
    await openRun(page, seeded.runIds[0])
    await expectRows(page, [orders, catalog], 'the Suites start closed')

    await search(page).fill('region list')
    await expectRows(page, [orders, regionTest], 'the matching Test shows in its opened Suite')
    await expect(suiteButton(page, 'Collapse', orders)).toBeVisible()
    await search(page).fill('')
    await expectRows(page, [orders, catalog], 'cleared: both Suites are closed again')

    await test.step('with one Suite opened by hand', async () => {
      await suiteButton(page, 'Expand', catalog).click()
      await expectRows(page, [orders, catalog, pageTest], 'the opened Suite')
      await search(page).fill('price list')
      await expectRows(page, [orders, priceTest], 'the match of the other Suite')
      await search(page).fill(' LIST')
      await expectRows(page, [orders, regionTest, priceTest], 'two matches in one Suite')
      await search(page).fill('')
      await expectRows(page, [orders, catalog, pageTest], 'cleared: only the Suite opened by hand is open')
    })
  })

  test('an opened Suite is kept for its run after a leave and a reload; another run of the Regression starts closed', async ({ page }) => {
    const { orders, catalog, pageTest } = seeded
    await openRun(page, seeded.runIds[0])
    await suiteButton(page, 'Expand', catalog).click()
    await expectRows(page, [orders, catalog, pageTest], 'the opened Suite')

    await leaveAndGoBack(page, detail(page))
    await expectRows(page, [orders, catalog, pageTest], 'after leaving')
    await reloadPage(page, detail(page))
    await expectRows(page, [orders, catalog, pageTest], 'after a reload')

    await openRun(page, seeded.runIds[1])
    await expectRows(page, [orders, catalog], 'another run')
    await openRun(page, seeded.runIds[0])
    await expectRows(page, [orders, catalog, pageTest], 'the first run again')
  })
})
