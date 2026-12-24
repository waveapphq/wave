/** V-LAYOUT-PAGE-SIZE: every table keeps its entries per page in the tab, and an address that holds one wins (REQ-5.2.1.50, SHELL-9). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { openGeneralFromMenu } from '../../../helpers/general-settings'
import { leaveAndGoBack, reloadPage } from '../../../helpers/layout-kept'
import { cleanUpListSeeds, newListSeeds, seedListSuite, seedListTest, seedToken } from '../../../helpers/list-seed'
import { SSH_HOST_KEY } from '../../../helpers/network-settings'

// One more than the 25 rows a list page shows at first.
const TESTS = 26

const seeds = newListSeeds()
const TOKEN = seedToken('zz-page-size')
const HOST = `${TOKEN}.example.test`
let suiteId = ''
let otherSuiteId = ''

test.beforeAll(async ({ request }) => {
  const testIds: string[] = []
  for (let n = 1; n <= TESTS; n++) testIds.push(await seedListTest(request, seeds, `${TOKEN} test ${String(n).padStart(2, '0')}`))
  suiteId = await seedListSuite(request, seeds, `${TOKEN} suite`, testIds)
  otherSuiteId = await seedListSuite(request, seeds, `${TOKEN} other suite`, testIds)
  const trusted = await request.patch(`${BACKEND_URL}/network/ssh-hosts`, {
    data: { add: [{ host: HOST, port: 22, key_type: 'ED25519', key: SSH_HOST_KEY }] },
  })
  expect(trusted.ok(), `trust one host so its table has a row: ${trusted.status()} ${await trusted.text()}`).toBeTruthy()
})

test.afterAll(async ({ request }) => {
  await cleanUpListSeeds(request, seeds)
  const view = await (await request.get(`${BACKEND_URL}/network/ssh-hosts`)).json()
  const mine = (view.hosts as Array<{ id: string; host: string }>).filter((row) => row.host === HOST).map((row) => row.id)
  const removed = await request.patch(`${BACKEND_URL}/network/ssh-hosts`, { data: { remove: mine } })
  expect(removed.ok(), `the seeded host is removed: ${removed.status()}`).toBeTruthy()
})

const pageSize = (page: Page): Locator => page.getByTestId('page-size-selector')
const sidebarLink = (page: Page, name: string): Locator =>
  page.getByTestId('sidebar').getByRole('link', { name, exact: true })

async function pickPageSize(page: Page, size: number): Promise<void> {
  await pageSize(page).click()
  await page.getByRole('option', { name: String(size), exact: true }).click()
  await expect(pageSize(page)).toHaveText(String(size))
}

test.describe('V-LAYOUT-PAGE-SIZE: entries per page are kept in the tab', () => {
  test('the Tests list keeps its size when it is left by the menu; the Suites list keeps its own, an address wins, and a new tab starts at 25', async ({
    page,
  }) => {
    const rows = page.getByTestId('test-row')
    await page.goto('/tests')
    await expect(pageSize(page)).toHaveText('25')
    await expect(rows, 'the first page').toHaveCount(25)
    await pickPageSize(page, 50)
    await expect.poll(() => rows.count(), { message: 'the page holds every seeded Test' }).toBeGreaterThanOrEqual(TESTS)

    await sidebarLink(page, 'Suites').click()
    await expect(page.getByTestId('suites-page')).toBeVisible()
    await expect(pageSize(page), 'the Suites list keeps its own size').toHaveText('25')
    await sidebarLink(page, 'Tests').click()
    await expect(page.getByTestId('tests-page')).toBeVisible()
    await expect(pageSize(page), 'the Tests list after the menu').toHaveText('50')
    await expect.poll(() => rows.count(), { message: 'and its rows' }).toBeGreaterThanOrEqual(TESTS)

    await page.goto('/tests')
    await expect(pageSize(page), 'the Tests list after a page load with no size in the address').toHaveText('50')

    await page.goto('/tests?pageSize=10')
    await expect(pageSize(page), 'the size in the address wins').toHaveText('10')
    await expect(rows).toHaveCount(10)

    const tab = await page.context().newPage()
    await tab.goto('/tests')
    await expect(pageSize(tab), 'a new tab starts at the default').toHaveText('25')
    await tab.close()
  })

  test('SSH Hosts keeps its size after another Settings page, after a leave and after a reload', async ({ page }) => {
    const table = page.getByTestId('trusted-hosts-table')
    await page.goto('/settings/network/ssh-hosts')
    await expect(pageSize(page)).toHaveText('10')
    await pickPageSize(page, 50)

    await openGeneralFromMenu(page, 'Logging')
    await expect(table).toHaveCount(0)
    await page.getByTestId('settings-nav-network-ssh-hosts').click()
    await expect(pageSize(page), 'after another Settings page').toHaveText('50')
    await leaveAndGoBack(page, table)
    await expect(pageSize(page), 'after leaving Settings').toHaveText('50')
    await reloadPage(page, table)
    await expect(pageSize(page), 'after a reload').toHaveText('50')
  })

  test("a Suite's Tests table keeps its size, the same for every Suite", async ({ page }) => {
    const ready = page.getByTestId('suite-detail-page')
    const rows = page.getByTestId('test-row')
    await page.goto(`/suites/${suiteId}`)
    await expect(pageSize(page)).toHaveText('25')
    await expect(rows).toHaveCount(25)
    await pickPageSize(page, 50)
    await expect(rows).toHaveCount(TESTS)

    await leaveAndGoBack(page, ready)
    await expect(pageSize(page), 'after leaving').toHaveText('50')
    await expect(rows).toHaveCount(TESTS)
    await reloadPage(page, ready)
    await expect(pageSize(page), 'after a reload').toHaveText('50')
    await page.goto(`/suites/${otherSuiteId}`)
    await expect(pageSize(page), 'another Suite').toHaveText('50')
    await expect(rows).toHaveCount(TESTS)
  })
})
