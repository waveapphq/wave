/** V-SETTINGS-ADDRESS: a mistyped Settings address shows Page Not Found, and each real one opens its page (REQ-5.2.1.5). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'

const MISTYPED = ['/settings/enviroments', '/settings/mcpx', '/settings/network/foo', '/settings/network/proxy/foo']

/** A page under an entry that has none. */
const UNDER_A_PAGE = ['/settings/general/foo', '/settings/environments/foo', '/settings/network/ssh-hosts/foo']

/** Each address WAVE itself writes or keeps, and the menu entry that is then current. */
const REAL: Array<[address: string, entry: string]> = [
  ['/settings', 'general-logging'],
  ['/settings/general', 'general-logging'],
  ['/settings/general/logging', 'general-logging'],
  ['/settings/general/workbench', 'general-workbench'],
  ['/settings/general/time-zone', 'general-time-zone'],
  ['/settings/general/secret-masking', 'general-secret-masking'],
  ['/settings/environments', 'environments'],
  ['/settings/variables', 'variables'],
  ['/settings/network', 'network-ssh-hosts'],
  ['/settings/network/ssh-hosts', 'network-ssh-hosts'],
  ['/settings/network/certificates', 'network-certificates'],
  ['/settings/network/proxy', 'network-proxy-setup'],
  ['/settings/network/proxy/setup', 'network-proxy-setup'],
  ['/settings/network/proxy/blocks', 'network-proxy-blocks'],
  ['/settings/mcp', 'mcp'],
  ['/settings/server', 'server'],
  ['/settings/backup', 'backup'],
  ['/settings/about', 'about'],
]

/** The color normal text has on this page. */
const textColor = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const probe = document.createElement('p')
    probe.className = 'text-foreground'
    document.body.append(probe)
    const { color } = getComputedStyle(probe)
    probe.remove()
    return color
  })

test.describe('V-SETTINGS-ADDRESS: the address picks the Settings page exactly', () => {
  for (const address of MISTYPED) {
    test(`${address} shows Page Not Found`, async ({ page }) => {
      await page.goto('/settings')
      await expect(page.getByTestId('settings-page')).toBeVisible()

      await page.goto(address)
      await expect(page.getByRole('heading', { name: 'Page Not Found', exact: true })).toBeVisible()
      await expect(page.getByText(address, { exact: true }), 'the mistyped address stands in its box').toBeVisible()
      await expect(page.getByTestId('settings-page'), 'no Settings page opens under it').toHaveCount(0)
      await expect(page).toHaveURL(new RegExp(`${address}$`))

      await page.getByRole('link', { name: 'Go to Dashboard', exact: true }).click()
      await expect(page.getByTestId('dashboard-page')).toBeVisible()
    })
  }

  test('the title of Page Not Found has the normal heading color', async ({ page }) => {
    await page.goto('/no-such-page')
    const title = page.getByRole('heading', { name: 'Page Not Found', exact: true })
    await expect(title).toBeVisible()
    await expect(title).toHaveCSS('color', await textColor(page))
  })

  test('an unknown page under a Settings page shows Page Not Found', async ({ page }) => {
    for (const address of UNDER_A_PAGE) {
      await test.step(address, async () => {
        await page.goto(address)
        await expect(page.getByRole('heading', { name: 'Page Not Found', exact: true })).toBeVisible()
        await expect(page.getByText(address, { exact: true })).toBeVisible()
      })
    }
  })

  test('every real address, the group addresses included, opens its page', async ({ page }) => {
    for (const [address, entry] of REAL) {
      await test.step(address, async () => {
        await page.goto(address)
        await expect(page.getByTestId(`settings-nav-${entry}`)).toHaveAttribute('aria-current', 'page')
        await expect(page.getByRole('heading', { name: 'Page Not Found', exact: true })).toHaveCount(0)
        await expect(page).toHaveURL(new RegExp(`${address}$`))
      })
    }
  })
})
