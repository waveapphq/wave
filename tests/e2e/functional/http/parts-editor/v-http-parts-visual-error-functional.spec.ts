/** V-HTTP-PARTS-VISUAL-ERROR: the parts editor refuses an empty Name or Source in both views (REQ-5.2.7.3, HTTP-10). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { expandGroup, openPartsEditor, partRow } from '../../../helpers/entry-editors'
import { importValidateAndNavigate } from '../../../helpers/fixture-import'
import { openBlockSheet, saveBlockSheet } from '../../../helpers/workbench'

const BLOCK_ID = 'http-upload'
const SOURCE = 'artifact://reports/run-42.pdf'
const NOTE = { kind: 'text', name: 'note', value: 'ok' }
const textNeeds = (n: number) => `Part #${n}: text parts need "name" and "value"`
const fileNeeds = (n: number) => `Part #${n}: file parts need "name" and "source"`

function loadFixture(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture.json'), 'utf-8'))
}

async function storedParts(page: Page, testId: string): Promise<unknown> {
  const resp = await page.request.get(`${BACKEND_URL}/tests/${testId}`)
  expect(resp.ok(), `GET /tests/${testId}: ${resp.status()}`).toBeTruthy()
  const nodes = ((await resp.json()).data?.workflow?.nodes ?? []) as Array<Record<string, any>>
  return nodes.find((node) => node.id === BLOCK_ID)?.data?.config?.values?.parts
}

async function setView(page: Page, editor: Locator, view: 'Visual' | 'Code'): Promise<void> {
  await editor.locator('[data-testid="view-dropdown"]').click()
  await page.getByRole('option', { name: view, exact: true }).click()
}

async function replaceCode(page: Page, editor: Locator, text: string): Promise<void> {
  const code = editor.locator('.cm-content').first()
  await code.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(text)
}

test.describe('V-HTTP-PARTS-VISUAL-ERROR: parts editor errors', () => {
  let testId = ''

  test.afterEach(async ({ page }) => {
    await page.request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    if (testId) await page.request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
    testId = ''
  })

  test('an empty Name or Source shows the part message, marks the field and disables Save in the Visual and Code views', async ({
    page,
  }) => {
    testId = await importValidateAndNavigate(page, loadFixture())
    expect(await storedParts(page, testId), 'the seeded Block holds one good part').toEqual([NOTE])
    const sheet = await openBlockSheet(page, BLOCK_ID)
    await expandGroup(sheet, 'Body')
    const editor = await openPartsEditor(page, sheet)
    const save = editor.getByRole('button', { name: 'Save', exact: true })
    const message = (text: string) => editor.getByText(text, { exact: true })
    await expect(partRow(editor, 0).name).toHaveValue('note')
    await expect(editor.getByTestId('parts-editor-metric')).toHaveText('1 part')

    const added = partRow(editor, 2)
    await test.step('Visual: a text row with a Value and no Name is flagged as the second kept part', async () => {
      await editor.getByTestId('parts-add-part').click()
      await editor.getByTestId('parts-add-part').click()
      await added.value.fill('x')
      await expect(message(textNeeds(1))).toBeVisible()
      await expect(added.name).toHaveAttribute('aria-invalid', 'true')
      await expect(save).toBeDisabled()
      await expect(partRow(editor, 1).name, 'a wholly empty row is not flagged').not.toHaveAttribute(
        'aria-invalid',
        'true',
      )
      await expect(partRow(editor, 0).name).not.toHaveAttribute('aria-invalid', 'true')
    })

    await test.step('Visual: a Name clears the error and enables Save', async () => {
      await added.name.fill('extra')
      await expect(message(textNeeds(1))).toHaveCount(0)
      await expect(added.name).not.toHaveAttribute('aria-invalid', 'true')
      await expect(save).toBeEnabled()
    })

    await test.step('Visual: a file row with a Name and no Source is flagged', async () => {
      await added.kind.click()
      await page.getByRole('option', { name: 'File' }).click()
      await expect(added.source).toHaveValue('')
      await expect(message(fileNeeds(1))).toBeVisible()
      await expect(added.source).toHaveAttribute('aria-invalid', 'true')
      await expect(save).toBeDisabled()
      await partRow(editor, 0).name.fill('')
      await expect(message(textNeeds(0)), 'the strip names the first bad part').toBeVisible()
      await expect(message(fileNeeds(1))).toHaveCount(0)
      await partRow(editor, 0).name.fill('note')
      await expect(message(fileNeeds(1))).toBeVisible()
      await added.source.fill(SOURCE)
      await expect(message(fileNeeds(1))).toHaveCount(0)
      await expect(added.source).not.toHaveAttribute('aria-invalid', 'true')
      await expect(save).toBeEnabled()
    })

    await test.step('Code: "name": "" and "source": "" give the same messages and disable Save', async () => {
      await setView(page, editor, 'Code')
      await replaceCode(page, editor, JSON.stringify([NOTE, { kind: 'text', name: '', value: 'x' }]))
      await expect(message(textNeeds(1))).toBeVisible()
      await expect(save).toBeDisabled()
      await replaceCode(page, editor, JSON.stringify([NOTE, { kind: 'file', name: 'extra', source: '' }]))
      await expect(message(fileNeeds(1))).toBeVisible()
      await expect(save).toBeDisabled()
      await replaceCode(page, editor, JSON.stringify([NOTE, { kind: 'file', name: 'extra', source: SOURCE }]))
      await expect(editor.getByTestId('parts-editor-validation')).toHaveCount(0)
      await expect(save).toBeEnabled()
    })

    await test.step('the good parts save, a wholly empty row is dropped, and the Test stores them', async () => {
      await setView(page, editor, 'Visual')
      await editor.getByTestId('parts-add-part').click()
      await expect(save).toBeEnabled()
      await save.click()
      await expect(editor).toHaveCount(0)
      await saveBlockSheet(sheet)
      const toolbarSave = page.locator('[data-testid="toolbar-save-button"]')
      await expect(toolbarSave).toBeEnabled()
      await toolbarSave.click()
      await expect
        .poll(() => storedParts(page, testId), { timeout: 10_000 })
        .toEqual([NOTE, { kind: 'file', name: 'extra', source: SOURCE }])
    })
  })
})
