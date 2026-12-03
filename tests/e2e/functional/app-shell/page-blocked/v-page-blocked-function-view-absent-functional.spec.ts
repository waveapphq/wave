/** V-PAGE-BLOCKED-FUNCTION-VIEW-ABSENT: a deleted Function is an answer, not a failed read (LIST-25). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { releaseWorkbenchOwnership } from '../../../helpers/fn-seed'
import {
  blockedCard,
  expectNotBlocked,
  functionVersionRoute,
} from '../../../helpers/page-block'
import type { Page } from '../../../helpers/playwright-fixtures'
import { holdsFor } from '../../../helpers/workbench'

const GONE_ID = 'e2e-gone-function'
const GONE_VERSION = '1.0.0'
const VIEW_URL = `/workbench?viewFunction=${GONE_ID}&version=${GONE_VERSION}`

/** Boot the library View on the unknown id and wait for the backend's 404 answer. */
async function bootAbsentView(page: Page): Promise<void> {
  await releaseWorkbenchOwnership(page.request)
  await page.request.delete(`${BACKEND_URL}/workbench/session`).catch(() => {})
  await page.goto(VIEW_URL)
  await page.evaluate(() => localStorage.clear())
  const answered = page.waitForResponse(
    (r) => functionVersionRoute(GONE_ID, GONE_VERSION)(new URL(r.url())) && r.status() === 404,
    { timeout: 20000 },
  )
  await page.goto(VIEW_URL)
  await answered
}

test.describe('V-PAGE-BLOCKED-FUNCTION-VIEW-ABSENT: the View answers instead of blocking', () => {
  test('a deleted Function does not block the library View', async ({ page }) => {
    await bootAbsentView(page)
    await holdsFor(page, 500, async () => {
      expect(
        await blockedCard(page).allInnerTexts(),
        'the 404 answer was reported as a failed read',
      ).toEqual([])
      await expectNotBlocked(page)
    })
  })

  test('the missing Function is staged on the canvas as an answer', async ({ page }) => {
    await bootAbsentView(page)
    // The boot completes by staging the shared root stamped missing.
    await expect(page.locator('[data-testid="workflow-node-view-shared-root"]')).toBeVisible({
      timeout: 10000,
    })
    await holdsFor(page, 500, () => expectNotBlocked(page))
  })
})
