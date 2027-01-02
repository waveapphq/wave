/** V-RUNM-LATE-TAB-FUNCTIONAL: what a tab opened during a run or after it shows, and which tab goes to the results page (REQ-5.2.7.15, REQ-3.2.1.1). */

import type { Browser, BrowserContext } from '@playwright/test'
import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher, holdApiRoute } from '../../../helpers/api-route'
import { BACKEND_URL, E2E_ENV_NAME, FRONTEND_URL } from '../../../helpers/config'
import { seedName } from '../../../helpers/console-seed'
import { cleanUp } from '../../../helpers/fn-block'
import { resetMcpSettings } from '../../../helpers/mcp'
import { SEL, resetOwnership, waitUntilHeld } from '../../../helpers/ownership'
import {
  block,
  expectBlock,
  expectHolderOfRun,
  expectNoRunShown,
  expectStatus,
  expectWatcherOfRun,
  expectWholeResult,
  freeWorkbench,
  openTab,
  pressRun,
  seedFollowed,
  startAssistantRun,
  stopRun,
  takeOverByApproval,
  takeOverFromAssistant,
  testNameOnCanvas,
} from '../../../helpers/run-tabs'
import { setRuntimeOption } from '../../../helpers/runtime-options'
import { e2eEnvironmentId, executionsOf, startTrackedRun, stopRunsOf, waitForRunEnd } from '../../../helpers/tracked-run'
import { chooseEnvironmentForSetup } from '../../../helpers/workbench'
import { openListRunDialog, pickEnvironmentRow } from '../environment-picker/picker-helpers'

const TAG = 'latetab'
/** The live Workbench, never the results page, once its run passed and the last Block is painted. */
const ENDED_IN_WORKBENCH = `[data-testid="workbench-page"][data-mode="live"]:has([data-testid="workflow-status"][data-status="passed"]):has([data-testid="workflow-node-${TAG}-log-1"][data-execution-status="success"])`

const open: BrowserContext[] = []
const track = (context: BrowserContext) => open.push(context)
const testIds: string[] = []

async function seed(request: APIRequestContext, what: string, holds: number[]) {
  const seeded = await seedFollowed(request, seedName(what), TAG, holds)
  testIds.push(seeded.id)
  return seeded
}

const sessionRun = async (request: APIRequestContext): Promise<string | null> =>
  (await (await request.get(`${BACKEND_URL}/workbench/session`)).json()).data?.execution_id ?? null

/** Close every tab and free the session they held, which is otherwise kept for them for a few seconds. */
async function closeTabs(request: APIRequestContext): Promise<void> {
  for (const context of open.splice(0)) await context.close().catch(() => {})
  await resetOwnership(request)
}

test.beforeEach(async ({ request }) => {
  await freeWorkbench(request)
})

test.afterEach(async ({ page, request }) => {
  await closeTabs(request)
  await stopRunsOf(request, testIds)
  await freeWorkbench(request)
  await resetMcpSettings(page)
  await cleanUp(request, testIds.splice(0))
})

for (const takenOver of [false, true]) {
  const when = takenOver ? 'after a take-over' : 'with no take-over'
  test(`an assistant's run ${when}: a tab opened during it stays with the result, one opened after it opens the plain Workbench`, async ({
    browser,
    page,
    request,
  }) => {
    const run = await seed(request, 'late tab', [20_000, 500])
    const other = await seed(request, 'late tab other', [500])
    const holder = await openTab(browser, track, `/workbench?editTest=${run.id}`)
    await waitUntilHeld(request)
    const { executionId, mirrored } = await startAssistantRun(page, run.id)
    expect(mirrored).toBe(true)
    await expect(holder.locator(SEL.bannerMcp)).toBeVisible({ timeout: 15_000 })
    if (takenOver) {
      await takeOverFromAssistant(holder)
      await expectHolderOfRun(holder, 'the taker')
    }

    const during = await openTab(browser, track)
    await test.step('the tab opened during the run shows it live, with what it already made', async () => {
      await expectWatcherOfRun(during, 'the late tab')
      await expect(testNameOnCanvas(during)).toContainText(run.name)
      await expectBlock(during, `${TAG}-log-0`, 'success', 'the late tab')
      await expectBlock(during, `${TAG}-hold-1`, 'running', 'the late tab')
    })
    expect(await waitForRunEnd(request, executionId)).toBe('passed')
    await test.step('it stays in the Workbench with the whole result', async () => {
      await expectWholeResult(during, run, 'the late tab')
      await expect(during).toHaveURL(/\/workbench(\?|$)/)
    })

    await closeTabs(request)
    await test.step('a tab opened after the end opens the Workbench as if there were no run', async () => {
      const after = await openTab(browser, track)
      await expectNoRunShown(after, 'the tab opened after the run')
      await expect(after).toHaveURL(/\/workbench(\?|$)/)
      expect(await sessionRun(request), 'it leaves the finished session alone').toBe(executionId)
    })
    await test.step('the finished run shows again on its own Test', async () => {
      await closeTabs(request)
      const again = await openTab(browser, track, `/workbench?editTest=${run.id}`)
      await expect(testNameOnCanvas(again)).toContainText(run.name)
      await expectStatus(again, 'passed', 'its own Test')
      await expectBlock(again, `${TAG}-log-0`, 'success', 'its own Test')
      await expect(again).toHaveURL(/\/workbench(\?|$)/)
    })
    await test.step('another Test shows nothing of it', async () => {
      await closeTabs(request)
      const next = await openTab(browser, track, `/workbench?editTest=${other.id}`)
      await expect(testNameOnCanvas(next)).toContainText(other.name)
      await expectNoRunShown(next, 'another Test')
    })
  })
}

