/** V-ENV-WINDOW-01: the one Environment window of the Workbench and the Run dialogs (REQ-5.2.1.28). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { apiPathMatcher } from '../../helpers/api-route'
import { waitForCanvasLoad } from '../../helpers/canvas'
import { BACKEND_URL } from '../../helpers/config'
import { exec } from '../../helpers/exec'
import { expectInside, expectNear, rectOf, type Rect } from '../../helpers/list-fields'
import { seedQuickTest, seedRegression, seedSuite, waitForRunEnd } from '../../helpers/tracked-run'
import { openEnvironmentWindow } from '../../helpers/workbench'

const TEST_NAME = 'Env window smoke'
const SUITE_NAME = 'Env window suite'
const REGRESSION_NAME = 'Env window regression'
const MANAGE = 'Manage Environments'
const A_TO_Z = [
  'Acceptance',
  'Demo',
  'Development',
  'Integration',
  'Load Test',
  'Local',
  'Performance',
  'Preview',
  'Production',
  'QA Lab',
  'Sandbox',
  'Staging',
  'Training',
]
// Oldest run first, so Staging is the Environment used last.
const RUN_ORDER = ['Integration', 'Development', 'Local', 'QA Lab', 'Staging']
const NEWEST_FIRST = [...RUN_ORDER].reverse()
const LABELS = ['Recent', 'Others']
const FRAMES = 20

const without = (names: string[]): string[] => A_TO_Z.filter((name) => !names.includes(name))

interface Frame extends Rect {
  opacity: number
}

let seeded: { testId: string; suiteId: string; regressionId: string }

const windowOf = (page: Page): Locator => page.getByTestId('run-dialog-content')
const rowsOf = (win: Locator): Locator => win.locator('[data-env-option]:not([data-testid="manage-environments"])')
const rowNamed = (win: Locator, name: string): Locator => win.getByRole('button', { name, exact: true })
const labelOf = (win: Locator, label: string): Locator => win.getByText(label, { exact: true })
const searchOf = (win: Locator): Locator => win.getByRole('searchbox', { name: 'Search environments', exact: true })
const manageOf = (win: Locator): Locator => win.getByRole('button', { name: MANAGE, exact: true })

/** The list shows these Environments, each once and in this order, and no label. */
async function expectPlainList(win: Locator, names: string[], what: string): Promise<void> {
  await expect(rowsOf(win), what).toHaveText(names)
  for (const label of LABELS) await expect(labelOf(win, label), `${what}: no ${label} label`).toHaveCount(0)
}

/** The list reads from top to bottom: the chosen one, Recent with its rows, Others with the rest. */
async function expectGroups(win: Locator, groups: { chosen?: string; recent: string[]; others: string[] }, what: string): Promise<void> {
  const top = groups.chosen ? [groups.chosen] : []
  await expect(rowsOf(win), `${what}: each Environment once and in order`).toHaveText([...top, ...groups.recent, ...groups.others])
  for (const [label, above, below] of [
    ['Recent', top.at(-1), groups.recent[0]],
    ['Others', groups.recent.at(-1), groups.others[0]],
  ] as const) {
    await expect(labelOf(win, label), `${what}: one ${label} label`).toHaveCount(1)
    await expect(win.getByRole('button', { name: label, exact: true }), `${what}: ${label} is plain text`).toHaveCount(0)
    const box = await rectOf(labelOf(win, label), label)
    const next = await rectOf(rowNamed(win, below), below)
    expect(box.y + box.height, `${what}: ${label} stands above ${below}`).toBeLessThanOrEqual(next.y + 1)
    if (!above) continue
    const last = await rectOf(rowNamed(win, above), above)
    const end = last.y + last.height
    expect(box.y, `${what}: ${label} stands below ${above}`).toBeGreaterThanOrEqual(end - 1)
    expect(await linesBetween(win, end, box.y), `${what}: a divider between ${above} and ${label}`).toBeGreaterThan(0)
  }
}

/** How many horizontal lines the window draws between two heights, as an element of their own or as a border. */
async function linesBetween(win: Locator, from: number, to: number): Promise<number> {
  return win.evaluate(
    (element, range) => {
      const inRange = (y: number): boolean => y >= range.from - 1 && y <= range.to + 1
      const drawn = (color: string): boolean => color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent'
      return Array.from(element.querySelectorAll('*')).filter((child) => {
        const rect = child.getBoundingClientRect()
        if (rect.width < 100) return false
        const style = getComputedStyle(child)
        const thin = rect.height > 0 && rect.height <= 2 && inRange(rect.top) && drawn(style.backgroundColor)
        const top = Number.parseFloat(style.borderTopWidth) > 0 && inRange(rect.top) && drawn(style.borderTopColor)
        const bottom = Number.parseFloat(style.borderBottomWidth) > 0 && inRange(rect.bottom) && drawn(style.borderBottomColor)
        return thin || top || bottom
      }).length
    },
    { from, to },
  )
}

