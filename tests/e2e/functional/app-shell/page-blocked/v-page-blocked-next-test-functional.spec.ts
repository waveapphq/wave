/** V-PAGE-BLOCKED-NEXT-TEST: a followed run whose next Test cannot be read blocks the Workbench, and the run goes on (LIST-10, LIST-19, REQ-5.2.1.22). */

import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher, failApiRoute, type ApiFailure } from '../../../helpers/api-route'
import { BACKEND_URL } from '../../../helpers/config'
import {
  WORKBENCH_SESSION_ROUTE,
  blockedCard,
  blockedTitle,
  expectBlockedWith,
  expectNotBlocked,
  openBlockedDetails,
  retryBlockedPage,
} from '../../../helpers/page-block'
import { resetOwnership } from '../../../helpers/ownership'
import {
  deleteEntities,
  e2eEnvironmentId,
  executionStatus,
  executionsOf,
  seedHoldTest,
  seedSuite,
  startTrackedRun,
  stopRunsOf,
  uniqueName,
  waitForRunEnd,
} from '../../../helpers/tracked-run'

const TITLE = 'Could not load the next Test of this run'
const REASON = 'Record store unavailable'
const FIRST_MS = 10_000

interface Followed {
  suite: string
  first: string
  second: string
  secondName: string
  run: string
}

const made = { suites: [] as string[], tests: [] as string[] }

/** Start a Suite of two Tests and follow it in the Workbench while its first Test runs. */
async function followRun(page: Page, request: APIRequestContext, secondMs: number, before?: (f: Omit<Followed, 'run'>) => Promise<void>): Promise<Followed> {
  const firstName = uniqueName('PBLK first')
  const secondName = uniqueName('PBLK second')
  const first = await seedHoldTest(request, firstName, FIRST_MS)
  const second = await seedHoldTest(request, secondName, secondMs)
  const suite = await seedSuite(request, uniqueName('PBLK suite'), [first, second])
  made.tests.push(first, second)
  made.suites.push(suite)
  await before?.({ suite, first, second, secondName })
  const run = await startTrackedRun(request, 'suite', suite, await e2eEnvironmentId(request))
  await page.goto('/workbench')
  await expect(page.getByTestId('canvas-breadcrumb')).toContainText(firstName, { timeout: 9_000 })
  await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'running')
  return { suite, first, second, secondName, run }
}

/** The page counts its own requests that would end the run. */
function countEnds(page: Page): () => number {
  let ends = 0
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (request.method() === 'DELETE' && pathname.endsWith('/workbench/session')) ends += 1
    if (pathname.endsWith('/stop')) ends += 1
  })
  return () => ends
}

