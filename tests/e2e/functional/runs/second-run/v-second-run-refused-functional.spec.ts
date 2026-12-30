/** V-SECOND-RUN-REFUSED: while a run goes the Run dialogs say so and Run is off, and a start refused all the same says so beside the buttons (REQ-5.2.7.10, REQ-5.2.1.28, LISTRUN-15). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher, failApiRoute, type ApiFailure } from '../../../helpers/api-route'
import { BACKEND_URL } from '../../../helpers/config'
import { amberStrip, hideRunInProgress, startButton } from '../../../helpers/run-windows'
import { seedFinishedRun } from '../../../helpers/seed-execution'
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
  waitForRunEnd,
} from '../../../helpers/tracked-run'
import { openToasts } from '../../../helpers/toasts'
import { openExecutionRerunDialog, openListRunDialog } from '../environment-picker/picker-helpers'

const PREFIX = 'zz-second-run'
// The four refusal steps take about a minute; the first run must outlast them.
const HOLD_MS = 90_000

interface Seeded {
  holdId: string
  testId: string
  testName: string
  suiteId: string
  suiteName: string
  regressionId: string
  regressionName: string
  seededRunId: string
}

let seeded: Seeded

async function seed(request: APIRequestContext): Promise<Seeded> {
  const holdId = await seedHoldTest(request, uniqueName(`${PREFIX} hold`), HOLD_MS)
  const testName = uniqueName(`${PREFIX} test`)
  const testId = await seedQuickTest(request, testName)
  const suiteName = uniqueName(`${PREFIX} suite`)
  const suiteId = await seedSuite(request, suiteName, [testId])
  const regressionName = uniqueName(`${PREFIX} regression`)
  const regressionId = await seedRegression(request, regressionName, [suiteId])
  const run = await seedFinishedRun(request, { entityType: 'test', entityId: testId, name: testName, startedHoursAgo: 2, endedHoursAgo: 1 })
  return { holdId, testId, testName, suiteId, suiteName, regressionId, regressionName, seededRunId: run.id }
}

test.afterEach(async ({ request }) => {
  if (!seeded) return
  await stopRunsOf(request, [seeded.holdId, seeded.testId, seeded.suiteId, seeded.regressionId])
  for (const id of [seeded.holdId, seeded.testId, seeded.suiteId, seeded.regressionId]) {
    for (const run of await executionsOf(request, id).catch(() => [])) {
      await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
  }
  await deleteEntities(request, {
    regressions: [seeded.regressionId],
    suites: [seeded.suiteId],
    tests: [seeded.testId, seeded.holdId],
  })
})

const refusal = (dialog: Locator): Locator => dialog.getByRole('alert')
const environmentRow = (dialog: Locator, environmentId: string): Locator =>
  dialog.locator(`[data-testid="all-environments"] [data-env-id="${environmentId}"]`)

/** Pick the shared E2E Environment and press Run. */
async function pressRun(dialog: Locator, environmentId: string): Promise<void> {
  await environmentRow(dialog, environmentId).click()
  await dialog.getByTestId('run-dialog-run').click()
}

/** The reason stands on the row of the buttons, left of Cancel. */
async function expectBesideButtons(dialog: Locator, what: string): Promise<void> {
  const [line, cancel] = [await refusal(dialog).boundingBox(), await dialog.getByTestId('run-dialog-cancel').boundingBox()]
  expect(line && cancel, `${what}: the reason and Cancel have boxes`).toBeTruthy()
  expect(line!.x + line!.width, `${what}: the reason stands left of Cancel`).toBeLessThanOrEqual(cancel!.x)
  expect(Math.abs(line!.y + line!.height / 2 - (cancel!.y + cancel!.height / 2)), `${what}: on the same row`).toBeLessThanOrEqual(4)
}

/** With a run in progress the dialog says so by itself, and Run is off whatever is picked. */
async function expectHeldOff(page: Page, dialog: Locator, environmentId: string, what: string): Promise<void> {
  await expect(refusal(dialog), `${what}: the reason shows at once`).toHaveText(RUN_IN_PROGRESS, { timeout: 5_000 })
  await expect(amberStrip(dialog), `${what}: one reason at a time`).toHaveCount(0)
  await environmentRow(dialog, environmentId).click()
  await expect(startButton(dialog), `${what}: Run is off`).toBeDisabled()
  await expect(refusal(dialog)).toHaveText(RUN_IN_PROGRESS)
  await expectBesideButtons(dialog, what)
  await expect(openToasts(page), `${what}: no toast beside it`).toHaveCount(0)
}

