/** V-PAGE-BLOCKED-OWNER-LIVENESS: a supporting read failing after its page was left raises nothing on the next page (LIST-21, LIST-14). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { failApiRoute } from '../../../helpers/api-route'
import {
  TEST_TAGS_ROUTE,
  blockedCard,
  expectNotBlocked,
  startAtRoot,
} from '../../../helpers/page-block'
import { holdsFor } from '../../../helpers/workbench'

test.describe('V-PAGE-BLOCKED-OWNER-LIVENESS: a late failure never blocks the next page', () => {
  test('a supporting read failing after navigation must not block the next page', async ({
    page,
  }) => {
    await startAtRoot(page)
    // The 500 is held back so it lands only after the user has moved on.
    const releaseTags = await failApiRoute(page, TEST_TAGS_ROUTE, {
      detail: 'Tag index unavailable',
      held: true,
    })
    const tagsRequested = page.waitForRequest(
      (r) => r.method() === 'GET' && TEST_TAGS_ROUTE(new URL(r.url())),
      { timeout: 20000 },
    )

    await page.goto('/tests')
    await tagsRequested
    // The primary must land first: a pending primary withholds the failure.
    await expect(
      page.locator('[data-testid="empty-state"], [data-testid="tests-table"]').first(),
    ).toBeVisible({ timeout: 20000 })

    await page.locator('[data-testid="sidebar"] a[href="/dashboard"]').click()
    await expect(page).toHaveURL(/\/dashboard$/)

    const tagsFailed = page.waitForResponse(
      (r) =>
        r.request().method() === 'GET' &&
        TEST_TAGS_ROUTE(new URL(r.url())) &&
        r.status() === 500,
      { timeout: 20000 },
    )
    releaseTags()
    await tagsFailed

    // The read's surface is gone, so its failure must not block the Dashboard.
    await holdsFor(page, 500, async () => {
      expect(
        await blockedCard(page).allInnerTexts(),
        'the Dashboard was blocked by a read belonging to the page just left',
      ).toEqual([])
    })
    await expectNotBlocked(page)
  })
})
