/** V-EXPR-MARKS: the expression field marks what the expression engine refuses, with one wording, and nothing valid (REQ-3.1.3.13). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { leaveExpressionEditor } from '../../../helpers/code-editor'
import { BACKEND_URL } from '../../../helpers/config'
import { importValidateAndNavigate } from '../../../helpers/fixture-import'
import { replaceCode, storedBlock } from '../../../helpers/fn-block'
import { openTest } from '../../../helpers/fn-seed'
import { openBlockSheet, saveBlockSheet, saveTest } from '../../../helpers/workbench'

const SETTER_ID = '1f2b6671-857b-4925-b0e2-1775fea7ce3f'

/** Rows of the fixture seeded with valid expressions, by row name. */
const SEEDED_ROWS: ReadonlyArray<[string, string]> = [
  ['joined', '", ".join(str(x) for x in items)'],
  ['position', 'items.index(name.strip().lower())'],
  ['seconds', '[v for k, (a, v) in items]'],
  ['bumped', 'ready + 1'],
]

// Typed by hand into the heads row: the save's name check does not bind a starred name.
const STARRED_ROW: [string, string] = ['heads', '[a for a, *rest in items if rest]']

const VALID_ROWS: ReadonlyArray<[string, string]> = [...SEEDED_ROWS, STARRED_ROW]

// An unknown name one letter short of `name`, built from parts so the spelling check passes it.
const NEAR_NAME = 'na' + 'm'

/** What is typed into the probe row, and the one mark it gets. */
const MARKED: ReadonlyArray<[string, string]> = [
  [`len(${NEAR_NAME})`, `Variable '${NEAR_NAME}' is not defined. Did you mean 'name'?`],
  [`len(${NEAR_NAME} + "(")`, `Variable '${NEAR_NAME}' is not defined. Did you mean 'name'?`],
  ['len(qwertyuiop)', "Variable 'qwertyuiop' is not defined"],
  ['len(dict(config))', "Function 'dict' creates mutable data and is not allowed in field expressions"],
  ['len(list(items))', "Function 'list' creates mutable data and is not allowed in field expressions"],
  ['len(set(items))', "Function 'set' creates mutable data and is not allowed in field expressions"],
  ['config + 1', "Cannot use '+' with dict and int"],
  ['name.strip(hash(count))', "Function 'hash' is not supported in expression context"],
]

const createdTests: string[] = []

function loadFixture(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-expr-marks.json'), 'utf-8')) as Record<
    string,
    unknown
  >
}

/** The setter row index whose name box holds `name`. */
async function rowIndex(sheet: Locator, name: string): Promise<number> {
  const names = sheet.locator('[data-testid^="varset-name-input-"]')
  await expect(names.first()).toBeVisible()
  const values = await names.evaluateAll((elements) =>
    elements.map((element) => ({
      id: element.getAttribute('data-testid') ?? '',
      value: (element as HTMLInputElement | HTMLTextAreaElement).value,
    })),
  )
  const found = values.find((entry) => entry.value === name)
  expect(found, `a setter row named ${name} among ${JSON.stringify(values)}`).toBeTruthy()
  return Number(found!.id.replace('varset-name-input-', ''))
}

const rowCode = (sheet: Locator, index: number): Locator =>
  sheet.locator(`[data-testid="param-input-varset-value-${index}"] .cm-content`)
const rowWarning = (sheet: Locator, index: number): Locator =>
  sheet.locator(`[data-testid="param-warning-varset-value-${index}"]`)
const rowError = (sheet: Locator, index: number): Locator =>
  sheet.locator(`[data-testid="param-error-varset-value-${index}"]`)

/** The row's field carries no mark of either kind. */
async function expectNoMark(sheet: Locator, index: number, what: string): Promise<void> {
  await expect(rowWarning(sheet, index), `${what}: no warning under the field`).toHaveCount(0)
  await expect(rowError(sheet, index), `${what}: no error under the field`).toHaveCount(0)
}

