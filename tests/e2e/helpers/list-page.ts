/** Moves and reads a person makes on a list page or a table: search, filter, pages, selection, and what the address holds (REQ-5.2.1.50, REQ-5.2.1.35). */

import { expect, type Locator, type Page } from './playwright-fixtures'

type Scope = Page | Locator

/** The named parts of the address now; a part that is absent reads null. */
export function addressOf(page: Page, keys: string[]): Record<string, string | null> {
  const params = new URL(page.url()).searchParams
  return Object.fromEntries(keys.map((key) => [key, params.get(key)]))
}

/** The path and query of the page now. */
export function pathOf(page: Page): string {
  const url = new URL(page.url())
  return `${url.pathname}${url.search}`
}

/** Every body row of a table. */
export const tableRows = (scope: Scope): Locator => scope.locator('tr[data-row-id]')

/** The row of one entity. */
export const rowOf = (scope: Scope, id: string): Locator => scope.locator(`tr[data-row-id="${id}"]`)

/** The search box of a list page or of one table. */
export const searchBox = (scope: Scope): Locator => scope.getByRole('searchbox').first()

/** Which page of how many the table shows. */
export const pageLabel = (scope: Scope): Locator =>
  scope.getByTestId('pagination-navigation').getByText(/^Page \d+ of \d+$/)

export async function nextPage(scope: Scope): Promise<void> {
  await scope.getByRole('button', { name: 'Next page', exact: true }).click()
}

/** Pick the entries per page of one table. */
export async function pickPageSize(page: Page, scope: Scope, size: number): Promise<void> {
  await scope.getByTestId('page-size-selector').click()
  await page.getByRole('option', { name: String(size), exact: true }).click()
  await expect(scope.getByTestId('page-size-selector')).toHaveText(String(size))
}

/** Switch one or more choices of a filter on or off, and close its list. */
export async function toggleFilter(page: Page, testId: string, labels: string[]): Promise<void> {
  await page.getByTestId(testId).click()
  for (const label of labels) await page.getByRole('option', { name: label, exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('option')).toHaveCount(0)
}

/** The choices a filter offers, from top to bottom. */
export async function filterChoices(page: Page, testId: string): Promise<string[]> {
  await page.getByTestId(testId).click()
  await expect(page.getByRole('option').first()).toBeVisible()
  const labels = (await page.getByRole('option').allInnerTexts()).map((text) => text.trim())
  await page.keyboard.press('Escape')
  await expect(page.getByRole('option')).toHaveCount(0)
  return labels
}

/** Enter selection mode and tick these rows. */
export async function selectRows(page: Page, ids: string[]): Promise<void> {
  await page.getByRole('button', { name: /^Mass Action/ }).click()
  for (const id of ids) await rowOf(page, id).getByTestId('row-checkbox').click()
  await expect(page.getByTestId('selection-counter')).toHaveText(new RegExp(`^(All )?${ids.length} selected`))
}

/** Choose what to do with the open selection: an item of the Mass Action menu, or a button of the Functions list. */
export async function chooseMassAction(page: Page, item: 'Delete' | 'Duplicate' | 'Export'): Promise<void> {
  const button = page.getByTestId(`bulk-${item.toLowerCase()}`)
  if (await button.isVisible()) {
    await button.click()
    return
  }
  await page.getByTestId('selection-counter').click()
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}

/** The window a mass delete asks in. */
export const confirmWindow = (page: Page): Locator => page.getByRole('alertdialog')

/** Answer Delete All in the window of a mass delete. */
export async function confirmDeleteAll(page: Page): Promise<void> {
  await confirmWindow(page).getByRole('button', { name: 'Delete All', exact: true }).click()
}
