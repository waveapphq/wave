/** V-FIELD-ERRORS-TOUCHED-FUNCTIONAL: one rule for when a field shows its error, on Block sheets and the Function window (FIELDERR-1, FIELDERR-3, REQ-3.4.1.1, REQ-3.4.1.14, REQ-3.4.2.2, REQ-3.5.1.11). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { type PaletteDragSpec } from '../../../helpers/canvas'
import { leaveExpressionEditor } from '../../../helpers/code-editor'
import { addExpressionRow, addLiteralRow } from '../../../helpers/condition-builder'
import { rowError, saveButton, settingsNote } from '../../../helpers/config-sheet'
import { closeBlockSheet } from '../../../helpers/entry-editors'
import { cleanUp, createTest, localFunctionBlock, logBlock, storedBlock, zzName } from '../../../helpers/fn-block'
import { openTest } from '../../../helpers/fn-seed'
import { setStringParam } from '../../../helpers/param-config'
import { dropBelowStart, openBlockSheet, saveBlockSheet, saveTest } from '../../../helpers/workbench'
import { canvasNodeData } from '../../control-blocks/control-block-fields/stored-blocks'

const SAVE_NOTE = 'Save is disabled: the settings have errors'
const NAME_REQUIRED = 'Name is required'
const NAME_RULE = 'Name must start with a letter or underscore, and contain only letters, numbers, and underscores'
const DUPLICATE_EXPORT = 'Another variable export has this name'
const QUERY_NAME_RULE = 'Must start with a letter or underscore, contain only letters, numbers, and underscores'
const LIST_REQUIRED = 'At least one assertion is required'

const SHELL: PaletteDragSpec = { term: 'Shell Script', testId: 'palette-item-shell-script' }
const PYTHON: PaletteDragSpec = { term: 'Python', testId: 'palette-item-python' }
const JSON_PARSER: PaletteDragSpec = { term: 'JSON', testId: 'palette-item-json-parser' }
const ASSERT: PaletteDragSpec = 'assert'
const WAIT: PaletteDragSpec = { term: 'wait', testId: 'palette-item-wait-until' }
const SETTER: PaletteDragSpec = { term: 'var setter', testId: 'palette-item-variable-setter' }

const alerts = (sheet: Locator): Locator => sheet.locator('[role="alert"]')
const exportName = (sheet: Locator, index: number): Locator => sheet.getByTestId(`output-list-name-${index}`)
const exportError = (sheet: Locator, index: number): Locator => sheet.locator(`#output-list-name-error-${index}`)

/** No error, no note, Save on. */
async function expectQuiet(sheet: Locator, what: string): Promise<void> {
  await expect(alerts(sheet), `${what}: no error shows`).toHaveCount(0)
  await expect(settingsNote(sheet), `${what}: no note`).toHaveCount(0)
  await expect(saveButton(sheet), `${what}: Save stays on while every problem is hidden`).toBeEnabled()
}

/** A shown error turns Save off under its note. */
async function expectHeld(sheet: Locator, what: string): Promise<void> {
  await expect(settingsNote(sheet), `${what}: the note`).toHaveText(SAVE_NOTE)
  await expect(saveButton(sheet), `${what}: Save is off`).toBeDisabled()
}

/** Save with hidden problems: the window stays open and the canvas Block is unchanged. */
async function saveRevealing(page: Page, sheet: Locator, blockId: string): Promise<void> {
  const before = await canvasNodeData(page, blockId)
  await saveButton(sheet).click()
  await expect(sheet, 'Save with hidden problems keeps the window open').toBeVisible()
  await expectHeld(sheet, 'after Save')
  expect(await canvasNodeData(page, blockId), 'Save with hidden problems saves nothing').toEqual(before)
}

/** An empty Test opened in the Workbench, a fresh Block dropped below Start and its window opened. */
async function freshBlock(page: Page, testIds: string[], block: PaletteDragSpec, name: string) {
  const testId = await createTest(page.request, { name: zzName(name), nodes: [] })
  testIds.push(testId)
  await openTest(page, testId)
  const blockId = await dropBelowStart(page, block)
  const sheet = await openBlockSheet(page, blockId)
  return { testId, blockId, sheet }
}

/** Save the Test, load it again and open the Block's window. */
async function reopenSaved(page: Page, testId: string, blockId: string): Promise<Locator> {
  await saveTest(page)
  await openTest(page, testId)
  return openBlockSheet(page, blockId)
}