/** Try Again, or nothing when a read of the page itself already took the card away. */
async function retryUnlessRecovered(page: Page): Promise<void> {
  await expect(async () => {
    if (await blockedCard(page).isVisible()) await page.getByTestId('page-blocked-retry').click({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
}

test.beforeEach(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
})

test.afterEach(async ({ request }) => {
  await stopRunsOf(request, made.suites)
  for (const id of made.suites) {
    for (const run of await executionsOf(request, id).catch(() => [])) {
      await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
  }
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await deleteEntities(request, { suites: made.suites.splice(0), tests: made.tests.splice(0) })
  await resetOwnership(request)
})

test.describe('V-PAGE-BLOCKED-NEXT-TEST: the next Test of a followed run', () => {
  test('a failed read of the next Test shows the card; Try Again follows on, and the run ends Passed', async ({ page, request }) => {
    let failing = true
    const followed = await followRun(page, request, 20_000, async ({ second }) => {
      await failApiRoute(page, apiPathMatcher(`/tests/${second}`), () => (failing ? { detail: REASON } : null))
    })
    const ends = countEnds(page)
    await expect(blockedCard(page)).toBeVisible({ timeout: 25_000 })
    await expect(blockedTitle(page), 'the card names the next Test').toHaveText(TITLE)
    await expect(await openBlockedDetails(page)).toContainText(REASON)
    expect(await executionStatus(request, followed.run), 'the run goes on').toBe('running')
    await retryBlockedPage(page)
    await expectBlockedWith(page, TITLE)

    failing = false
    await retryBlockedPage(page)
    await expectNotBlocked(page)
    await expect(page.getByTestId('canvas-breadcrumb'), 'the page follows on').toContainText(followed.secondName)
    await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'running')
    expect(ends(), 'the page ends nothing while the run goes on').toBe(0)
    expect(await waitForRunEnd(request, followed.run)).toBe('passed')
    await expect(page, 'the ended run opens its page').toHaveURL(new RegExp(`/executions/${followed.run}$`), { timeout: 15_000 })
  })

  test('when every read of the session fails the card shows and the run ends Passed, not Stopped', async ({ page, request }) => {
    let failure: ApiFailure | null = null
    const followed = await followRun(page, request, 20_000)
    const ends = countEnds(page)
    await failApiRoute(page, WORKBENCH_SESSION_ROUTE, () => failure)
    failure = { detail: REASON }
    await expect(blockedCard(page), 'the card shows after the 3 seconds the page waits').toBeVisible({ timeout: 20_000 })
    await expectBlockedWith(page, TITLE)
    await expect(await openBlockedDetails(page)).toContainText(REASON)
    expect(ends(), 'the page does not end the run').toBe(0)
    expect(await executionStatus(request, followed.run)).toBe('running')

    failure = null
    await retryUnlessRecovered(page)
    await expectNotBlocked(page)
    await expect(page.getByTestId('canvas-breadcrumb'), 'Try Again follows on').toContainText(followed.secondName)
    expect(await waitForRunEnd(request, followed.run)).toBe('passed')
  })

  test('a next Test that was deleted shows the card, and the run ends by itself', async ({ page, request }) => {
    // The delete of a Test in a running Suite is refused, so the read answers as it does once the Test is gone.
    const followed = await followRun(page, request, 8_000, async ({ second }) => {
      await failApiRoute(page, apiPathMatcher(`/tests/${second}`), { status: 404, detail: `Test with ID '${second}' not found` })
    })
    const ends = countEnds(page)
    await expect(blockedCard(page), 'the card shows').toBeVisible({ timeout: 25_000 })
    await expect(blockedTitle(page), 'the card names the next Test').toHaveText(TITLE)
    expect(ends(), 'the page does not end the run').toBe(0)
    expect(await waitForRunEnd(request, followed.run)).toBe('passed')
    await expect(page, 'the ended run opens its page from the card').toHaveURL(new RegExp(`/executions/${followed.run}$`), { timeout: 15_000 })
    await expect(blockedCard(page)).toHaveCount(0)
  })

  test('a run that ends behind the card opens its page on Try Again', async ({ page, request }) => {
    let failure: ApiFailure | null = null
    const followed = await followRun(page, request, 60_000)
    await failApiRoute(page, WORKBENCH_SESSION_ROUTE, () => failure)
    await failApiRoute(page, apiPathMatcher(`/executions/${followed.run}`), () => failure)
    failure = { detail: REASON }
    await expect(blockedCard(page), 'the card shows').toBeVisible({ timeout: 20_000 })
    await expectBlockedWith(page, TITLE)
    await stopRunsOf(request, [followed.suite])
    expect(await executionStatus(request, followed.run)).toBe('stopped')
    failure = null
    if (await blockedCard(page).isVisible()) await retryBlockedPage(page).catch(() => undefined)
    await expect(page).toHaveURL(new RegExp(`/executions/${followed.run}$`), { timeout: 15_000 })
  })

  test('one failed read among good ones shows nothing, and the page follows on', async ({ page, request }) => {
    const followed = await followRun(page, request, 8_000)
    let failed = 0
    await failApiRoute(page, WORKBENCH_SESSION_ROUTE, () => {
      failed += 1
      return failed === 1 ? { detail: REASON } : null
    })
    await expect(page.getByTestId('canvas-breadcrumb')).toContainText(followed.secondName, { timeout: 25_000 })
    expect(failed, 'one read failed on the way').toBeGreaterThan(1)
    await expectNotBlocked(page)
    expect(await waitForRunEnd(request, followed.run)).toBe('passed')
  })

  test('a run stopped while it is followed goes to its page', async ({ page, request }) => {
    const followed = await followRun(page, request, 30_000)
    const stopped = await request.put(`${BACKEND_URL}/executions/${followed.run}/stop`)
    expect(stopped.ok()).toBeTruthy()
    await expect(page).toHaveURL(new RegExp(`/executions/${followed.run}$`), { timeout: 20_000 })
    await expect(blockedCard(page)).toHaveCount(0)
    expect(await waitForRunEnd(request, followed.run)).toBe('stopped')
  })
})