/** Only this row is filled, with the checkmark. */
async function expectFilled(win: Locator, name: string): Promise<void> {
  const filled = rowsOf(win).and(win.locator('[aria-current="true"]'))
  await expect(filled, `${name} alone is filled`).toHaveText([name])
  await expect(filled).toHaveClass(/\bbg-primary\b/)
  await expect(rowsOf(win).locator('svg'), 'one checkmark in the list').toHaveCount(1)
  await expect(filled.locator('svg'), `${name} has the checkmark`).toHaveCount(1)
}

/** Manage Environments stays in view below the list while the list scrolls to its end and back. */
async function expectManageFixed(win: Locator, what: string): Promise<void> {
  const first = rowsOf(win).first()
  const last = rowsOf(win).last()
  await expect(manageOf(win), `${what}: ${MANAGE} is in view at the top of the list`).toBeInViewport({ ratio: 1 })
  await expect(last, `${what}: the list goes on below`).not.toBeInViewport({ ratio: 1 })
  const before = await rectOf(manageOf(win), MANAGE)

  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport({ ratio: 0.9 })
  await expect(first, `${what}: the list scrolled`).not.toBeInViewport()
  await expect(manageOf(win), `${what}: ${MANAGE} is in view at the end of the list`).toBeInViewport({ ratio: 1 })
  const after = await rectOf(manageOf(win), MANAGE)
  expect(after, `${what}: ${MANAGE} does not move with the list`).toEqual(before)
  const bottom = await rectOf(last, 'the last row')
  expect(after.y, `${what}: ${MANAGE} stands below the list`).toBeGreaterThanOrEqual(bottom.y + bottom.height - 1)

  await first.scrollIntoViewIfNeeded()
  await expect(first).toBeInViewport({ ratio: 0.9 })
}

async function expectSize(win: Locator, width: number, height: number, what: string): Promise<void> {
  const box = await rectOf(win, what)
  expectNear(box.width, width, `${what}: width`)
  expectNear(box.height, height, `${what}: height`)
}

/** Opens a page and waits for its read of the Environments. */
async function gotoWithEnvironments(page: Page, url: string): Promise<void> {
  const names = apiPathMatcher('/environments/names')
  const read = page.waitForResponse((resp) => resp.request().method() === 'GET' && names(new URL(resp.url())))
  await page.goto(url)
  await read
}

async function openWorkbench(page: Page): Promise<void> {
  await page.request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await gotoWithEnvironments(page, `/workbench?editTest=${seeded.testId}`)
  await waitForCanvasLoad(page)
}

async function openTestWindow(page: Page): Promise<Locator> {
  await gotoWithEnvironments(page, `/tests?search=${encodeURIComponent(TEST_NAME)}`)
  await page.locator(`[data-testid="test-row"][data-row-id="${seeded.testId}"]`).getByTestId('action-run').click()
  await expect(windowOf(page)).toBeVisible()
  return windowOf(page)
}

async function openSuiteWindow(page: Page): Promise<Locator> {
  await gotoWithEnvironments(page, `/suites/${seeded.suiteId}`)
  await page.getByTestId('suite-run-btn').click()
  await expect(windowOf(page)).toBeVisible()
  return windowOf(page)
}

/** Runs the Suite once on the picked Environment and waits for the run's end. */
async function runSuiteOn(page: Page, request: APIRequestContext, win: Locator, name: string): Promise<void> {
  await rowNamed(win, name).click()
  await win.getByTestId('run-dialog-run').click()
  await page.waitForURL(/\/executions\/[0-9a-f-]+/)
  const runId = new URL(page.url()).pathname.split('/').pop()!
  expect(await waitForRunEnd(request, runId, 30_000), `the run on ${name}`).toBe('passed')
}

/** The page reads only these Environments. */
async function listOnly(page: Page, names: string[]): Promise<void> {
  await page.route(apiPathMatcher('/environments/names'), async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    const data = (body.data as Array<{ name: string }>).filter((env) => names.includes(env.name))
    await route.fulfill({ response, json: { ...body, data } })
  })
}