/** Press Run and expect the refusal in the dialog, with no toast and the dialog still open. */
async function runAndExpectRefused(page: Page, dialog: Locator, environmentId: string, what: string): Promise<void> {
  await pressRun(dialog, environmentId)
  await expect(refusal(dialog), `${what}: the dialog says why`).toHaveText(RUN_IN_PROGRESS)
  await expect(refusal(dialog)).toBeVisible()
  await expectBesideButtons(dialog, what)
  await expect(dialog, `${what}: the dialog stays open`).toBeVisible()
  await expect(dialog.getByTestId('run-dialog-run'), `${what}: Run can be pressed again`).toBeEnabled()
  await expect(openToasts(page), `${what}: no toast beside it`).toHaveCount(0)
}

test.describe('V-SECOND-RUN-REFUSED: one run at a time', () => {
  test('during a run the Tests, Suites, Regressions and re-run dialogs hold Run off, and a press before they heard of it is refused; the first run passes', async ({
    page,
    request,
  }) => {
    test.setTimeout(HOLD_MS + 60_000)
    seeded = await seed(request)
    const environmentId = await e2eEnvironmentId(request)
    const firstRun = await startTrackedRun(request, 'test', seeded.holdId, environmentId)
    expect(await executionStatus(request, firstRun), 'the first run is in progress').toBe('running')
    let unheard = false
    await hideRunInProgress(page, () => unheard)
    const refusedBothWays = async (open: () => Promise<Locator>, what: string): Promise<void> => {
      unheard = false
      await expectHeldOff(page, await open(), environmentId, what)
      unheard = true
      await runAndExpectRefused(page, await open(), environmentId, what)
    }

    await test.step('Tests Run dialog', async () => {
      await refusedBothWays(() => openListRunDialog(page, 'tests', seeded.testId, seeded.testName), 'the Tests Run dialog')
      expect((await executionsOf(request, seeded.testId)).map((run) => run.id), 'no run of the Test started').toEqual([seeded.seededRunId])
    })

    await test.step('Suites Run dialog', async () => {
      await refusedBothWays(() => openListRunDialog(page, 'suites', seeded.suiteId, seeded.suiteName), 'the Suites Run dialog')
      expect(await executionsOf(request, seeded.suiteId), 'no run of the Suite started').toEqual([])
    })

    await test.step('Regressions Run dialog', async () => {
      await refusedBothWays(() => openListRunDialog(page, 'regressions', seeded.regressionId, seeded.regressionName), 'the Regressions Run dialog')
      expect(await executionsOf(request, seeded.regressionId), 'no run of the Regression started').toEqual([])
    })

    await test.step('Executions re-run dialog', async () => {
      await refusedBothWays(() => openExecutionRerunDialog(page, seeded.seededRunId, seeded.testName), 'the Executions re-run dialog')
      expect((await executionsOf(request, seeded.testId)).map((run) => run.id), 'the re-run started nothing').toEqual([seeded.seededRunId])
    })

    await test.step('the first run goes on and passes', async () => {
      expect(await executionStatus(request, firstRun), 'the first run was still in progress for every refusal').toBe('running')
      expect(await waitForRunEnd(request, firstRun, HOLD_MS + 30_000)).toBe('passed')
    })
  })

  const LONG_REASON =
    'The Test cannot start: the Block "Read the orders of the last day" needs a value in Query, the Block "Send the report" needs a value in Recipients, and the variable report_folder has no value'

  /** Answer every start with one failure, for what the dialog does with it. */
  async function answerStarts(page: Page, source: () => ApiFailure | null): Promise<() => void> {
    return failApiRoute(page, apiPathMatcher('/executions'), source, 'POST')
  }

  test('a start that fails for another reason shows it in the same line, cut when it does not fit and whole on hover', async ({ page, request }) => {
    seeded = await seed(request)
    const environmentId = await e2eEnvironmentId(request)
    await answerStarts(page, () => ({ status: 422, detail: LONG_REASON }))
    for (const [list, id, name] of [
      ['tests', seeded.testId, seeded.testName],
      ['suites', seeded.suiteId, seeded.suiteName],
      ['regressions', seeded.regressionId, seeded.regressionName],
    ] as const) {
      await test.step(list, async () => {
        const dialog = await openListRunDialog(page, list, id, name)
        const height = (await dialog.getByTestId('run-dialog-footer').boundingBox())!.height
        await pressRun(dialog, environmentId)
        await expect(refusal(dialog), 'the whole reason is in the line, cut or not').toHaveText(LONG_REASON)
        await expectBesideButtons(dialog, list)
        expect((await dialog.getByTestId('run-dialog-footer').boundingBox())!.height, 'the row does not grow').toBeCloseTo(height, 0)
        const cut = await refusal(dialog).evaluate((el) => [el, ...el.querySelectorAll('*')].some((part) => part.scrollWidth > part.clientWidth + 1))
        expect(cut, 'the reason does not fit and is cut').toBe(true)
        await expect(openToasts(page)).toHaveCount(0)

        await refusal(dialog).hover()
        await expect(page.getByRole('tooltip').first(), 'the pointer shows the whole reason').toContainText(LONG_REASON)
      })
    }
  })

  const OTHER_REASON = 'The storage folder cannot be written'

  test('the line of a refusal for another run goes by itself once no run is going', async ({ page, request }) => {
    seeded = await seed(request)
    const environmentId = await e2eEnvironmentId(request)
    await answerStarts(page, () => ({ status: 409, detail: RUN_IN_PROGRESS }))
    const dialog = await openListRunDialog(page, 'tests', seeded.testId, seeded.testName)
    const answered = page.waitForResponse((response) => apiPathMatcher('/executions')(new URL(response.url())) && response.status() === 409)
    await pressRun(dialog, environmentId)
    await answered
    await expect(refusal(dialog), 'the next answer about a run in progress takes it away').toHaveCount(0, { timeout: 5_000 })
    await expect(startButton(dialog)).toBeEnabled()
  })

  test('the line goes at the next press of Run, at any change of the choices and when the window closes', async ({ page, request }) => {
    seeded = await seed(request)
    const environmentId = await e2eEnvironmentId(request)
    let held = false
    const release = await answerStarts(page, () => ({ status: 500, detail: OTHER_REASON, held }))
    const dialog = await openListRunDialog(page, 'suites', seeded.suiteId, seeded.suiteName)
    const pressAndExpectLine = async (): Promise<void> => {
      await dialog.getByTestId('run-dialog-run').click()
      await expect(refusal(dialog), 'the refusal shows').toHaveText(OTHER_REASON)
    }

    await environmentRow(dialog, environmentId).click()
    await pressAndExpectLine()
    const other = dialog.locator(`[data-testid="all-environments"] [data-env-id]:not([data-env-id="${environmentId}"])`).first()
    await other.click()
    await expect(refusal(dialog), 'another Environment takes the line away').toHaveCount(0)

    await pressAndExpectLine()
    const testBox = dialog.getByRole('checkbox', { name: seeded.testName, exact: true })
    await testBox.click()
    await expect(refusal(dialog), 'another choice of Tests takes the line away').toHaveCount(0)
    await testBox.click()

    await pressAndExpectLine()
    held = true
    await dialog.getByTestId('run-dialog-run').click()
    await expect(refusal(dialog), 'the next press takes the line away').toHaveCount(0)
    held = false
    release()
    await expect(refusal(dialog), 'and the new answer brings it back').toHaveText(OTHER_REASON)

    await dialog.getByTestId('run-dialog-cancel').click()
    await expect(dialog).toHaveCount(0)
    const again = await openListRunDialog(page, 'suites', seeded.suiteId, seeded.suiteName)
    await expect(refusal(again), 'a new window starts without it').toHaveCount(0)
  })

  test('below 640 pixels the buttons stack as before and the line stands under them', async ({ page, request }) => {
    seeded = await seed(request)
    const environmentId = await e2eEnvironmentId(request)
    await answerStarts(page, () => ({ status: 500, detail: OTHER_REASON }))
    const dialog = await openListRunDialog(page, 'tests', seeded.testId, seeded.testName)
    await page.setViewportSize({ width: 600, height: 800 })
    await pressRun(dialog, environmentId)
    await expect(refusal(dialog), 'the dialog says why').toHaveText(OTHER_REASON)
    const line = (await refusal(dialog).boundingBox())!
    for (const button of ['run-dialog-run', 'run-dialog-cancel']) {
      const box = (await dialog.getByTestId(button).boundingBox())!
      expect(line.y, `the line stands under ${button}`).toBeGreaterThanOrEqual(box.y + box.height)
    }
  })
})
