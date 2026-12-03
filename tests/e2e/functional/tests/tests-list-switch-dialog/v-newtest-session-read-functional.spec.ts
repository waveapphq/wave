/** V-NEWTEST-SESSION-READ: a failed session read refuses New Test with the failure, never a definite running claim (LIST-25, LIST-26). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { failApiRoute } from '../../../helpers/api-route'
import { WORKBENCH_SESSION_ROUTE, startAtRoot } from '../../../helpers/page-block'

const SESSION_DETAIL = 'Session store unavailable'

test.describe('V-NEWTEST-SESSION-READ: the unknown session refuses, not claims', () => {
  test('a failed session read reports the failure and opens no dialog', async ({ page }) => {
    await startAtRoot(page)
    await page.goto('/tests')
    await expect(page.locator('[data-testid="tests-page"]')).toBeVisible({ timeout: 20000 })

    // Armed after the page settled, so only the click-time session read fails.
    await failApiRoute(page, WORKBENCH_SESSION_ROUTE, { detail: SESSION_DETAIL })

    const sessionFailed = page.waitForResponse(
      (r) =>
        r.request().method() === 'GET' &&
        WORKBENCH_SESSION_ROUTE(new URL(r.url())) &&
        r.status() === 500,
      { timeout: 15000 },
    )
    await page.getByRole('button', { name: 'New Test' }).click()
    await sessionFailed

    // The gesture reports its own failure in a toast.
    const toast = page.locator('[data-toast]', { hasText: 'New Test Not Started' })
    await expect(toast).toBeVisible({ timeout: 5000 })
    await expect(toast).toContainText(
      `Could not read the workbench session: ${SESSION_DETAIL}`,
    )

    // No fabricated running claim in any surface.
    await expect(page.getByTestId('switch-test-dialog')).toHaveCount(0)
    await expect(page.locator('[data-toast]', { hasText: 'is currently running' })).toHaveCount(0)

    // The refusal preserved: still on the list, and the name dialog never opened.
    await expect(page).toHaveURL(/\/tests$/)
    await expect(page.getByRole('dialog', { name: 'New Test' })).toHaveCount(0)
  })
})
