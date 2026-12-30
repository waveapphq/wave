/** V-EXEC-HISTORY-OPEN-WORKBENCH: Open in Workbench in a past run opens its Test, after the questions the Tests list asks, or says that the Test was deleted (REQ-5.2.1.40, RVIEW-13). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher, failApiRoute } from '../../../helpers/api-route'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { holdBlock, logLine, openReady, runEnds, seedChain } from '../../../helpers/console-seed'
import { cleanUp, storedTest } from '../../../helpers/fn-block'
import { openRunHistory } from '../../../helpers/k8s-run'
import { freeWorkbench } from '../../../helpers/run-tabs'
import { expectGone, goneWindow } from '../../../helpers/run-windows'
import { toastWith } from '../../../helpers/toasts'
import {
  deleteEntities,
  e2eEnvironmentId,
  executionsOf,
  seedSuite,
  startTrackedRun,
  stopRunsOf,
  uniqueName,
  waitForRunEnd,
} from '../../../helpers/tracked-run'
import { createSimpleVariable } from '../../../helpers/variable-create'

const PREFIX = 'zz-history-open'

interface Entity {
  id: string
  name: string
}

const testIds: string[] = []
const suiteIds: string[] = []

async function seed(request: APIRequestContext, what: string, blockId: string, holdMs?: number): Promise<Entity> {
  const name = uniqueName(`${PREFIX} ${what}`)
  const blocks = [logLine(blockId, blockId), ...(holdMs ? [holdBlock(`${blockId}-hold`, holdMs)] : [])]
  const id = await seedChain(request, name, blocks)
  testIds.push(id)
  return { id, name }
}

/** Run a Test, Suite or Regression to its end as a tracked run; returns its id. */
async function finishedRun(request: APIRequestContext, type: 'test' | 'suite', id: string): Promise<string> {
  const run = await startTrackedRun(request, type, id, await e2eEnvironmentId(request))
  expect(await waitForRunEnd(request, run)).toBe('passed')
  await request.delete(`${BACKEND_URL}/workbench/session`)
  return run
}

test.beforeEach(async ({ request }) => {
  await freeWorkbench(request)
})

test.afterEach(async ({ request }) => {
  await stopRunsOf(request, [...testIds, ...suiteIds])
  await freeWorkbench(request)
  for (const id of [...testIds, ...suiteIds]) {
    for (const run of await executionsOf(request, id).catch(() => [])) {
      await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
  }
  await deleteEntities(request, { suites: suiteIds.splice(0) })
  await cleanUp(request, testIds)
})

const openButton = (page: Page): Locator => page.getByRole('button', { name: 'Open in Workbench', exact: true })
const question = (page: Page): Locator => page.getByTestId('switch-test-dialog')
const historyUrl = (run: string): RegExp => new RegExp(`/executions/history/${run}$`)

/** Go from the open Workbench to the run's history by the menu and the row, so the canvas in memory stays. */
async function toHistory(page: Page, run: string): Promise<void> {
  await page.getByTestId('sidebar').getByRole('link', { name: 'Executions', exact: true }).click()
  await page.locator(`[data-testid="execution-row"][data-row-id="${run}"]`).getByTestId('row-action-view').click()
  await expect(page).toHaveURL(historyUrl(run))
  await expect(page.getByTestId('workbench-page')).toHaveAttribute('data-mode', 'history')
  await expect(openButton(page)).toBeEnabled()
}

async function expectOpened(page: Page, test: Entity, blockId: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`/workbench\\?.*editTest=${test.id}`), { timeout: 15_000 })
  await waitForCanvasLoad(page)
  await expect(page.getByTestId('breadcrumb-path')).toContainText(test.name)
  await expect(page.getByTestId(`workflow-node-${blockId}`)).toBeVisible()
  await expect(page.getByTestId('toolbar-edit-button'), 'the live Test, open for editing').toBeEnabled()
}

test('it opens the Test of the run in the same tab', async ({ page, request }) => {
  const past = await seed(request, 'past', 'past-log')
  const run = await finishedRun(request, 'test', past.id)
  await openRunHistory(page, run)
  await openButton(page).click()
  await expectOpened(page, past, 'past-log')
  expect(page.context().pages()).toHaveLength(1)
})

