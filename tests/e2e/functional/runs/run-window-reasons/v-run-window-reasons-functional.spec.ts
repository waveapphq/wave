/** V-RUN-WINDOW-REASONS-FUNCTIONAL: every Run window says at once why Run is off, and the reason goes by itself when it no longer holds (REQ-5.2.1.28, LISTRUN-11). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, E2E_ENV_NAME } from '../../../helpers/config'
import { freeWorkbench, openTab } from '../../../helpers/run-tabs'
import {
  NOTHING_PICKED,
  NO_ENVIRONMENT,
  NO_TEST,
  amberStrip,
  expectCanStart,
  expectMissingPick,
  redStrip,
  startButton,
} from '../../../helpers/run-windows'
import { setRuntimeOption } from '../../../helpers/runtime-options'
import { seedFinishedRun } from '../../../helpers/seed-execution'
import {
  RUN_IN_PROGRESS,
  deleteEntities,
  e2eEnvironmentId,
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
import { chooseEnvironmentForSetup, holdsFor } from '../../../helpers/workbench'
import { openExecutionRerunDialog, openListRunDialog, pickEnvironmentRow } from '../environment-picker/picker-helpers'

const PREFIX = 'zz-run-reasons'

interface Entity {
  id: string
  name: string
}

let testA: Entity
let testB: Entity
let suite: Entity
let regression: Entity
let hold: Entity
let suiteRun = ''
let environmentId = ''

const named = async (name: string, make: (name: string) => Promise<string>): Promise<Entity> => ({ id: await make(name), name })

test.beforeAll(async ({ request }) => {
  environmentId = await e2eEnvironmentId(request)
  testA = await named(uniqueName(`${PREFIX} test a`), (name) => seedQuickTest(request, name))
  testB = await named(uniqueName(`${PREFIX} test b`), (name) => seedQuickTest(request, name))
  suite = await named(uniqueName(`${PREFIX} suite`), (name) => seedSuite(request, name, [testA.id, testB.id]))
  regression = await named(uniqueName(`${PREFIX} regression`), (name) => seedRegression(request, name, [suite.id]))
  hold = await named(uniqueName(`${PREFIX} hold`), (name) => seedHoldTest(request, name, 90_000))
  suiteRun = (await seedFinishedRun(request, { entityType: 'suite', entityId: suite.id, name: suite.name, startedHoursAgo: 2, endedHoursAgo: 1 })).id
})

test.beforeEach(async ({ request }) => {
  await freeWorkbench(request)
})

test.afterEach(async ({ request }) => {
  await stopRunsOf(request, [hold.id, suite.id])
  await freeWorkbench(request)
})

test.afterAll(async ({ request }) => {
  for (const id of [hold.id, suite.id]) {
    for (const run of await executionsOf(request, id).catch(() => [])) {
      await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
  }
  await deleteEntities(request, { regressions: [regression.id], suites: [suite.id], tests: [testA.id, testB.id, hold.id] })
})

const selectAll = (dialog: Locator): Locator => dialog.getByTestId('run-dialog-select-all').getByRole('checkbox')

const WINDOWS: Record<string, { open: (page: Page) => Promise<Locator>; tests: boolean }> = {
  Test: { open: (page) => openListRunDialog(page, 'tests', testA.id, testA.name), tests: false },
  Suite: { open: (page) => openListRunDialog(page, 'suites', suite.id, suite.name), tests: true },
  Regression: { open: (page) => openListRunDialog(page, 'regressions', regression.id, regression.name), tests: true },
}

test('the Test window asks for an Environment until one is picked', async ({ page }) => {
  const dialog = await WINDOWS.Test.open(page)
  await expectMissingPick(dialog, NO_ENVIRONMENT, 'at opening')
  await pickEnvironmentRow(dialog, E2E_ENV_NAME)
  await expectCanStart(dialog, 'with an Environment')
})

for (const kind of ['Suite', 'Regression']) {
  test(`the ${kind} window names what is missing after each pick`, async ({ page }) => {
    const dialog = await WINDOWS[kind].open(page)
    await expect(selectAll(dialog)).toBeChecked()
    await expectMissingPick(dialog, NO_ENVIRONMENT, 'at opening, with every Test picked')
    await selectAll(dialog).click()
    await expect(selectAll(dialog)).not.toBeChecked()
    await expectMissingPick(dialog, NOTHING_PICKED, 'with neither')
    await pickEnvironmentRow(dialog, E2E_ENV_NAME)
    await expectMissingPick(dialog, NO_TEST, 'with an Environment and no Test')
    await dialog.getByRole('checkbox', { name: testB.name, exact: true }).click()
    await expectCanStart(dialog, 'with an Environment and one Test')
  })
}

test('the Re-run window has the Environment of the run picked and asks for a Test when none is', async ({ page }) => {
  const dialog = await openExecutionRerunDialog(page, suiteRun, suite.name)
  await expectCanStart(dialog, 'at opening')
  await selectAll(dialog).click()
  await expectMissingPick(dialog, NO_TEST, 'with no Test')
  await selectAll(dialog).click()
  await expectCanStart(dialog, 'with every Test')
})

test('Run and Debug in the Workbench with no Environment open the window with the reason; the window that only picks has none', async ({ page }) => {
  await page.goto(`/workbench?editTest=${testA.id}`)
  const dialog = page.getByTestId('run-dialog-content')
  for (const button of ['run-button', 'debug-button']) {
    await page.getByTestId(button).click()
    await expectMissingPick(dialog, NO_ENVIRONMENT, button)
    await dialog.getByTestId('run-dialog-cancel').click()
    await expect(dialog).toHaveCount(0)
  }
  await page.getByTestId('environment-selector').click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('status').filter({ hasText: NO_ENVIRONMENT })).toHaveCount(0)
})

/** The red strip alone, with Run off. */
async function expectRunInProgress(dialog: Locator, what: string): Promise<void> {
  await expect(redStrip(dialog), what).toHaveText(RUN_IN_PROGRESS, { timeout: 5_000 })
  await expect(amberStrip(dialog), `${what}: red goes before amber`).toHaveCount(0)
  await expect(startButton(dialog), `${what}: Run is off`).toBeDisabled()
}

