/** V-RUN-WINDOW-REASONS-01: the strip that says why Run is off, in a Suite's window and in the one-column window of a Test (REQ-5.2.1.28). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { apiPathMatcher, failApiRoute } from '../../helpers/api-route'
import { BACKEND_URL } from '../../helpers/config'
import { exec } from '../../helpers/exec'
import { expectInside, expectNear, rectOf } from '../../helpers/list-fields'
import { drawInPictureFont } from '../../helpers/picture-font'
import { freeWorkbench } from '../../helpers/run-tabs'
import { LOCAL_ENVIRONMENT_ID } from '../../helpers/seed-execution'
import { waitForTooltipText } from '../../helpers/tooltip-wait'
import { seedHoldTest, seedQuickTest, seedSuite, startTrackedRun, stopRunsOf } from '../../helpers/tracked-run'

const ENVIRONMENTS = ['Production', 'QA', 'Staging']
const SUITE = 'Checkout and payments'
const TESTS = ['Pay by card', 'Pay with a saved card and a gift voucher', 'Refund an order']
const HOLD_MS = 90_000

const NEITHER = 'Select an Environment and at least one Test.'
const NO_ENVIRONMENT = 'Select an Environment.'
const NO_TEST = 'Select at least one Test.'
const OTHER_RUN = 'Another run is in progress.'
const LONG_REFUSAL = 'The run could not start because the disk of the WAVE host is full'

type Rgb = [number, number, number]
// As painted over the window in the dark theme.
const AMBER = { role: 'status', text: [251, 191, 36] as Rgb, fill: [34, 27, 12] as Rgb } as const
const RED = { role: 'alert', text: [255, 100, 103] as Rgb, fill: [34, 18, 18] as Rgb } as const
type Look = typeof AMBER | typeof RED

const COLOR_TOLERANCE = 4
const STRIP_HEIGHT = 32
const BORDER = 1
const FOOTER_PADDING = 16
const STRIP_GAP = 16

let seeded: { suiteId: string; testId: string; holdId: string } | undefined

const windowOf = (page: Page): Locator => page.getByTestId('run-dialog-content')
const footerOf = (win: Locator): Locator => win.getByTestId('run-dialog-footer')
const stripOf = (win: Locator, look: Look): Locator => footerOf(win).getByRole(look.role)
const cancelOf = (win: Locator): Locator => win.getByTestId('run-dialog-cancel')
const runOf = (win: Locator): Locator => win.getByTestId('run-dialog-run')
const environmentOf = (win: Locator, name: string): Locator => win.getByRole('button', { name, exact: true })

/** The fill and the text color of an element, as painted over everything it lies in. */
function paintedColors(target: Locator): Promise<{ fill: number[]; text: number[] }> {
  return target.evaluate((el) => {
    const layers: string[] = []
    for (let at: Element | null = el; at; at = at.parentElement) layers.unshift(getComputedStyle(at).backgroundColor)
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const paint = (color: string): number[] => {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3)
    }
    const fill = layers.map(paint).at(-1)!
    return { fill, text: paint(getComputedStyle(el).color) }
  })
}

function expectColor(actual: number[], wanted: Rgb, what: string): void {
  wanted.forEach((channel, at) => expectNear(actual[at], channel, `${what}, channel ${at}`, COLOR_TOLERANCE))
}

/** The text ends in an ellipsis because it does not fit. */
function isCut(strip: Locator): Promise<boolean> {
  return strip.evaluate((el) =>
    [el, ...Array.from(el.querySelectorAll('*'))].some(
      (part) => getComputedStyle(part).textOverflow === 'ellipsis' && part.scrollWidth > part.clientWidth,
    ),
  )
}

