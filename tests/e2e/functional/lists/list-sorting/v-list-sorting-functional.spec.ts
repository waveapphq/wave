/** V-LIST-SORTING-FUNCTIONAL: Tests sort by Tags; the Regressions list opens by Name and sorts by every header (REQ-5.2.1.35, REQ-5.2.1.37). */

import type { Request } from '@playwright/test'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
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
const TESTS_TOKEN = seedToken('zz-tags-sort')
const REG_TOKEN = seedToken('zz-reg-sort')

// Tags sort key: tags sorted A to Z, joined, lowercased; no tags first ascending.
const TESTS = {
  none: `${TESTS_TOKEN} 1 none`,
  zebra: `${TESTS_TOKEN} 2 zebra`,
  two: `${TESTS_TOKEN} 3 two`,
  yak: `${TESTS_TOKEN} 4 yak`,
}
const TAGS_ASC = [TESTS.none, TESTS.two, TESTS.yak, TESTS.zebra]

// Seeded in the order c, a, b so creation order differs from name order.
const REG = { a: `${REG_TOKEN} a`, b: `${REG_TOKEN} b`, c: `${REG_TOKEN} c` }

/** Each Regressions header with its sort field and, where the seed tells them apart, its ascending order. */
const ORDERED_HEADERS: Array<{ header: string; field: string; ascending: string[] }> = [
  { header: 'Name', field: 'name', ascending: [REG.a, REG.b, REG.c] },
  { header: 'Suites', field: 'suites_count', ascending: [REG.b, REG.c, REG.a] },
  { header: 'Tests', field: 'tests_count', ascending: [REG.b, REG.c, REG.a] },
  { header: 'Tags', field: 'tags', ascending: [REG.a, REG.c, REG.b] },
  { header: 'Created At', field: 'created_at', ascending: [REG.c, REG.a, REG.b] },
  { header: 'Updated At', field: 'updated_at', ascending: [REG.c, REG.a, REG.b] },
]

/** Regressions headers the list hides until the Columns menu shows them. */
const HIDDEN_HEADERS = ['Tags', 'Created At', 'Updated At']

/** Headers the never-run seed cannot tell apart: the server still sorts by them. */
const UNORDERED_HEADERS: Array<{ header: string; field: string }> = [
  { header: 'Status', field: 'status' },
  { header: 'Last Run', field: 'last_run' },
]

/** Turn on list columns hidden by default through the Columns menu. */
async function showColumns(page: Page, labels: string[]): Promise<void> {
  await page.getByTestId('columns-button').click()
  for (const label of labels) {
    const item = page.getByRole('menuitemcheckbox', { name: label, exact: true })
    await item.click()
    await expect(item).toHaveAttribute('aria-checked', 'true')
  }
  await page.keyboard.press('Escape')
  for (const label of labels) await expect(page.getByRole('columnheader', { name: label, exact: true })).toBeVisible()
}

/** Click a header and return the direction the list then asked the server for. */
async function clickAndRead(page: Page, header: string, field: string): Promise<'asc' | 'desc'> {
  const listRead = page.waitForResponse((resp) => isRegressionsList(resp.request()))
  await page.getByRole('columnheader', { name: header, exact: true }).click()
  const response = await listRead
  const sort = sortParam(response.request()) ?? ''
  expect(sort, `the list asks the server for sort=${field}:<dir>`).toMatch(new RegExp(`^${field}:(asc|desc)$`))
  expect(response.status(), `GET /regressions sorted by ${field}`).toBe(200)
  const dir = sort.split(':')[1]
  await expect(page.getByRole('columnheader', { name: header, exact: true })).toHaveAttribute(
    'aria-sort',
    dir === 'asc' ? 'ascending' : 'descending',
  )
  return dir as 'asc' | 'desc'
}

async function rowNames(page: Page, rowTestId: string, nameTestId: string): Promise<string[]> {
  return page.getByTestId(rowTestId).getByTestId(nameTestId).allInnerTexts().then((names) => names.map((n) => n.trim()))
}

function isRegressionsList(request: Request): boolean {
  return request.method() === 'GET' && new URL(request.url()).pathname.endsWith('/regressions')
}

function sortParam(request: Request): string | null {
  return isRegressionsList(request) ? new URL(request.url()).searchParams.get('sort') : null
}

