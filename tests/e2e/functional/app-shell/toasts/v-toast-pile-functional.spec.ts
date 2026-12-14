/** V-TOAST-PILE: errors and warnings stay until closed, several toasts lie in a pile that opens into a stack, and a repeated error replaces its open toast (REQ-5.2.1.19). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_PORT, BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { chainEdges, logBlock } from '../../../helpers/fn-block'
import { createValidTest, openTest } from '../../../helpers/fn-seed'
import {
  closeButton,
  dismissToast,
  openToasts,
  pointAtToasts,
  pointAwayFromToasts,
  readToasts,
  toastWith,
  toastsOfKind,
  type ToastCard,
} from '../../../helpers/toasts'
import { deleteEntities, uniqueName } from '../../../helpers/tracked-run'
import { chooseEnvironmentForSetup, clickNodeContextMenuItem, holdsFor } from '../../../helpers/workbench'

const PASSING = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `toast-ok-${n}`, name: `Log cart ${n}` }))
const FAILING = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `toast-fail-${n}`, name: `Charge card ${n}` }))
const NO_ENVIRONMENT = 'Select an environment before running.'
// A success toast closes by itself after 5 seconds.
const PAST_THE_TIMER_MS = 6_000
const PER_GROUP = 5
const PEEK_PX = 8
const PILL_GAP = 12
const EDGE_PX = 16
// Matches both /api/<path> (Vite proxy) and :<BE port>/<path> (direct).
const BE_API_ROUTE = new RegExp(`^https?://[^/]+(?::${BACKEND_PORT}/|/api/)`)

let testId = ''

test.use({ viewport: { width: 1440, height: 900 } })

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
  const nodes = [
    ...PASSING.map(({ id, name }, n) => logBlock(id, name, "'cart'", { position: { x: 200, y: 100 + n * 100 } })),
    ...FAILING.map(({ id, name }, n) => logBlock(id, name, '1/0', { position: { x: 420, y: 100 + n * 100 } })),
  ]
  testId = await createValidTest(request, {
    name: uniqueName('zz-toast-pile'),
    nodes,
    edges: chainEdges(nodes.map((node) => String(node.id))),
  })
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await deleteEntities(request, { tests: [testId] })
})

const failureOf = (n: number): string => `Block '${FAILING[n - 1].name}' failed`
const successOf = (n: number): string => `Block '${PASSING[n - 1].name}' ran successfully`
const pill = (page: Page): Locator => page.locator('output').filter({ hasText: 'Backend offline. Reconnecting…' })

/** A warning: Run Current with no Environment chosen. */
async function raiseWarning(page: Page): Promise<void> {
  await clickNodeContextMenuItem(page, PASSING[0].id, 'Run Current')
  await expect(toastWith(page, NO_ENVIRONMENT)).toHaveCount(1)
}

/** An error: Run Current on the nth failing Block. */
async function raiseError(page: Page, n: number): Promise<void> {
  await clickNodeContextMenuItem(page, FAILING[n - 1].id, 'Run Current')
  await expect(toastWith(page, failureOf(n)), `the failure of ${FAILING[n - 1].name} shows`).toHaveCount(1, { timeout: 15_000 })
}

/** A success: Run Current on the nth passing Block, picked from the keyboard so the pointer stays on the toasts. */
async function raiseSuccess(page: Page, n: number): Promise<void> {
  const block = page.getByTestId(`workflow-node-${PASSING[n - 1].id}`)
  const box = await block.boundingBox()
  expect(box, 'the Block is on the canvas').toBeTruthy()
  const item = page.getByRole('menuitem', { name: 'Run Current' })
  await block.dispatchEvent('contextmenu', { button: 2, clientX: box!.x + box!.width / 2, clientY: box!.y + box!.height / 2 })
  await item.press('Enter')
  await expect(toastWith(page, successOf(n)), `the success of ${PASSING[n - 1].name} shows`).toHaveCount(1, { timeout: 15_000 })
}

/** With the pointer away, this many toasts lie in the closed pile, where no X shows. */
async function expectPileAtRest(page: Page, count: number): Promise<void> {
  await pointAwayFromToasts(page)
  const shown = async () => (await readToasts(page)).map((card) => card.closeShows)
  await expect.poll(shown, { message: 'the pile is closed: no toast shows its X' }).toEqual(Array(count).fill(false))
}

