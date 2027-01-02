/** V-RUNM-TAKE-OVER-FOLLOW-FUNCTIONAL: a take-over during a run changes who controls it, never what a tab shows of it (REQ-5.2.7.15, REQ-5.2.7.16). */

import type { BrowserContext } from '@playwright/test'
import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, E2E_ENV_NAME } from '../../../helpers/config'
import { seedName } from '../../../helpers/console-seed'
import { cleanUp } from '../../../helpers/fn-block'
import { resetMcpSettings } from '../../../helpers/mcp'
import { SEL } from '../../../helpers/ownership'
import {
  block,
  expectBlock,
  expectHolderOfRun,
  expectStatus,
  expectWatcherOfRun,
  expectWholeResult,
  freeWorkbench,
  openTab,
  pressRun,
  seedFollowed,
  startAssistantRun,
  stopButton,
  stopRun,
  takeOverByApproval,
  takeOverFromAssistant,
} from '../../../helpers/run-tabs'
import { setRuntimeOption } from '../../../helpers/runtime-options'
import { e2eEnvironmentId, executionStatus, startTrackedRun, stopRunsOf, waitForRunEnd } from '../../../helpers/tracked-run'
import { chooseEnvironmentForSetup } from '../../../helpers/workbench'

const TAG = 'takeover'
/** The live Workbench, never the results page, once its run passed and the last Block is painted. */
const ENDED_IN_WORKBENCH = `[data-testid="workbench-page"][data-mode="live"]:has([data-testid="workflow-status"][data-status="passed"]):has([data-testid="workflow-node-${TAG}-log-1"][data-execution-status="success"])`
const STEP_BUTTONS = [
  'action-step-over-button',
  'action-step-into-button',
  'action-repeat-step-button',
  'action-continue-button',
  'action-skip-block-button',
]

const open: BrowserContext[] = []
const track = (context: BrowserContext) => open.push(context)
const testIds: string[] = []

async function seed(request: APIRequestContext, what: string, holds: number[]) {
  const seeded = await seedFollowed(request, seedName(what), TAG, holds)
  testIds.push(seeded.id)
  return seeded
}

const sessionStatus = async (request: APIRequestContext): Promise<string | null> =>
  (await (await request.get(`${BACKEND_URL}/workbench/session`)).json()).data?.status ?? null

/** Nothing on the page can change the Test or start anything while the run goes. */
async function expectCannotEdit(page: Page): Promise<void> {
  await expect(page.locator(SEL.runButton)).toHaveCount(0)
  await expect(page.locator(SEL.debugButton)).toHaveCount(0)
  for (const button of ['toolbar-save-button', 'toolbar-edit-button', 'toolbar-close-button']) {
    await expect(page.getByTestId(button), button).toBeDisabled()
  }
  await expect(page.locator(SEL.envSelector), 'no other Environment can be picked').toHaveCount(0)
  await block(page, `${TAG}-log-0`).click()
  await page.keyboard.press('Delete')
  await expect(block(page, `${TAG}-log-0`), 'the Block cannot be deleted').toBeVisible()
}

/** The result stands in the Workbench, with the run's Environment chosen and Run and Reset on. */
async function expectHolderKeepsResult(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/workbench(\?|$)/)
  await expect(page.locator(SEL.envSelector)).toBeEnabled()
  await expect(page.locator(SEL.envSelector), "the control holds the run's Environment").toHaveText(E2E_ENV_NAME)
  await expect(page.locator(SEL.runButton)).toBeEnabled()
  await expect(page.getByTestId('breadcrumb-reset-link')).toBeEnabled()
  await expect(stopButton(page)).toHaveCount(0)
}

test.beforeEach(async ({ request }) => {
  await freeWorkbench(request)
})

test.afterEach(async ({ page, request }) => {
  for (const context of open.splice(0)) await context.close().catch(() => {})
  await stopRunsOf(request, testIds)
  await freeWorkbench(request)
  await resetMcpSettings(page)
  await cleanUp(request, testIds.splice(0))
})

