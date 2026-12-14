/** V-EXPR-SUGGEST-COLUMNS: a table variable's columns are suggested in its column places (REQ-3.1.3.13). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { openTest } from '../../../helpers/fn-seed'
import { openBlockSheet } from '../../../helpers/workbench'
import {
  LOG_ID,
  closeList,
  deleteSeeded,
  expectList,
  expectNoList,
  listDetail,
  listLabels,
  listSections,
  messageEditor,
  retype,
  seedFixture,
} from './suggest-helpers'

/** The column places, by what is typed to reach each. */
const PLACES: ReadonlyArray<{ what: string; typed: (table: string) => string }> = [
  { what: 'a row item, double quote', typed: (table) => `${table}[0]["` },
  { what: 'a row item, single quote', typed: (table) => `${table}[0]['` },
  { what: 'the col argument', typed: (table) => `${table}.col("` },
  { what: 'the cell column argument', typed: (table) => `${table}.cell(0, "` },
]

/** The table that declares its columns and their types. */
const DECLARED = { name: 'customers', columns: ['city', 'email', 'id'], types: { id: 'integer', email: 'string', city: 'string' } }
/** The table held as row objects; its columns are the first row's keys. */
const ROW_OBJECTS = { name: 'orders', columns: ['qty', 'sku'] }

/** The open list holds the table's columns, and only them, under the one Fields header. */
async function expectColumnList(page: Page, columns: readonly string[], what: string): Promise<void> {
  await expectList(page, what)
  await expect
    .poll(async () => ({ header: await listSections(page), columns: [...(await listLabels(page))].sort() }), {
      message: `${what}: the one header over the table's columns`,
    })
    .toEqual({ header: ['Fields'], columns: [...columns] })
}

async function openMessage(page: Page, testId: string): Promise<{ sheet: Locator; editor: Locator }> {
  await openTest(page, testId)
  const sheet = await openBlockSheet(page, LOG_ID)
  const editor = messageEditor(sheet)
  await expect(editor, 'the message is an expression').toHaveText('name')
  return { sheet, editor }
}

test.describe('V-EXPR-SUGGEST-COLUMNS: column suggestions for table variables', () => {
  let testId = ''

  test.beforeAll(async ({ request }) => {
    testId = await seedFixture(request, 'columns')
  })

  test.afterAll(async ({ request }) => {
    if (testId) await deleteSeeded(request, testId)
  })

  test('a table that declares its columns: every column place lists them with their types', async ({ page }) => {
    const { editor } = await openMessage(page, testId)
    for (const place of PLACES) {
      await test.step(place.what, async () => {
        await retype(page, editor, place.typed(DECLARED.name))
        await expectColumnList(page, DECLARED.columns, place.what)
        for (const [column, type] of Object.entries(DECLARED.types)) {
          await expect(listDetail(page, column), `${place.what}: the type of ${column}`).toHaveText(type)
        }
        await closeList(page)
      })
    }

    await test.step('a picked column lands inside the quotes', async () => {
      await retype(page, editor, PLACES[0].typed(DECLARED.name))
      await expectColumnList(page, DECLARED.columns, 'before the pick')
      await page.keyboard.type('em')
      await expectList(page, 'the column being typed')
      await expect.poll(() => listLabels(page), 'only the column being typed').toEqual(['email'])
      await page.keyboard.press('Enter')
      await expect(editor).toHaveText('customers[0]["email"]')
      await expectNoList(page, 'after the pick')
    })
  })

  test('a table of row objects: every column place lists the first row keys', async ({ page }) => {
    const { editor } = await openMessage(page, testId)
    for (const place of PLACES) {
      await test.step(place.what, async () => {
        await retype(page, editor, place.typed(ROW_OBJECTS.name))
        await expectColumnList(page, ROW_OBJECTS.columns, place.what)
        await closeList(page)
      })
    }
  })

  test('a table with no value known: no column place lists anything', async ({ page }) => {
    const { editor } = await openMessage(page, testId)
    for (const place of PLACES) {
      await test.step(place.what, async () => {
        await retype(page, editor, place.typed('pending'))
        await expectNoList(page, `${place.what} of a table with no value`)
      })
    }
  })
})