/** Open the full expression editor from the row's field with Ctrl+E; returns it. */
async function openFullEditor(page: Page, sheet: Locator, index: number): Promise<Locator> {
  await rowCode(sheet, index).click()
  await page.keyboard.press('End')
  await page.keyboard.press('ControlOrMeta+e')
  const modal = page.getByTestId('expression-editor-modal')
  await expect(modal).toBeVisible()
  return modal
}

/** Close the full editor that holds no change. */
async function closeFullEditor(modal: Locator): Promise<void> {
  await leaveExpressionEditor(modal)
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(modal).toBeHidden()
}

test.describe('V-EXPR-MARKS: expression field marks', () => {
  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    for (const id of createdTests.splice(0)) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
  })

  test('valid expressions carry no mark in the field or the full editor, before and after save and reload', async ({
    page,
    request,
  }) => {
    const testId = await importValidateAndNavigate(page, loadFixture())
    createdTests.push(testId)
    const sheet = await openBlockSheet(page, SETTER_ID)

    await expect(rowCode(sheet, await rowIndex(sheet, STARRED_ROW[0])), 'heads holds its seed').toHaveText('items')

    for (const [row, expression] of SEEDED_ROWS) {
      await test.step(`${expression}: no mark under the field`, async () => {
        const index = await rowIndex(sheet, row)
        await expect(rowCode(sheet, index), `${row} holds its seeded expression`).toHaveText(expression)
        await expectNoMark(sheet, index, expression)
      })
    }

    await test.step('typed by hand, each carries no mark', async () => {
      for (const [row, expression] of VALID_ROWS) {
        const index = await rowIndex(sheet, row)
        await replaceCode(page, rowCode(sheet, index), expression)
        await expectNoMark(sheet, index, `${expression} typed`)
      }
    })

    for (const [row, expression] of VALID_ROWS) {
      await test.step(`${expression}: no mark in the full editor`, async () => {
        const modal = await openFullEditor(page, sheet, await rowIndex(sheet, row))
        await expect(modal.getByTestId('expression-editor-issues'), `${expression}: no issue listed`).toHaveText('')
        await closeFullEditor(modal)
      })
    }

    await test.step('saved and reloaded, the rows hold the expressions and carry no mark', async () => {
      await saveBlockSheet(sheet)
      await saveTest(page)
      const stored = await storedBlock(request, testId, SETTER_ID)
      const values = (stored.config as { values: { variables: Record<string, unknown> } }).values.variables
      for (const [row, expression] of VALID_ROWS) expect(values[row], `${row} is stored as typed`).toBe(expression)

      await openTest(page, testId)
      const reopened = await openBlockSheet(page, SETTER_ID)
      for (const [row, expression] of VALID_ROWS) {
        const index = await rowIndex(reopened, row)
        await expect(rowCode(reopened, index)).toHaveText(expression)
        await expectNoMark(reopened, index, `${expression} after reload`)
      }
    })
  })

  test('each refused expression gets its one mark, in the field and in the full editor', async ({ page }) => {
    const testId = await importValidateAndNavigate(page, loadFixture())
    createdTests.push(testId)
    const sheet = await openBlockSheet(page, SETTER_ID)
    const probe = await rowIndex(sheet, 'probe')
    await expectNoMark(sheet, probe, 'the seeded probe len(name)')

    for (const [expression, mark] of MARKED) {
      await test.step(`${expression}: ${mark}`, async () => {
        await replaceCode(page, rowCode(sheet, probe), expression)
        await expect(rowWarning(sheet, probe), `${expression}: the mark under the field`).toHaveText(mark)

        const modal = await openFullEditor(page, sheet, probe)
        await expect(modal.getByTestId('expression-editor-issues'), `${expression}: the full editor lists the one mark`).toHaveText(
          mark,
        )
        await closeFullEditor(modal)
      })
    }

    await test.step('back to a valid expression, the mark goes', async () => {
      await replaceCode(page, rowCode(sheet, probe), 'len(name)')
      await expectNoMark(sheet, probe, 'len(name) again')
    })
  })
})
