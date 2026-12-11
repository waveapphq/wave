/** V-ENV-RECENT-SHARED: one Recent list of the last 5 Environments in this browser, shared by every picker (REQ-5.2.1.28). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { releaseWorkbenchOwnership } from '../../../helpers/fn-seed'
import { seedFinishedRun } from '../../../helpers/seed-execution'
import {
  RUN_IN_PROGRESS,
  RUN_NOT_STARTED,
  deleteEntities,
  e2eEnvironmentId,
  executionStatus,
  executionsOf,
  seedHoldTest,
  seedQuickTest,
  seedRegression,
  seedSuite,
  startTrackedRun,
  stopRunsOf,
  uniqueName,
  waitForRunEnd,
} from '../../../helpers/tracked-run'
import {
  dialogRecentIds,
  openExecutionRerunDialog,
  openListRunDialog,
  openWorkbenchOn,
  pickInWorkbench,
  workbenchRecentIds,
} from './picker-helpers'

const PREFIX = 'zz-env-recent'
const RECENT_LIMIT = 5
// The refused starts take well under a minute; the held run must outlast them.
const HOLD_MS = 90_000

interface Seeded {
  envIds: string[]
  testId: string
  testName: string
  suiteId: string
  suiteName: string
  regressionId: string
  regressionName: string
  runId: string
  holdId: string
}

let seeded: Seeded

async function seedEnvironment(request: APIRequestContext, label: string): Promise<string> {
  const resp = await request.post(`${BACKEND_URL}/environments/`, { data: { name: uniqueName(`${PREFIX} ${label}`), description: '' } })
  expect(resp.ok(), `POST /environments failed: ${resp.status()} ${await resp.text()}`).toBeTruthy()
  return String((await resp.json()).data.id)
}

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
  const envIds: string[] = []
  for (const label of ['one', 'two', 'three', 'four', 'five', 'six', 'seven']) envIds.push(await seedEnvironment(request, label))
  const testName = uniqueName(`${PREFIX} test`)
  const testId = await seedQuickTest(request, testName)
  const suiteName = uniqueName(`${PREFIX} suite`)
  const suiteId = await seedSuite(request, suiteName, [testId])
  const regressionName = uniqueName(`${PREFIX} regression`)
  const regressionId = await seedRegression(request, regressionName, [suiteId])
  const run = await seedFinishedRun(request, { entityType: 'test', entityId: testId, name: testName, startedHoursAgo: 2, endedHoursAgo: 1 })
  const holdId = await seedHoldTest(request, uniqueName(`${PREFIX} hold`), HOLD_MS)
  seeded = { envIds, testId, testName, suiteId, suiteName, regressionId, regressionName, runId: run.id, holdId }
})

test.afterAll(async ({ request }) => {
  await stopRunsOf(request, [seeded.holdId, seeded.testId, seeded.suiteId, seeded.regressionId])
  for (const id of [seeded.holdId, seeded.testId, seeded.suiteId, seeded.regressionId]) {
    for (const run of await executionsOf(request, id).catch(() => [])) {
      if (run.id !== seeded.runId) await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
  }
  await request.delete(`${BACKEND_URL}/executions/${seeded.runId}`).catch(() => undefined)
  await deleteEntities(request, { regressions: [seeded.regressionId], suites: [seeded.suiteId], tests: [seeded.testId, seeded.holdId] })
  for (const id of seeded.envIds) await request.delete(`${BACKEND_URL}/environments/${id}`).catch(() => undefined)
})

/** Pick an Environment under ALL ENVIRONMENTS of a Run dialog. */
async function pickInDialog(dialog: Locator, envId: string): Promise<void> {
  const row = dialog.locator(`[data-testid="all-environments"] [data-env-id="${envId}"]`)
  await row.click()
  await expect(row, 'the picked Environment is the selection').toHaveAttribute('aria-current', 'true')
}

/** Close a Run dialog with Cancel. */
async function cancelDialog(dialog: Locator): Promise<void> {
  await dialog.getByTestId('run-dialog-cancel').click()
  await expect(dialog).toBeHidden()
}