/** One strip with this text and look, and Run off. */
async function expectReason(win: Locator, look: Look, text: string): Promise<void> {
  await expect(stripOf(win, look), text).toHaveText(text)
  await expect(stripOf(win, look === AMBER ? RED : AMBER), `${text}: one strip at a time`).toHaveCount(0)
  await expect(runOf(win), `${text}: Run is off`).toBeDisabled()
  await expect(cancelOf(win), `${text}: Cancel stays on`).toBeEnabled()
  const colors = await paintedColors(stripOf(win, look))
  expectColor(colors.fill, look.fill, `${text}: the fill`)
  expectColor(colors.text, look.text, `${text}: the text color`)
}

/** The strip fills the footer from its left edge to 16 px before Cancel, in one row with the buttons. */
async function expectBesideButtons(win: Locator, look: Look, what: string): Promise<void> {
  const box = await rectOf(win, 'the Run window')
  const strip = await rectOf(stripOf(win, look), what)
  const cancel = await rectOf(cancelOf(win), 'Cancel')
  const run = await rectOf(runOf(win), 'Run')
  expectNear(strip.x, box.x + BORDER + FOOTER_PADDING, `${what}: its left edge`)
  expectNear(strip.x + strip.width, cancel.x - STRIP_GAP, `${what}: its right edge`)
  expectNear(strip.height, STRIP_HEIGHT, `${what}: one line high`)
  expectNear(strip.y + strip.height / 2, cancel.y + cancel.height / 2, `${what}: in one row with Cancel`)
  expect(run.x, `${what}: Run stands right of Cancel`).toBeGreaterThanOrEqual(cancel.x + cancel.width)
}

async function openSuiteWindow(page: Page): Promise<Locator> {
  await page.goto(`/suites/${seeded!.suiteId}`)
  await page.getByTestId('suite-run-btn').click()
  const win = windowOf(page)
  await expect(page.getByRole('dialog', { name: 'Run Suite', exact: true })).toBeVisible()
  await expect(win.getByTestId('run-dialog-selected-count'), 'every Test is picked at first').toHaveText('3/3')
  await expect(environmentOf(win, 'QA')).toBeVisible()
  return win
}

async function openTestWindow(page: Page): Promise<Locator> {
  await page.goto(`/tests?search=${encodeURIComponent(TESTS[0])}`)
  await drawInPictureFont(page)
  await page.locator(`[data-testid="test-row"][data-row-id="${seeded!.testId}"]`).getByTestId('action-run').click()
  await expect(page.getByRole('dialog', { name: 'Run Test', exact: true })).toBeVisible()
  await expect(environmentOf(windowOf(page), 'QA')).toBeVisible()
  return windowOf(page)
}

test.beforeAll(async ({ request }) => {
  exec('./tests/e2e/scripts/reset.sh')
  for (const name of ENVIRONMENTS) {
    const created = await request.post(`${BACKEND_URL}/environments/`, { data: { name, description: '' } })
    expect(created.ok(), `POST /environments ${name}: ${created.status()}`).toBeTruthy()
  }
  const testIds: string[] = []
  for (const name of TESTS) testIds.push(await seedQuickTest(request, name))
  const suiteId = await seedSuite(request, SUITE, testIds)
  seeded = { suiteId, testId: testIds[0], holdId: await seedHoldTest(request, 'Nightly import', HOLD_MS) }

  const names = (await (await request.get(`${BACKEND_URL}/environments/names`)).json()).data as Array<{ name: string }>
  expect(names.map((env) => env.name).sort(), 'the seeded Environments read back').toEqual(['Local', ...ENVIRONMENTS])
})

test.beforeEach(async ({ request }) => {
  await freeWorkbench(request)
})

test.afterEach(async ({ request }) => {
  if (!seeded) return
  await stopRunsOf(request, [seeded.holdId])
})