test('with unsaved work it asks first: the work can be looked at again, or saved on the way', async ({ page, request }) => {
  const past = await seed(request, 'past', 'past-log')
  const edited = await seed(request, 'edited', 'edited-log')
  const run = await finishedRun(request, 'test', past.id)
  await openReady(page, edited.id)
  await createSimpleVariable(page, 'added_here', { value: 'unsaved' })
  await expect(page.getByTestId('toolbar-save-button')).toBeEnabled()

  await toHistory(page, run)
  await openButton(page).click()
  await expect(question(page).getByRole('heading', { name: 'Unsaved Changes in Workbench', exact: true })).toBeVisible()
  await expect(question(page)).toContainText(edited.name)
  await expect(page, 'nothing opened before the answer').toHaveURL(historyUrl(run))
  await question(page).getByRole('button', { name: 'View Pending Workflow', exact: true }).click()
  await expect(page).toHaveURL(/\/workbench(\?|$)/)
  await expect(page.getByTestId('workflow-node-edited-log'), 'the unsaved work is still open').toBeVisible()
  await expect(page.getByTestId('toolbar-save-button')).toBeEnabled()

  await toHistory(page, run)
  await openButton(page).click()
  await question(page).getByRole('button', { name: 'Save & Open New', exact: true }).click()
  await expectOpened(page, past, 'past-log')
  const stored = (await storedTest(request, edited.id)) as { variables: Record<string, unknown> }
  expect(Object.keys(stored.variables), 'the added variable was saved').toContain('added_here')
})

test('with a finished run in the Workbench it asks before that result goes', async ({ page, request }) => {
  const past = await seed(request, 'past', 'past-log')
  const other = await seed(request, 'other', 'other-log')
  const run = await finishedRun(request, 'test', past.id)
  await openReady(page, other.id)
  await runEnds(page, () => page.getByTestId('run-button').click())

  await toHistory(page, run)
  await openButton(page).click()
  await expect(question(page).getByRole('heading', { name: 'Active Execution State', exact: true })).toBeVisible()
  await question(page).getByRole('button', { name: 'Reset & Open New', exact: true }).click()
  await expectOpened(page, past, 'past-log')
  await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'idle')
})

test('with a run going it says so and opens nothing', async ({ page, request }) => {
  const past = await seed(request, 'past', 'past-log')
  const going = await seed(request, 'going', 'going-log', 60_000)
  const run = await finishedRun(request, 'test', past.id)
  await openReady(page, going.id)
  await page.getByTestId('run-button').click()
  await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'running')

  await toHistory(page, run)
  await openButton(page).click()
  await expect(question(page).getByRole('heading', { name: 'Test is Running', exact: true })).toBeVisible()
  await expect(question(page)).toContainText(going.name)
  await question(page).getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(question(page)).toHaveCount(0)
  await expect(page).toHaveURL(historyUrl(run))
  const session = (await (await request.get(`${BACKEND_URL}/workbench/session`)).json()).data
  expect(session.status, 'the run goes on').toBe('running')
})

/** The run id of the Suite run's one Test, which its history address holds. */
async function childRun(request: APIRequestContext, run: string): Promise<string> {
  const detail = (await (await request.get(`${BACKEND_URL}/executions/${run}`)).json()).data as { tests: Array<{ run_id: string }> }
  expect(detail.tests).toHaveLength(1)
  return detail.tests[0].run_id
}

for (const from of ['test', 'suite'] as const) {
  test(`a Test deleted since, in the run of a ${from === 'test' ? 'Test' : 'Suite'}: the window says so and OK stays on the past run`, async ({
    page,
    request,
  }) => {
    const past = await seed(request, 'deleted', 'past-log')
    let run = ''
    if (from === 'suite') {
      const suite = await seedSuite(request, uniqueName(`${PREFIX} suite`), [past.id])
      suiteIds.push(suite)
      run = await childRun(request, await finishedRun(request, 'suite', suite))
    } else run = await finishedRun(request, 'test', past.id)
    await deleteEntities(request, { tests: [past.id] })

    await openRunHistory(page, run)
    await expect(openButton(page), 'the button is on for a deleted Test too').toBeEnabled()
    await openButton(page).click()
    await expectGone(page, `Test "${past.name}" was deleted.`, ['OK'])
    await goneWindow(page).getByRole('button', { name: 'OK', exact: true }).click()
    await expect(goneWindow(page)).toHaveCount(0)
    await expect(page).toHaveURL(historyUrl(run))
    await expect(page.getByTestId('workflow-node-past-log'), 'the past run is still shown').toBeVisible()
    await expect(page.locator('[data-toast]')).toHaveCount(0)
  })
}

test("any other failure is a toast with the server's text", async ({ page, request }) => {
  const past = await seed(request, 'unreadable', 'past-log')
  const run = await finishedRun(request, 'test', past.id)
  await openRunHistory(page, run)
  await failApiRoute(page, apiPathMatcher(`/tests/${past.id}`), { status: 500, detail: 'The Test cannot be read' })
  await openButton(page).click()
  const toast = toastWith(page, 'The Test cannot be read')
  await expect(toast).toHaveCount(1, { timeout: 10_000 })
  await expect(toast.getByText('Test Not Opened', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(historyUrl(run))
  await expect(goneWindow(page)).toHaveCount(0)
})