/** Press Run, expect the refusal toast with the dialog still open, then close the dialog with Cancel. */
async function runRefusedThenCancel(page: Page, dialog: Locator, what: string): Promise<void> {
  await dialog.getByTestId('run-dialog-run').click()
  const toast = page.locator('[data-toast]').filter({ hasText: RUN_NOT_STARTED })
  await expect(toast.first(), `${what}: the start is refused`).toBeVisible({ timeout: 10_000 })
  await expect(toast.first(), `${what}: the toast says why`).toContainText(RUN_IN_PROGRESS)
  await expect(dialog, `${what}: the dialog stays open`).toBeVisible()
  await page.locator('[data-toast]').getByLabel('Dismiss notification').first().click().catch(() => undefined)
  await cancelDialog(dialog)
}

test.describe('V-ENV-RECENT-SHARED: one Recent list for every picker', () => {
  test('Recent holds the last 5 Environments newest first, after a page change and a reload, in the Workbench and every Run dialog', async ({
    page,
  }) => {
    const [one, two, three, four, five, six] = seeded.envIds
    await releaseWorkbenchOwnership(page.request)
    await openWorkbenchOn(page, seeded.testId)

    for (const id of [one, two, three, four]) await pickInWorkbench(page, id)
    expect(await workbenchRecentIds(page), 'Recent holds four Environments, newest first').toEqual([four, three, two, one])

    await pickInWorkbench(page, five)
    await pickInWorkbench(page, six)
    const expected = [six, five, four, three, two]
    expect(await workbenchRecentIds(page), `Recent keeps the last ${RECENT_LIMIT}`).toEqual(expected)

    await page.goto('/tests')
    await expect(page.getByTestId('tests-page')).toBeVisible()
    await openWorkbenchOn(page, seeded.testId)
    expect(await workbenchRecentIds(page), 'Recent stays after a page change').toEqual(expected)

    await page.reload()
    await expect(page.getByTestId('environment-selector')).toBeVisible({ timeout: 15_000 })
    expect(await workbenchRecentIds(page), 'Recent stays after a reload').toEqual(expected)

    const tests = await openListRunDialog(page, 'tests', seeded.testId, seeded.testName)
    expect(await dialogRecentIds(tests), 'the Tests Run dialog shows the same Recent').toEqual(expected)
    const suites = await openListRunDialog(page, 'suites', seeded.suiteId, seeded.suiteName)
    expect(await dialogRecentIds(suites), 'the Suites Run dialog shows the same Recent').toEqual(expected)
    const regressions = await openListRunDialog(page, 'regressions', seeded.regressionId, seeded.regressionName)
    expect(await dialogRecentIds(regressions), 'the Regressions Run dialog shows the same Recent').toEqual(expected)
    const rerun = await openExecutionRerunDialog(page, seeded.runId)
    expect(await dialogRecentIds(rerun), 'the Executions re-run dialog shows the same Recent').toEqual(expected)
  })

  test('a run started from a Run dialog puts its Environment first in the Recent of every picker', async ({ page, request }) => {
    const seventh = seeded.envIds[6]
    const suites = await openListRunDialog(page, 'suites', seeded.suiteId, seeded.suiteName)
    await suites.locator(`[data-testid="all-environments"] [data-env-id="${seventh}"]`).click()
    await suites.getByTestId('run-dialog-run').click()
    await page.waitForURL(/\/executions\/[0-9a-f-]{36}/)
    const executionId = page.url().match(/\/executions\/([0-9a-f-]{36})/)![1]
    expect(await waitForRunEnd(request, executionId), 'the Suite run passes').toBe('passed')

    const regressions = await openListRunDialog(page, 'regressions', seeded.regressionId, seeded.regressionName)
    const regressionRecent = await dialogRecentIds(regressions)
    expect(regressionRecent[0], `the Regressions Run dialog lists the Suite run's Environment first: ${JSON.stringify(regressionRecent)}`).toBe(seventh)

    const tests = await openListRunDialog(page, 'tests', seeded.testId, seeded.testName)
    expect((await dialogRecentIds(tests))[0], 'the Tests Run dialog lists it first').toBe(seventh)

    await releaseWorkbenchOwnership(page.request)
    await openWorkbenchOn(page, seeded.testId)
    const workbenchRecent = await workbenchRecentIds(page)
    expect(workbenchRecent[0], `the Workbench picker lists it first: ${JSON.stringify(workbenchRecent)}`).toBe(seventh)
    expect(workbenchRecent.length, `Recent never passes ${RECENT_LIMIT}`).toBeLessThanOrEqual(RECENT_LIMIT)
  })

  test('a pick in a Run dialog closed with Cancel, or followed by a refused start, adds nothing to Recent', async ({ page, request }) => {
    test.setTimeout(HOLD_MS + 60_000)
    const [one, two, three, four, five, six, seven] = seeded.envIds

    const tests = await openListRunDialog(page, 'tests', seeded.testId, seeded.testName)
    expect(await dialogRecentIds(tests), 'this browser has no Recent yet').toEqual([])
    await pickInDialog(tests, one)
    await cancelDialog(tests)
    const testsAgain = await openListRunDialog(page, 'tests', seeded.testId, seeded.testName)
    expect(await dialogRecentIds(testsAgain), 'a pick in the Tests Run dialog closed with Cancel adds nothing to Recent').toEqual([])
    await cancelDialog(testsAgain)

    const suites = await openListRunDialog(page, 'suites', seeded.suiteId, seeded.suiteName)
    await pickInDialog(suites, two)
    await cancelDialog(suites)
    const regressions = await openListRunDialog(page, 'regressions', seeded.regressionId, seeded.regressionName)
    expect(await dialogRecentIds(regressions), 'a pick in the Suites Run dialog closed with Cancel adds nothing to Recent').toEqual([])
    await pickInDialog(regressions, three)
    await cancelDialog(regressions)
    const rerun = await openExecutionRerunDialog(page, seeded.runId)
    expect(await dialogRecentIds(rerun), 'a pick in the Regressions Run dialog closed with Cancel adds nothing to Recent').toEqual([])
    await pickInDialog(rerun, four)
    await cancelDialog(rerun)
    const testsAfterRerun = await openListRunDialog(page, 'tests', seeded.testId, seeded.testName)
    expect(await dialogRecentIds(testsAfterRerun), 'a pick in the Executions re-run dialog closed with Cancel adds nothing to Recent').toEqual([])
    await cancelDialog(testsAfterRerun)

    const suiteRunsBefore = (await executionsOf(request, seeded.suiteId)).length
    const regressionRunsBefore = (await executionsOf(request, seeded.regressionId)).length
    const environmentId = await e2eEnvironmentId(request)
    const heldRun = await startTrackedRun(request, 'test', seeded.holdId, environmentId)
    expect(await executionStatus(request, heldRun), 'a run is in progress').toBe('running')

    const refusedTests = await openListRunDialog(page, 'tests', seeded.testId, seeded.testName)
    await pickInDialog(refusedTests, five)
    await runRefusedThenCancel(page, refusedTests, 'the Tests Run dialog')
    const refusedSuites = await openListRunDialog(page, 'suites', seeded.suiteId, seeded.suiteName)
    expect(await dialogRecentIds(refusedSuites), 'a refused start from the Tests Run dialog adds nothing to Recent').toEqual([])
    await pickInDialog(refusedSuites, six)
    await runRefusedThenCancel(page, refusedSuites, 'the Suites Run dialog')
    const refusedRegressions = await openListRunDialog(page, 'regressions', seeded.regressionId, seeded.regressionName)
    expect(await dialogRecentIds(refusedRegressions), 'a refused start from the Suites Run dialog adds nothing to Recent').toEqual([])
    await pickInDialog(refusedRegressions, seven)
    await runRefusedThenCancel(page, refusedRegressions, 'the Regressions Run dialog')
    const last = await openListRunDialog(page, 'tests', seeded.testId, seeded.testName)
    expect(await dialogRecentIds(last), 'a refused start from the Regressions Run dialog adds nothing to Recent').toEqual([])
    await cancelDialog(last)

    expect(await executionStatus(request, heldRun), 'the held run was in progress for every refusal').toBe('running')
    await stopRunsOf(request, [seeded.holdId])
    expect(await executionsOf(request, seeded.suiteId), 'no Suite run started').toHaveLength(suiteRunsBefore)
    expect(await executionsOf(request, seeded.regressionId), 'no Regression run started').toHaveLength(regressionRunsBefore)
  })
})
