/** V-EXEC-REGRESSION-HEADER-01: Expand All and Collapse All in the header of a Regression run's table (REQ-5.2.1.40). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../helpers/config'
import { exec } from '../../helpers/exec'
import { expectNear, rectOf } from '../../helpers/list-fields'
import { LOCAL_ENVIRONMENT_ID } from '../../helpers/seed-execution'
import { waitForTooltipText } from '../../helpers/tooltip-wait'
import { deleteEntities, seedQuickTest, seedRegression, seedSuite, startTrackedRun, waitForRunEnd } from '../../helpers/tracked-run'

const REGRESSION = 'Web store release check'
const SUITES: Record<string, string[]> = {
  'Customer account': ['Customer sign-in', 'Password reset', 'Close an account'],
  'Checkout and payments': ['Pay by card', 'Pay with a gift card', 'Refund an order'],
  'Product catalog': ['Search by name', 'Filter by price'],
}
const SUITE_NAMES = Object.keys(SUITES)
const ICON = 16
// The two icons stand close together, and a Test name a little right of the Suite names.
const ICONS_APART = 24
const TEST_INDENT = 8

const made = { tests: [] as string[], suites: [] as string[], regressions: [] as string[] }
let runId = ''

const header = (page: Page): Locator => page.getByRole('columnheader').first()
const expandAll = (page: Page): Locator => header(page).getByRole('button', { name: 'Expand All', exact: true })
const collapseAll = (page: Page): Locator => header(page).getByRole('button', { name: 'Collapse All', exact: true })
const suiteRows = (page: Page): Locator => page.locator('tr[data-row-id^="suite-"]')
const testRows = (page: Page): Locator => page.locator('tr[data-row-id^="test-"]')
const nameIn = (rows: Locator): Locator => rows.getByTestId('regression-suite-toggle')

/** Where the drawn text starts, from the left of the page. */
function textLeft(target: Locator, text: string): Promise<number> {
  return target.evaluate((el, wanted) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      if (walker.currentNode.textContent?.trim() !== wanted) continue
      const range = document.createRange()
      range.selectNodeContents(walker.currentNode)
      return range.getBoundingClientRect().left
    }
    throw new Error(`no text "${wanted}"`)
  }, text)
}

const middleOf = async (target: Locator, what: string): Promise<number> => {
  const { x, width } = await rectOf(target, what)
  return x + width / 2
}

/** The middle between the icons over the chevrons, and Name over the Suite names. */
async function expectAligned(page: Page): Promise<void> {
  const icons = [expandAll(page).locator('svg'), collapseAll(page).locator('svg')]
  for (const icon of icons) {
    const box = await rectOf(icon, 'a header icon')
    expectNear(box.width, ICON, 'the icon: width')
    expectNear(box.height, ICON, 'the icon: height')
  }
  const [left, right] = [await middleOf(icons[0], 'Expand All'), await middleOf(icons[1], 'Collapse All')]
  expect(right, 'Collapse All stands right of Expand All').toBeGreaterThan(left)
  expect(right - left, 'the two stand close together').toBeLessThanOrEqual(ICONS_APART)
  const name = await textLeft(header(page), 'Name')
  const end = await rectOf(collapseAll(page), 'Collapse All')
  expect(name, 'Name stands right of the icons').toBeGreaterThanOrEqual(end.x + end.width)

  for (const [at, suite] of SUITE_NAMES.entries()) {
    const row = suiteRows(page).nth(at)
    const chevron = await middleOf(nameIn(row).locator('svg'), `the chevron of ${suite}`)
    expectNear((left + right) / 2, chevron, `the middle of the icons over the chevron of ${suite}`)
    expectNear(name, await textLeft(row, suite), `Name over ${suite}`)
  }
  await expect(header(page).locator('svg'), 'no sort arrow').toHaveCount(2)
}

/** The pointer on the button, on or off, shows its name. */
async function expectTooltip(page: Page, button: Locator, name: string): Promise<void> {
  const { x, y, width, height } = await rectOf(button, name)
  await page.mouse.move(x + width / 2, y + height / 2)
  await waitForTooltipText(page, name, `the tooltip of ${name}`, 5_000)
}

test.beforeAll(async ({ request }) => {
  test.setTimeout(90_000)
  exec('./tests/e2e/scripts/reset.sh')
  for (const [name, tests] of Object.entries(SUITES)) {
    const ids: string[] = []
    for (const one of tests) ids.push(await seedQuickTest(request, one))
    made.tests.push(...ids)
    made.suites.push(await seedSuite(request, name, ids))
  }
  made.regressions.push(await seedRegression(request, REGRESSION, made.suites))
  runId = await startTrackedRun(request, 'regression', made.regressions[0], LOCAL_ENVIRONMENT_ID)
  expect(await waitForRunEnd(request, runId, 60_000)).toBe('passed')
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/executions/${runId}`).catch(() => undefined)
  await deleteEntities(request, made)
})

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/executions/${runId}`)
  await expect(nameIn(suiteRows(page)), 'the Suites stand in run order').toHaveText(SUITE_NAMES)
  await expect(testRows(page), 'every Suite is closed at first').toHaveCount(0)
})

test('V-EXEC-REGRESSION-HEADER-01: Suites closed, Expand All on and Collapse All off', async ({ page }) => {
  await expect(expandAll(page)).toBeEnabled()
  await expect(collapseAll(page)).toBeDisabled()
  await expectAligned(page)
  await expectTooltip(page, expandAll(page), 'Expand All')
  await expectTooltip(page, collapseAll(page), 'Collapse All')
})

test('V-EXEC-REGRESSION-HEADER-01: Suites open, Expand All off and Collapse All on', async ({ page }) => {
  await expect(expandAll(page), 'Expand All is in the header').toBeEnabled()
  await expandAll(page).click()
  await expect(nameIn(testRows(page))).toHaveText(Object.values(SUITES).flat())
  await expect(expandAll(page)).toBeDisabled()
  await expect(collapseAll(page)).toBeEnabled()
  await expectAligned(page)
  const suite = await textLeft(suiteRows(page).first(), SUITE_NAMES[0])
  const first = SUITES[SUITE_NAMES[0]][0]
  expectNear((await textLeft(testRows(page).first(), first)) - suite, TEST_INDENT, 'a Test name right of its Suite name')
})
