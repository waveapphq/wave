/** V-SEARCH-BOX-01: every search box has the search icon and, with text, a clear button (REQ-5.2.1.7). */

import { randomUUID } from 'node:crypto'
import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { expandPalette } from '../../helpers/canvas'
import { BACKEND_URL } from '../../helpers/config'
import { exec } from '../../helpers/exec'
import { openTest, publishLibraryFunction } from '../../helpers/fn-seed'
import { selectProfileModalEnvironment } from '../../helpers/profiles'
import { deleteEntities, seedQuickTest, seedRegression, seedSuite } from '../../helpers/tracked-run'

const STAMP = randomUUID().slice(0, 8)
const NAMES = {
  checkout: `zz-search ${STAMP} checkout`,
  orders: `zz-search ${STAMP} orders`,
  suite: `zz-search ${STAMP} suite`,
  regression: `zz-search ${STAMP} regression`,
  format: `zz-search ${STAMP} format`,
  parse: `zz-search ${STAMP} parse`,
  tag: `checkout-${STAMP}`,
  otherTag: `orders-${STAMP}`,
}

let seeded: { testIds: string[]; suiteId: string; regressionId: string; functionIds: string[] }

const clearButton = (scope: Page | Locator): Locator => scope.getByRole('button', { name: 'Clear search', exact: true })

/** How many icons stand at the box's left end, before its text and on its line. */
async function iconsBeforeText(box: Locator): Promise<number> {
  return box.evaluate((input) => {
    const field = input.getBoundingClientRect()
    const textStart = field.left + Number.parseFloat(getComputedStyle(input).paddingLeft)
    const middle = field.top + field.height / 2
    // The outermost element still as high as the box: the icon may stand beside the box's own wrappers.
    let line = input.parentElement!
    while (line.parentElement && line.parentElement.getBoundingClientRect().height <= field.height + 8) line = line.parentElement
    return Array.from(line.querySelectorAll('svg')).filter((icon) => {
      const rect = icon.getBoundingClientRect()
      return rect.width > 0 && rect.left >= field.left - 30 && rect.right <= textStart && Math.abs(rect.top + rect.height / 2 - middle) <= 2
    }).length
  })
}

/** An empty box shows its search icon alone. */
async function expectEmpty(scope: Page | Locator, box: Locator, what: string): Promise<void> {
  await expect(box).toBeVisible()
  await expect(box, `${what} is empty`).toHaveValue('')
  await expect.poll(() => iconsBeforeText(box), { message: `${what} has the search icon at the left` }).toBe(1)
  await expect(clearButton(scope), `${what} has no clear button while empty`).toHaveCount(0)
}

/** With text, the search icon stays and the clear button stands at the right end of the box. */
async function expectFilled(scope: Page | Locator, box: Locator, what: string): Promise<void> {
  const clear = clearButton(scope)
  await expect(clear, `${what} shows one clear button once there is text`).toHaveCount(1)
  await expect(clear).toBeVisible()
  expect(await iconsBeforeText(box), `${what} keeps the search icon`).toBe(1)
  const frame = (await box.locator('xpath=..').boundingBox())!
  const cross = (await clear.boundingBox())!
  expect(Math.abs(cross.y + cross.height / 2 - (frame.y + frame.height / 2)), `${what}: the clear button is on the box's line`).toBeLessThanOrEqual(2)
  expect(cross.x, `${what}: the clear button is in the right half`).toBeGreaterThan(frame.x + frame.width / 2)
  expect(cross.x + cross.width, `${what}: the clear button is inside the box`).toBeLessThanOrEqual(frame.x + frame.width + 1)
}

