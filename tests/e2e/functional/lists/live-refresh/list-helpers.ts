/** Reads the four run lists the way a person watches them: a row's status, its element kept across re-reads, and the page's loading state. */

import { expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'

export type ListName = 'tests' | 'suites' | 'regressions' | 'executions'

/** A re-read every 5 s, plus room for the read itself and the paint. */
export const REFRESH_WAIT_MS = 8_000

const PAGE_TESTID: Record<ListName, string> = {
  tests: 'tests-page',
  suites: 'suites-page',
  regressions: 'regressions-page',
  executions: 'executions-page',
}

const ROW_TESTID: Record<ListName, string> = {
  tests: 'test-row',
  suites: 'suite-row',
  regressions: 'regression-row',
  executions: 'execution-row',
}

/** Open a list, narrowed by search to the spec's own rows where the list takes a search. */
export async function openList(page: Page, list: ListName, search?: string): Promise<void> {
  const query = search && list !== 'executions' ? `?search=${encodeURIComponent(search)}` : ''
  await page.goto(`/${list}${query}`)
  await expect(page.getByTestId(PAGE_TESTID[list])).toBeVisible({ timeout: 15_000 })
}

export function listRow(page: Page, list: ListName, id: string): Locator {
  return page.locator(`[data-testid="${ROW_TESTID[list]}"][data-row-id="${id}"]`)
}

/** Count every page load and every time the page shows its loading state from now on. */
export async function watchPage(page: Page, list: ListName): Promise<() => Promise<{ busy: number; loads: number }>> {
  let loads = 0
  page.on('load', () => {
    loads += 1
  })
  await page.evaluate((testId) => {
    const w = window as unknown as { __e2eBusy: number }
    w.__e2eBusy = 0
    const isBusy = () => document.querySelector(`[data-testid="${testId}"]`)?.getAttribute('aria-busy') === 'true'
      || document.querySelector('[data-testid="skeleton-row"], [data-testid="table-skeleton"]') !== null
    new MutationObserver(() => {
      if (isBusy()) w.__e2eBusy += 1
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-busy'] })
  }, PAGE_TESTID[list])
  return async () => ({ busy: await page.evaluate(() => (window as unknown as { __e2eBusy: number }).__e2eBusy), loads })
}

/** Tag a row's element so a later check can tell the same element from a re-mounted one. */
export async function markRow(row: Locator): Promise<void> {
  await row.evaluate((el) => {
    ;(el as unknown as { __e2eMark?: boolean }).__e2eMark = true
  })
}

export async function isSameRow(row: Locator): Promise<boolean> {
  return row.evaluate((el) => (el as unknown as { __e2eMark?: boolean }).__e2eMark === true)
}

/** Wait for the list's own read of the backend, the one a re-read sends. */
export function nextListRead(page: Page, list: ListName, timeout: number): Promise<unknown> {
  return page.waitForRequest(
    (req) => req.method() === 'GET' && new RegExp(`^/${list}/?$`).test(new URL(req.url()).pathname),
    { timeout },
  )
}
