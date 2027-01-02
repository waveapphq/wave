/** V-RUN-WINDOW-LAYOUT: the size, column line and lists of the Run window, the Profile windows on a low screen, and windows that close at once (REQ-5.2.1.6). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../helpers/config'
import { exec } from '../../helpers/exec'
import { dragBy } from '../../helpers/layout-kept'
import { expectInside, expectNear, expectUncovered, rectOf } from '../../helpers/list-fields'
import { openProfileCreateDialog, readProfile, seedProfile } from '../../helpers/profiles'
import { seedQuickTest, seedRegression, seedSuite } from '../../helpers/tracked-run'

const TEST_COUNT = 30
const LONG_TEST = 'Collect orders from the partner API and match them with the stock'.slice(0, 64)
const LONG_ENVIRONMENT = 'Partner Sandbox - Payment Gateway and Refunds, second data center'.slice(0, 64)
const ENVIRONMENTS = [
  'Acceptance',
  'Demo',
  'Development',
  'Disaster Recovery',
  'Integration',
  'Load Test',
  LONG_ENVIRONMENT,
  'Performance',
  'Preview',
  'Production',
  'QA Lab',
  'Release Candidate',
  'Sandbox',
  'Security',
  'Staging',
  'Training',
]
const SUITE = 'Run window suite'
const REGRESSION = 'Run window regression'
const PROFILE = 'Orders database'

// The window, its columns at first and at their limits, in px.
const WINDOW = { width: 960, height: 680 }
const ENVIRONMENT_COLUMN = 280
const ENVIRONMENT_MIN = 200
const TESTS_MIN = 320
const COLUMN_TOLERANCE = 3
const SCREEN_SHARE = 0.9
// The Profile windows leave 32 px of the 600 px low screen, as a share of it.
const SHARED_LIMIT = (600 - 32) / 600

let seeded: { suiteId: string; regressionId: string }

const windowOf = (page: Page): Locator => page.getByTestId('run-dialog-content')
const lineOf = (page: Page): Locator =>
  windowOf(page).getByRole('separator', { name: 'Resize Environment column', exact: true })
const listOf = (page: Page, list: 'environments' | 'tests'): Locator =>
  windowOf(page).getByTestId(list === 'environments' ? 'environments-scroll-area' : 'run-dialog-test-scroll-area')

const RUNS = {
  Suite: { path: () => `/suites/${seeded.suiteId}`, button: 'suite-run-btn' },
  Regression: { path: () => `/regressions/${seeded.regressionId}`, button: 'regression-run-btn' },
} as const
type RunKind = keyof typeof RUNS

async function openRunWindow(page: Page, kind: RunKind): Promise<Locator> {
  await page.goto(RUNS[kind].path())
  await page.getByTestId(RUNS[kind].button).click()
  const win = windowOf(page)
  await expect(page.getByRole('dialog', { name: `Run ${kind}`, exact: true })).toBeVisible()
  await expect(win.getByRole('button', { name: 'Training', exact: true })).toHaveCount(1)
  await expect(win.getByTestId('run-dialog-test-item').first()).toBeVisible()
  return win
}

/** The widths of the two columns the line stands between. */
async function columns(page: Page): Promise<{ environments: number; tests: number }> {
  const win = await rectOf(windowOf(page), 'the Run window')
  const line = await rectOf(lineOf(page), 'the column line')
  return { environments: line.x - win.x, tests: win.x + win.width - (line.x + line.width) }
}

async function expectSize(page: Page, width: number, height: number, what: string): Promise<void> {
  const box = await rectOf(windowOf(page), what)
  expectNear(box.width, width, `${what}: width`)
  expectNear(box.height, height, `${what}: height`)
  const view = page.viewportSize()!
  expectNear(box.x + box.width / 2, view.width / 2, `${what}: centered from left to right`)
  expectNear(box.y + box.height / 2, view.height / 2, `${what}: centered from top to bottom`)
}

/** The list scrolls this way, shows its bar under the pointer, and brings the end of `row` into view, uncut. */
async function expectScrolls(page: Page, list: Locator, way: 'down' | 'sideways', row: Locator, what: string): Promise<void> {
  const view = list.locator('[data-radix-scroll-area-viewport]')
  const room = await view.evaluate((el) => ({
    down: el.scrollHeight - el.clientHeight,
    sideways: el.scrollWidth - el.clientWidth,
  }))
  expect(room[way], `${what}: there is more to see`).toBeGreaterThan(1)
  await list.hover()
  await expect(
    list.locator(`:scope > [data-orientation="${way === 'down' ? 'vertical' : 'horizontal'}"]`),
    `${what}: the bar shows`,
  ).toBeVisible()
  if (way === 'down') await view.evaluate((el) => el.scrollTo({ top: el.scrollHeight, left: 0 }))
  else await view.evaluate((el) => el.scrollTo({ left: el.scrollWidth }))
  const end = await row.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const { right, bottom } = range.getBoundingClientRect()
    const cut = [el, ...Array.from(el.querySelectorAll('*'))].some(
      (part) => getComputedStyle(part).textOverflow === 'ellipsis' && part.scrollWidth > part.clientWidth,
    )
    return { right, bottom, cut }
  })
  const box = await rectOf(view, what)
  expect(end.cut, `${what}: the name is not cut with an ellipsis`).toBe(false)
  if (way === 'down') expect(end.bottom, `${what}: the last row is in view`).toBeLessThanOrEqual(box.y + box.height + 1)
  else expect(end.right, `${what}: the end of the name is in view`).toBeLessThanOrEqual(box.x + box.width + 1)
  await view.evaluate((el) => el.scrollTo({ top: 0, left: 0 }))
}