test.describe('V-RUN-WINDOW-REASONS-01: why Run is off', () => {
  test('a Suite: each amber strip beside the buttons, none once all is picked', async ({ page }) => {
    const win = await openSuiteWindow(page)
    await expectReason(win, AMBER, NO_ENVIRONMENT)
    await expectBesideButtons(win, AMBER, NO_ENVIRONMENT)

    const selectAll = win.getByRole('checkbox', { name: 'Select All', exact: true })
    await selectAll.click()
    await expect(win.getByTestId('run-dialog-selected-count')).toHaveText('0/3')
    await expectReason(win, AMBER, NEITHER)
    await expectBesideButtons(win, AMBER, NEITHER)
    expect(await isCut(stripOf(win, AMBER)), 'the longest amber text fits').toBe(false)

    await environmentOf(win, 'QA').click()
    await expectReason(win, AMBER, NO_TEST)

    await selectAll.click()
    await expect(stripOf(win, AMBER), 'nothing is missing').toHaveCount(0)
    await expect(runOf(win)).toBeEnabled()
  })

  test('a Suite: the red strip of another run, before any amber one', async ({ page, request }) => {
    await startTrackedRun(request, 'test', seeded!.holdId, LOCAL_ENVIRONMENT_ID)
    const win = await openSuiteWindow(page)
    await expectReason(win, RED, OTHER_RUN)
    await expectBesideButtons(win, RED, OTHER_RUN)

    await environmentOf(win, 'QA').click()
    await expect(environmentOf(win, 'QA')).toHaveAttribute('aria-current', 'true')
    await expectReason(win, RED, OTHER_RUN)

    await stopRunsOf(request, [seeded!.holdId])
    await expect(stripOf(win, RED), 'the strip goes with the other run').toHaveCount(0)
    await expect(runOf(win)).toBeEnabled()
  })

  test('a Test: both strips fit whole in the one-column window', async ({ page, request }) => {
    const win = await openTestWindow(page)
    await expectReason(win, AMBER, NO_ENVIRONMENT)
    await expectBesideButtons(win, AMBER, NO_ENVIRONMENT)
    expectNear((await rectOf(win, 'the window of a Test')).width, 400, 'the window keeps its width')
    expect(await isCut(stripOf(win, AMBER)), 'the amber text is whole').toBe(false)

    await startTrackedRun(request, 'test', seeded!.holdId, LOCAL_ENVIRONMENT_ID)
    await expectReason(win, RED, OTHER_RUN)
    await expectBesideButtons(win, RED, OTHER_RUN)
    expect(await isCut(stripOf(win, RED)), 'the red text is whole').toBe(false)
  })

  test('a Test: a cut text shows whole on hover', async ({ page }) => {
    await failApiRoute(page, apiPathMatcher('/executions'), { status: 422, detail: LONG_REFUSAL }, 'POST')
    const win = await openTestWindow(page)
    await expectReason(win, AMBER, NO_ENVIRONMENT)
    await environmentOf(win, 'QA').click()
    await expect(stripOf(win, AMBER)).toHaveCount(0)
    await runOf(win).click()

    const strip = stripOf(win, RED)
    await expect(strip).toHaveText(LONG_REFUSAL)
    await expect(runOf(win), 'Run stays on after another refusal').toBeEnabled()
    await expectBesideButtons(win, RED, 'the refusal')
    expect(await isCut(strip), 'the refusal ends in an ellipsis').toBe(true)
    await strip.hover()
    await waitForTooltipText(page, LONG_REFUSAL, 'the whole refusal', 5_000)
  })

  test('in a browser window below 640 px the strip stands under the buttons', async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 800 })
    const win = await openSuiteWindow(page)
    await expectReason(win, AMBER, NO_ENVIRONMENT)
    const strip = await rectOf(stripOf(win, AMBER), 'the strip')
    const box = await rectOf(win, 'the Run window')
    for (const button of [cancelOf(win), runOf(win)]) {
      const above = await rectOf(button, 'a button')
      expect(strip.y, 'the strip stands under the button').toBeGreaterThanOrEqual(above.y + above.height)
    }
    expectNear(strip.width, box.width - 2 * (BORDER + FOOTER_PADDING), 'the strip takes the whole width')
    await expectInside(stripOf(win, AMBER), win, 'the strip')
  })
})
