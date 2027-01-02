/** V-CONN-TOAST-STACKING: toasts stack 12 px above the Backend offline pill, and its Retry stays clickable (REQ-5.2.1.19). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_PORT } from '../../../helpers/config'

// Matches both /api/<path> (Vite proxy) and :<BE port>/<path> (direct).
const BE_API_ROUTE = new RegExp(`^https?://[^/]+(?::${BACKEND_PORT}/|/api/)`)
const PILL_GAP = 12
const EDGE = 16

const pill = (page: Page) => page.locator('output').filter({ hasText: 'Backend offline. Reconnecting…' })

/** Answer every backend call 502 and move between lists until the offline pill shows. */
async function goOffline(page: Page): Promise<void> {
  await page.route(BE_API_ROUTE, (route) =>
    route.fulfill({
      status: 502,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'be_offline', message: `Cannot reach the backend at port ${BACKEND_PORT}` } }),
    }),
  )
  await page.locator('[data-testid="sidebar"] a[href="/suites"]').click()
  await page.locator('[data-testid="sidebar"] a[href="/tests"]').click()
  await expect(pill(page)).toBeVisible({ timeout: 15_000 })
}

test.describe('V-CONN-TOAST-STACKING: toasts and the Backend offline pill', () => {
  test('an error toast sits above the pill with a 12 px gap, both 16 px from the right edge, and Retry takes the click', async ({
    page,
  }) => {
    await page.goto('/tests')
    await expect(page.getByTestId('tests-page')).toBeVisible()
    await goOffline(page)

    await page.getByRole('button', { name: 'New Test', exact: true }).click()
    const toast = page.locator('[data-toast]').filter({ has: page.locator('[data-toast-icon="error"]') }).last()
    await expect(toast).toBeVisible({ timeout: 10_000 })
    // Measure the settled toast: its enter animation slides it up from 16 px lower.
    await toast.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((animation) => animation.finished))
    })

    const viewport = page.viewportSize()!
    const pillBox = (await pill(page).boundingBox())!
    const toastBox = (await toast.boundingBox())!
    expect(Math.round(pillBox.y - (toastBox.y + toastBox.height)), 'the toast bottom sits 12 px above the pill').toBe(PILL_GAP)
    expect(Math.round(viewport.width - (pillBox.x + pillBox.width)), 'the pill is 16 px from the right edge').toBe(EDGE)
    expect(Math.round(viewport.width - (toastBox.x + toastBox.width)), 'the toast is 16 px from the right edge').toBe(EDGE)

    const retry = pill(page).getByRole('button', { name: 'Retry', exact: true })
    const retryBox = (await retry.boundingBox())!
    const topAtRetry = await page.evaluate(
      ({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('output')),
      { x: retryBox.x + retryBox.width / 2, y: retryBox.y + retryBox.height / 2 },
    )
    expect(topAtRetry, 'nothing covers the Retry button').toBe(true)

    await page.unroute(BE_API_ROUTE)
    await retry.click({ timeout: 3_000 })
    await expect(pill(page)).toBeHidden({ timeout: 10_000 })
  })
})