/** The bordered box a window title stands in, and how it scrolls. */
async function boxAround(title: Locator): Promise<{ y: number; height: number; hidden: number }> {
  return title.evaluate((el) => {
    let box = el.parentElement!
    while (box.parentElement && Number.parseFloat(getComputedStyle(box).borderTopWidth) === 0) box = box.parentElement
    const scrollers = [box, ...Array.from(box.querySelectorAll('*'))].filter(
      (one) => one.contains(el) && /auto|scroll/.test(getComputedStyle(one).overflowY),
    )
    const { y, height } = box.getBoundingClientRect()
    return { y, height, hidden: Math.max(0, ...scrollers.map((one) => one.scrollHeight - one.clientHeight)) }
  })
}

/** From now on, note each window or backdrop that is still drawn after it was told to close. */
async function watchClosing(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: string[] = []
    ;(globalThis as unknown as { closingWindows: string[] }).closingWindows = seen
    new MutationObserver((records) => {
      for (const { target } of records) {
        const el = target as HTMLElement
        if (!el.isConnected || el.dataset.state !== 'closed') continue
        if (el.closest('[data-radix-popper-content-wrapper]')) continue
        const isWindow = /^(alert)?dialog$/.test(el.getAttribute('role') ?? '')
        const style = getComputedStyle(el)
        const isBackdrop = style.position === 'fixed' && el.getBoundingClientRect().width >= window.innerWidth
        if (isWindow || isBackdrop) seen.push(`${isWindow ? 'window' : 'backdrop'}: ${style.animationName}`)
      }
    }).observe(document.body, { attributes: true, attributeFilter: ['data-state'], subtree: true })
  })
}

async function expectClosedAtOnce(page: Page, win: Locator, what: string): Promise<void> {
  await expect(win).toHaveCount(0)
  const seen = await page.evaluate(() => (globalThis as unknown as { closingWindows: string[] }).closingWindows)
  expect(seen, `${what} goes at once, with its backdrop`).toEqual([])
}

async function openProfileEditor(page: Page): Promise<Locator> {
  await page.goto(`/profiles?search=${encodeURIComponent(PROFILE)}`)
  await page.getByTestId('profile-row').filter({ hasText: PROFILE }).getByTestId('action-edit').click()
  const dialog = page.getByRole('dialog', { name: 'Edit Profile', exact: true })
  await expect(dialog.locator('tbody tr[data-parameter-id]')).toHaveCount(2)
  return dialog
}

test.beforeAll(async ({ request }) => {
  test.setTimeout(120_000)
  exec('./tests/e2e/scripts/reset.sh')
  for (const name of ENVIRONMENTS) {
    const created = await request.post(`${BACKEND_URL}/environments/`, { data: { name, description: '' } })
    expect(created.ok(), `POST /environments ${name}: ${created.status()}`).toBeTruthy()
  }
  const testIds = [await seedQuickTest(request, LONG_TEST)]
  for (let at = 2; at <= TEST_COUNT; at += 1) {
    testIds.push(await seedQuickTest(request, `Order check ${String(at).padStart(2, '0')}`))
  }
  const suiteId = await seedSuite(request, SUITE, testIds)
  seeded = { suiteId, regressionId: await seedRegression(request, REGRESSION, [suiteId]) }

  const rows = (await (await request.get(`${BACKEND_URL}/environments/names`)).json()).data as Array<{ id: string; name: string }>
  expect(rows.map((row) => row.name).sort(), 'the seeded Environments read back').toEqual([...ENVIRONMENTS, 'Local'].sort())
  const values = { host: { type: 'string', secret: false, value: 'db-1' }, port: { type: 'integer', secret: false, value: '5432' } }
  const environmentValues = Object.fromEntries(
    ['Production', 'Staging'].map((name) => [rows.find((row) => row.name === name)!.id, values]),
  )
  const profile = await seedProfile(request, {
    name: PROFILE,
    description: 'Orders service',
    type: 'custom',
    environment_values: environmentValues,
  })
  expect(Object.keys((await readProfile(request, profile.id)).environment_values), 'the seeded Profile reads back').toHaveLength(2)
})

