/** V-RUNM-BROWSE-FUNCTIONAL: a browsing watcher stays put through a holder run and rejoins it by Watch Session (RUNM-1, RUNM-2, SESS-1..4, REQ-5.2.7.15). */

import type { BrowserContext } from '@playwright/test'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { selectEnvironment } from '../../../helpers/workbench'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { createSimpleVariable, variableRow } from '../../../helpers/variable-create'
import { SEL, resetOwnership, waitUntilHeld, nodeIds } from '../../../helpers/ownership'
import { freeWorkbench } from '../../../helpers/run-tabs'
import {
  loadFixture,
  importFixture,
  openHolderWithTest,
  openWatcher,
  allowRunAttach,
  ensureConsoleExpanded,
  consoleRows,
} from './helpers'

/** Its four Delay Blocks last 7500 ms each, so the holder run lasts 30 s. */
const BROWSE_FIXTURE = 'fixture-browse.json'

/** How long a "stays put" check reads the browsing tab after a holder edit. */
const HOLD_MS = 1_500

const open: BrowserContext[] = []

interface AnnouncedRun {
  sessionId: string
  testId: string
  status: string
  executionId: unknown
  startedBy: unknown
}

/** Record the runs the ownership topic announces to a page, from every socket it opens from here on. */
function recordAnnouncedRuns(page: Page): AnnouncedRun[] {
  const runs: AnnouncedRun[] = []
  page.on('websocket', (socket) => {
    socket.on('framereceived', ({ payload }) => {
      let frame: { topic?: string; payload?: { event?: string; run?: Record<string, unknown> } }
      try {
        frame = JSON.parse(String(payload)) as typeof frame
      } catch {
        return
      }
      const run = frame.payload?.run
      if (frame.topic === 'workbench:draft' && frame.payload?.event === 'run_state_changed' && run) {
        runs.push({ sessionId: String(run.session_id), testId: String(run.test_id), status: String(run.status), executionId: run.execution_id, startedBy: run.started_by })
      }
    })
  })
  return runs
}

/** Read `check` on every frame for HOLD_MS: what it reads must not change. */
async function staysPut(page: Page, check: () => Promise<void>): Promise<void> {
  const deadline = Date.now() + HOLD_MS
  while (Date.now() < deadline) {
    await check()
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
  }
}

test.describe('V-RUNM-BROWSE-FUNCTIONAL: browsing watcher, holder runs, Watch Session rejoin', () => {
  test.beforeEach(async ({ request }) => {
    await resetOwnership(request)
  })

  test.afterEach(async ({ request }) => {
    for (const context of open.splice(0)) await context.close().catch(() => {})
    await freeWorkbench(request)
  })

  test('browsing is free-standing; the holder run streams in only via Watch Session', async ({
    browser,
    request,
  }) => {
    const testA = await importFixture(request, loadFixture(BROWSE_FIXTURE))
    const testB = await importFixture(request, loadFixture(BROWSE_FIXTURE))

    const a = await openHolderWithTest(browser, testA, (c) => open.push(c))
    await waitUntilHeld(request)
    const b = await openWatcher(browser, (c) => open.push(c))
    await expect(b.locator(SEL.bannerPerson)).toBeVisible()
    await expect(b.locator(`[data-testid="workflow-node-log-1"]`)).toBeVisible({ timeout: 10_000 })
    const fixtureNodeCount = (await nodeIds(a)).length
    expect(fixtureNodeCount, 'the holder rendered the fixture graph').toBeGreaterThan(0)
    const announced = recordAnnouncedRuns(b)

    await test.step('opening another test flips to the browsing banner', async () => {
      await b.goto(`/workbench?editTest=${testB}`)
      await waitForCanvasLoad(b)
      await expect(b.locator(SEL.banner)).toContainText('Read-only')
      await expect(b.locator(SEL.banner)).toContainText('holds the workbench')
      await expect(b.locator(SEL.watchSession)).toBeVisible()
      await expect(b.locator(SEL.followChanges)).toHaveCount(0)
      await expect(b.locator(SEL.canvasReadOnly)).toBeVisible()
      expect((await nodeIds(b)).length).toBe(fixtureNodeCount)
    })

    await test.step('holder edits do not move the browsed view', async () => {
      await createSimpleVariable(a, 'browse_probe_var', { value: 'holder-edit' })
      await staysPut(b, async () => {
        expect((await nodeIds(b)).length, 'browsed view unchanged by a holder edit').toBe(fixtureNodeCount)
        expect(
          await variableRow(b, 'browse_probe_var').count(),
          'the holder draft never reaches a browsing watcher',
        ).toBe(0)
      })
    })

    let runSession = ''
    await test.step('a holder run leaves the browsing tab in place', async () => {
      await allowRunAttach(b)
      await selectEnvironment(a)
      await a.locator(SEL.runButton).click()
      await expect
        .poll(() => announced.find((run) => run.testId === testA && run.status === 'running')?.sessionId ?? '', {
          timeout: 15_000,
          message: 'the watcher receives the announce of the holder run',
        })
        .not.toBe('')
      const run = announced.find((entry) => entry.testId === testA && entry.status === 'running')!
      runSession = run.sessionId
      expect(run.startedBy, 'the announcement says who started the run').toBe('person')
      expect(run.executionId, 'a run started in the Workbench has no Executions record').toBeNull()
      await expect(b.locator(SEL.banner)).toContainText('is running a test in the workbench')
      expect((await nodeIds(b)).length, 'browsing tab stays put during the run').toBe(fixtureNodeCount)
      await expect(b.locator(SEL.focusCurrent)).toHaveCount(0)
    })

    await test.step('Watch Session mid-run attaches into the live run', async () => {
      await b.locator(SEL.watchSession).click()
      await expect(b.locator(SEL.banner)).toContainText('read-only, running live', {
        timeout: 15_000,
      })
      // The run's surface wins: the holder's draft (fixture + the added node).
      await expect(b.locator(`[data-testid="workflow-node-log-1"]`)).toBeVisible({
        timeout: 10_000,
      })
      expect((await nodeIds(b)).length).toBeGreaterThanOrEqual(fixtureNodeCount)
      await ensureConsoleExpanded(b)
      await expect
        .poll(async () => consoleRows(b).count(), { timeout: 20_000 })
        .toBeGreaterThan(0)
    })

    const stopped = await request.post(`${BACKEND_URL}/workbench/${runSession}/stop`)
    expect(stopped.ok(), `the 30 s holder run stops (${stopped.status()})`).toBe(true)
  })

  test('closing the mirrored test flips to browsing with no snap-back', async ({
    browser,
    request,
  }) => {
    const testA = await importFixture(request, loadFixture(BROWSE_FIXTURE))

    const a = await openHolderWithTest(browser, testA, (c) => open.push(c))
    await waitUntilHeld(request)
    const b = await openWatcher(browser, (c) => open.push(c))
    await expect(b.locator(SEL.bannerPerson)).toBeVisible()
    await expect(b.locator(`[data-testid="workflow-node-log-1"]`)).toBeVisible({ timeout: 10_000 })

    await b.locator('[data-testid="toolbar-close-button"]').click()
    await expect(b.locator(SEL.banner)).toContainText('holds the workbench')
    await expect(b.locator(SEL.watchSession)).toBeVisible()
    expect((await nodeIds(b)).length, 'closing leaves an empty browsed canvas').toBe(0)

    await createSimpleVariable(a, 'browse_probe_var', { value: 'holder-edit' })
    await staysPut(b, async () => {
      expect((await nodeIds(b)).length, 'holder edits never snap the browser back').toBe(0)
    })
  })
})