test('a Test opened by link after a stopped debug run of another Test is Idle, also once its tab holds the session', async ({ browser, request }) => {
  const debugged = await seed(request, 'late debugged', [500])
  const next = await seed(request, 'late next', [500])
  const first = await openTab(browser, track, `/workbench?editTest=${debugged.id}`)
  await chooseEnvironmentForSetup(first)
  await setRuntimeOption(first, 'Pause on First Block', true)
  await first.locator(SEL.debugButton).click()
  await expect(block(first, `${TAG}-log-0`)).toHaveAttribute('data-paused', 'true', { timeout: 15_000 })
  await stopRun(first)
  await expectStatus(first, 'stopped', 'the debugged Test')
  await expectBlock(first, `${TAG}-log-0`, 'stopped', 'the debugged Test')

  const second = await openTab(browser, track, `/workbench?editTest=${next.id}`)
  await expect(testNameOnCanvas(second)).toContainText(next.name)
  await expectNoRunShown(second, 'the new Test')
  await takeOverByApproval(second, first)
  await expect(testNameOnCanvas(second)).toContainText(next.name)
  await expectNoRunShown(second, 'the new Test, held')
})

test('a tab that started the run in a Run window goes to its results at the end, also when another tab took over in between', async ({
  browser,
  page,
  request,
}) => {
  const run = await seed(request, 'late run window', [20_000])
  await e2eEnvironmentId(request)
  const dialog = await openListRunDialog(page, 'tests', run.id, run.name)
  await pickEnvironmentRow(dialog, E2E_ENV_NAME)
  await dialog.getByTestId('run-dialog-run').click()
  await expect(page).toHaveURL(/\/workbench(\?|$)/)
  await expectHolderOfRun(page, 'the tab that started the run')
  const executionId = String((await executionsOf(request, run.id))[0].id)

  const taker = await openTab(browser, track)
  await expectWatcherOfRun(taker, 'the second tab')
  await takeOverByApproval(taker, page)
  await expectHolderOfRun(taker, 'the taker')

  await expect(page, 'the starter goes to the results').toHaveURL(new RegExp(`/executions/history/${executionId}$`), { timeout: 30_000 })
  await expect(taker.locator(ENDED_IN_WORKBENCH), 'the taker shows the ended run in the Workbench').toBeVisible()
  await expectWholeResult(taker, run, 'the taker')
  await expect(taker).toHaveURL(/\/workbench(\?|$)/)
})

/** Start the run from the Tests list, or with Run in the Workbench; returns the tab that holds it. */
async function startAt(where: 'the Tests list' | 'the Workbench', browser: Browser, page: Page, run: { id: string; name: string }): Promise<Page> {
  if (where === 'the Workbench') {
    const holder = await openTab(browser, track, `/workbench?editTest=${run.id}`)
    await pressRun(holder)
    return holder
  }
  const dialog = await openListRunDialog(page, 'tests', run.id, run.name)
  await pickEnvironmentRow(dialog, E2E_ENV_NAME)
  await dialog.getByTestId('run-dialog-run').click()
  await expect(page).toHaveURL(/\/workbench(\?|$)/)
  return page
}

for (const where of ['the Tests list', 'the Workbench'] as const) {
  test(`a tab opened during a run started from ${where} shows it live when the holder's canvas arrives before the tab's first reads`, async ({
    browser,
    page,
    request,
  }) => {
    const run = await seed(request, 'late reads', [60_000])
    await e2eEnvironmentId(request)
    const holder = await startAt(where, browser, page, run)
    await expectHolderOfRun(holder, 'the tab that started the run')
    await expectBlock(holder, `${TAG}-hold-1`, 'running', 'the tab that started the run')
    await waitUntilHeld(request)

    const context = await browser.newContext({ baseURL: FRONTEND_URL })
    track(context)
    const late = await context.newPage()
    const answerSession = await holdApiRoute(late, apiPathMatcher('/workbench/session'))
    const answerHolder = await holdApiRoute(late, apiPathMatcher('/workbench/ownership'))
    await late.goto('/workbench')
    await expect(block(late, `${TAG}-log-1`), "the holder's canvas arrives first").toBeAttached({ timeout: 15_000 })
    answerSession()
    await expectStatus(late, 'running', 'the late tab reads the run')
    answerHolder()
    await expect(late.locator(SEL.bannerPerson), 'the late tab reads who holds the session').toBeVisible()

    await expect(late.getByTestId('canvas-loading-overlay'), 'the late tab shows its canvas').toHaveCSS('opacity', '0', { timeout: 10_000 })
    await expectWatcherOfRun(late, 'the late tab')
    await expect(testNameOnCanvas(late)).toContainText(run.name)
    await expectBlock(late, `${TAG}-log-0`, 'success', 'the late tab')
    await expectBlock(late, `${TAG}-hold-1`, 'running', 'the late tab')
    await expect(late).toHaveURL(/\/workbench(\?|$)/)
  })
}

test('a tab that came by View Running follows the run and goes to its results at the end', async ({ page, request }) => {
  const run = await seed(request, 'late view running', [15_000])
  const executionId = await startTrackedRun(request, 'test', run.id, await e2eEnvironmentId(request))
  await page.goto(`/executions/${executionId}`)
  const viewRunning = page.getByRole('link', { name: 'View Running', exact: true })
  await expect(viewRunning, 'the page of the running Test').toBeVisible()
  await viewRunning.click()
  await expect(page).toHaveURL(/\/workbench(\?|$)/)
  await expectHolderOfRun(page, 'the tab')
  await expectBlock(page, `${TAG}-log-0`, 'success', 'the tab')
  await expect(page).toHaveURL(new RegExp(`/executions/history/${executionId}$`), { timeout: 30_000 })
  await expect(page.getByTestId('workbench-page')).toHaveAttribute('data-mode', 'history')
})