/** Point at the toasts and wait until the stack stands still, which shows the X on each. */
async function openStack(page: Page): Promise<ToastCard[]> {
  await pointAtToasts(page)
  return standingStack(page)
}

async function standingStack(page: Page): Promise<ToastCard[]> {
  await expect
    .poll(async () => (await readToasts(page)).every((card) => card.closeShows), { message: 'every toast of the open stack shows its X' })
    .toBe(true)
  return readToasts(page)
}

/** No two cards of the open stack overlap, and they share their right edge. */
function expectStacked(cards: ToastCard[]): void {
  for (const [at, card] of cards.slice(1).entries()) {
    expect(card.top, `${card.text} stands below ${cards[at].text}`).toBeGreaterThanOrEqual(cards[at].bottom)
    expect(Math.abs(card.right - cards[at].right), 'one right edge').toBeLessThanOrEqual(1)
  }
}

const groupOf = (card: ToastCard): 'top' | 'bottom' => (card.kind === 'error' || card.kind === 'warning' ? 'bottom' : 'top')

/** Put the focus on the last control before the toasts, so the next Tab reaches the first X. */
async function focusBeforeToasts(page: Page): Promise<void> {
  await closeButton(openToasts(page).first()).evaluate((first) => {
    const stops = [...document.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), [tabindex="0"]')].filter(
      (el) => el.getClientRects().length > 0 && (el.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    )
    stops[stops.length - 1].focus()
  })
}

