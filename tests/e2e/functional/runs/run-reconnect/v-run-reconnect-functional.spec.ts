/** V-RUN-RECONNECT-FUNCTIONAL: after a lost connection or a slow first read a tab shows the run's true state, its end included (REQ-5.2.7.15, REQ-5.2.1.4). */

import type { BrowserContext } from '@playwright/test'
import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher } from '../../../helpers/api-route'
import { BACKEND_URL } from '../../../helpers/config'
import { seedName } from '../../../helpers/console-seed'
import { cleanUp } from '../../../helpers/fn-block'
import { getLogTexts } from '../../../helpers/log-reader'
import { SEL } from '../../../helpers/ownership'
import { cutBackend, joinBackend, pointPageAt } from '../../../helpers/page-backend'
import {
  RESTART_LINE,
  expectBlock,
  expectStatus,
  expectWatcherOfRun,
  expectWholeResult,
  freeWorkbench,
  openTab,
  pressRun,
  seedFollowed,
  startRunHere,
  stopButton,
} from '../../../helpers/run-tabs'

const TAG = 'reconnect'
const SHARD = { baseUrl: BACKEND_URL }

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

async function waitForSession(request: APIRequestContext, status: string | null): Promise<void> {
  await expect.poll(() => sessionStatus(request), { timeout: 30_000, intervals: [100], message: `the run reads ${status}` }).toBe(status)
}

const bridged = (page: Page): Promise<void> => pointPageAt(page, SHARD)

async function expectNoRestartLine(page: Page, what: string): Promise<void> {
  expect(await getLogTexts(page), `${what}: WAVE did not restart`).not.toContain(RESTART_LINE)
}

test.beforeEach(async ({ request }) => {
  await freeWorkbench(request)
})

test.afterEach(async ({ request }) => {
  for (const context of open.splice(0)) await context.close().catch(() => {})
  await freeWorkbench(request)
  await cleanUp(request, testIds.splice(0))
})

test('a run that ends during a cut shows its real end, every Block and value, in the holder and in a watching tab', async ({ browser, request }) => {
  const run = await seed(request, 'ends in a cut', [2_500])
  const holder = await openTab(browser, track, `/workbench?editTest=${run.id}`, bridged)
  const watcher = await openTab(browser, track, '/workbench', bridged)
  await expect(watcher.locator(SEL.bannerPerson)).toBeVisible()
  await pressRun(holder)
  await expectWatcherOfRun(watcher, 'the watcher')
  await expectBlock(watcher, `${TAG}-hold-1`, 'running', 'the watcher')

  cutBackend(holder)
  cutBackend(watcher)
  await waitForSession(request, 'passed')
  joinBackend(holder)
  joinBackend(watcher)

  for (const [page, what] of [[holder, 'the holder'], [watcher, 'the watcher']] as const) {
    await expectWholeResult(page, run, what)
    await expect(stopButton(page), what).toHaveCount(0)
    await expectNoRestartLine(page, what)
  }
  await expect(holder.locator(SEL.runButton)).toBeEnabled()
})

test('a run still going after a cut goes on in the tab to its end', async ({ browser, request }) => {
  const run = await seed(request, 'goes on after a cut', [3_000, 6_000])
  const holder = await openTab(browser, track, `/workbench?editTest=${run.id}`, bridged)
  await pressRun(holder)
  await expectBlock(holder, `${TAG}-hold-1`, 'running', 'the holder')

  cutBackend(holder)
  // The first pause ends while the tab hears nothing.
  await expect
    .poll(
      async () => (await (await request.get(`${BACKEND_URL}/workbench/session`)).json()).data?.block_states?.[`${TAG}-log-1`],
      { timeout: 15_000, intervals: [100], message: 'the run passes its first pause' },
    )
    .toMatch(/passed|success/)
  joinBackend(holder)

  await expectBlock(holder, `${TAG}-log-1`, 'success', 'the holder catches up', 5_000)
  await expectStatus(holder, 'running', 'the run goes on')
  await expect(stopButton(holder)).toBeVisible()
  await expectWholeResult(holder, run, 'the holder')
})

test('a session cleared during a cut reads Stopped with no word of a restart', async ({ browser, request }) => {
  const run = await seed(request, 'cleared in a cut', [60_000])
  const holder = await openTab(browser, track, `/workbench?editTest=${run.id}`, bridged)
  await pressRun(holder)
  await expectBlock(holder, `${TAG}-hold-1`, 'running', 'the holder')

  cutBackend(holder)
  expect((await request.delete(`${BACKEND_URL}/workbench/session`)).ok()).toBeTruthy()
  await waitForSession(request, null)
  joinBackend(holder)

  await expectStatus(holder, 'stopped', 'the holder')
  await expectBlock(holder, `${TAG}-hold-1`, 'stopped', 'the holder')
  await expectBlock(holder, `${TAG}-log-0`, 'success', 'the holder')
  await expect(holder.locator(SEL.runButton)).toBeEnabled()
  await expectNoRestartLine(holder, 'the holder')
})

test('a short run that ends before the watching tab gets its first read shows whole', async ({ browser, request }) => {
  const run = await seed(request, 'ends in the gap', [500])
  const holder = await openTab(browser, track, `/workbench?editTest=${run.id}`)
  const watcher = await openTab(browser, track)
  await expect(watcher.locator(SEL.bannerPerson)).toBeVisible()
  let heldBack = 0
  await watcher.route(apiPathMatcher('/workbench/session'), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    const status = (await response.json()).data?.status
    if (status === 'running') {
      heldBack += 1
      await waitForSession(request, 'passed')
    }
    return route.fulfill({ response })
  })

  await startRunHere(holder)
  await expectWholeResult(watcher, run, 'the watcher')
  await expect(stopButton(watcher)).toHaveCount(0)
  await expectWholeResult(holder, run, 'the holder')
  expect(heldBack, 'the first read answered while the run went and arrived after its end').toBeGreaterThan(0)
})