test.describe('V-RUN-WINDOW-LAYOUT: the Run window', () => {
  for (const kind of ['Suite', 'Regression'] as const) {
    test(`Run of a ${kind}: 960 by 680, no resize corner, a column line with its limits`, async ({ page }) => {
      const win = await openRunWindow(page, kind)
      await expectSize(page, WINDOW.width, WINDOW.height, 'the Run window')
      await expect(win.getByRole('button', { name: 'Resize dialog', exact: true }), 'no resize corner').toHaveCount(0)
      await expect(lineOf(page)).toBeVisible()
      expectNear((await columns(page)).environments, ENVIRONMENT_COLUMN, 'the Environment column at first', COLUMN_TOLERANCE)

      await dragBy(page, lineOf(page), 100, 0)
      expectNear((await columns(page)).environments, ENVIRONMENT_COLUMN + 100, 'the line follows the pointer', COLUMN_TOLERANCE)
      await dragBy(page, lineOf(page), -400, 0)
      expectNear((await columns(page)).environments, ENVIRONMENT_MIN, 'the narrowest Environment column', COLUMN_TOLERANCE)
      await dragBy(page, lineOf(page), 740, 0)
      expectNear((await columns(page)).tests, TESTS_MIN, 'the narrowest Tests column', COLUMN_TOLERANCE)

      const before = (await columns(page)).environments
      await lineOf(page).focus()
      await page.keyboard.press('ArrowLeft')
      await expect
        .poll(async () => (await columns(page)).environments, { message: 'the left arrow moves the line' })
        .toBeLessThan(before - 1)
      await expectSize(page, WINDOW.width, WINDOW.height, 'the window after the line moved')
      await expectInside(win.getByTestId('run-dialog-run'), win, 'Run')
    })

    test(`Run of a ${kind}: both lists scroll down and sideways, with whole names`, async ({ page }) => {
      const win = await openRunWindow(page, kind)
      const environment = win.getByRole('button', { name: LONG_ENVIRONMENT, exact: true })
      await expectScrolls(page, listOf(page, 'environments'), 'sideways', environment, 'the Environment list')
      const lastEnvironment = win.getByRole('button', { name: 'Training', exact: true })
      await expectScrolls(page, listOf(page, 'environments'), 'down', lastEnvironment, 'the Environment list')
      await expect(win.getByRole('button', { name: 'Manage Environments', exact: true })).toBeInViewport({ ratio: 1 })

      const tests = win.getByTestId('run-dialog-test-item')
      await expect(tests).toHaveCount(TEST_COUNT)
      await expectScrolls(page, listOf(page, 'tests'), 'down', tests.last().locator('label'), 'the test list')
      await dragBy(page, lineOf(page), 400, 0)
      await expectScrolls(page, listOf(page, 'tests'), 'sideways', win.getByText(LONG_TEST, { exact: true }), 'the test list')
      await expect(win.getByTestId('run-dialog-select-all')).toBeInViewport({ ratio: 1 })
    })
  }

  test('the column width is kept for the next opening and after a page load', async ({ page }) => {
    await openRunWindow(page, 'Suite')
    await expect(lineOf(page)).toBeVisible()
    await dragBy(page, lineOf(page), 120, 0)
    const { environments } = await columns(page)
    expectNear(environments, ENVIRONMENT_COLUMN + 120, 'the dragged column', COLUMN_TOLERANCE)

    await windowOf(page).getByTestId('run-dialog-cancel').click()
    await expect(windowOf(page)).toHaveCount(0)
    await page.getByTestId('suite-run-btn').click()
    await expect(lineOf(page)).toBeVisible()
    expectNear((await columns(page)).environments, environments, 'the column at the next opening', COLUMN_TOLERANCE)

    await openRunWindow(page, 'Regression')
    expectNear((await columns(page)).environments, environments, 'the column after a page load', COLUMN_TOLERANCE)
  })

  test('on a small screen the window takes 90 percent and keeps its columns and buttons', async ({ page }) => {
    for (const view of [
      { width: 1280, height: 600 },
      { width: 900, height: 700 },
    ]) {
      await test.step(`${view.width} by ${view.height}`, async () => {
        await page.setViewportSize(view)
        const win = await openRunWindow(page, 'Suite')
        await expectSize(
          page,
          Math.min(WINDOW.width, view.width * SCREEN_SHARE),
          Math.min(WINDOW.height, view.height * SCREEN_SHARE),
          'the window',
        )
        const { environments, tests } = await columns(page)
        expect(environments, 'the Environment column').toBeGreaterThanOrEqual(ENVIRONMENT_MIN - COLUMN_TOLERANCE)
        expect(tests, 'the Tests column').toBeGreaterThanOrEqual(TESTS_MIN - COLUMN_TOLERANCE)
        for (const name of ['run-dialog-cancel', 'run-dialog-run']) {
          await expect(win.getByTestId(name)).toBeInViewport({ ratio: 1 })
        }
      })
    }
  })

  test('the window of a single Test keeps its width and has no corner and no column line', async ({ page }) => {
    await page.goto(`/tests?search=${encodeURIComponent('Order check 02')}`)
    await page.getByTestId('test-row').getByTestId('action-run').click()
    const win = windowOf(page)
    await expect(win).toBeVisible()
    await expect(win.getByRole('button', { name: 'Resize dialog', exact: true }), 'no resize corner').toHaveCount(0)
    await expect(win.getByRole('separator', { name: 'Resize Environment column', exact: true })).toHaveCount(0)
    await expectSize(page, 400, 624, 'the window of a Test')
  })
})

