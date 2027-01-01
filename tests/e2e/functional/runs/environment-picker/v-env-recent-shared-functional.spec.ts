/** V-ENV-RECENT-SHARED: one Recent list of the last 5 Environments a run started with in this browser, shared by every Environment window (REQ-5.2.1.28). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, E2E_ENV_NAME, ensureEnvironment } from '../../../helpers/config'
import { releaseWorkbenchOwnership } from '../../../helpers/fn-seed'
import { seedFinishedRun } from '../../../helpers/seed-execution'
import { hideRunInProgress } from '../../../helpers/run-windows'
import { openToasts } from '../../../helpers/toasts'
import {
  RUN_IN_PROGRESS,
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
} from '../../../helpers/tracked-run'
import { selectEnvironment } from '../../../helpers/workbench'
import {
  openExecutionRerunDialog,
  openListRunDialog,
  openWorkbenchOn,
  pickEnvironmentRow,
  readEnvironmentList,
  readWorkbenchList,
  runFromDialog,
  runInWorkbench,
  seedEnvironment,
} from './picker-helpers'

const PREFIX = 'zz-env-recent'
// The refused starts take well under a minute; the held run must outlast them.
const HOLD_MS = 90_000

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
  holdId: string
}

let seeded: Seeded

async function seed(request: APIRequestContext): Promise<Seeded> {
  await ensureEnvironment(request)
  const envNames = ['one', 'two', 'three', 'four', 'five', 'six', 'seven'].map((label) => uniqueName(`${PREFIX} ${label}`))
  const envIds: string[] = []
  for (const name of envNames) envIds.push(await seedEnvironment(request, name))
  const testName = uniqueName(`${PREFIX} test`)
  const testId = await seedQuickTest(request, testName)
  const suiteName = uniqueName(`${PREFIX} suite`)
  const suiteId = await seedSuite(request, suiteName, [testId])
  const regressionName = uniqueName(`${PREFIX} regression`)
  const regressionId = await seedRegression(request, regressionName, [suiteId])
  const run = await seedFinishedRun(request, { entityType: 'test', entityId: testId, name: testName, startedHoursAgo: 2, endedHoursAgo: 1 })
  const holdId = await seedHoldTest(request, uniqueName(`${PREFIX} hold`), HOLD_MS)
  return { envNames, envIds, testId, testName, suiteId, suiteName, regressionId, regressionName, runId: run.id, holdId }
}

test.beforeAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  seeded = await seed(request)
})

test.afterAll(async ({ request }) => {
  await stopRunsOf(request, [seeded.holdId, seeded.testId, seeded.suiteId, seeded.regressionId])
  for (const id of [seeded.holdId, seeded.testId, seeded.suiteId, seeded.regressionId]) {
    for (const run of await executionsOf(request, id).catch(() => [])) {
      if (run.id !== seeded.runId) await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
  }
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await request.delete(`${BACKEND_URL}/executions/${seeded.runId}`).catch(() => undefined)
  await deleteEntities(request, { regressions: [seeded.regressionId], suites: [seeded.suiteId], tests: [seeded.testId, seeded.holdId] })
  for (const id of seeded.envIds) await request.delete(`${BACKEND_URL}/environments/${id}`).catch(() => undefined)
})

/** The rows under Recent in a Run dialog of one list row. */
async function recentInListDialog(page: Page, list: 'tests' | 'suites' | 'regressions'): Promise<string[]> {
  const rows = {
    tests: { id: seeded.testId, name: seeded.testName },
    suites: { id: seeded.suiteId, name: seeded.suiteName },
    regressions: { id: seeded.regressionId, name: seeded.regressionName },
  }
  return (await readEnvironmentList(await openListRunDialog(page, list, rows[list].id, rows[list].name))).recent
}

/** Close a Run dialog with Cancel. */
async function cancelDialog(dialog: Locator): Promise<void> {
  await dialog.getByTestId('run-dialog-cancel').click()
  await expect(dialog).toBeHidden()
}

/** Press Run and expect the refusal in the dialog, still open, with no toast. */
async function expectRunRefused(page: Page, dialog: Locator, what: string): Promise<void> {
  await dialog.getByTestId('run-dialog-run').click()
  await expect(dialog.getByRole('alert'), `${what}: the dialog says why`).toHaveText(RUN_IN_PROGRESS)
  await expect(openToasts(page), `${what}: no toast`).toHaveCount(0)
  await expect(dialog, `${what}: the dialog stays open`).toBeVisible()
}

