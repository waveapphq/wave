/** V-DELETED-PICKS-01: the look of the window that names what was deleted, after Run and in a past run (REQ-5.2.1.28, REQ-5.2.1.40). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../helpers/config'
import { exec } from '../../helpers/exec'
import { expectCut, expectNear, rectOf } from '../../helpers/list-fields'
import { LOCAL_ENVIRONMENT_ID } from '../../helpers/seed-execution'
import { waitForTooltipText } from '../../helpers/tooltip-wait'
import { deleteEntities, seedQuickTest, seedRegression, seedSuite, startTrackedRun, waitForRunEnd } from '../../helpers/tracked-run'

const ENVIRONMENT = 'QA'
const REGRESSION = 'Web store release check'
const SUITE = 'Checkout and payments'
const TEST = 'Customer sign-in'
const LONG_TEST = 'Returning customer pays with a saved card and a big gift voucher'

interface SuiteSeed {
  name: string
  /** Each Test, true when it gets deleted. */
  tests: Record<string, boolean>
}

const SUITES: SuiteSeed[] = [
  {
    name: 'Customer account',
    tests: { [TEST]: false, 'Password reset': true, 'Update profile details': false, 'Two-step sign-in with an authenticator app': true, 'Close an account': false },
  },
  {
    name: SUITE,
    tests: {
      'Pay by card': false,
      [LONG_TEST]: true,
      'Refund an order': false,
      'Pay by bank transfer': true,
      'Pay on delivery': false,
      'Declined card shows a clear message': true,
      'Apply a discount code': true,
      'Split a payment between two cards': true,
    },
  },
  {
    name: 'Product catalog',
    tests: { 'Search by product name': false, 'Filter by price': true, 'Compare two products': true, 'Out of stock product offers an email alert': true },
  },
  {
    name: 'Orders and delivery',
    tests: { 'Track a parcel': false, 'Change the delivery address': true, 'Return an item': true, 'Download an invoice': true, 'Choose a pickup point': true },
  },
  { name: 'Back office reports', tests: { 'Daily sales report': false, 'Low stock report': false } },
]
const deletedOf = (suite: SuiteSeed): string[] => Object.keys(suite.tests).filter((name) => suite.tests[name])

// The window, in px.
const WINDOW_WIDTH = 448
const EDGE = 25
const CIRCLE = 48
const BUTTON_GAP = 12
const LIST_MAX_HEIGHT = 256
// As painted in the dark theme.
const CIRCLE_FILL = [47, 32, 9]
const SUITE_ICON = 'rgb(245, 158, 11)'
const COLOR_TOLERANCE = 4

let made: { tests: string[]; suites: string[]; regressions: string[]; environments: string[]; runs: string[] }

const runWindow = (page: Page): Locator => page.getByTestId('run-dialog-content')
const warningOf = (page: Page): Locator => page.getByRole('alertdialog', { name: 'No Longer Available', exact: true })

async function remove(request: APIRequestContext, path: string): Promise<void> {
  const answer = await request.delete(`${BACKEND_URL}${path}`)
  expect(answer.ok(), `DELETE ${path}: ${answer.status()}`).toBeTruthy()
}

async function seedEnvironment(request: APIRequestContext): Promise<string> {
  const created = await request.post(`${BACKEND_URL}/environments/`, { data: { name: ENVIRONMENT, description: '' } })
  expect(created.ok(), `POST /environments ${ENVIRONMENT}: ${created.status()}`).toBeTruthy()
  const rows = (await (await request.get(`${BACKEND_URL}/environments/names`)).json()).data as Array<{ id: string; name: string }>
  const { id } = rows.find((row) => row.name === ENVIRONMENT)!
  made.environments.push(id)
  return id
}

/** Makes the Suite and its Tests; answers the id of each Test by its name. */
async function seedSuiteOf(request: APIRequestContext, name: string, tests: string[]): Promise<{ suiteId: string; ids: Record<string, string> }> {
  const ids: Record<string, string> = {}
  for (const one of tests) {
    ids[one] = await seedQuickTest(request, one)
    made.tests.push(ids[one])
  }
  const suiteId = await seedSuite(request, name, Object.values(ids))
  made.suites.push(suiteId)
  return { suiteId, ids }
}

