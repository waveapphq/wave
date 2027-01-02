/** V-PAGE-BLOCKED-PRIMARY-TIMING: a failed record read reports without waiting on a held supporting read (LIST-20, LIST-5, LIST-10). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { ensureEnvironment } from '../../../helpers/config'
import { failApiRoute, holdApiRoute, type ApiUrlMatcher } from '../../../helpers/api-route'
import {
  ENVIRONMENT_NAMES_ROUTE,
  PROFILES_LIST_ROUTE,
  SUITE_NAMES_ROUTE,
  TESTS_LIST_ROUTE,
  expectNotBlocked,
  startAtRoot,
} from '../../../helpers/page-block'
import { holdsFor } from '../../../helpers/workbench'

const FAILURE_DETAIL = 'Record store unavailable'

interface TimingCase {
  route: string
  /** The records read the page exists to show. */
  primary: ApiUrlMatcher
  /** A supporting read of the same load, held back. */
  held: ApiUrlMatcher
  errorTitle: string
}

/** Counts the responses that actually landed for one read. */
function countLandedReads(page: Page, matcher: ApiUrlMatcher): () => number {
  let landed = 0
  page.on('response', (response) => {
    if (response.request().method() !== 'GET') return
    if (matcher(new URL(response.url()))) landed += 1
  })
  return () => landed
}

async function driveHeldSupportingRead(page: Page, timingCase: TimingCase): Promise<void> {
  await startAtRoot(page)
  await failApiRoute(page, timingCase.primary, { detail: FAILURE_DETAIL })
  // Held until the error state is checked, so a page that waited for it would still be on its skeleton.
  const releaseHeld = await holdApiRoute(page, timingCase.held)
  const heldLanded = countLandedReads(page, timingCase.held)

  const primaryFailed = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      timingCase.primary(new URL(response.url())) &&
      response.status() === 500,
    { timeout: 20000 },
  )
  await page.goto(timingCase.route)
  await primaryFailed

  // The records settled failed, so the page's own error state is due now.
  const errorState = page.getByTestId('error-state')
  await expect(errorState).toBeVisible({ timeout: 8000 })
  await expect(page.getByTestId('error-state-title')).toHaveText(timingCase.errorTitle)
  await expect(page.getByTestId('error-state-description')).toContainText(FAILURE_DETAIL)

  // The proof: the supporting read has still not come back.
  expect(
    heldLanded(),
    'the record failure must be reported before the held supporting read lands',
  ).toBe(0)
  await expectNotBlocked(page)

  // The held read lands late and changes nothing.
  releaseHeld()
  await expect
    .poll(heldLanded, {
      timeout: 15000,
      message: 'the held supporting read must eventually land',
    })
    .toBeGreaterThan(0)
  await holdsFor(page, 1000, async () => {
    await expect(errorState).toBeVisible()
  })
  await expectNotBlocked(page)
}

test.describe('V-PAGE-BLOCKED-PRIMARY-TIMING: the record failure is never held back', () => {
  test.beforeAll(async ({ request }) => {
    await ensureEnvironment(request)
  })

  test('PT1: the Tests list reports its failed record read while the suite read is held', async ({
    page,
  }) => {
    await driveHeldSupportingRead(page, {
      route: '/tests',
      primary: TESTS_LIST_ROUTE,
      held: SUITE_NAMES_ROUTE,
      errorTitle: 'Unable to load tests',
    })
  })

  test('PT2: the Profiles list reports its failed record read while the environments read is held', async ({
    page,
  }) => {
    await driveHeldSupportingRead(page, {
      route: '/profiles',
      primary: PROFILES_LIST_ROUTE,
      held: ENVIRONMENT_NAMES_ROUTE,
      errorTitle: 'Unable to load profiles',
    })
  })
})
