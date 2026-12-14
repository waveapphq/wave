/** V-BUTTON-BUSY-01: a busy button keeps its word and its width, with the spinner inside it (REQ-5.2.1.20). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { apiPathMatcher, failApiRoute, holdApiRoute } from '../../helpers/api-route'
import { BACKEND_URL } from '../../helpers/config'
import { expectNear } from '../../helpers/list-fields'
import { deleteEntities, seedQuickTest, seedSuite, uniqueName } from '../../helpers/tracked-run'

const PREFIX = 'zz-v-button-busy'
const REFUSED = { status: 500, detail: 'The held request was refused', held: true }
const SPINNER = '[data-testid="button-spinner"]'
// The gap between the spinner and the word of a button with no icon.
const GAP = 4

interface Mark {
  size: number
  centerX: number
  centerY: number
}

interface Look {
  x: number
  width: number
  height: number
  wordLeft: number
  wordRight: number
  mark: Mark | null
}

let seeded: { testId: string; testName: string; suiteId: string; suiteName: string }

/** Where the button, its word and its icon or spinner stand; the size is the laid out one, so a turning spinner reads true. */
async function lookOf(button: Locator, word: string, markSelector: string): Promise<Look> {
  return button.evaluate(
    (element, { text, selector }) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      let node = walker.nextNode()
      while (node && node.textContent?.trim() !== text) node = walker.nextNode()
      if (!node) throw new Error(`the button holds no text "${text}"`)
      const range = document.createRange()
      range.selectNodeContents(node)
      const wordBox = range.getBoundingClientRect()
      const box = element.getBoundingClientRect()
      const mark = element.querySelector(selector)
      const markBox = mark?.getBoundingClientRect()
      return {
        x: box.x,
        width: box.width,
        height: box.height,
        wordLeft: wordBox.left,
        wordRight: wordBox.right,
        mark:
          mark && markBox
            ? {
                size: Number.parseFloat(getComputedStyle(mark).width),
                centerX: markBox.x + markBox.width / 2,
                centerY: markBox.y + markBox.height / 2,
              }
            : null,
      }
    },
    { text: word, selector: markSelector },
  )
}

/** The button works: disabled, its word in view, one spinner inside, the width unchanged. */
async function expectBusy(button: Locator, word: string, rest: Look): Promise<Look & { mark: Mark }> {
  await expect(button, `${word} says it is busy`).toHaveAttribute('aria-busy', 'true')
  await expect(button, `${word} is disabled while busy`).toBeDisabled()
  await expect(button, `${word} keeps its word in view while busy`).toHaveAccessibleName(word)
  await expect(button, `${word} does not change its word`).toHaveText(word)
  await expect(button.locator(SPINNER), `${word} shows one spinner`).toHaveCount(1)
  await expect(button.locator('svg'), `${word} shows nothing beside its spinner and word`).toHaveCount(1)

  const busy = await lookOf(button, word, SPINNER)
  expect(busy.mark, `${word}: the spinner is inside the button`).not.toBeNull()
  const mark = busy.mark!
  expectNear(busy.width, rest.width, `${word} keeps its width`)
  expect(mark.centerX - mark.size / 2, `${word}: the spinner starts inside the button`).toBeGreaterThanOrEqual(busy.x)
  expect(mark.centerX + mark.size / 2, `${word}: the spinner stands left of the word`).toBeLessThanOrEqual(busy.wordLeft)
  return { ...busy, mark }
}

/** With an icon, the spinner takes the icon's place and size and the word stays where it was. */
async function expectSpinnerForIcon(button: Locator, word: string, rest: Look): Promise<void> {
  const busy = await expectBusy(button, word, rest)
  expect(rest.mark, `${word} has an icon at rest`).not.toBeNull()
  expectNear(busy.mark.size, rest.mark!.size, `${word}: the spinner has the icon's size`)
  expectNear(busy.mark.centerX, rest.mark!.centerX, `${word}: the spinner stands where the icon was`)
  expectNear(busy.mark.centerY, rest.mark!.centerY, `${word}: the spinner is on the icon's line`)
  expectNear(busy.wordLeft, rest.wordLeft, `${word}: the word does not move`)
}