/** Records where the window stands in each of its first painted frames. */
async function recordFrames(page: Page): Promise<void> {
  await page.evaluate((count) => {
    const frames: Array<Record<string, number>> = []
    ;(globalThis as unknown as { envWindowFrames: unknown }).envWindowFrames = frames
    const find = (): Element | null => document.querySelector('[data-testid="run-dialog-content"]')
    // A message sent in a frame arrives after that frame is painted.
    const afterPaint = (then: () => void): void => {
      requestAnimationFrame(() => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => then()
        channel.port2.postMessage(null)
      })
    }
    const sample = (): void => {
      const element = find()
      if (element) {
        const { x, y, width, height } = element.getBoundingClientRect()
        frames.push({ x, y, width, height, opacity: Number(getComputedStyle(element).opacity) })
      }
      if (frames.length < count) afterPaint(sample)
    }
    const observer = new MutationObserver(() => {
      if (!find()) return
      observer.disconnect()
      afterPaint(sample)
    })
    observer.observe(document.body, { childList: true, subtree: true })
  }, FRAMES)
}

async function readFrames(page: Page): Promise<Frame[]> {
  const read = (): Promise<Frame[]> =>
    page.evaluate(() => (globalThis as unknown as { envWindowFrames: Frame[] }).envWindowFrames)
  await expect.poll(async () => (await read()).length, { message: 'the first frames are recorded' }).toBe(FRAMES)
  return read()
}

test.beforeAll(async ({ request }) => {
  exec('./tests/e2e/scripts/reset.sh')
  // Out of order, so the order on screen is the window's own.
  for (const name of [...A_TO_Z].reverse().filter((one) => one !== 'Local')) {
    const created = await request.post(`${BACKEND_URL}/environments/`, { data: { name, description: '' } })
    expect(created.ok(), `POST /environments ${name}: ${created.status()}`).toBeTruthy()
  }
  const testId = await seedQuickTest(request, TEST_NAME)
  const suiteId = await seedSuite(request, SUITE_NAME, [testId])
  const regressionId = await seedRegression(request, REGRESSION_NAME, [suiteId])
  seeded = { testId, suiteId, regressionId }

  const names = await (await request.get(`${BACKEND_URL}/environments/names`)).json()
  expect((names.data as Array<{ name: string }>).map((env) => env.name).sort(), 'the seeded Environments read back').toEqual(A_TO_Z)
})

