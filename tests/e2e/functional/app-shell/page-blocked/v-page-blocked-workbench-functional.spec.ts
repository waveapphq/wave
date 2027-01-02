/** V-PAGE-BLOCKED-WORKBENCH: a failed workbench read never becomes a clean canvas (LIST-10, LIST-16, LIST-19). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { apiPathMatcher, failApiRoute, type ApiUrlMatcher } from '../../../helpers/api-route'
import {
  SYSTEM_VARIABLES_ROUTE,
  blockedCard,
  blockedTitle,
  expectBlockedWith,
  isRouteContentInert,
  openBlockedDetails,
  retryBlockedPage,
  startAtRoot,
  testValidateRoute,
  testWorkflowRoute,
} from '../../../helpers/page-block'
import {
  createValidTest,
  logNode,
  releaseWorkbenchOwnership,
  startEdge,
  validateTest,
} from '../../../helpers/fn-seed'

const TEST_NAME = `PBLK Workbench ${Date.now()}`
const NODE_ID = 'pblk-log'
const VALIDATION_DETAIL = 'Validation service unavailable'
const SYSTEM_VARS_DETAIL = 'System variable store unavailable'

let testId = ''

function canvasNodes(page: Page): Locator {
  return page.locator('[data-testid^="workflow-node-"][data-nodetype]')
}

/** Resolves when one GET read of the page has answered. */
function readLanded(page: Page, matcher: ApiUrlMatcher): Promise<unknown> {
  return page.waitForResponse(
    (response) => response.request().method() === 'GET' && matcher(new URL(response.url())),
    { timeout: 20000 },
  )
}

/** Free the single global workbench slot and drop any leftover session. */
async function freeWorkbench(page: Page): Promise<void> {
  await releaseWorkbenchOwnership(page.request)
  await page.request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
}

test.describe('V-PAGE-BLOCKED-WORKBENCH: a failed read blocks instead of faking a clean load', () => {
  test.beforeAll(async ({ request }) => {
    testId = await createValidTest(request, {
      name: TEST_NAME,
      nodes: [logNode(NODE_ID, 'Log', "'workbench'")],
      edges: [startEdge(NODE_ID)],
    })
    // The recovery leg asserts the canvas loads, so the seed must validate clean
    // or the load-time issues dialog would explain the difference instead.
    const validation = await validateTest(request, testId)
    expect(validation.status, 'the seeded Test must validate').toBe(200)
    expect(validation.errors, 'the seeded Test must have no validation errors').toHaveLength(0)
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
  })

  test('WB1: a failed validation read blocks the workbench and applies nothing', async ({
    page,
  }) => {
    let failing = true
    await freeWorkbench(page)
    await startAtRoot(page)
    const releaseValidation = await failApiRoute(
      page,
      testValidateRoute(testId),
      () => (failing ? { detail: VALIDATION_DETAIL, held: true } : null),
      'POST',
    )
    // Held until the other reads land, so the card under test is the validation read's.
    const otherReadsLanded = Promise.all([
      readLanded(page, apiPathMatcher(`/tests/${testId}`)),
      readLanded(page, testWorkflowRoute(testId)),
      readLanded(page, SYSTEM_VARIABLES_ROUTE),
    ])

    await page.goto(`/workbench?editTest=${testId}`)
    await otherReadsLanded
    releaseValidation()
    await expectBlockedWith(page, 'Could not load test validation')

    // Nothing was applied: no node reached the canvas, and the workbench never
    // adopted the Test's identity.
    await expect(canvasNodes(page), 'a blocked load must not populate the canvas').toHaveCount(0)
    const breadcrumb = page.locator('[data-testid="canvas-breadcrumb"]')
    await expect(breadcrumb, 'a blocked load must not open the Test').toContainText('Loading test…')
    await expect(breadcrumb).not.toContainText(TEST_NAME)

    // Try Again finishes the load from the reads that already succeeded.
    failing = false
    await retryBlockedPage(page)
    await expect(blockedCard(page)).toHaveCount(0)
    await expect(page.locator(`[data-testid="workflow-node-${NODE_ID}"]`)).toBeVisible({
      timeout: 20000,
    })
    expect(await isRouteContentInert(page), 'inert must be lifted on recovery').toBe(false)
    await expect(page.getByTestId('canvas-loading-overlay')).toHaveClass(/pointer-events-none/)
  })

  test('WB2: a failed system-variables read blocks the workbench', async ({ page }) => {
    let failing = true
    await freeWorkbench(page)
    await startAtRoot(page)
    await failApiRoute(page, SYSTEM_VARIABLES_ROUTE, () =>
      failing ? { detail: SYSTEM_VARS_DETAIL } : null,
    )

    await page.goto('/workbench')
    await expectBlockedWith(page, 'Could not load system variables')

    failing = false
    await retryBlockedPage(page)
    await expect(blockedCard(page)).toHaveCount(0)
    expect(await isRouteContentInert(page), 'inert must be lifted on recovery').toBe(false)
  })

  const DETAILS_REASON = 'Test record unavailable'
  const BLOCKS_REASON = 'Workflow record unavailable'

  test('WB3: details and Blocks that both fail are both named with their reasons', async ({ page }) => {
    let failing = true
    await freeWorkbench(page)
    await startAtRoot(page)
    await failApiRoute(page, apiPathMatcher(`/tests/${testId}`), () => (failing ? { detail: DETAILS_REASON } : null))
    await failApiRoute(page, testWorkflowRoute(testId), () => (failing ? { detail: BLOCKS_REASON } : null))

    await page.goto(`/workbench?editTest=${testId}`)
    await expect(blockedCard(page)).toBeVisible({ timeout: 20000 })
    await expect(blockedTitle(page)).toHaveText('Could not load test and its Blocks')
    await expect(page.getByTestId('page-blocked-description')).toHaveText('This page cannot be used until they load.')
    const panel = await openBlockedDetails(page)
    await expect(panel).toContainText(DETAILS_REASON)
    await expect(panel).toContainText(BLOCKS_REASON)
    await expect(canvasNodes(page)).toHaveCount(0)

    failing = false
    await retryBlockedPage(page)
    await expect(blockedCard(page)).toHaveCount(0)
    await expect(page.locator(`[data-testid="workflow-node-${NODE_ID}"]`)).toBeVisible({ timeout: 20000 })
  })

  for (const only of ['details', 'Blocks'] as const) {
    test(`WB4: a Test whose ${only} alone fail keeps the title Could not load test`, async ({ page }) => {
      await freeWorkbench(page)
      await startAtRoot(page)
      const read = only === 'details' ? apiPathMatcher(`/tests/${testId}`) : testWorkflowRoute(testId)
      await failApiRoute(page, read, { detail: DETAILS_REASON })
      await page.goto(`/workbench?editTest=${testId}`)
      await expectBlockedWith(page, 'Could not load test')
      await expect(page.getByTestId('page-blocked-description')).toHaveText('This page cannot be used until it loads.')
      await expect(await openBlockedDetails(page)).toContainText(DETAILS_REASON)
    })
  }
})
