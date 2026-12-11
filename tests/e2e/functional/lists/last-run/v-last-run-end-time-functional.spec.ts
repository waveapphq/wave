/** V-LAST-RUN-END-TIME: Suites and Regressions Last Run shows when a finished run ended (REQ-5.2.1.36, REQ-5.2.1.37, LIST-7). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { seedFinishedRun } from '../../../helpers/seed-execution'
import { deleteEntities, seedQuickTest, seedRegression, seedSuite, uniqueName } from '../../../helpers/tracked-run'

const PREFIX = 'zz-last-run-end'
/** A run that started 5 hours ago and ended 2 hours ago reads its end. */
const STARTED_HOURS_AGO = 5
const ENDED_HOURS_AGO = 2

interface Seeded {
  testId: string
  suiteId: string
  suiteName: string
  regressionId: string
  regressionName: string
  runs: string[]
}

let seeded: Seeded

test.beforeAll(async ({ request }) => {
  const testId = await seedQuickTest(request, uniqueName(`${PREFIX} test`))
  const suiteName = uniqueName(`${PREFIX} suite`)
  const suiteId = await seedSuite(request, suiteName, [testId])
  const regressionName = uniqueName(`${PREFIX} regression`)
  const regressionId = await seedRegression(request, regressionName, [suiteId])
  const window = { startedHoursAgo: STARTED_HOURS_AGO, endedHoursAgo: ENDED_HOURS_AGO }
  const suiteRun = await seedFinishedRun(request, { entityType: 'suite', entityId: suiteId, name: suiteName, ...window })
  const regressionRun = await seedFinishedRun(request, { entityType: 'regression', entityId: regressionId, name: regressionName, ...window })
  seeded = { testId, suiteId, suiteName, regressionId, regressionName, runs: [suiteRun.id, regressionRun.id] }
})

test.afterAll(async ({ request }) => {
  for (const id of seeded.runs) await request.delete(`${BACKEND_URL}/executions/${id}`).catch(() => undefined)
  await deleteEntities(request, { regressions: [seeded.regressionId], suites: [seeded.suiteId], tests: [seeded.testId] })
})

async function lastRunCell(page: Page, list: 'suites' | 'regressions', id: string, name: string) {
  const prefix = list === 'suites' ? 'suite' : 'regression'
  await page.goto(`/${list}?search=${encodeURIComponent(name)}`)
  const row = page.locator(`[data-testid="${prefix}-row"][data-row-id="${id}"]`)
  await expect(row, `the ${list} list shows the seeded row`).toBeVisible({ timeout: 15_000 })
  await expect(row.getByText('Passed', { exact: true }), 'the seeded run reads Passed').toBeVisible()
  return row.getByTestId(`${prefix}-last-run`)
}

test.describe('V-LAST-RUN-END-TIME: Last Run is the end of a finished run', () => {
  test('the Suites list shows the end of the Suite\'s finished run', async ({ page }) => {
    const cell = await lastRunCell(page, 'suites', seeded.suiteId, seeded.suiteName)
    await expect(cell, 'Last Run reads the end, not the start').toHaveText(`${ENDED_HOURS_AGO} hours ago`)
  })

  test('the Regressions list shows the end of the Regression\'s finished run', async ({ page }) => {
    const cell = await lastRunCell(page, 'regressions', seeded.regressionId, seeded.regressionName)
    await expect(cell, 'Last Run reads the end, not the start').toHaveText(`${ENDED_HOURS_AGO} hours ago`)
  })
})