test.describe('V-ENV-WINDOW-01: the Environment window', () => {
  test('Workbench toolbar: a button with no chevron opens the window, a click on a row picks and closes it', async ({ page }) => {
    await openWorkbench(page)
    const opener = page.getByTestId('environment-selector')
    await expect(opener).toHaveText('Select Environment')
    await expect(opener.locator('svg'), 'the toolbar button has no chevron').toHaveCount(0)

    const win = await openEnvironmentWindow(page)
    await expect(page.getByRole('dialog', { name: 'Select Environment', exact: true })).toBeVisible()
    await expect(win.getByTestId('run-dialog-subtitle'), 'the subtitle is the name of the Test').toHaveText(TEST_NAME)
    await expect(win.getByText('Environment', { exact: true })).toBeVisible()
    await expect(searchOf(win)).toHaveAttribute('placeholder', 'Search…')
    await expectPlainList(win, A_TO_Z, 'nothing chosen, nothing used yet')
    await expect(rowsOf(win).and(win.locator('[aria-current="true"]')), 'no row is filled').toHaveCount(0)
    await expect(win.getByRole('button', { name: 'Cancel', exact: true }), 'no Cancel').toHaveCount(0)
    await expect(win.getByTestId('run-dialog-run'), 'no starting button').toHaveCount(0)
    await expect(win.getByText('Remember selection')).toHaveCount(0)
    await expectSize(win, 400, 566, 'the window with no footer')
    await expectManageFixed(win, 'the window with no footer')

    await rowNamed(win, 'Production').click()
    await expect(win, 'a click on a row closes the window').toBeHidden()
    await expect(opener).toHaveText('Production')

    await openEnvironmentWindow(page)
    await expectPlainList(win, ['Production', ...without(['Production'])], 'a chosen one, nothing used yet')
    await expectFilled(win, 'Production')
    await expect(rowNamed(win, 'Production'), 'the chosen one is in view').toBeInViewport({ ratio: 1 })
    await expectSize(win, 400, 566, 'the window with a chosen one')
  })

  test('Run dialog of a Test: as high as its list needs, never higher than its limit or 90% of the browser window', async ({ page }) => {
    test.setTimeout(90_000)
    await test.step('only Local', async () => {
      await listOnly(page, ['Local'])
      const win = await openTestWindow(page)
      await expectSize(win, 400, 360, 'the lowest window')
      await expect(page.getByRole('dialog', { name: 'Run Test', exact: true })).toBeVisible()
      await expectPlainList(win, ['Local'], 'the first use')
      await expect(rowsOf(win).and(win.locator('[aria-current="true"]')), 'nothing is chosen').toHaveCount(0)
      await expect(win.getByTestId('run-dialog-run')).toBeDisabled()
      await expect(manageOf(win)).toBeInViewport({ ratio: 1 })
    })

    await test.step('eight Environments', async () => {
      await page.unrouteAll()
      const names = A_TO_Z.slice(0, 8)
      await listOnly(page, names)
      const win = await openTestWindow(page)
      await expectPlainList(win, names, 'eight Environments')
      const box = await rectOf(win, 'the window of eight Environments')
      expect(box.height, 'higher than the lowest window').toBeGreaterThan(361)
      expect(box.height, 'lower than the highest window').toBeLessThan(623)
      for (const name of names) await expect(rowNamed(win, name), `${name} shows with no scrolling`).toBeInViewport({ ratio: 1 })

      await searchOf(win).fill('zz-no-match')
      await expect(win.getByText('No environments found', { exact: true })).toBeVisible()
      expect(await rectOf(win, 'the window in a search'), 'a search changes neither size nor place').toEqual(box)
    })

    await test.step('thirteen Environments', async () => {
      await page.unrouteAll()
      const win = await openTestWindow(page)
      await expectPlainList(win, A_TO_Z, 'thirteen Environments')
      await expectSize(win, 400, 624, 'the highest window')
      await expectManageFixed(win, 'the Run dialog of a Test')
      const manage = await rectOf(manageOf(win), MANAGE)
      const cancel = await rectOf(win.getByTestId('run-dialog-cancel'), 'Cancel')
      expect(manage.y + manage.height, `${MANAGE} stands above the footer`).toBeLessThanOrEqual(cancel.y)
    })

    await test.step('a low browser window', async () => {
      await page.setViewportSize({ width: 1280, height: 600 })
      const win = await openTestWindow(page)
      await expectSize(win, 400, 540, 'the window at 90% of 600 px')
      await expect(win.getByTestId('run-dialog-run')).toBeInViewport({ ratio: 1 })
      await expect(manageOf(win)).toBeInViewport({ ratio: 1 })
    })
  })

  test('order: the chosen one on top, Recent by newest run, Others from A to Z, and rows that never move', async ({ page, request }) => {
    test.setTimeout(150_000)
    let win = await openSuiteWindow(page)
    await expect(page.getByRole('dialog', { name: 'Run Suite', exact: true })).toBeVisible()
    await expect(win.getByText(/^all environments$/i), 'no label before the first run').toHaveCount(0)
    await expectPlainList(win, A_TO_Z, 'nothing used yet')

    for (const name of RUN_ORDER) {
      await runSuiteOn(page, request, win, name)
      win = await openSuiteWindow(page)
    }

    await test.step('Suite Run dialog: nothing chosen, five used', async () => {
      await expectGroups(win, { recent: NEWEST_FIRST, others: without(RUN_ORDER) }, 'the Suite Run dialog')
      await expect(rowsOf(win).and(win.locator('[aria-current="true"]')), 'no row is filled').toHaveCount(0)
      await expectManageFixed(win, 'the Suite Run dialog')
    })

    await test.step('a click moves only the fill', async () => {
      await rowNamed(win, 'Local').click()
      await expectFilled(win, 'Local')
      await expectGroups(win, { recent: NEWEST_FIRST, others: without(RUN_ORDER) }, 'after a click under Recent')
      await rowNamed(win, 'Training').click()
      await expectFilled(win, 'Training')
      await expectGroups(win, { recent: NEWEST_FIRST, others: without(RUN_ORDER) }, 'after a click under Others')
    })

    await test.step('a search shows one list from A to Z; clearing it brings the list back', async () => {
      await searchOf(win).fill('lo')
      await expectPlainList(win, ['Development', 'Load Test', 'Local'], 'a search with matches')
      await searchOf(win).fill('zz-no-match')
      await expect(win.getByText('No environments found', { exact: true })).toBeVisible()
      await expectPlainList(win, [], 'a search with no match')
      await expect(manageOf(win), `${MANAGE} stays in view with no match`).toBeInViewport({ ratio: 1 })
      await searchOf(win).fill('')
      await expectGroups(win, { recent: NEWEST_FIRST, others: without(RUN_ORDER) }, 'after the search is cleared')
      await expectFilled(win, 'Training')
      await expect(rowNamed(win, 'Training'), 'the filled row is in view').toBeInViewport({ ratio: 0.9 })
    })

    await test.step('Workbench: a recent one chosen', async () => {
      await openWorkbench(page)
      win = await openEnvironmentWindow(page)
      await expectGroups(win, { recent: NEWEST_FIRST, others: without(RUN_ORDER) }, 'the Workbench window')
      await rowNamed(win, 'Staging').click()
      await expect(win).toBeHidden()
      await openEnvironmentWindow(page)
      await expectGroups(
        win,
        { chosen: 'Staging', recent: NEWEST_FIRST.filter((name) => name !== 'Staging'), others: without(RUN_ORDER) },
        'a recent one chosen',
      )
      await expectFilled(win, 'Staging')
      await expect(rowNamed(win, 'Staging'), 'the chosen one is in view').toBeInViewport({ ratio: 1 })
    })

    await test.step('Workbench: one that is not recent chosen', async () => {
      await rowNamed(win, 'Production').click()
      await expect(win).toBeHidden()
      await openEnvironmentWindow(page)
      const others = without([...RUN_ORDER, 'Production'])
      await expectGroups(win, { chosen: 'Production', recent: NEWEST_FIRST, others }, 'one that is not recent chosen')
      await expectFilled(win, 'Production')
      await expectSize(win, 400, 566, 'the window with a chosen and five recent ones')
      await expect(labelOf(win, 'Others'), 'the Others label is in view').toBeInViewport({ ratio: 1 })
      await expect(rowNamed(win, others[0]), 'the first other one is in view').toBeInViewport({ ratio: 0.9 })
      await expect(rowNamed(win, others[1]), 'part of the next one shows').toBeInViewport()
      await expect(rowNamed(win, others[1]), 'the next one is cut').not.toBeInViewport({ ratio: 1 })
    })
  })

  for (const { name, title, width, height, open } of [
    {
      name: 'the Workbench toolbar button',
      title: 'Select Environment',
      width: 400,
      height: 566,
      open: async (page: Page) => {
        await openWorkbench(page)
        await recordFrames(page)
        await page.getByTestId('environment-selector').click()
      },
    },
    {
      name: 'Debug in the Workbench',
      title: 'Debug Test',
      width: 400,
      height: 624,
      open: async (page: Page) => {
        await openWorkbench(page)
        await recordFrames(page)
        await page.getByTestId('debug-button').click()
      },
    },
    {
      name: 'Run of a Suite',
      title: 'Run Suite',
      width: 960,
      height: 680,
      open: async (page: Page) => {
        await gotoWithEnvironments(page, `/suites/${seeded.suiteId}`)
        await expect(page.getByTestId('suite-run-btn')).toBeEnabled()
        await recordFrames(page)
        await page.getByTestId('suite-run-btn').click()
      },
    },
    {
      name: 'Run of a Regression',
      title: 'Run Regression',
      width: 960,
      height: 680,
      open: async (page: Page) => {
        await gotoWithEnvironments(page, `/regressions/${seeded.regressionId}`)
        await expect(page.getByTestId('regression-run-btn')).toBeEnabled()
        await recordFrames(page)
        await page.getByTestId('regression-run-btn').click()
      },
    },
  ]) {
    test(`first frame: the window of ${name} stands at its final place and size`, async ({ page }) => {
      await open(page)
      await expect(page.getByRole('dialog', { name: title, exact: true })).toBeVisible()
      const frames = await readFrames(page)
      const final = await rectOf(windowOf(page), title)
      expect(frames, 'every frame from the first shows the window as it stays').toEqual(
        Array.from({ length: FRAMES }, () => ({ ...final, opacity: 1 })),
      )
      await expectSize(windowOf(page), width, height, title)
      const view = page.viewportSize()!
      expectNear(final.x + final.width / 2, view.width / 2, `${title}: centered from left to right`)
      expectNear(final.y + final.height / 2, view.height / 2, `${title}: centered from top to bottom`)
      await expectInside(searchOf(windowOf(page)), windowOf(page), 'the search box')
      const behind = await rectOf(page.getByTestId('dialog-overlay'), 'the darkening behind the window')
      expect(behind, 'the page behind is darkened').toEqual({ x: 0, y: 0, ...view })
    })
  }
})