/** Types, clears with the mouse, types again and clears with Enter; `narrowed` and `whole` read the list below. */
async function expectClears(
  scope: Page | Locator,
  box: Locator,
  text: string,
  what: string,
  list: { narrowed: () => Promise<void>; whole: () => Promise<void> },
): Promise<void> {
  await box.fill(text)
  await expectFilled(scope, box, what)
  await list.narrowed()

  await clearButton(scope).click()
  await expect(box, `${what}: a click on the clear button empties the box`).toHaveValue('')
  await expect(box, `${what}: the cursor stays in the box after a click`).toBeFocused()
  await expect(clearButton(scope)).toHaveCount(0)
  await list.whole()

  await box.fill(text)
  await list.narrowed()
  await box.press('Tab')
  await expect(clearButton(scope), `${what}: Tab goes from the box to its clear button`).toBeFocused()
  await clearButton(scope).press('Enter')
  await expect(box, `${what}: Enter on the clear button empties the box`).toHaveValue('')
  await expect(box, `${what}: the cursor is back in the box after Enter`).toBeFocused()
  await list.whole()
}

/** Open the Copy Values window of the seeded Database Config Profile, with Staging as the target. */
async function openCopyValues(page: Page): Promise<Locator> {
  await page.goto('/profiles')
  const row = page.getByTestId('profile-row').filter({ has: page.getByTestId('profile-name').getByText('Database Config', { exact: true }) })
  await row.getByTestId('action-edit').click()
  const form = page.getByRole('dialog').first()
  await selectProfileModalEnvironment(page, form, 'Staging')
  await expect(form.getByTestId('env-selector')).toHaveText('Staging')
  await form.getByRole('button', { name: /Copy Values/i }).click()
  const copy = page.getByRole('dialog').filter({ hasText: 'Copy Values From' })
  await expect(copy).toBeVisible()
  return copy
}

test.beforeAll(async ({ request }) => {
  // Clears the store, then seeds five Environments and the Database Config Profile with a value in each.
  exec('./tests/e2e/fixtures/profiles/v-prof-03/01-seed.sh')
  const testIds = [
    await seedQuickTest(request, NAMES.checkout, [NAMES.tag]),
    await seedQuickTest(request, NAMES.orders, [NAMES.otherTag]),
  ]
  const suiteId = await seedSuite(request, NAMES.suite, testIds)
  const regressionId = await seedRegression(request, NAMES.regression, [suiteId])
  const functionIds = [
    (await publishLibraryFunction(request, { name: NAMES.format })).functionId,
    (await publishLibraryFunction(request, { name: NAMES.parse })).functionId,
  ]
  seeded = { testIds, suiteId, regressionId, functionIds }

  const environments = await (await request.get(`${BACKEND_URL}/environments/names`)).json()
  expect((environments.data as Array<{ name: string }>).map((env) => env.name).sort(), 'the seeded Environments read back').toEqual([
    'Development',
    'Integration',
    'Local',
    'Production',
    'QA',
    'Staging',
  ])
  const tags = await (await request.get(`${BACKEND_URL}/tests/tags`)).json()
  expect(tags.data, 'the seeded tags read back').toEqual(expect.arrayContaining([NAMES.tag, NAMES.otherTag]))
})

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { regressions: [seeded.regressionId], suites: [seeded.suiteId], tests: seeded.testIds })
  for (const id of seeded.functionIds) {
    const gone = await request.delete(`${BACKEND_URL}/functions/${id}?cascade=true`)
    expect(gone.ok(), `DELETE /functions/${id}`).toBeTruthy()
  }
})