test.describe('V-TOAST-PILE: the toasts', () => {
  test('an error and a warning stay past the timer and on another page until their X; a success leaves by itself', async ({ page }) => {
    await openTest(page, testId)
    await raiseWarning(page)
    await chooseEnvironmentForSetup(page)
    await raiseError(page, 1)
    await page.getByTestId('sidebar').getByRole('link', { name: 'Suites', exact: true }).click()
    await expect(page.getByTestId('suites-page')).toBeVisible()
    await pointAwayFromToasts(page)
    await holdsFor(page, PAST_THE_TIMER_MS, async () => {
      expect(await openToasts(page).count(), 'the error and the warning are still there').toBe(2)
    })

    await dismissToast(page, toastWith(page, NO_ENVIRONMENT))
    await pointAwayFromToasts(page)
    await expect.poll(async () => (await readToasts(page)).map((card) => card.closeShows), { message: 'a single toast shows its X' }).toEqual([true])
    await dismissToast(page, toastWith(page, failureOf(1)))
    await expect(openToasts(page)).toHaveCount(0)

    await openTest(page, testId)
    await chooseEnvironmentForSetup(page)
    await pointAwayFromToasts(page)
    await raiseSuccess(page, 1)
    await expect(toastWith(page, successOf(1)), 'the success leaves by itself').toHaveCount(0, { timeout: 8_000 })
  })

  test('several toasts lie in one pile with no X; the pointer opens a stack where errors stand below and never move, and time stands still', async ({
    page,
  }) => {
    await openTest(page, testId)
    await raiseWarning(page)
    await chooseEnvironmentForSetup(page)
    await raiseError(page, 1)

    await test.step('at rest: one pile, no X', async () => {
      await expectPileAtRest(page, 2)
      await expect
        .poll(async () => {
          const [first, second] = (await readToasts(page)).sort((a, b) => b.bottom - a.bottom)
          return [Math.round(first.bottom - second.bottom), Math.round(first.right - second.right)]
        }, { message: 'the card behind stands 8 px up and left' })
        .toEqual([PEEK_PX, PEEK_PX])
    })

    await raiseError(page, 2)
    await openStack(page)
    await raiseSuccess(page, 1)
    await raiseSuccess(page, 2)

    const errorsOf = (cards: ToastCard[]) => cards.filter((card) => groupOf(card) === 'bottom')
    const stack = await test.step('the open stack: successes above, warning and errors below, the newest last', async () => {
      const cards = await openStack(page)
      expect(cards.map((card) => card.kind)).toEqual(['success', 'success', 'warning', 'error', 'error'])
      expect(cards[1].text, 'the newest success is the lowest of its group').toContain(successOf(2))
      expect(cards[3].text).toContain(failureOf(1))
      expect(cards[4].text).toContain(failureOf(2))
      expectStacked(cards)
      return cards
    })

    await test.step('time stands still under the pointer', async () => {
      await holdsFor(page, PAST_THE_TIMER_MS, async () => {
        expect(await toastsOfKind(page, 'success').count(), 'both successes wait').toBe(2)
      })
    })

    await test.step('a success leaves: no warning or error moves', async () => {
      await closeButton(toastsOfKind(page, 'success').first()).click()
      await expect(toastsOfKind(page, 'success')).toHaveCount(1)
      const after = errorsOf(await standingStack(page))
      for (const [at, card] of errorsOf(stack).entries()) {
        expect(after[at].text).toBe(card.text)
        expect(Math.abs(after[at].top - card.top), `${card.text} stays where it was`).toBeLessThanOrEqual(1)
      }
    })

    await test.step('the pointer leaves: the pile closes, the success goes by itself, the others stay', async () => {
      await pointAwayFromToasts(page)
      await expect(toastsOfKind(page, 'success')).toHaveCount(0, { timeout: 8_000 })
      await expectPileAtRest(page, 3)
    })
  })

  test('a sixth error pushes out the warning first, then the oldest error; a sixth success pushes out the oldest success and no error', async ({ page }) => {
    await openTest(page, testId)
    await raiseWarning(page)
    await chooseEnvironmentForSetup(page)
    await raiseError(page, 1)
    await expectPileAtRest(page, 2)
    for (const n of [2, 3, 4]) await raiseError(page, n)
    await expect(openToasts(page), 'a warning and four errors').toHaveCount(PER_GROUP)

    await raiseError(page, 5)
    await expect(toastWith(page, NO_ENVIRONMENT), 'the warning goes first').toHaveCount(0)
    for (const n of [1, 2, 3, 4, 5]) await expect(toastWith(page, failureOf(n)), failureOf(n)).toHaveCount(1)

    await raiseError(page, 6)
    await expect(toastWith(page, failureOf(1)), 'then the oldest error').toHaveCount(0)
    await expect(toastsOfKind(page, 'error')).toHaveCount(PER_GROUP)

    await openStack(page)
    for (let n = 1; n <= PER_GROUP + 1; n++) await raiseSuccess(page, n)
    await expect(toastWith(page, successOf(1)), 'the oldest success is gone').toHaveCount(0)
    await expect(toastsOfKind(page, 'success')).toHaveCount(PER_GROUP)
    await expect(toastsOfKind(page, 'error'), 'no error was pushed out by a success').toHaveCount(PER_GROUP)
  })

  test('the same warning and the same error again replace their open toast, at the bottom of the stack', async ({ page }) => {
    await openTest(page, testId)
    /** Raise the toast again and expect a new card in place of the marked one. */
    const expectReplaced = async (text: string, again: () => Promise<void>) => {
      await toastWith(page, text).evaluate((el) => el.setAttribute('data-e2e-first', ''))
      await again()
      const fresh = page.locator('[data-toast]:not([data-e2e-first])').filter({ hasText: text })
      await expect(fresh, 'the new toast came in').toHaveCount(1, { timeout: 15_000 })
      await expect(toastWith(page, text), 'the open one is gone').toHaveCount(1, { timeout: 1_000 })
    }

    await raiseWarning(page)
    await expectReplaced(NO_ENVIRONMENT, () => clickNodeContextMenuItem(page, FAILING[0].id, 'Run Current'))

    await chooseEnvironmentForSetup(page)
    await raiseError(page, 1)
    await raiseError(page, 2)
    await expectReplaced(failureOf(1), () => clickNodeContextMenuItem(page, FAILING[0].id, 'Run Current'))
    const stack = await openStack(page)
    expect(stack).toHaveLength(3)
    expect(stack[0].text).toContain(NO_ENVIRONMENT)
    expect(stack[1].text).toContain(failureOf(2))
    expect(stack[2].text, 'the repeated error is the newest').toContain(failureOf(1))
  })

  test('Tab reaches the first X and opens the pile; Enter and Space close a toast and move on to the next X', async ({ page }) => {
    await openTest(page, testId)
    await raiseWarning(page)
    await chooseEnvironmentForSetup(page)
    for (const n of [1, 2, 3]) await raiseError(page, n)
    await page.getByTestId('sidebar').getByRole('link', { name: 'Suites', exact: true }).click()
    await expect(page.getByTestId('suites-page')).toBeVisible()
    await expectPileAtRest(page, 4)

    await focusBeforeToasts(page)
    await page.keyboard.press('Tab')
    await expect(closeButton(toastWith(page, NO_ENVIRONMENT)), 'the X of the top toast has the focus').toBeFocused()
    expectStacked(await standingStack(page))

    await page.keyboard.press('Enter')
    await expect(toastWith(page, NO_ENVIRONMENT)).toHaveCount(0)
    await expect(closeButton(toastWith(page, failureOf(1))), 'the next X has the focus').toBeFocused()
    await standingStack(page)
    await page.keyboard.press('Space')
    await expect(toastWith(page, failureOf(1))).toHaveCount(0)
    await expect(closeButton(toastWith(page, failureOf(2))), 'and the next again').toBeFocused()
    await standingStack(page)

    await page.keyboard.press('Shift+Tab')
    await expectPileAtRest(page, 2)
  })

  test('with the server offline the pile and the open stack stand 12 px above the pill, and Retry takes the click', async ({ page }) => {
    await openTest(page, testId)
    await raiseWarning(page)
    await chooseEnvironmentForSetup(page)
    await raiseError(page, 1)
    await expectPileAtRest(page, 2)
    await page.route(BE_API_ROUTE, (route) =>
      route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'be_offline', message: `Cannot reach the backend at port ${BACKEND_PORT}` } }),
      }),
    )
    for (const name of ['Suites', 'Tests']) await page.getByTestId('sidebar').getByRole('link', { name, exact: true }).click()
    await expect(pill(page)).toBeVisible({ timeout: 15_000 })
    await pointAwayFromToasts(page)

    const retry = pill(page).getByRole('button', { name: 'Retry', exact: true })
    const expectAbovePill = async (what: string) => {
      await expect
        .poll(async () => {
          const bottom = Math.max(...(await readToasts(page)).map((card) => card.bottom))
          return Math.round((await pill(page).boundingBox())!.y - bottom)
        }, { message: `${what} stands 12 px above the pill` })
        .toBe(PILL_GAP)
      const box = (await retry.boundingBox())!
      const free = await page.evaluate(
        ({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('output')),
        { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      )
      expect(free, `${what} leaves Retry free`).toBe(true)
    }

    await expect(openToasts(page), 'both are still open').toHaveCount(2)
    await expectAbovePill('the pile')
    expectStacked(await openStack(page))
    await expectAbovePill('the open stack')

    await page.unroute(BE_API_ROUTE)
    await retry.click({ timeout: 3_000 })
    await expect(pill(page)).toBeHidden({ timeout: 10_000 })
  })

  test('with the server reachable one toast, the pile and the open stack stand 16 px from the bottom and the right edge of the window', async ({
    page,
  }) => {
    await openTest(page, testId)
    const expectInCorner = async (what: string) => {
      const { width, height } = page.viewportSize()!
      await expect
        .poll(async () => {
          const cards = await readToasts(page)
          return [
            Math.round(height - Math.max(...cards.map((card) => card.bottom))),
            Math.round(width - Math.max(...cards.map((card) => card.right))),
          ]
        }, { message: `${what} stands 16 px from the bottom and the right edge` })
        .toEqual([EDGE_PX, EDGE_PX])
    }

    await raiseWarning(page)
    await expect(pill(page), 'the server is reachable').toHaveCount(0)
    await expectInCorner('a single toast')

    await chooseEnvironmentForSetup(page)
    await raiseError(page, 1)
    await expectPileAtRest(page, 2)
    await expectInCorner('the pile')
    expectStacked(await openStack(page))
    await expectInCorner('the open stack')
  })
})
