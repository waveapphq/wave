/** V-MASKING-REREAD: the secret-reveal flags apply after a failed start-up read and a reconnect (REQ-3.1.3.17). */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher, countApiFetches } from '../../../helpers/api-route'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_PORT, BACKEND_URL } from '../../../helpers/config'
import { createValidTest, logNode, openTest, startEdge, validateTest } from '../../../helpers/fn-seed'

const MASKING_READ = apiPathMatcher('/settings/secret-masking')
// Every backend call, through the frontend proxy or straight to the backend port.
const BACKEND_CALLS = new RegExp(`^https?://[^/]+(?::${BACKEND_PORT}/|/api/)`)
const MASKING_TOAST = 'Could Not Load Masking Settings'
const REVEAL_BLOCK = 'log-reveal'
const ALL_MASKED = { run_output: false, test_variables: false, shared_variables: false, credential_inputs: false }

const maskingToast = (page: Page): Locator => page.locator('[data-toast]').filter({ hasText: MASKING_TOAST })
const offlineBanner = (page: Page): Locator => page.locator('output').filter({ hasText: 'Backend offline. Reconnecting…' })
const revealBadge = (page: Page): Locator =>
  page.locator(`[data-testid="workflow-node-${REVEAL_BLOCK}"] [data-testid="node-reveal-alert"]`)

/** A Test with one Log set to Always reveal: it shows the amber badge only while the system masks run output. */
async function seedRevealTest(request: APIRequestContext): Promise<string> {
  const log = logNode(REVEAL_BLOCK, 'Log', "'hello'") as { data: { config: Record<string, unknown> } }
  log.data.config.secret_masking = 'reveal'
  const testId = await createValidTest(request, {
    name: `zz-masking-reread-${randomUUID().slice(0, 8)}`,
    nodes: [log as unknown as Record<string, unknown>],
    edges: [startEdge(REVEAL_BLOCK)],
  })
  const validation = await validateTest(request, testId, 'run')
  expect(validation.errors, JSON.stringify(validation.errors)).toEqual([])
  return testId
}

async function setMasking(request: APIRequestContext, flags: Record<string, boolean>): Promise<void> {
  const resp = await request.put(`${BACKEND_URL}/settings/secret-masking`, { data: flags })
  expect(resp.ok(), `PUT /settings/secret-masking failed: ${resp.status()}`).toBeTruthy()
}

test.describe('V-MASKING-REREAD: the masking settings are read again after a failed start-up read', () => {
  let testId = ''

  test.beforeEach(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    await setMasking(request, ALL_MASKED)
    testId = await seedRevealTest(request)
  })

  test.afterEach(async ({ request }) => {
    try {
      await setMasking(request, ALL_MASKED)
    } finally {
      await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
      if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
    }
  })

  test('WAVE not answering at start: once the connection comes back, the run output reveal the admin turned on applies without a reload', async ({
    page,
    request,
  }) => {
    await test.step('with run output masked, the Always reveal Log shows the amber badge', async () => {
      await openTest(page, testId)
      await expect(revealBadge(page)).toBeVisible()
    })

    await setMasking(request, { run_output: true })
    const maskingReads = countApiFetches(page, MASKING_READ)
    await page.route(BACKEND_CALLS, (route) =>
      route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'be_offline', message: `Cannot reach the backend at ${BACKEND_URL}` },
        }),
      }),
    )
    await page.goto('/dashboard')

    await test.step('the start-up read fails and says so; the app is offline', async () => {
      await expect(maskingToast(page)).toHaveCount(1)
      await expect(offlineBanner(page)).toBeVisible({ timeout: 10_000 })
    })

    const readsWhileDown = maskingReads()
    await page.unroute(BACKEND_CALLS)
    // The app's own health probe, every 5 seconds, brings the connection back.
    await expect(offlineBanner(page)).toBeHidden({ timeout: 20_000 })

    await test.step('the connection coming back reads the masking settings again', async () => {
      await expect
        .poll(maskingReads, { timeout: 10_000, message: 'a masking settings read after the reconnection' })
        .toBeGreaterThan(readsWhileDown)
    })

    await test.step('the Workbench, opened from the sidebar, applies the run output reveal', async () => {
      await page.getByRole('link', { name: 'Workbench', exact: true }).click()
      await waitForCanvasLoad(page)
      await expect(page.locator(`[data-testid="workflow-node-${REVEAL_BLOCK}"]`)).toBeVisible()
      await expect(revealBadge(page), 'a system-wide reveal leaves no per-Block badge').toHaveCount(0)
    })
  })
})