test("a person's run: the taker, the former holder and a third tab show it to its end, and the controls go to the taker", async ({
  browser,
  request,
}) => {
  const run = await seed(request, 'take over person', [9_000, 3_000])
  const holder = await openTab(browser, track, `/workbench?editTest=${run.id}`)
  const taker = await openTab(browser, track)
  const third = await openTab(browser, track)
  await expect(taker.locator(SEL.bannerPerson)).toBeVisible()

  await pressRun(holder)
  await expectWatcherOfRun(taker, 'the second tab')
  await expectWatcherOfRun(third, 'the third tab')
  await takeOverByApproval(taker, holder)

  await test.step('the taker has Stop, the others watch', async () => {
    await expectHolderOfRun(taker, 'the taker')
    await expectWatcherOfRun(holder, 'the former holder')
    await expectWatcherOfRun(third, 'the third tab')
  })
  await test.step('the taker follows the run on', async () => {
    await expectBlock(taker, `${TAG}-log-1`, 'success', 'the taker sees the next Block end', 12_000)
    await expectCannotEdit(taker)
  })
  await test.step('every tab shows the whole result and stays', async () => {
    await expectWholeResult(taker, run, 'the taker')
    await expectHolderKeepsResult(taker)
    for (const [page, what] of [[holder, 'the former holder'], [third, 'the third tab']] as const) {
      await expectWholeResult(page, run, what)
      await expect(page).toHaveURL(/\/workbench(\?|$)/)
      await expect(page.locator(SEL.bannerPerson)).toContainText('read-only, updates as they edit')
    }
  })
})

test("the taker's Stop ends a person's run in every tab", async ({ browser, request }) => {
  const run = await seed(request, 'take over stop', [60_000])
  const holder = await openTab(browser, track, `/workbench?editTest=${run.id}`)
  const taker = await openTab(browser, track)
  await expect(taker.locator(SEL.bannerPerson)).toBeVisible()
  await pressRun(holder)
  await expectWatcherOfRun(taker, 'the second tab')
  await takeOverByApproval(taker, holder)
  await expectWatcherOfRun(holder, 'the former holder')

  await stopRun(taker)
  for (const [page, what] of [[taker, 'the taker'], [holder, 'the former holder']] as const) {
    await expectStatus(page, 'stopped', what)
    await expectBlock(page, `${TAG}-hold-1`, 'stopped', what)
  }
  expect(await sessionStatus(request)).toBe('stopped')
})

test('a paused debug run: the taker steps it on and both tabs follow', async ({ browser, request }) => {
  const run = await seed(request, 'take over debug', [500])
  const holder = await openTab(browser, track, `/workbench?editTest=${run.id}`)
  const taker = await openTab(browser, track)
  await expect(taker.locator(SEL.bannerPerson)).toBeVisible()
  await chooseEnvironmentForSetup(holder)
  await setRuntimeOption(holder, 'Pause on First Block', true)
  await holder.locator(SEL.debugButton).click()
  await expect(block(taker, `${TAG}-log-0`), 'the watching tab shows the pause').toHaveAttribute('data-paused', 'true', { timeout: 15_000 })
  await takeOverByApproval(taker, holder)

  await test.step('the step buttons are the taker only', async () => {
    await expectStatus(taker, 'paused', 'the taker')
    for (const button of STEP_BUTTONS) {
      await expect(taker.getByTestId(button), button).toBeEnabled()
      await expect(holder.getByTestId(button), `${button} left the former holder`).toHaveCount(0)
    }
    await expect(stopButton(holder)).toHaveCount(0)
  })
  await test.step('Step Over moves the pause in both tabs', async () => {
    await taker.getByTestId('action-step-over-button').click()
    for (const [page, what] of [[taker, 'the taker'], [holder, 'the former holder']] as const) {
      await expect(block(page, `${TAG}-set`), `${what} shows the next pause`).toHaveAttribute('data-paused', 'true', { timeout: 10_000 })
      await expectBlock(page, `${TAG}-log-0`, 'success', what)
    }
  })
  await test.step('Continue runs it to its end in both tabs', async () => {
    await taker.getByTestId('action-continue-button').click()
    await expectWholeResult(taker, run, 'the taker')
    await expectWholeResult(holder, run, 'the former holder')
    await expectHolderKeepsResult(taker)
  })
})