test.beforeAll(async ({ request }) => {
  await seedListTest(request, seeds, TESTS.none, [])
  await seedListTest(request, seeds, TESTS.zebra, ['Zebra'])
  await seedListTest(request, seeds, TESTS.two, ['Delta', 'beta'])
  await seedListTest(request, seeds, TESTS.yak, ['yak'])

  const t1 = await seedListTest(request, seeds, `${REG_TOKEN} t1`)
  const t2 = await seedListTest(request, seeds, `${REG_TOKEN} t2`)
  const s1 = await seedListSuite(request, seeds, `${REG_TOKEN} s1`, [t1])
  const s2 = await seedListSuite(request, seeds, `${REG_TOKEN} s2`, [t2])
  await seedListRegression(request, seeds, REG.c, [s1], ['yak'])
  await seedListRegression(request, seeds, REG.a, [s1, s2], [])
  await seedListRegression(request, seeds, REG.b, [], ['Zebra'])
})

test.afterAll(async ({ request }) => {
  await cleanUpListSeeds(request, seeds)
})

test.describe('V-LIST-SORTING-FUNCTIONAL: Tests list Tags sort', () => {
  test('the Tags header orders Tests by their sorted, joined, lowercased tags, no tags first', async ({ page }) => {
    await openListFiltered(page, '/tests', TESTS_TOKEN)
    await expect(page.getByTestId('test-row')).toHaveCount(4)
    await showColumns(page, ['Tags'])

    const header = page.getByRole('columnheader', { name: 'Tags', exact: true })
    await header.click()
    await expect(header).toHaveAttribute('aria-sort', 'ascending')
    await expect.poll(() => rowNames(page, 'test-row', 'test-name')).toEqual(TAGS_ASC)

    await header.click()
    await expect(header).toHaveAttribute('aria-sort', 'descending')
    await expect.poll(() => rowNames(page, 'test-row', 'test-name')).toEqual([...TAGS_ASC].reverse())
  })
})

test.describe('V-LIST-SORTING-FUNCTIONAL: Regressions list sorts on the server', () => {
  test('the list opens sorted by Name ascending and asks the server for name:asc', async ({ page }) => {
    const sorts: Array<string | null> = []
    page.on('request', (req) => {
      const sort = sortParam(req)
      if (sort !== null || new URL(req.url()).pathname.endsWith('/regressions')) sorts.push(sort)
    })
    await openListFiltered(page, '/regressions', REG_TOKEN)
    await expect(page.getByTestId('regression-row')).toHaveCount(3)

    expect(sorts.at(-1), 'the list read sends the endpoint sort form').toBe('name:asc')
    await expect(page.getByRole('columnheader', { name: 'Name' })).toHaveAttribute('aria-sort', 'ascending')
    expect(await rowNames(page, 'regression-row', 'regression-name')).toEqual([REG.a, REG.b, REG.c])
  })

  for (const { header, field, ascending } of ORDERED_HEADERS) {
    test(`the ${header} header sorts on the server by ${field}, both ways`, async ({ page }) => {
      await openListFiltered(page, '/regressions', REG_TOKEN)
      await expect(page.getByTestId('regression-row')).toHaveCount(3)
      if (HIDDEN_HEADERS.includes(header)) await showColumns(page, [header])
      // The list opens sorted by Name ascending; from there one click turns it and a second clears the sort.
      const opening = await page.getByRole('columnheader', { name: header, exact: true }).getAttribute('aria-sort')
      const seen: string[] = opening === 'ascending' ? ['asc'] : []
      while (seen.length < 2) {
        const dir = await clickAndRead(page, header, field)
        seen.push(dir)
        const expected = dir === 'asc' ? ascending : [...ascending].reverse()
        await expect.poll(() => rowNames(page, 'regression-row', 'regression-name')).toEqual(expected)
      }
      expect([...seen].sort(), 'two clicks give both directions').toEqual(['asc', 'desc'])
    })
  }

  for (const { header, field } of UNORDERED_HEADERS) {
    test(`the ${header} header sorts on the server by ${field}, both ways`, async ({ page }) => {
      await openListFiltered(page, '/regressions', REG_TOKEN)
      await expect(page.getByTestId('regression-row')).toHaveCount(3)
      const seen = [await clickAndRead(page, header, field), await clickAndRead(page, header, field)]
      expect([...seen].sort(), 'two clicks give both directions').toEqual(['asc', 'desc'])
      await expect(page.getByTestId('regression-row')).toHaveCount(3)
    })
  }
})