async function startHold(request: APIRequestContext): Promise<string> {
  return startTrackedRun(request, 'test', hold.id, environmentId)
}

for (const kind of ['Test', 'Suite', 'Regression', 'Re-run']) {
  test(`in the ${kind} window the red reason comes when a run begins and goes when it ends`, async ({ page, request }) => {
    const dialog =
      kind === 'Re-run' ? await openExecutionRerunDialog(page, suiteRun, suite.name) : await WINDOWS[kind].open(page)
    // Re-run comes with an Environment; the others have none picked, so amber stands until red takes its place.
    const before = kind === 'Re-run' ? '' : NO_ENVIRONMENT
    await expect(amberStrip(dialog)).toHaveText(before === '' ? [] : [before])
    const run = await startHold(request)
    await expectRunInProgress(dialog, 'while the run goes')

    await pickEnvironmentRow(dialog, E2E_ENV_NAME)
    await expectRunInProgress(dialog, 'with everything picked')
    await request.put(`${BACKEND_URL}/executions/${run}/stop`)
    expect(await waitForRunEnd(request, run)).toBe('stopped')
    await expect(redStrip(dialog), 'it goes by itself').toHaveCount(0, { timeout: 5_000 })
    await expectCanStart(dialog, 'after the run')
  })
}

test('a window opened while a run goes shows the red reason at once, and amber again after it', async ({ page, request }) => {
  const run = await startHold(request)
  const dialog = await WINDOWS.Suite.open(page)
  await expectRunInProgress(dialog, 'at opening, with no Environment picked')
  await request.put(`${BACKEND_URL}/executions/${run}/stop`)
  expect(await waitForRunEnd(request, run)).toBe('stopped')
  await expectMissingPick(dialog, NO_ENVIRONMENT, 'after the run')
})

test('a debug run paused in another tab holds Run off', async ({ browser, page, request }) => {
  const contexts: Array<{ close: () => Promise<void> }> = []
  const other = await openTab(browser, (context) => contexts.push(context), `/workbench?editTest=${testA.id}`)
  await chooseEnvironmentForSetup(other)
  await setRuntimeOption(other, 'Pause on First Block', true)
  await other.getByTestId('debug-button').click()
  await expect(other.getByTestId('workflow-status')).toHaveAttribute('data-status', 'paused', { timeout: 15_000 })

  const dialog = await WINDOWS.Test.open(page)
  await expectRunInProgress(dialog, 'while the debug run is paused')
  await holdsFor(page, 2_000, () => expect(redStrip(dialog)).toHaveCount(1))
  await other.getByTestId('action-continue-button').click()
  await expect(other.getByTestId('workflow-status')).toHaveAttribute('data-status', 'passed', { timeout: 15_000 })
  await expectMissingPick(dialog, NO_ENVIRONMENT, 'after the debug run')
  for (const context of contexts) await context.close()
  await freeWorkbench(request)
})

test('the red reason stays between two Tests of a Suite run', async ({ page, request }) => {
  const first = await seedHoldTest(request, uniqueName(`${PREFIX} gap one`), 5_000)
  const second = await seedHoldTest(request, uniqueName(`${PREFIX} gap two`), 12_000)
  const pair = await seedSuite(request, uniqueName(`${PREFIX} gap suite`), [first, second])
  try {
    const dialog = await WINDOWS.Test.open(page)
    await expectMissingPick(dialog, NO_ENVIRONMENT, 'before the run')
    const run = await startTrackedRun(request, 'suite', pair, environmentId)
    await expectRunInProgress(dialog, 'during the first Test')
    await holdsFor(page, 8_000, async () => {
      expect(await redStrip(dialog).count(), 'the reason never goes while the Suite runs').toBe(1)
    })
    const session = (await (await request.get(`${BACKEND_URL}/workbench/session`)).json()).data
    expect(session.test_id, 'the Suite went on to its second Test meanwhile').toBe(second)
    expect(await waitForRunEnd(request, run)).toBe('passed')
    await expectMissingPick(dialog, NO_ENVIRONMENT, 'after the run')
  } finally {
    await stopRunsOf(request, [pair])
    await deleteEntities(request, { suites: [pair], tests: [first, second] })
  }
})