test.describe('V-ENV-RECENT-SHARED: one Recent list for every Environment window', () => {
  test('choosing an Environment in the Workbench, with nothing run, adds nothing to Recent in any window', async ({ page }) => {
    const [one, two] = seeded.envNames
    await openWorkbenchOn(page, seeded.testId)
    await selectEnvironment(page, one)
    await selectEnvironment(page, two)

    const list = await readWorkbenchList(page)
    expect(list.labels, 'no Environment was used, so the Workbench window shows no label').toEqual([])
    expect(list.filled, 'the last one chosen is the filled row').toEqual([two])

    expect(await recentInListDialog(page, 'tests'), 'the Tests Run dialog has no Recent').toEqual([])
    expect(await recentInListDialog(page, 'suites'), 'the Suites Run dialog has no Recent').toEqual([])
    expect(await recentInListDialog(page, 'regressions'), 'the Regressions Run dialog has no Recent').toEqual([])
  })

  test('a Workbench run, a debug run and a run from a Run dialog each put their Environment first under Recent in every window', async ({
    page,
    request,
  }) => {
    const [one, two, three, four] = seeded.envNames
    await releaseWorkbenchOwnership(request)
    await openWorkbenchOn(page, seeded.testId)

    await test.step('a Workbench run and a debug run', async () => {
      await selectEnvironment(page, one)
      await runInWorkbench(page, page.getByTestId('run-button'))
      await selectEnvironment(page, two)
      await runInWorkbench(page, page.getByTestId('debug-button'))
      await selectEnvironment(page, three)
      const list = await readWorkbenchList(page)
      expect(list.top, 'the chosen one stands on top').toEqual([three])
      expect(list.recent, 'the debug run is the newest, the choice with no run is not there').toEqual([two, one])
    })

    await test.step('every Run dialog shows the same Recent', async () => {
      expect(await recentInListDialog(page, 'tests'), 'the Tests Run dialog').toEqual([two, one])
      expect(await recentInListDialog(page, 'suites'), 'the Suites Run dialog').toEqual([two, one])
      expect(await recentInListDialog(page, 'regressions'), 'the Regressions Run dialog').toEqual([two, one])
      const rerun = await openExecutionRerunDialog(page, seeded.runId, seeded.testName)
      expect((await readEnvironmentList(rerun)).recent, 'the Executions re-run dialog').toEqual([two, one])
    })

    await test.step('a run from the Suites Run dialog', async () => {
      const suites = await openListRunDialog(page, 'suites', seeded.suiteId, seeded.suiteName)
      await runFromDialog(request, suites, four, seeded.suiteId)
      expect(await recentInListDialog(page, 'tests'), 'the Tests Run dialog lists its Environment first').toEqual([four, two, one])
      await releaseWorkbenchOwnership(request)
      await openWorkbenchOn(page, seeded.testId)
      expect((await readWorkbenchList(page)).recent, 'and so does the Workbench').toEqual([four, two, one])
    })
  })

  test('a pick in a Run dialog closed with Cancel, or followed by a refused start, adds nothing to Recent', async ({ page, request }) => {
    test.setTimeout(HOLD_MS + 60_000)
    const [one, two, three, four, five, six, seven] = seeded.envNames
    const dialogs = [
      { what: 'the Tests Run dialog', canceled: one, refused: five, open: () => openListRunDialog(page, 'tests', seeded.testId, seeded.testName) },
      { what: 'the Suites Run dialog', canceled: two, refused: six, open: () => openListRunDialog(page, 'suites', seeded.suiteId, seeded.suiteName) },
      { what: 'the Regressions Run dialog', canceled: three, refused: seven, open: () => openListRunDialog(page, 'regressions', seeded.regressionId, seeded.regressionName) },
      { what: 'the Executions re-run dialog', canceled: four, refused: E2E_ENV_NAME, open: () => openExecutionRerunDialog(page, seeded.runId, seeded.testName) },
    ]

    for (const entry of dialogs) {
      await test.step(`${entry.what}, closed with Cancel`, async () => {
        const dialog = await entry.open()
        await pickEnvironmentRow(dialog, entry.canceled)
        await cancelDialog(dialog)
        expect(await recentInListDialog(page, 'tests'), 'Recent stays empty').toEqual([])
      })
    }

    const suiteRunsBefore = (await executionsOf(request, seeded.suiteId)).length
    const regressionRunsBefore = (await executionsOf(request, seeded.regressionId)).length
    const heldRun = await startTrackedRun(request, 'test', seeded.holdId, await e2eEnvironmentId(request))
    expect(await executionStatus(request, heldRun), 'a run is in progress').toBe('running')
    // The windows have not heard of the run yet, so Run can be pressed and the start is refused.
    await hideRunInProgress(page, () => true)

    for (const entry of dialogs) {
      await test.step(`${entry.what}, its start refused`, async () => {
        const dialog = await entry.open()
        await pickEnvironmentRow(dialog, entry.refused)
        await expectRunRefused(page, dialog, entry.what)
        expect(await recentInListDialog(page, 'tests'), 'Recent stays empty').toEqual([])
      })
    }

    expect(await executionStatus(request, heldRun), 'the held run was in progress for every refusal').toBe('running')
    await stopRunsOf(request, [seeded.holdId])
    expect(await executionsOf(request, seeded.suiteId), 'no Suite run started').toHaveLength(suiteRunsBefore)
    expect(await executionsOf(request, seeded.regressionId), 'no Regression run started').toHaveLength(regressionRunsBefore)
  })
})
