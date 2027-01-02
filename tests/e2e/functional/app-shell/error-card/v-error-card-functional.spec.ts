/** V-ERROR-CARD: an error that reaches the top of the app draws a card with one message, its Details and two buttons (REQ-5.2.1.22). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { failApiRoute } from '../../../helpers/api-route'
import { SUITE_TAGS_ROUTE, blockedCard, openBlockedDetails, startAtRoot } from '../../../helpers/page-block'

const MESSAGE = 'This section encountered an error.'
const LONG_WORD = 'https://wave.example.test/a/path/without/any/space/'.repeat(6)
const ERROR_TEXT = `The browser refused the leave listener ${LONG_WORD}`
const FLAG = 'e2e-root-error'

/** Make the app fail outside its router while the flag is set: the browser refuses the leave listener the app adds. */
async function failAtRoot(page: Page): Promise<void> {
  await page.goto('/dashboard')
  await expect(page.getByTestId('dashboard-page')).toBeVisible()
  await page.evaluate((flag) => sessionStorage.setItem(flag, 'on'), FLAG)
  await page.addInitScript(
    ({ flag, text }) => {
      const add = window.addEventListener
      window.addEventListener = function (this: Window, type: string, ...rest: unknown[]) {
        if (type === 'beforeunload' && sessionStorage.getItem(flag) === 'on') throw new Error(text)
        return (add as (...args: unknown[]) => void).call(this, type, ...rest)
      } as typeof window.addEventListener
    },
    { flag: FLAG, text: ERROR_TEXT },
  )
  await page.reload()
}

const setFailing = (page: Page, on: boolean): Promise<void> =>
  page.evaluate(({ flag, value }) => sessionStorage.setItem(flag, value), { flag: FLAG, value: on ? 'on' : 'off' })
const button = (page: Page, name: string): Locator => page.getByRole('button', { name, exact: true })

/** The card with its one message and its buttons, Details folded. */
async function expectCard(page: Page): Promise<void> {
  await expect(page.getByText(MESSAGE, { exact: true })).toHaveCount(1)
  for (const name of ['Details', 'Try Again', 'Reload Page']) await expect(button(page, name)).toBeVisible()
  await expect(page.getByText('The browser refused the leave listener')).toHaveCount(0)
  await expect(page.getByText(/contact support/i)).toHaveCount(0)
  await expect(page.getByText('Go to Dashboard')).toHaveCount(0)
}

/** Every line of the text stands inside its box and beside the copy button, never under it. */
async function expectWrappedClearOf(text: Locator, copy: Locator): Promise<void> {
  const fit = await text.evaluate((el, other) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const button = (other as Element).getBoundingClientRect()
    const lines = [...range.getClientRects()]
    return {
      lines: lines.length,
      overflow: el.scrollWidth - el.clientWidth,
      covered: lines.filter((r) => r.right > button.left && r.left < button.right && r.bottom > button.top && r.top < button.bottom).length,
    }
  }, await copy.elementHandle())
  expect(fit.overflow, 'a long line wraps instead of running out of its box').toBeLessThanOrEqual(1)
  expect(fit.covered, 'no line runs under the copy button').toBe(0)
  expect(fit.lines, 'the long line takes several').toBeGreaterThan(1)
}

test.describe('V-ERROR-CARD: an error at the root of the app', () => {
  test('draws the card, the same each time the app fails again, and Try Again draws the app once it can', async ({ page }) => {
    await failAtRoot(page)
    await expect(page.getByText(MESSAGE, { exact: true }), 'the card stands in place of a blank page').toBeVisible()
    await expectCard(page)
    for (let time = 0; time < 3; time++) {
      await button(page, 'Try Again').click()
      await expectCard(page)
    }
    await setFailing(page, false)
    await button(page, 'Try Again').click()
    await expect(page.getByTestId('dashboard-page'), 'the app is drawn again').toBeVisible()
    await expect(page.getByText(MESSAGE, { exact: true })).toHaveCount(0)
  })

  test("Details opens to the error's own text, wrapped beside its copy button, and copies it", async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await failAtRoot(page)
    await expect(page.getByText(MESSAGE, { exact: true }), 'the card stands in place of a blank page').toBeVisible()
    await button(page, 'Details').click()
    const text = page.getByText('The browser refused the leave listener')
    await expect(text).toBeVisible()
    await expect(text).toContainText(LONG_WORD)
    const copy = button(page, 'Copy failure details')
    await expectWrappedClearOf(text, copy)
    await copy.click()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(ERROR_TEXT)
    await button(page, 'Details').click()
    await expect(text, 'Details folds again').toHaveCount(0)
  })

  test('Reload Page loads the page again', async ({ page }) => {
    await failAtRoot(page)
    await expect(page.getByText(MESSAGE, { exact: true }), 'the card stands in place of a blank page').toBeVisible()
    await setFailing(page, false)
    const loaded = page.waitForEvent('load')
    await button(page, 'Reload Page').click()
    await loaded
    await expect(page.getByTestId('dashboard-page')).toBeVisible()
    await expect(page).toHaveURL(/\/dashboard$/)
  })
})

test.describe('V-ERROR-CARD: Details of a blocked page', () => {
  test('a long line wraps and stays clear of the copy button', async ({ page }) => {
    await startAtRoot(page)
    await failApiRoute(page, SUITE_TAGS_ROUTE, { detail: ERROR_TEXT })
    await page.goto('/suites')
    await expect(blockedCard(page)).toBeVisible({ timeout: 20_000 })
    const panel = await openBlockedDetails(page)
    await expect(panel).toContainText(LONG_WORD)
    const overflow = await panel.evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(overflow, 'the long line wraps').toBeLessThanOrEqual(1)
    await expectWrappedClearOf(panel, page.getByTestId('page-blocked-copy'))
  })
})
