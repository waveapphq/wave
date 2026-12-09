/** V-RUN-DIALOG-SEARCH: the Run dialog Test Selection search, hidden picks line and Select all shown, regression and suite variants (REQ-5.2.1.37). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import {
  cleanUpListSeeds,
  newListSeeds,
  openListFiltered,
  seedListRegression,
  seedListSuite,
  seedListTest,
  seedToken,
} from '../../../helpers/list-seed'

const seeds = newListSeeds()
const TOKEN = seedToken('zz-rds')
const NAMES = {
  alpha: `${TOKEN} Alpha`,
  billing: `${TOKEN} Billing`,
  login: `${TOKEN} login`,
  checkout: `${TOKEN} checkout`,
  invoice: `${TOKEN} invoice`,
  refund: `${TOKEN} refund login`,
  suite: `${TOKEN} Suite`,
  regression: `${TOKEN} Regression`,
}
const ONE_HIDDEN = '1 selected test is hidden by the search'
const TWO_HIDDEN = '2 selected tests are hidden by the search'

const dialogOf = (page: Page) => page.getByTestId('run-dialog-content')
const testBox = (dialog: Locator, name: string) => dialog.getByRole('checkbox', { name, exact: true })
const shownTests = (dialog: Locator) => dialog.getByTestId('run-dialog-test-item')
const selectAllRow = (dialog: Locator) => dialog.getByTestId('run-dialog-select-all')
const hiddenLine = (dialog: Locator) => dialog.getByText(/selected tests? (is|are) hidden by the search/)

async function shownNames(dialog: Locator): Promise<string[]> {
  return (await shownTests(dialog).locator('label').allInnerTexts()).map((name) => name.trim()).sort()
}

/** Open the row's Run dialog and clear the all-selected start with Select All. */
async function openRunDialogCleared(page: Page, route: '/suites' | '/regressions', rowTestId: string, name: string): Promise<Locator> {
  await openListFiltered(page, route, TOKEN)
  const row = page.getByTestId(rowTestId).filter({ hasText: name }).first()
  await row.getByRole('button', { name: `Run ${name}`, exact: true }).click()
  const dialog = dialogOf(page)
  await expect(dialog).toBeVisible()
  await expect(selectAllRow(dialog).getByRole('checkbox')).toHaveAttribute('data-state', 'checked')
  await selectAllRow(dialog).getByRole('checkbox').click()
  await expect(selectAllRow(dialog).getByRole('checkbox')).toHaveAttribute('data-state', 'unchecked')
  return dialog
}

test.beforeAll(async ({ request }) => {
  const login = await seedListTest(request, seeds, NAMES.login)
  const checkout = await seedListTest(request, seeds, NAMES.checkout)
  const invoice = await seedListTest(request, seeds, NAMES.invoice)
  const refund = await seedListTest(request, seeds, NAMES.refund)
  const alpha = await seedListSuite(request, seeds, NAMES.alpha, [login, checkout])
  const billing = await seedListSuite(request, seeds, NAMES.billing, [invoice, refund])
  await seedListRegression(request, seeds, NAMES.regression, [alpha, billing])
  await seedListSuite(request, seeds, NAMES.suite, [login, checkout, invoice])
})

test.afterAll(async ({ request }) => {
  await cleanUpListSeeds(request, seeds)
})