test.describe('V-SEARCH-BOX-01: search boxes', () => {
  test('the Environment and the tests box of the Suite Run dialog', async ({ page }) => {
    await page.goto(`/suites/${seeded.suiteId}`)
    await page.getByTestId('suite-run-btn').click()
    const dialog = page.getByTestId('run-dialog-content')
    const row = (name: string) => dialog.getByRole('button', { name, exact: true })
    const item = (name: string) => dialog.getByTestId('run-dialog-test-item').filter({ hasText: name })
    await expect(item(NAMES.orders)).toBeVisible()

    const environments = dialog.getByRole('searchbox', { name: 'Search environments', exact: true })
    const tests = dialog.getByRole('searchbox', { name: 'Search tests', exact: true })
    await expectEmpty(dialog, environments, 'the Environment box')
    await expectEmpty(dialog, tests, 'the tests box')

    await expectClears(dialog, environments, 'Stag', 'the Environment box', {
      narrowed: () => expect(row('Production')).toHaveCount(0),
      whole: () => expect(row('Production')).toHaveCount(1),
    })
    await expect(dialog.locator('[aria-current="true"]'), 'clearing picks no Environment').toHaveCount(0)

    await expectClears(dialog, tests, 'checkout', 'the tests box', {
      narrowed: () => expect(item(NAMES.orders)).toHaveCount(0),
      whole: () => expect(item(NAMES.orders)).toHaveCount(1),
    })
    await expect(dialog.getByTestId('run-dialog-selected-count'), 'clearing changes no pick').toHaveText('2/2')
  })

  test('the suites and tests box of the Regression Run dialog', async ({ page }) => {
    await page.goto(`/regressions/${seeded.regressionId}`)
    await page.getByTestId('regression-run-btn').click()
    const dialog = page.getByTestId('run-dialog-content')
    const item = (name: string) => dialog.getByTestId('run-dialog-test-item').filter({ hasText: name })
    const box = dialog.getByRole('searchbox', { name: 'Search suites and tests', exact: true })
    await expect(item(NAMES.orders)).toBeVisible()

    await expectEmpty(dialog, box, 'the suites and tests box')
    await expectClears(dialog, box, 'checkout', 'the suites and tests box', {
      narrowed: () => expect(item(NAMES.orders)).toHaveCount(0),
      whole: () => expect(item(NAMES.orders)).toHaveCount(1),
    })
  })

  test('the Tags filter of the Tests page: clearing picks no tag', async ({ page }) => {
    await page.goto('/tests')
    const filter = page.getByTestId('filter-tags')
    await filter.click()
    const popover = page.getByRole('dialog').filter({ has: page.getByPlaceholder('Search tags…') })
    const box = popover.getByPlaceholder('Search tags…')
    const option = (name: string) => popover.getByRole('option', { name, exact: true })
    await expect(option(NAMES.otherTag)).toBeVisible()

    await expectEmpty(popover, box, 'the Tags box')
    await expectClears(popover, box, NAMES.tag, 'the Tags box', {
      narrowed: async () => {
        await expect(option(NAMES.tag)).toBeVisible()
        await expect(option(NAMES.otherTag)).toHaveCount(0)
      },
      whole: () => expect(option(NAMES.otherTag)).toBeVisible(),
    })
    await expect(filter, 'Enter on the clear button picked no tag').toHaveText('Tags')
    expect(new URL(page.url()).searchParams.get('tags'), 'the list is not filtered').toBeNull()
  })

  test('the Functions Library', async ({ page }) => {
    await openTest(page, seeded.testIds[0])
    await expandPalette(page)
    await page.getByTestId('palette-blocks-library-button').click()
    const card = (name: string) => page.getByTestId('library-card').filter({ hasText: name })
    await expect(card(NAMES.parse)).toBeVisible()

    const box = page.getByRole('searchbox', { name: 'Search Functions', exact: true })
    await expectEmpty(page, box, 'the Functions Library box')
    await expectClears(page, box, NAMES.format, 'the Functions Library box', {
      narrowed: async () => {
        await expect(card(NAMES.format)).toBeVisible()
        await expect(card(NAMES.parse)).toHaveCount(0)
      },
      whole: () => expect(card(NAMES.parse)).toBeVisible(),
    })
  })

  test('the Copy Values window of a Profile', async ({ page }) => {
    const copy = await openCopyValues(page)
    const environment = (name: string) => copy.getByRole('button').filter({ hasText: name })
    const box = copy.locator('input')
    await expect(environment('Production')).toBeVisible()

    await expectEmpty(copy, box, 'the Copy Values box')
    await expectClears(copy, box, 'Integ', 'the Copy Values box', {
      narrowed: async () => {
        await expect(environment('Integration')).toBeVisible()
        await expect(environment('Production')).toHaveCount(0)
      },
      whole: () => expect(environment('Production')).toBeVisible(),
    })
    await expect(copy.getByRole('button', { name: 'Apply', exact: true }), 'clearing picks no Environment').toBeDisabled()
  })
})
