/** V-RUN-DIALOG-RECENT: each Run dialog records the Environment of the run it starts under Recent, keeps the last 5, and lists each Environment once in rows that never move (REQ-5.2.1.28, REQ-5.2.1.37). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { seedFinishedRun } from '../../../helpers/seed-execution'
import { deleteEntities, executionsOf, seedQuickTest, seedRegression, seedSuite, uniqueName } from '../../../helpers/tracked-run'
import {
  allRows,
  openExecutionRerunDialog,
  openListRunDialog,
  pickEnvironmentRow,
  readEnvironmentList,
  runFromDialog,
  seedEnvironment,
} from '../../runs/environment-picker/picker-helpers'

const PREFIX = 'zz-dialog-recent'
const LOCAL = 'Local'
const OLD_LABEL = /^all environments$/i

interface Seeded {
  envNames: string[]
  envIds: string[]
  testId: string
  testName: string
  suiteId: string
  suiteName: string
  regressionId: string
  regressionName: string
  runId: string
}

let seeded: Seeded

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
  const envNames = [1, 2, 3, 4, 5, 6].map((n) => uniqueName(`${PREFIX} env ${n}`))
  const envIds: string[] = []
  for (const name of envNames) envIds.push(await seedEnvironment(request, name))
  const testName = uniqueName(`${PREFIX} test`)
  const testId = await seedQuickTest(request, testName)
  const suiteName = uniqueName(`${PREFIX} suite`)
  const suiteId = await seedSuite(request, suiteName, [testId])
  const regressionName = uniqueName(`${PREFIX} regression`)
  const regressionId = await seedRegression(request, regressionName, [suiteId])
  // A finished run with the built-in Local Environment, for the Executions re-run dialog.
  const run = await seedFinishedRun(request, { entityType: 'test', entityId: testId, name: testName, startedHoursAgo: 2, endedHoursAgo: 1 })
  seeded = { envNames, envIds, testId, testName, suiteId, suiteName, regressionId, regressionName, runId: run.id }
})

test.afterAll(async ({ request }) => {
  for (const id of [seeded.testId, seeded.suiteId, seeded.regressionId]) {
    for (const run of await executionsOf(request, id).catch(() => [])) {
      await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
  }
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await deleteEntities(request, { regressions: [seeded.regressionId], suites: [seeded.suiteId], tests: [seeded.testId] })
  for (const id of seeded.envIds) await request.delete(`${BACKEND_URL}/environments/${id}`).catch(() => undefined)
})

const openTests = (page: Page): Promise<Locator> => openListRunDialog(page, 'tests', seeded.testId, seeded.testName)
const openSuites = (page: Page): Promise<Locator> => openListRunDialog(page, 'suites', seeded.suiteId, seeded.suiteName)
const openRegressions = (page: Page): Promise<Locator> =>
  openListRunDialog(page, 'regressions', seeded.regressionId, seeded.regressionName)

test.describe('V-RUN-DIALOG-RECENT: Recent in the Run dialogs', () => {
  test('a run from each Run dialog puts its Environment first under Recent, a canceled pick adds nothing, and Recent keeps the last 5', async ({
    page,
    request,
  }) => {
    const [e1, e2, e3, e4, e5, e6] = seeded.envNames

    await test.step('with no Environment used the list has no labels, and a canceled pick changes nothing', async () => {
      const dialog = await openTests(page)
      await expect(dialog.getByText(OLD_LABEL), 'the list has no All Environments label').toHaveCount(0)
      expect((await readEnvironmentList(dialog)).labels).toEqual([])
      await pickEnvironmentRow(dialog, e1)
      await dialog.getByTestId('run-dialog-cancel').click()
      await expect(dialog).toBeHidden()
      expect((await readEnvironmentList(await openTests(page))).labels, 'still no label after the Cancel').toEqual([])
    })

    await test.step('Tests, Suites and Regressions: each run is the newest in the next dialog', async () => {
      await runFromDialog(request, await openTests(page), e1, seeded.testId)
      const suites = await openSuites(page)
      const list = await readEnvironmentList(suites)
      expect(list.labels, 'Recent and Others are labeled').toEqual(['Recent', 'Others'])
      expect(list.top, 'nothing is chosen, so no row stands on top').toEqual([])
      expect(list.recent).toEqual([e1])
      await runFromDialog(request, suites, e2, seeded.suiteId)
      const regressions = await openRegressions(page)
      expect((await readEnvironmentList(regressions)).recent).toEqual([e2, e1])
      await runFromDialog(request, regressions, e3, seeded.regressionId)
    })

    await test.step('the Executions re-run dialog shows all three and records its own run', async () => {
      const rerun = await openExecutionRerunDialog(page, seeded.runId, seeded.testName)
      const list = await readEnvironmentList(rerun)
      expect(list.top, "the run's own Environment is chosen and stands on top").toEqual([LOCAL])
      expect(list.filled).toEqual([LOCAL])
      expect(list.recent).toEqual([e3, e2, e1])
      await runFromDialog(request, rerun, e4, seeded.testId)
    })

    await test.step('the sixth Environment used drops the oldest', async () => {
      await runFromDialog(request, await openSuites(page), e5, seeded.suiteId)
      await runFromDialog(request, await openSuites(page), e6, seeded.suiteId)
      const list = await readEnvironmentList(await openTests(page))
      expect(list.recent, 'Recent keeps the last 5').toEqual([e6, e5, e4, e3, e2])
      expect(list.others, 'the oldest is back under Others').toContain(e1)
    })
  })

  test('each Environment shows once, Others runs from A to Z, and a click moves only the fill', async ({ page, request }) => {
    const [e1, e2, e3] = seeded.envNames
    const first = await openSuites(page)
    await expect(first.getByText(OLD_LABEL), 'one list, with no All Environments label').toHaveCount(0)
    await runFromDialog(request, first, e2, seeded.suiteId)
    await runFromDialog(request, await openSuites(page), e1, seeded.suiteId)

    const dialog = await openSuites(page)
    const before = await readEnvironmentList(dialog)
    expect(before.recent).toEqual([e1, e2])
    const rows = allRows(before)
    expect(new Set(rows).size, 'no Environment shows twice').toBe(rows.length)
    expect(rows, 'every seeded Environment is listed').toEqual(expect.arrayContaining(seeded.envNames))
    expect(before.others, 'Others runs from A to Z').toEqual([...before.others].sort((a, b) => a.localeCompare(b)))

    for (const name of [e3, e2, LOCAL]) {
      await pickEnvironmentRow(dialog, name)
      const after = await readEnvironmentList(dialog)
      expect(allRows(after), `${name} picked: no row moved`).toEqual(rows)
      expect(after.filled, `${name} picked: the one filled row`).toEqual([name])
    }
  })
})
