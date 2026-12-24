/** V-PAGE-BLOCKED-CONFIG-ANSWER: a capability that is switched off is an answer, and a genuine failure is a toast, never a block (LIST-25, LIST-26). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher, countApiFetches, failApiRoute } from '../../../helpers/api-route'
import { expectNotBlocked, startAtRoot } from '../../../helpers/page-block'
import { holdsFor } from '../../../helpers/workbench'

const ADMIN_MASKING_ROUTE = apiPathMatcher('/settings/secret-masking')
const NOT_ENABLED_DETAIL = 'Admin API is not enabled on this server'
const FAILURE_DETAIL = 'Masking settings store unavailable'
const MASKING_TOAST = 'Could Not Load Masking Settings'

// Long enough for a toast that was going to be raised to have been raised.
const SETTLE_MS = 1000

test.describe('V-PAGE-BLOCKED-CONFIG-ANSWER: the off switch never blurs the product', () => {
  test('CA1: a not-enabled admin read blocks nothing and says nothing', async ({ page }) => {
    await startAtRoot(page)
    await failApiRoute(page, ADMIN_MASKING_ROUTE, {
      status: 403,
      detail: NOT_ENABLED_DETAIL,
    })
    const maskingReads = countApiFetches(page, ADMIN_MASKING_ROUTE)

    await page.goto('/dashboard')
    await expect(page.getByTestId('dashboard-page')).toBeVisible({ timeout: 20000 })

    // Without this the spec would pass on a read that never happened.
    await expect
      .poll(maskingReads, { timeout: 15000, message: 'the masking read must be issued on boot' })
      .toBeGreaterThan(0)
    await expectNotBlocked(page)
    await holdsFor(page, SETTLE_MS, async () => {
      await expect(
        page.locator('[data-toast]', { hasText: MASKING_TOAST }),
        'a capability being off is not something to report',
      ).toHaveCount(0)
    })

    // The answer follows the user around without taking anything away.
    await page.locator('[data-testid="sidebar"] a[href="/tests"]').click()
    await expect(page.getByTestId('tests-page')).toBeVisible({ timeout: 20000 })
    await expectNotBlocked(page)

    const readsBeforeReboot = maskingReads()
    await page.goto('/profiles')
    await expect(page.getByTestId('profiles-page')).toBeVisible({ timeout: 20000 })
    await expect
      .poll(maskingReads, { timeout: 15000, message: 'a fresh boot must read again' })
      .toBeGreaterThan(readsBeforeReboot)
    await expectNotBlocked(page)
  })

  test('CA2: a genuine failure of the same read is a toast, not a block', async ({ page }) => {
    await startAtRoot(page)
    await failApiRoute(page, ADMIN_MASKING_ROUTE, { detail: FAILURE_DETAIL })

    await page.goto('/dashboard')
    await expect(page.getByTestId('dashboard-page')).toBeVisible({ timeout: 20000 })

    const toast = page.locator('[data-toast]', { hasText: MASKING_TOAST })
    await expect(toast).toBeVisible({ timeout: 15000 })
    await expect(toast).toContainText(FAILURE_DETAIL)
    await expectNotBlocked(page)
  })
})