test("an assistant's run: the taker, reloaded during it, the tab that gave way and a third tab show it to its end", async ({
  browser,
  page,
  request,
}) => {
  const run = await seed(request, 'take over assistant', [16_000, 1_000])
  const gaveWay = await openTab(browser, track, `/workbench?editTest=${run.id}`)
  const taker = await openTab(browser, track)
  const third = await openTab(browser, track)
  await expect(taker.locator(SEL.bannerPerson)).toBeVisible()
  const { executionId, mirrored } = await startAssistantRun(page, run.id)
  expect(mirrored, 'the clean holder gives way').toBe(true)
  await expect(taker.locator(SEL.bannerMcp)).toContainText('read-only, running live', { timeout: 15_000 })
  await takeOverFromAssistant(taker)

  await test.step('the taker shows the run with Stop, the others still watch it', async () => {
    await expectHolderOfRun(taker, 'the taker')
    await expectCannotEdit(taker)
    await expectWatcherOfRun(gaveWay, 'the tab that gave way')
    await expectWatcherOfRun(third, 'the third tab')
    expect(await executionStatus(request, executionId), 'the run goes on').toBe('running')
  })
  await test.step('a reload of the taker during the run changes nothing', async () => {
    await taker.reload()
    await expectHolderOfRun(taker, 'the reloaded taker')
  })
  expect(await waitForRunEnd(request, executionId)).toBe('passed')
  await test.step('every tab keeps the result and nobody is sent away', async () => {
    for (const [tab, what] of [[taker, 'the taker'], [gaveWay, 'the tab that gave way'], [third, 'the third tab']] as const) {
      await expectWholeResult(tab, run, what)
      await expect(tab, what).toHaveURL(/\/workbench(\?|$)/)
    }
    await expectHolderKeepsResult(taker)
  })
})

test("the taker's Stop ends an assistant's run in every tab and in Executions", async ({ browser, page, request }) => {
  const run = await seed(request, 'stop assistant', [60_000])
  const gaveWay = await openTab(browser, track, `/workbench?editTest=${run.id}`)
  const taker = await openTab(browser, track)
  await expect(taker.locator(SEL.bannerPerson)).toBeVisible()
  const { executionId } = await startAssistantRun(page, run.id)
  await expect(taker.locator(SEL.bannerMcp)).toContainText('read-only, running live', { timeout: 15_000 })
  await takeOverFromAssistant(taker)
  await expectHolderOfRun(taker, 'the taker')

  await stopRun(taker)
  expect(await waitForRunEnd(request, executionId, 20_000)).toBe('stopped')
  for (const [tab, what] of [[taker, 'the taker'], [gaveWay, 'the tab that gave way']] as const) {
    await expectStatus(tab, 'stopped', what)
    await expectBlock(tab, `${TAG}-hold-1`, 'stopped', what)
    await expect(tab, what).toHaveURL(/\/workbench(\?|$)/)
  }
  await page.goto(`/executions?search=${encodeURIComponent(run.name)}`)
  await expect(
    page.locator(`[data-testid="execution-row"][data-row-id="${executionId}"]`).getByTestId('status-badge-stopped'),
  ).toBeVisible()
})

test("a tab opened during a person's list run that takes over keeps the result; the other tab goes to the results page", async ({
  browser,
  request,
}) => {
  const run = await seed(request, 'take over list run', [14_000])
  const executionId = await startTrackedRun(request, 'test', run.id, await e2eEnvironmentId(request))
  const first = await openTab(browser, track)
  await expectHolderOfRun(first, 'the first tab')
  const taker = await openTab(browser, track)
  await expectWatcherOfRun(taker, 'the second tab')
  await takeOverByApproval(taker, first)
  await expectHolderOfRun(taker, 'the taker')

  await expect(first, 'the tab opened during a list run goes to its results').toHaveURL(
    new RegExp(`/executions/history/${executionId}$`),
    { timeout: 30_000 },
  )
  await expect(taker.locator(ENDED_IN_WORKBENCH), 'the taker shows the ended run in the Workbench').toBeVisible()
  await expectWholeResult(taker, run, 'the taker, once the other tab left')
  await expectHolderKeepsResult(taker)
})
