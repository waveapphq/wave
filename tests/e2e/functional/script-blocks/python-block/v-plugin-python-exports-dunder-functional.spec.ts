/** V-PLUGIN-PYTHON-EXPORTS-DUNDER: the Python Variable Exports form refuses a name starting with __ while it is typed (REQ-3.4.1.2). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Locator } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { saveButton, settingsNote } from '../../../helpers/config-sheet'
import { getActiveSessionId, getSessionVariables, importValidateAndNavigate } from '../../../helpers/fixture-import'
import { postTest, storedBlock, zzName, type Rec } from '../../../helpers/fn-block'
import { openBlockSheet, runToEnd, selectEnvironment } from '../../../helpers/workbench'
import { newToken, withToken } from '../shell-blocks/shell-helpers'
import { closeConfigSheet } from './editor-helpers'

const PYTHON_ID = 'e66369e6-848b-45ab-98cb-5a227ad49cf4'
const SHELL_ID = '7b375868-28be-4f1d-8b29-1986d87ae563'

const DUNDER_MESSAGE = "Variable names may not start with __: '__x'"
const SAVE_MESSAGE = "Invalid script variable name: '__x'"
const SAVE_NOTE = 'Save is disabled: the settings have errors'

const createdTests: string[] = []

function loadFixture(token: string): Record<string, unknown> {
  const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-exports-dunder.json'), 'utf-8')) as Record<
    string,
    unknown
  >
  return withToken(raw, token)
}

const exportName = (sheet: Locator, index: number): Locator => sheet.getByTestId(`output-list-name-${index}`)
const exportError = (sheet: Locator, index: number): Locator => sheet.locator(`#output-list-name-error-${index}`)

/** Add a Variable Export row and type `name` into it, key by key. */
async function typeNewExport(sheet: Locator, index: number, name: string): Promise<Locator> {
  await sheet.getByTestId('output-list-add').click()
  const box = exportName(sheet, index)
  await expect(box).toHaveValue('')
  await box.click()
  await box.pressSequentially(name)
  await expect(box).toHaveValue(name)
  return box
}

test.describe('V-PLUGIN-PYTHON-EXPORTS-DUNDER: a __ export name', () => {
  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    for (const id of createdTests.splice(0)) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
  })

  test('the Python form shows the __ message on the keystroke; the Shell Script form keeps __ names', async ({
    page,
    request,
  }) => {
    const testId = await importValidateAndNavigate(page, loadFixture(newToken()))
    createdTests.push(testId)

    await test.step('Python: __x shows its message under the row while the field still has focus', async () => {
      const sheet = await openBlockSheet(page, PYTHON_ID)
      await expect(exportName(sheet, 0)).toHaveValue('py_ok')
      const box = await typeNewExport(sheet, 1, '__x')
      await expect(box).toBeFocused()
      await expect(exportError(sheet, 1)).toHaveText(DUNDER_MESSAGE)
      await expect(settingsNote(sheet)).toHaveText(SAVE_NOTE)
      await expect(saveButton(sheet)).toBeDisabled()

      await box.fill('_x')
      await expect(exportError(sheet, 1), 'a single leading underscore is a good name').toHaveCount(0)
      await expect(saveButton(sheet)).toBeEnabled()
      await closeConfigSheet(page, sheet)
    })

    await test.step('Shell Script: __Y is a good export name', async () => {
      const sheet = await openBlockSheet(page, SHELL_ID)
      await expect(exportName(sheet, 0)).toHaveValue('__X')
      await expect(exportError(sheet, 0)).toHaveCount(0)
      const box = await typeNewExport(sheet, 1, '__Y')
      await expect(box).toBeFocused()
      await expect(exportError(sheet, 1)).toHaveCount(0)
      await expect(settingsNote(sheet)).toHaveCount(0)
      await expect(saveButton(sheet)).toBeEnabled()
      await closeConfigSheet(page, sheet)
    })

    await test.step('the stored Test is untouched', async () => {
      const python = (await storedBlock(request, testId, PYTHON_ID)).config as Rec
      expect((python.values as Rec).script_variables).toEqual(['py_ok'])
      const shell = (await storedBlock(request, testId, SHELL_ID)).config as Rec
      expect((shell.values as Rec).script_variables).toEqual(['__X'])
    })
  })

  test('a run binds the Python export and the Shell Script __X export', async ({ page }) => {
    const token = newToken()
    const testId = await importValidateAndNavigate(page, loadFixture(token))
    createdTests.push(testId)
    await selectEnvironment(page)
    const { verdict, entries } = await runToEnd(page)
    expect(verdict, JSON.stringify(entries, null, 2)).toBe('passed')
    const variables = await getSessionVariables(page, await getActiveSessionId(page))
    expect(variables.py_out.value).toBe(`py-${token}`)
    expect(variables.sh_out.value).toBe(`sh-${token}`)
  })

  test('the save keeps its own message for a __ Python export', async ({ request }) => {
    const answer = await postTest(request, {
      name: zzName('py-exports-dunder-save'),
      nodes: [
        {
          id: PYTHON_ID,
          type: 'workflowNode',
          position: { x: 400, y: 100 },
          data: {
            label: 'Python exports',
            elementType: 'python',
            nodeType: 'plugin',
            category: 'system',
            version: '1.0.0',
            expressionFields: [],
            templateFields: [],
            config: {
              values: { script_type: 'source', script: "__x = 'v'\n", script_variables: ['__x'] },
              outputBindings: {},
              profileBindings: [],
            },
          },
          measured: { width: 120, height: 62 },
        },
      ],
    })
    if (answer.id) createdTests.push(answer.id)
    expect(answer.status, JSON.stringify(answer.body)).not.toBe(201)
    const messages = answer.findings.map((finding) => finding.message)
    expect(messages).toContain(SAVE_MESSAGE)
    expect(messages, 'the form sentence stays on the form').not.toContain(DUNDER_MESSAGE)
  })
})