test.describe('V-RUN-WINDOW-LAYOUT: the Profile windows', () => {
  for (const kind of ['Edit', 'Create'] as const) {
    test(`${kind} Profile on a low screen scrolls inside as a whole`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 600 })
      const dialog = kind === 'Edit' ? await openProfileEditor(page) : await openProfileCreateDialog(page)
      const title = dialog.getByRole('heading', { name: `${kind} Profile`, exact: true })
      const button = dialog.getByRole('button', { name: kind === 'Edit' ? 'Save Changes' : /^Create/ })
      const box = await boxAround(title)
      expect(box.height, 'the window is as high as the shared limit').toBeLessThanOrEqual(600 * SHARED_LIMIT + 1)
      expect(box.y, 'the window stands inside the screen').toBeGreaterThanOrEqual(0)
      expect(box.hidden, 'the window scrolls inside').toBeGreaterThan(1)
      await expect(button, 'the button is below the edge at first').not.toBeInViewport()

      await page.mouse.move(640, 300)
      await page.mouse.wheel(0, 2_000)
      await expect(button, 'scrolling reaches the button').toBeInViewport({ ratio: 1 })
      await expect(title, 'the title scrolls with the rest').not.toBeInViewport()
      const after = await boxAround(title)
      expect({ y: after.y, height: after.height }, 'the window itself does not move').toEqual({ y: box.y, height: box.height })
    })
  }

  test('Copy Values stands centered over the Profile window', async ({ page }) => {
    const dialog = await openProfileEditor(page)
    await dialog.getByRole('button', { name: /Copy Values/ }).click()
    const copy = page.getByRole('dialog', { name: 'Copy Values From', exact: true })
    await expect(copy).toBeVisible()
    await expect(copy, 'the shared blocking window').toHaveAttribute('aria-modal', 'true')
    const box = await rectOf(copy, 'Copy Values')
    const view = page.viewportSize()!
    expectNear(box.width, 384, 'the width of Copy Values')
    expectNear(box.x + box.width / 2, view.width / 2, 'centered from left to right')
    expectNear(box.y + box.height / 2, view.height / 2, 'centered from top to bottom')
    await expectUncovered(copy.getByRole('button', { name: 'Cancel', exact: true }), 'Cancel of Copy Values')
  })
})

test.describe('V-RUN-WINDOW-LAYOUT: closing', () => {
  test('windows and their backdrops go at once', async ({ page }) => {
    await test.step('an edit window', async () => {
      await page.goto(`/suites/${seeded.suiteId}`)
      await page.getByTestId('edit-details-btn').click()
      const details = page.getByTestId('edit-details-dialog')
      await expect(details).toBeVisible()
      await watchClosing(page)
      await details.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expectClosedAtOnce(page, details, 'the edit window')
    })

    await test.step('a question window', async () => {
      await page.getByTestId('suite-delete-btn').click()
      const question = page.getByTestId('delete-confirmation-dialog')
      await expect(question).toBeVisible()
      await question.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expectClosedAtOnce(page, question, 'the question window')
    })

    await test.step('the Run window', async () => {
      await page.getByTestId('suite-run-btn').click()
      const win = windowOf(page)
      await expect(win).toBeVisible()
      await win.getByTestId('run-dialog-cancel').click()
      await expectClosedAtOnce(page, win, 'the Run window')
    })

    await test.step('Copy Values, then Edit Profile', async () => {
      const dialog = await openProfileEditor(page)
      await watchClosing(page)
      await dialog.getByRole('button', { name: /Copy Values/ }).click()
      const copy = page.getByRole('dialog', { name: 'Copy Values From', exact: true })
      await expect(copy).toBeVisible()
      await copy.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expectClosedAtOnce(page, copy, 'Copy Values')
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expectClosedAtOnce(page, dialog, 'Edit Profile')
    })
  })
})
