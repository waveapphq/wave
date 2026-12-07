/** V-EMPTY-TABLE-FOOTER: suite and regression detail tables with no rows draw no paging footer (LIST-27). */

import { randomUUID } from 'crypto'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../helpers/config'
import { createEntity } from '../../helpers/entity-variables'

const TOKEN = randomUUID().slice(0, 8)
const NO_MATCH = `zz-no-match-${TOKEN}`

const seeded = { emptySuite: '', emptyRegression: '', test: '', suite: '', regression: '' }

async function deleteEntity(request: APIRequestContext, path: string, id: string): Promise<void> {
  if (!id) return
  const response = await request.delete(`${BACKEND_URL}${path}/${id}`)
  expect(response.ok(), `DELETE ${path}/${id}: ${response.status()}`).toBeTruthy()
}

async function openDetail(page: Page, kind: 'suites' | 'regressions', id: string, table: string): Promise<Locator> {
  await page.goto(`/${kind}/${id}`)
  const detail = page.getByTestId(kind === 'suites' ? 'suite-detail-page' : 'regression-detail-page')
  await expect(detail).toBeVisible()
  return page.getByTestId(table)
}

const footer = (table: Locator) => table.getByTestId('pagination')
const dataRows = (table: Locator) => table.locator('tbody tr[data-row-id]')

test.beforeAll(async ({ request }) => {
  seeded.emptySuite = await createEntity(request, '/suites', { name: `Empty Footer Suite ${TOKEN}` })
  seeded.emptyRegression = await createEntity(request, '/regressions', { name: `Empty Footer Regression ${TOKEN}` })
  seeded.test = await createEntity(request, '/tests', {
    name: `Footer Test ${TOKEN}`,
    version: '1.0.0',
    description: 'One row for the search check',
    workflow: { nodes: [], edges: [] },
    variables: {},
  })
  seeded.suite = await createEntity(request, '/suites', { name: `Footer Suite ${TOKEN}` })
  const added = await request.post(`${BACKEND_URL}/suites/${seeded.suite}/tests`, { data: { test_id: seeded.test } })
  expect(added.ok(), `add the test to the suite: ${added.status()}`).toBeTruthy()
  seeded.regression = await createEntity(request, '/regressions', { name: `Footer Regression ${TOKEN}` })
  const attached = await request.put(`${BACKEND_URL}/regressions/${seeded.regression}`, {
    data: { suites: [seeded.suite] },
  })
  expect(attached.ok(), `attach the suite to the regression: ${attached.status()}`).toBeTruthy()
})

test.afterAll(async ({ request }) => {
  await deleteEntity(request, '/regressions', seeded.regression)
  await deleteEntity(request, '/regressions', seeded.emptyRegression)
  await deleteEntity(request, '/suites', seeded.suite)
  await deleteEntity(request, '/suites', seeded.emptySuite)
  await deleteEntity(request, '/tests', seeded.test)
})

test.describe('V-EMPTY-TABLE-FOOTER: no paging footer under a table with no rows', () => {
  test('LIST-27: an empty suite shows its empty message and no footer', async ({ page }) => {
    const table = await openDetail(page, 'suites', seeded.emptySuite, 'suite-tests-table')
    await expect(table.getByText('No tests in this suite', { exact: true })).toBeVisible()
    await expect(dataRows(table)).toHaveCount(0)

    await expect(footer(table)).toHaveCount(0)
    await expect(table.getByText(/Page \d+ of \d+/)).toHaveCount(0)
    await expect(table.getByText(/^Showing /)).toHaveCount(0)
  })

  test('LIST-27: an empty regression shows its empty message and no footer', async ({ page }) => {
    const table = await openDetail(page, 'regressions', seeded.emptyRegression, 'regression-suites-table')
    await expect(table.getByText('No suites in this regression', { exact: true })).toBeVisible()
    await expect(dataRows(table)).toHaveCount(0)

    await expect(footer(table)).toHaveCount(0)
    await expect(table.getByText(/Page \d+ of \d+/)).toHaveCount(0)
    await expect(table.getByText(/^Showing /)).toHaveCount(0)
  })

  test('LIST-27: a suite search that matches nothing drops the footer', async ({ page }) => {
    const table = await openDetail(page, 'suites', seeded.suite, 'suite-tests-table')
    await expect(dataRows(table)).toHaveCount(1)
    await expect(table.getByTestId('pagination-item-count')).toHaveText('Showing 1-1 of 1 tests')

    const search = page.getByLabel('Search suite tests', { exact: true })
    await search.fill(NO_MATCH)
    await expect(dataRows(table)).toHaveCount(0)
    await expect(footer(table)).toHaveCount(0)

    await search.fill('')
    await expect(table.getByTestId('pagination-item-count')).toHaveText('Showing 1-1 of 1 tests')
  })

  test('LIST-27: a regression search that matches nothing drops the footer', async ({ page }) => {
    const table = await openDetail(page, 'regressions', seeded.regression, 'regression-suites-table')
    await expect(dataRows(table)).toHaveCount(1)
    await expect(table.getByTestId('pagination-item-count')).toHaveText('Showing 1-1 of 1 suites')

    const search = page.getByLabel('Search regression suites', { exact: true })
    await search.fill(NO_MATCH)
    await expect(dataRows(table)).toHaveCount(0)
    await expect(footer(table)).toHaveCount(0)

    await search.fill('')
    await expect(table.getByTestId('pagination-item-count')).toHaveText('Showing 1-1 of 1 suites')
  })
})