test.describe('V-RUN-DIALOG-SEARCH: regression variant', () => {
  test('a suite name match shows that suite with all its tests', async ({ page }) => {
    const dialog = await openRunDialogCleared(page, '/regressions', 'regression-row', NAMES.regression)
    const search = dialog.getByRole('searchbox', { name: 'Search suites and tests' })
    await expect(search).toHaveAttribute('placeholder', 'Search suites or tests…')

    await search.fill('billing')
    await expect(dialog.getByTestId('suite-group-name')).toHaveText([NAMES.billing])
    await expect.poll(() => shownNames(dialog), { message: 'a matching suite shows all its tests' }).toEqual([NAMES.invoice, NAMES.refund].sort())
    await expect(dialog.getByText('No tests', { exact: true })).toHaveCount(0)
  })

  test('a test name match shows only the matching tests under their suites', async ({ page }) => {
    const dialog = await openRunDialogCleared(page, '/regressions', 'regression-row', NAMES.regression)
    await dialog.getByRole('searchbox', { name: 'Search suites and tests' }).fill('login')
    await expect(dialog.getByTestId('suite-group-name')).toHaveText([NAMES.alpha, NAMES.billing])
    expect(await shownNames(dialog)).toEqual([NAMES.login, NAMES.refund].sort())
  })

  test('picks stay through a search, and a muted line counts the picks the search hides', async ({ page }) => {
    const dialog = await openRunDialogCleared(page, '/regressions', 'regression-row', NAMES.regression)
    const search = dialog.getByRole('searchbox', { name: 'Search suites and tests' })
    await testBox(dialog, NAMES.checkout).click()
    await expect(dialog.getByTestId('run-dialog-selected-count')).toHaveText('1/4 tests in 2 suites')
    await expect(hiddenLine(dialog), 'no line while nothing is hidden').toHaveCount(0)

    await search.fill('billing')
    await expect(dialog.getByText(ONE_HIDDEN, { exact: true })).toBeVisible()
    await expect(dialog.getByText(ONE_HIDDEN, { exact: true })).toHaveAttribute('aria-live', 'polite')
    await expect(dialog.getByTestId('run-dialog-selected-count'), 'the counter counts every pick').toHaveText('1/4 tests in 2 suites')

    await testBox(dialog, NAMES.invoice).click()
    await expect(dialog.getByText(ONE_HIDDEN, { exact: true })).toBeVisible()
    await search.fill('no-such-name')
    await expect(dialog.getByText(TWO_HIDDEN, { exact: true })).toBeVisible()

    await search.fill('')
    await expect(hiddenLine(dialog)).toHaveCount(0)
    await expect(testBox(dialog, NAMES.checkout)).toBeChecked()
    await expect(testBox(dialog, NAMES.invoice)).toBeChecked()
    await expect(dialog.getByTestId('run-dialog-selected-count')).toHaveText('2/4 tests in 2 suites')
  })

  test('during a search the Select All row reads Select all shown and picks only the shown tests', async ({ page }) => {
    const dialog = await openRunDialogCleared(page, '/regressions', 'regression-row', NAMES.regression)
    const search = dialog.getByRole('searchbox', { name: 'Search suites and tests' })
    await expect(selectAllRow(dialog)).toContainText('Select All')

    await search.fill('login')
    await expect(selectAllRow(dialog)).toHaveText('Select all shown')
    await selectAllRow(dialog).getByRole('checkbox', { name: 'Select all shown' }).click()
    await expect(dialog.getByTestId('run-dialog-selected-count')).toHaveText('2/4 tests in 2 suites')

    await search.fill('')
    await expect(selectAllRow(dialog)).toHaveText('Select All')
    await expect(testBox(dialog, NAMES.login)).toBeChecked()
    await expect(testBox(dialog, NAMES.refund)).toBeChecked()
    await expect(testBox(dialog, NAMES.checkout)).not.toBeChecked()
    await expect(testBox(dialog, NAMES.invoice)).not.toBeChecked()
  })
})

test.describe('V-RUN-DIALOG-SEARCH: suite variant', () => {
  test('picks stay through a search, the hidden line counts them, and Select all shown picks only the shown tests', async ({
    page,
  }) => {
    const dialog = await openRunDialogCleared(page, '/suites', 'suite-row', NAMES.suite)
    const search = dialog.getByRole('searchbox', { name: 'Search tests' })
    await expect(search).toHaveAttribute('placeholder', 'Search tests…')

    await testBox(dialog, NAMES.login).click()
    await search.fill('checkout')
    expect(await shownNames(dialog)).toEqual([NAMES.checkout])
    await expect(dialog.getByText(ONE_HIDDEN, { exact: true })).toBeVisible()
    await expect(dialog.getByTestId('run-dialog-selected-count')).toHaveText('1/3')

    await expect(selectAllRow(dialog)).toHaveText('Select all shown')
    await selectAllRow(dialog).getByRole('checkbox', { name: 'Select all shown' }).click()
    await expect(dialog.getByTestId('run-dialog-selected-count')).toHaveText('2/3')

    await search.fill('')
    await expect(selectAllRow(dialog)).toHaveText('Select All')
    await expect(hiddenLine(dialog)).toHaveCount(0)
    await expect(testBox(dialog, NAMES.login)).toBeChecked()
    await expect(testBox(dialog, NAMES.checkout)).toBeChecked()
    await expect(testBox(dialog, NAMES.invoice)).not.toBeChecked()
  })
})