/** With no icon, spinner and word stand together in the middle of the button. */
async function expectSpinnerBeforeWord(button: Locator, word: string, rest: Look, spinnerSize: number): Promise<void> {
  expect(rest.mark, `${word} has no icon at rest`).toBeNull()
  const busy = await expectBusy(button, word, rest)
  expectNear(busy.mark.size, spinnerSize, `${word}: the spinner's size on a ${rest.height} px high button`)
  const spinnerLeft = busy.mark.centerX - busy.mark.size / 2
  expectNear(busy.wordLeft - (spinnerLeft + busy.mark.size), GAP, `${word}: the gap between spinner and word`)
  expectNear(spinnerLeft - busy.x, busy.x + busy.width - busy.wordRight, `${word}: the same margin at both sides`, 1.5)
}

/** Once the work has ended the button looks as before. */
async function expectAtRest(button: Locator, word: string, rest: Look): Promise<void> {
  await expect(button, `${word} is enabled again`).toBeEnabled()
  await expect(button).not.toHaveAttribute('aria-busy', 'true')
  await expect(button.locator(SPINNER)).toHaveCount(0)
  await expect(button).toHaveText(word)
  const after = await lookOf(button, word, 'svg')
  expectNear(after.width, rest.width, `${word} has its width again`)
  expect(after.mark === null, `${word} has the icon it had before, or none`).toBe(rest.mark === null)
}

async function openSuitePage(page: Page): Promise<void> {
  await page.goto(`/suites/${seeded.suiteId}`)
  await expect(page.getByTestId('suite-detail-page')).toBeVisible()
  await expect(page.getByTestId('suite-detail-page').getByText(seeded.testName, { exact: true })).toBeVisible()
}

test.beforeAll(async ({ request }) => {
  const testName = uniqueName(`${PREFIX} test`)
  const testId = await seedQuickTest(request, testName)
  const suiteName = uniqueName(`${PREFIX} suite`)
  const suiteId = await seedSuite(request, suiteName, [testId])
  const stored = await (await request.get(`${BACKEND_URL}/suites/${suiteId}`)).json()
  expect((stored.data ?? stored).name, 'the seeded Suite reads back').toBe(suiteName)
  seeded = { testId, testName, suiteId, suiteName }
})

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { suites: [seeded.suiteId], tests: [seeded.testId] })
})