/** Opens the Run window from a row of the list and picks the Environment. */
async function openFromList(page: Page, list: 'tests' | 'suites' | 'regressions', id: string): Promise<Locator> {
  await page.goto(`/${list}`)
  await page.locator(`tr[data-row-id="${id}"]`).getByTestId(list === 'tests' ? 'action-run' : 'row-action-run').click()
  const win = runWindow(page)
  await expect(win).toBeVisible()
  const row = win.getByRole('button', { name: ENVIRONMENT, exact: true })
  await row.click()
  await expect(row).toHaveAttribute('aria-current', 'true')
  await expect(win.getByTestId('run-dialog-run')).toBeEnabled()
  return win
}

function paintedFill(target: Locator): Promise<number[]> {
  return target.evaluate((el) => {
    const layers: string[] = []
    for (let at: Element | null = el; at; at = at.parentElement) layers.unshift(getComputedStyle(at).backgroundColor)
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    for (const color of layers) {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
    }
    return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3)
  })
}

/** The window as drawn: centered, the amber triangle in its circle, title, line, then the buttons with the focus on the last. */
async function expectWarning(page: Page, line: string, buttons: string[]): Promise<Locator> {
  const warning = warningOf(page)
  await expect(warning, line).toBeVisible()
  await expect(warning.getByText(line, { exact: true })).toBeVisible()
  await expect(warning.getByRole('button')).toHaveText(buttons)
  await expect(warning.getByRole('button').last(), 'the last button has the focus').toBeFocused()

  const box = await rectOf(warning, 'the window')
  const view = page.viewportSize()!
  const middle = box.x + box.width / 2
  expectNear(box.width, WINDOW_WIDTH, 'the width of the window')
  expectNear(middle, view.width / 2, 'centered from left to right')
  expectNear(box.y + box.height / 2, view.height / 2, 'centered from top to bottom')

  const circle = warning.locator('svg.lucide-triangle-alert').locator('..')
  const round = await rectOf(circle, 'the circle of the triangle')
  expectNear(round.width, CIRCLE, 'the circle: width')
  expectNear(round.height, CIRCLE, 'the circle: height')
  expectNear(round.x + CIRCLE / 2, middle, 'the circle stands in the middle')
  expectNear(round.y, box.y + EDGE, 'the circle stands at the top')
  const fill = await paintedFill(circle)
  CIRCLE_FILL.forEach((channel, at) => expectNear(fill[at], channel, `the circle is amber, channel ${at}`, COLOR_TOLERANCE))

  const title = warning.getByRole('heading', { name: 'No Longer Available', exact: true })
  const heading = await rectOf(title, 'the title')
  const text = await rectOf(warning.getByText(line, { exact: true }), 'the line')
  const last = await rectOf(warning.getByRole('button').last(), 'the last button')
  await expect(title).toHaveCSS('text-align', 'center')
  await expect(warning.getByText(line, { exact: true })).toHaveCSS('text-align', 'center')
  expect(heading.y, 'the title stands below the circle').toBeGreaterThanOrEqual(round.y + round.height)
  expect(text.y, 'the line stands below the title').toBeGreaterThanOrEqual(heading.y + heading.height)
  expect(last.y, 'the buttons stand below the line').toBeGreaterThanOrEqual(text.y + text.height)
  expectNear(last.y + last.height, box.y + box.height - EDGE, 'the buttons stand at the bottom')
  return warning
}

/** Cancel and Select New stand at the right, 12 px apart. */
async function expectTwoAtTheRight(warning: Locator): Promise<void> {
  const box = await rectOf(warning, 'the window')
  const cancel = await rectOf(warning.getByRole('button', { name: 'Cancel', exact: true }), 'Cancel')
  const select = await rectOf(warning.getByRole('button', { name: 'Select New', exact: true }), 'Select New')
  expectNear(select.x + select.width, box.x + box.width - EDGE, 'Select New stands at the right')
  expectNear(select.x - (cancel.x + cancel.width), BUTTON_GAP, 'the gap between the buttons')
}

