/** V-SSH-HOST-POLICY-REREAD-FUNCTIONAL: a placed SSH Session Open takes the admin's host key policy after a failed start-up read (REQ-4.5.14). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher, countApiFetches, failApiRoute } from '../../../helpers/api-route'
import { dragPaletteItemToCanvas, waitForCanvasLoad } from '../../../helpers/canvas'
import { addsOneBlock, choiceTrigger, setHostKeyDefault } from '../../../helpers/choice-tls'
import { BACKEND_PORT, BACKEND_URL } from '../../../helpers/config'
import { openGroup } from '../../../helpers/list-fields'
import { resetNetworkSettings } from '../../../helpers/network-settings'
import { openNodeSheet } from '../../../helpers/workbench'

const POLICY_READ = apiPathMatcher('/network/ssh-hosts/policy')
const HOSTS_READ = apiPathMatcher('/network/ssh-hosts')
// Every backend call, through the frontend proxy or straight to the backend port.
const BACKEND_CALLS = new RegExp(`^https?://[^/]+(?::${BACKEND_PORT}/|/api/)`)
const SSH_SESSION_OPEN = { term: 'SSH Session Open', testId: 'palette-item-ssh-session-open' }
const POLICY_TOAST = 'Could Not Load Host Key Policy'

const policyToast = (page: Page): Locator => page.locator('[data-toast]').filter({ hasText: POLICY_TOAST })
const offlineBanner = (page: Page): Locator => page.locator('output').filter({ hasText: 'Backend offline. Reconnecting…' })

/** Open the Workbench from the sidebar, so the app is not loaded again, and drop an SSH Session Open. */
async function placeSshSessionOpen(page: Page): Promise<Locator> {
  await page.getByTestId('sidebar').getByRole('link', { name: 'Workbench', exact: true }).click()
  await waitForCanvasLoad(page)
  const id = await addsOneBlock(page, () => dragPaletteItemToCanvas(page, SSH_SESSION_OPEN, { x: 420, y: 320 }))
  const sheet = await openNodeSheet(page, page.locator(`[data-testid="workflow-node-${id}"]`))
  await openGroup(sheet, 'Advanced')
  return choiceTrigger(sheet, 'host_key_verification')
}

test.describe('V-SSH-HOST-POLICY-REREAD-FUNCTIONAL: the host key policy is read again after a failed start-up read', () => {
  test.beforeEach(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    await resetNetworkSettings(BACKEND_URL)
    await setHostKeyDefault(request, 'strict')
  })

  test.afterEach(async ({ request }) => {
    try {
      await resetNetworkSettings(BACKEND_URL)
    } finally {
      await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    }
  })

  test('WAVE not answering at start: once the connection comes back, a placed SSH Session Open takes Strict', async ({
    page,
  }) => {
    const policyReads = countApiFetches(page, POLICY_READ)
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
      await expect(policyToast(page)).toHaveCount(1)
      await expect(offlineBanner(page)).toBeVisible({ timeout: 10_000 })
    })

    const readsWhileDown = policyReads()
    await page.unroute(BACKEND_CALLS)
    // The app's own health probe, every 5 seconds, brings the connection back.
    await expect(offlineBanner(page)).toBeHidden({ timeout: 20_000 })

    await test.step('the connection coming back reads the policy again', async () => {
      await expect
        .poll(policyReads, { timeout: 10_000, message: 'a policy read after the reconnection' })
        .toBeGreaterThan(readsWhileDown)
    })

    await test.step('a newly placed SSH Session Open holds Strict', async () => {
      await expect(await placeSshSessionOpen(page)).toHaveText('Strict')
    })
  })

  test('a failed start-up read, then the SSH Hosts page: a placed SSH Session Open takes the policy the page read', async ({
    page,
  }) => {
    await failApiRoute(page, POLICY_READ, { detail: 'E2E policy read failure' })
    await page.goto('/dashboard')
    await expect(policyToast(page)).toHaveCount(1)

    await test.step('Settings > Network > SSH Hosts reads the policy', async () => {
      const hostsRead = page.waitForResponse(
        (response) => response.request().method() === 'GET' && HOSTS_READ(new URL(response.url())),
      )
      await page.getByRole('link', { name: 'Settings', exact: true }).click()
      await page.getByRole('button', { name: 'Network', exact: true }).click()
      await page.locator('[data-testid="settings-nav-network-ssh-hosts"]').click()
      const answer = await hostsRead
      expect(answer.ok(), 'GET /network/ssh-hosts answered').toBeTruthy()
      expect((await answer.json()).policy?.default_block_action).toBe('strict')
    })

    await test.step('a newly placed SSH Session Open holds Strict', async () => {
      await expect(await placeSshSessionOpen(page)).toHaveText('Strict')
    })
  })
})