test.describe('V-BUTTON-BUSY-01: busy buttons', () => {
  test('Save in Proxy Setup: the spinner takes the place of its icon', async ({ page }) => {
    const release = await failApiRoute(page, apiPathMatcher('/network/proxy'), REFUSED, 'PATCH')
    await page.goto('/settings/network/proxy/setup')
    const tab = page.getByTestId('network-proxy-setup-tab')
    await tab.getByRole('switch', { name: 'Use a proxy', exact: true }).click()
    // The stack's WAVE host sets no proxy of its own, so only Custom can be saved.
    await tab.getByRole('group', { name: 'Source', exact: true }).getByRole('button', { name: 'Custom', exact: true }).click()
    await tab.locator('input[name="proxy-host"]').fill('proxy.example.test')
    await tab.locator('input[name="proxy-port"]').fill('3128')
    // Found by its text, not its name: a hidden word has no accessible name.
    const save = tab.locator('button').filter({ hasText: /^Save$/ })
    await expect(save).toBeEnabled()
    const rest = await lookOf(save, 'Save', 'svg')

    await save.click()
    await expectSpinnerForIcon(save, 'Save', rest)

    release()
    await expectAtRest(save, 'Save', rest)
  })

  test('Save in an edit window: the spinner takes the place of its icon', async ({ page }) => {
    const release = await failApiRoute(page, apiPathMatcher(`/suites/${seeded.suiteId}`), REFUSED, 'PUT')
    await openSuitePage(page)
    await page.getByTestId('edit-details-btn').click()
    const dialog = page.getByTestId('edit-details-dialog')
    await dialog.getByTestId('edit-details-name').fill(`${seeded.suiteName} new`)
    const save = dialog.getByTestId('edit-dialog-save')
    await expect(save).toBeEnabled()
    const rest = await lookOf(save, 'Save', 'svg')

    await save.click()
    await expectSpinnerForIcon(save, 'Save', rest)

    release()
    await expectAtRest(save, 'Save', rest)
  })

  test('Delete of a Suite: the spinner comes before the word', async ({ page }) => {
    const release = await failApiRoute(page, apiPathMatcher(`/suites/${seeded.suiteId}`), REFUSED, 'DELETE')
    await openSuitePage(page)
    await page.getByTestId('suite-delete-btn').click()
    const remove = page.getByTestId('delete-confirmation-dialog').getByTestId('delete-confirm-btn')
    await expect(remove).toBeEnabled()
    const rest = await lookOf(remove, 'Delete', 'svg')

    await remove.click()
    await expectSpinnerBeforeWord(remove, 'Delete', rest, 12)

    release()
    await expectAtRest(remove, 'Delete', rest)
  })

  test('Download in the Export window: the spinner comes before the word', async ({ page }) => {
    const release = await failApiRoute(page, apiPathMatcher(`/tests/${seeded.testId}/export`), REFUSED)
    await page.goto(`/tests?search=${encodeURIComponent(seeded.testName)}`)
    const row = page.locator(`[data-testid="test-row"][data-row-id="${seeded.testId}"]`)
    await row.getByTestId('action-menu-trigger').click()
    await page.getByTestId('action-export').click()
    const download = page.getByTestId('export-dialog').getByTestId('export-button')
    await expect(download).toBeEnabled()
    const rest = await lookOf(download, 'Download', 'svg')

    await download.click()
    await expectSpinnerBeforeWord(download, 'Download', rest, 12)

    release()
    await expectAtRest(download, 'Download', rest)
  })

  test('Validate and Import in the Import window: the spinner comes before the word', async ({ page, request }) => {
    const exported = await request.get(`${BACKEND_URL}/tests/${seeded.testId}/export?format=yaml&secrets=mask`)
    expect(exported.ok(), 'the seeded Test exports').toBeTruthy()
    const releaseCheck = await holdApiRoute(page, apiPathMatcher('/tests/import/validate'), true, 'POST')
    const releaseImport = await failApiRoute(page, apiPathMatcher('/tests/import'), REFUSED, 'POST')

    await page.goto('/tests')
    await expect(page.getByTestId('tests-page')).toHaveAttribute('aria-busy', 'false')
    await page.getByTestId('import-button').click()
    const dialog = page.getByTestId('import-dialog')
    await dialog.getByTestId('file-input').setInputFiles({
      name: 'busy.yaml',
      mimeType: 'text/yaml',
      buffer: await exported.body(),
    })
    const validate = dialog.getByTestId('validate-button')
    await expect(validate).toBeEnabled()
    const validateRest = await lookOf(validate, 'Validate', 'svg')
    await validate.click()
    await expectSpinnerBeforeWord(validate, 'Validate', validateRest, 12)

    releaseCheck()
    await expect(dialog.getByTestId('review-step')).toBeVisible()
    const importButton = dialog.getByTestId('import-button')
    await expect(importButton).toBeEnabled()
    const importRest = await lookOf(importButton, 'Import', 'svg')
    await importButton.click()
    await expectSpinnerBeforeWord(importButton, 'Import', importRest, 12)

    releaseImport()
    await expectAtRest(importButton, 'Import', importRest)
  })

  test('Run in the Run dialog of a Suite: the spinner comes before the word', async ({ page }) => {
    const release = await failApiRoute(page, apiPathMatcher('/executions'), REFUSED, 'POST')
    await openSuitePage(page)
    await page.getByTestId('suite-run-btn').click()
    const dialog = page.getByTestId('run-dialog-content')
    await dialog.getByRole('button', { name: 'Local', exact: true }).click()
    const run = dialog.getByTestId('run-dialog-run')
    await expect(run).toBeEnabled()
    const rest = await lookOf(run, 'Run', 'svg')

    await run.click()
    await expectSpinnerBeforeWord(run, 'Run', rest, 10)

    release()
    await expectAtRest(run, 'Run', rest)
  })
})