async function expectOneInTheMiddle(warning: Locator): Promise<void> {
  const box = await rectOf(warning, 'the window')
  const button = await rectOf(warning.getByRole('button'), 'the one button')
  expectNear(button.x + button.width / 2, box.x + box.width / 2, 'the one button stands in the middle')
}

/** The bordered box of the list: its lines, its size, and whether its end is whole once scrolled there. */
function readList(warning: Locator): Promise<{ lines: string[]; height: number; hidden: number; endWhole: boolean; bullets: string[] }> {
  return warning.evaluate((root) => {
    const items = Array.from(root.querySelectorAll('li'))
    let box: HTMLElement = items[0].parentElement!
    while (box !== root && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement!
    const lines = box.innerText.split('\n').map((line) => line.trim()).filter(Boolean)
    const before = box.scrollTop
    box.scrollTop = box.scrollHeight
    const area = box.getBoundingClientRect()
    const end = items.at(-1)!.getBoundingClientRect()
    const endWhole = end.top >= area.top && end.bottom <= area.bottom
    box.scrollTop = before
    return {
      lines,
      height: area.height,
      hidden: box.scrollHeight - box.clientHeight,
      endWhole,
      bullets: Array.from(new Set(items.map((item) => getComputedStyle(item).listStyleType))),
    }
  })
}

test.beforeAll(() => {
  exec('./tests/e2e/scripts/reset.sh')
})

test.beforeEach(() => {
  test.setTimeout(90_000)
  made = { tests: [], suites: [], regressions: [], environments: [], runs: [] }
})

test.afterEach(async ({ request }) => {
  for (const id of made.runs) await request.delete(`${BACKEND_URL}/executions/${id}`).catch(() => undefined)
  await deleteEntities(request, made)
  for (const id of made.environments) await request.delete(`${BACKEND_URL}/environments/${id}`).catch(() => undefined)
})

test.describe('V-DELETED-PICKS-01: No Longer Available', () => {
  test('a Regression with many deleted Tests: a list by Suite that scrolls', async ({ page, request }) => {
    await seedEnvironment(request)
    const ids: Record<string, string> = {}
    for (const suite of SUITES) {
      Object.assign(ids, (await seedSuiteOf(request, suite.name, Object.keys(suite.tests))).ids)
    }
    const regressionId = await seedRegression(request, REGRESSION, made.suites)
    made.regressions.push(regressionId)

    const win = await openFromList(page, 'regressions', regressionId)
    await expect(win.getByTestId('run-dialog-selected-count')).toHaveText('24/24 tests in 5 suites')
    for (const name of SUITES.flatMap(deletedOf)) await remove(request, `/tests/${ids[name]}`)
    await win.getByTestId('run-dialog-run').click()

    const warning = await expectWarning(page, '14 Tests were deleted.', ['Cancel', 'Select New'])
    await expectTwoAtTheRight(warning)
    const hit = SUITES.filter((suite) => deletedOf(suite).length > 0)
    const list = await readList(warning)
    expect(list.lines, 'the Tests stand under their Suites, in order').toEqual(hit.flatMap((suite) => [suite.name, ...deletedOf(suite)]))
    expect(list.bullets).toEqual(['disc'])
    expectNear(list.height, LIST_MAX_HEIGHT, 'the highest list', 2)
    expect(list.hidden, 'the list goes on below').toBeGreaterThan(1)
    expect(list.endWhole, 'scrolling to the end shows the last Test whole').toBe(true)

    const icons = warning.locator('svg.lucide-folder-kanban')
    await expect(icons, 'each Suite has its icon').toHaveCount(hit.length)
    await expect(icons.first()).toHaveCSS('color', SUITE_ICON)
    const icon = await rectOf(icons.first(), 'the Suite icon')
    const name = await rectOf(warning.getByText(hit[0].name, { exact: true }), 'the Suite name')
    expect(name.x, 'the icon stands left of the name').toBeGreaterThanOrEqual(icon.x + icon.width)

    const long = warning.getByText(LONG_TEST, { exact: true })
    await expectCut(long, 'the long Test name')
    await long.hover()
    await waitForTooltipText(page, LONG_TEST, 'the whole Test name', 5_000)
  })

  test('a deleted Environment: one line and no list', async ({ page, request }) => {
    const environmentId = await seedEnvironment(request)
    const { suiteId } = await seedSuiteOf(request, SUITE, ['Pay by card', 'Refund an order'])
    const win = await openFromList(page, 'suites', suiteId)
    await remove(request, `/environments/${environmentId}`)
    await win.getByTestId('run-dialog-run').click()

    const warning = await expectWarning(page, 'Environment "QA" was deleted.', ['Cancel', 'Select New'])
    await expectTwoAtTheRight(warning)
    await expect(warning.getByRole('listitem')).toHaveCount(0)
  })

  test('a deleted Environment and Tests of a Suite: a plain list with no Suite name', async ({ page, request }) => {
    const environmentId = await seedEnvironment(request)
    const gone = ['Pay with a saved card and a gift voucher', 'Pay by bank transfer', 'Apply a discount code']
    const { suiteId, ids } = await seedSuiteOf(request, SUITE, ['Pay by card', gone[0], 'Refund an order', gone[1], 'Pay on delivery', gone[2]])
    const win = await openFromList(page, 'suites', suiteId)
    await remove(request, `/environments/${environmentId}`)
    for (const name of gone) await remove(request, `/tests/${ids[name]}`)
    await win.getByTestId('run-dialog-run').click()

    const warning = await expectWarning(page, 'Environment "QA" and 3 Tests were deleted.', ['Cancel', 'Select New'])
    await expectTwoAtTheRight(warning)
    const list = await readList(warning)
    expect(list.lines).toEqual(gone)
    expect(list.bullets).toEqual(['disc'])
    expect(list.hidden, 'three Tests need no scrolling').toBeLessThanOrEqual(1)
    await expect(warning.locator('svg.lucide-folder-kanban'), 'no Suite icon').toHaveCount(0)
  })

  test('the Regression itself deleted: one button in the middle', async ({ page, request }) => {
    await seedEnvironment(request)
    const { suiteId } = await seedSuiteOf(request, SUITE, ['Pay by card'])
    const regressionId = await seedRegression(request, REGRESSION, [suiteId])
    made.regressions.push(regressionId)
    const win = await openFromList(page, 'regressions', regressionId)
    await remove(request, `/regressions/${regressionId}`)
    await win.getByTestId('run-dialog-run').click()

    const warning = await expectWarning(page, `Regression "${REGRESSION}" was deleted.`, ['Back to Regressions'])
    await expectOneInTheMiddle(warning)
    await expect(warning.getByRole('listitem')).toHaveCount(0)
  })

  test('the Test itself deleted: one button in the middle, over the one-column window', async ({ page, request }) => {
    await seedEnvironment(request)
    const testId = await seedQuickTest(request, TEST)
    made.tests.push(testId)
    const win = await openFromList(page, 'tests', testId)
    await remove(request, `/tests/${testId}`)
    await win.getByTestId('run-dialog-run').click()

    const warning = await expectWarning(page, `Test "${TEST}" was deleted.`, ['Back to Tests'])
    await expectOneInTheMiddle(warning)
  })

  test('Open in Workbench in a past run of a deleted Test: OK in the middle', async ({ page, request }) => {
    const testId = await seedQuickTest(request, TEST)
    made.tests.push(testId)
    const runId = await startTrackedRun(request, 'test', testId, LOCAL_ENVIRONMENT_ID)
    made.runs.push(runId)
    expect(await waitForRunEnd(request, runId)).toBe('passed')
    await remove(request, `/tests/${testId}`)

    await page.goto(`/executions/history/${runId}`)
    const open = page.getByRole('button', { name: 'Open in Workbench', exact: true })
    await expect(open).toBeEnabled()
    await open.click()
    const warning = await expectWarning(page, `Test "${TEST}" was deleted.`, ['OK'])
    await expectOneInTheMiddle(warning)
  })
})