/** Add a Variable Export: the new name is focused, empty and quiet. */
async function addExport(sheet: Locator, index: number): Promise<Locator> {
  await sheet.getByTestId('output-list-add').click()
  const name = exportName(sheet, index)
  await expect(name).toHaveValue('')
  await name.click()
  await expect(exportError(sheet, index), `export ${index + 1}: a just-added row is quiet`).toHaveCount(0)
  return name
}

test.describe('V-FIELD-ERRORS-TOUCHED-FUNCTIONAL: quiet until left or Save, wrong at once', () => {
  const testIds: string[] = []

  test.afterEach(async ({ request }) => {
    await cleanUp(request, testIds)
  })

  test('Shell Script: exports stay quiet when added, a wrong name shows on the keystroke, Save reveals the empty Script', async ({
    page,
  }) => {
    const { testId, blockId, sheet } = await freshBlock(page, testIds, SHELL, 'fielderr-shell')
    await expectQuiet(sheet, 'a fresh Shell Script')

    const name = await addExport(sheet, 0)
    await expectQuiet(sheet, 'a just-added export')

    await test.step('1abc shows the name rule before the field is left; emptied, Name is required follows', async () => {
      await page.keyboard.type('1abc')
      await expect(name).toBeFocused()
      await expect(exportError(sheet, 0)).toHaveText(NAME_RULE)
      await expectHeld(sheet, 'a wrong export name')
      await name.press('Control+a')
      await name.press('Delete')
      await expect(name).toBeFocused()
      await expect(exportError(sheet, 0)).toHaveText(NAME_REQUIRED)
    })

    await test.step('a good name lifts the error; Save stays on with the empty Script still hidden', async () => {
      await name.fill('out_1')
      await expect(exportError(sheet, 0)).toHaveCount(0)
      await expectQuiet(sheet, 'every remaining problem hidden')
    })

    await test.step('Save shows Script is required, saves nothing and keeps the window', async () => {
      await saveRevealing(page, sheet, blockId)
      await expect(rowError(sheet, 'script')).toHaveText('Script is required')
    })

    await test.step('a Script lifts the note; saved and reloaded, the export is there and nothing is flagged', async () => {
      await setStringParam(sheet, page, 'script', 'out_1=done')
      await expect(settingsNote(sheet)).toHaveCount(0)
      await saveBlockSheet(sheet)
      const reopened = await reopenSaved(page, testId, blockId)
      await expect(exportName(reopened, 0)).toHaveValue('out_1')
      await expect(alerts(reopened)).toHaveCount(0)
    })
  })

  test('Python: an export left empty says Name is required, a duplicate shows at once, Save reveals the empty Script', async ({
    page,
  }) => {
    const { testId, blockId, sheet } = await freshBlock(page, testIds, PYTHON, 'fielderr-python')
    await expectQuiet(sheet, 'a fresh Python')

    const first = await addExport(sheet, 0)
    await test.step('the empty name, once left, says Name is required', async () => {
      await first.blur()
      await expect(exportError(sheet, 0)).toHaveText(NAME_REQUIRED)
      await expectHeld(sheet, 'an empty export name left')
      await first.fill('total')
      await expect(exportError(sheet, 0)).toHaveCount(0)
    })

    await test.step('a second export typed as the first shows the duplicate on the keystroke', async () => {
      const second = await addExport(sheet, 1)
      await page.keyboard.type('total')
      await expect(second).toBeFocused()
      await expect(exportError(sheet, 1)).toHaveText(DUPLICATE_EXPORT)
      await expectHeld(sheet, 'a duplicate export name')
      await sheet.getByTestId('output-list-remove-1').click()
      await expectQuiet(sheet, 'the duplicate removed')
    })

    await test.step('Save shows Script is required and saves nothing', async () => {
      await saveRevealing(page, sheet, blockId)
      await expect(rowError(sheet, 'script')).toHaveText('Script is required')
    })

    await test.step('saved and reloaded, the export is there and nothing is flagged', async () => {
      await setStringParam(sheet, page, 'script', 'total = 1')
      await saveBlockSheet(sheet)
      const reopened = await reopenSaved(page, testId, blockId)
      await expect(exportName(reopened, 0)).toHaveValue('total')
      await expect(alerts(reopened)).toHaveCount(0)
    })
  })

  test('JSON Parser: the first and a new query row stay quiet, a wrong name shows at once, Save reveals the empty name', async ({
    page,
  }) => {
    const { blockId, sheet } = await freshBlock(page, testIds, JSON_PARSER, 'fielderr-json')
    const row = (index: number): Locator => sheet.getByTestId(`json-query-row-${index}`)
    await expect(row(0)).toBeVisible()
    await expectQuiet(sheet, 'a fresh JSON Parser with its first query row')

    await test.step('Add Query: the new row is quiet; 1abc shows the name rule on the keystroke', async () => {
      await sheet.getByTestId('json-query-add-button').click()
      await expect(row(1)).toBeVisible()
      await expect(alerts(row(1)), 'a just-added query row is quiet').toHaveCount(0)
      await expect(saveButton(sheet)).toBeEnabled()
      const alias = sheet.getByTestId('json-query-alias-1')
      await alias.click()
      await page.keyboard.type('1abc')
      await expect(alias).toBeFocused()
      await expect(alerts(row(1))).toHaveText([QUERY_NAME_RULE])
      await expectHeld(sheet, 'a wrong query name')
      await alias.fill('second')
      await expect(alerts(row(1))).toHaveCount(0)
    })

    await test.step('Save shows the first row Name is required and saves nothing', async () => {
      await saveRevealing(page, sheet, blockId)
      await expect(alerts(row(0)).filter({ hasText: NAME_REQUIRED })).toHaveCount(1)
    })
  })

  test('Assert: quiet on open, Save on an empty list reveals it, a new row is quiet until Save; saved and reloaded', async ({
    page,
  }) => {
    const { testId, blockId, sheet } = await freshBlock(page, testIds, ASSERT, 'fielderr-assert')
    await expect(sheet.getByTestId('assertion-builder-empty'), 'the empty list is quiet on open').toHaveCount(0)
    await expectQuiet(sheet, 'a fresh Assert')

    await test.step('Save on the empty list shows At least one assertion is required and saves nothing', async () => {
      await saveRevealing(page, sheet, blockId)
      await expect(sheet.getByTestId('assertion-builder-empty')).toHaveText(LIST_REQUIRED)
    })

    await test.step('an expression row typed and left lifts the error; Save closes the window', async () => {
      await addExpressionRow(sheet)
      const code = sheet.locator('[data-testid="assert-row-0"] .cm-content')
      await code.click()
      await page.keyboard.insertText('1 == 1')
      await leaveExpressionEditor(code)
      await expect(sheet.getByTestId('assertion-builder-empty')).toHaveCount(0)
      await expectQuiet(sheet, 'a filled list')
      await saveBlockSheet(sheet)
    })

    await test.step('a literal row added to the saved list is quiet; Save shows Choose a variable. and saves nothing', async () => {
      const reopened = await openBlockSheet(page, blockId)
      await addLiteralRow(reopened)
      await expect(reopened.getByTestId('assert-variable-error-2'), 'a just-added row is quiet').toHaveCount(0)
      await expectQuiet(reopened, 'a just-added literal row')
      await saveRevealing(page, reopened, blockId)
      await expect(reopened.getByTestId('assert-variable-error-2')).toHaveText('Choose a variable.')
      await reopened.getByTestId('assert-delete-2').click()
      await expect(alerts(reopened), 'deleting the flagged row lifts its error').toHaveCount(0)
      await expect(settingsNote(reopened), 'deleting the flagged row lifts the hold').toHaveCount(0)
      await closeBlockSheet(reopened)
    })

    await test.step('saved and reloaded: one expression row, nothing flagged', async () => {
      const reopened = await reopenSaved(page, testId, blockId)
      await expect(reopened.locator('[data-testid^="assert-row-"]')).toHaveCount(1)
      await expect(reopened.locator('[data-testid="assert-row-0"] .cm-content')).toHaveText('1 == 1')
      await expect(alerts(reopened)).toHaveCount(0)
      const stored = await storedBlock(page.request, testId, blockId)
      const values = (stored.config as { values: { assertions: Array<Record<string, unknown>> } }).values
      expect(values.assertions.map((item) => item.expression)).toEqual(['1 == 1'])
    })
  })

  test('Wait Until: the empty Timeout and the empty list stay quiet on open; Save reveals both; saved and reloaded', async ({
    page,
  }) => {
    const { testId, blockId, sheet } = await freshBlock(page, testIds, WAIT, 'fielderr-wait')
    await expect(rowError(sheet, 'timeout'), 'the empty Timeout is quiet on open').toHaveCount(0)
    await expect(sheet.getByTestId('assertion-builder-empty'), 'the empty list is quiet on open').toHaveCount(0)
    await expectQuiet(sheet, 'a fresh Wait Until')

    await test.step('Save shows the Timeout error and the empty list, saves nothing', async () => {
      await saveRevealing(page, sheet, blockId)
      await expect(rowError(sheet, 'timeout')).toBeVisible()
      await expect(sheet.getByTestId('assertion-builder-empty')).toHaveText(LIST_REQUIRED)
    })

    await test.step('a Timeout and a condition lift the errors; saved and reloaded the values are there', async () => {
      await sheet.getByLabel('Timeout (ms)', { exact: true }).fill('2000')
      await addExpressionRow(sheet)
      const code = sheet.locator('[data-testid="assert-row-0"] .cm-content')
      await code.click()
      await page.keyboard.insertText('1 == 1')
      await leaveExpressionEditor(code)
      await expectQuiet(sheet, 'every problem fixed')
      await saveBlockSheet(sheet)
      const reopened = await reopenSaved(page, testId, blockId)
      await expect(reopened.getByLabel('Timeout (ms)', { exact: true })).toHaveValue('2000')
      await expect(alerts(reopened)).toHaveCount(0)
    })
  })

  test('Variable Setter: the fresh row is quiet, a wrong name shows on the keystroke, Save reveals the empty value', async ({
    page,
  }) => {
    const { testId, blockId, sheet } = await freshBlock(page, testIds, SETTER, 'fielderr-setter')
    const name = sheet.getByTestId('varset-name-input-0')
    const nameError = sheet.getByTestId('varset-name-error-0')
    const valueError = sheet.getByTestId('param-error-varset-value-0')
    await expect(nameError, 'the fresh row name is quiet').toHaveCount(0)
    await expect(valueError, 'the fresh row value is quiet').toHaveCount(0)
    await expectQuiet(sheet, 'a fresh Variable Setter')

    await test.step('1abc shows the name rule on the keystroke', async () => {
      await name.click()
      await page.keyboard.type('1abc')
      await expect(name).toBeFocused()
      await expect(nameError).toHaveText(NAME_RULE)
      await expectHeld(sheet, 'a wrong variable name')
      await name.fill('fresh_target')
      await expect(nameError).toHaveCount(0)
    })

    await test.step('a blank {x} value stays quiet; Save shows Value is required and saves nothing', async () => {
      await sheet.getByTestId('varset-expression-toggle-0').click()
      await expect(sheet.getByTestId('varset-expression-toggle-0')).toHaveAttribute('aria-pressed', 'true')
      await expect(valueError, 'the blank {x} value never left is quiet').toHaveCount(0)
      await expectQuiet(sheet, 'a blank {x} value never left')
      await saveRevealing(page, sheet, blockId)
      await expect(valueError).toHaveText('Value is required')
    })

    await test.step('a value lifts the error; saved and reloaded the row is there', async () => {
      const code = sheet.getByTestId('param-input-varset-value-0').locator('.cm-content')
      await code.click()
      await page.keyboard.insertText('1')
      await leaveExpressionEditor(code)
      await expect(valueError).toHaveCount(0)
      await saveBlockSheet(sheet)
      const reopened = await reopenSaved(page, testId, blockId)
      await expect(reopened.getByTestId('varset-name-input-0')).toHaveValue('fresh_target')
      await expect(alerts(reopened)).toHaveCount(0)
    })
  })

  test('Function window: an emptied Name stays quiet until left or Save; Save reveals it and saves nothing', async ({
    page,
    request,
  }) => {
    const fnId = 'fn-touched'
    const testId = await createTest(request, {
      name: zzName('fielderr-function'),
      nodes: [localFunctionBlock(fnId, 'Touched_Fn', { nodes: [logBlock('touched-log', 'Print', "'hi'")] })],
    })
    testIds.push(testId)
    await openTest(page, testId)
    const sheet = await openBlockSheet(page, fnId)
    const nameBox = sheet.getByTestId('function-name-input')
    const error = sheet.getByTestId('function-name-error')
    await expect(alerts(sheet), 'the Function window on open: no error shows').toHaveCount(0)
    await expect(settingsNote(sheet), 'the Function window on open: no note').toHaveCount(0)

    await test.step('cleared and still focused: quiet, Save on', async () => {
      await nameBox.fill('')
      await expect(nameBox).toBeFocused()
      await expect(error).toHaveCount(0)
      await expect(saveButton(sheet)).toBeEnabled()
    })

    await test.step('Save shows Name is required, saves nothing and keeps the window', async () => {
      await saveRevealing(page, sheet, fnId)
      await expect(error).toHaveText(NAME_REQUIRED)
    })

    await test.step('a new Name saves; reloaded, the Block holds it', async () => {
      await nameBox.fill('Renamed_Fn')
      await expect(error).toHaveCount(0)
      await saveBlockSheet(sheet)
      const reopened = await reopenSaved(page, testId, fnId)
      await expect(reopened.getByTestId('function-name-input')).toHaveValue('Renamed_Fn')
      expect((await storedBlock(request, testId, fnId)).label).toBe('Renamed_Fn')
    })
  })
})
