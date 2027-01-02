/** V-PATH-PLAIN-FORMAT-FUNCTIONAL: plain path rows open an Edit value sheet with no Format control (REQ-3.4.2.2). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { importValidateAndNavigate } from '../../../helpers/fixture-import'
import { openStringParamSheet, valueEditorSheet } from '../../../helpers/param-config'
import { closeValueEditor, replaceValueEditorCode, saveValueEditor, valueEditorCode } from '../../../helpers/variable-create'
import { fieldInput } from '../../../helpers/value-field'
import {
  closeConfig,
  deleteTest,
  openConfig,
  openTestOnCanvas,
  persistedValues,
  saveConfig,
  saveWorkbench,
} from '../../../integration/block-settings/file-picker/picker'

type Json = Record<string, any>

const FIXTURE = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture.json'), 'utf-8')) as Json

function nodeId(description: string): string {
  const node = (FIXTURE.workflow.nodes as Json[]).find((entry) => entry.data.description === description)
  expect(node, `the fixture holds a block described "${description}"`).toBeTruthy()
  return node!.id as string
}

interface PlainRow {
  param: string
  label: string
  value: string
}

interface PlainBlock {
  block: string
  description: string
  rows: PlainRow[]
}

/** Every plain path row, on the Block that shows it, with the value the spec writes through the sheet. */
const PLAIN_BLOCKS: PlainBlock[] = [
  {
    block: 'Python',
    description: 'Python Script File and Working Directory',
    rows: [
      { param: 'script_file', label: 'Script File', value: '~/plain-format/run.py' },
      { param: 'working_dir', label: 'Working Directory', value: '~/plain-format/py-work' },
    ],
  },
  {
    block: 'Shell Script',
    description: 'Shell Script Script File and Working Directory',
    rows: [
      { param: 'script_file', label: 'Script File', value: '~/plain-format/run.sh' },
      { param: 'working_dir', label: 'Working Directory', value: '~/plain-format/sh-work' },
    ],
  },
  {
    block: 'Shell Exec',
    description: 'Shell Exec Working Directory',
    rows: [{ param: 'working_dir', label: 'Working Directory', value: '~/plain-format/exec-work' }],
  },
  {
    block: 'SQL',
    description: 'SQL File and SQLite File',
    rows: [
      { param: 'sql_file', label: 'SQL File', value: '~/plain-format/load.sql' },
      { param: 'file', label: 'File', value: '~/plain-format/store.db' },
    ],
  },
  {
    block: 'K8s Copy To Pod',
    description: 'Source Path on the WAVE host',
    rows: [{ param: 'source_path', label: 'Source Path', value: '~/plain-format/push.bin' }],
  },
  {
    block: 'K8s Copy From Pod',
    description: 'Target Path on the WAVE host',
    rows: [{ param: 'target_path', label: 'Target Path', value: '~/plain-format/pull.bin' }],
  },
  {
    block: 'Helm Install',
    description: 'Helm Chart and Helm Path',
    rows: [
      { param: 'chart', label: 'Chart', value: '~/plain-format/chart' },
      { param: 'helm_path', label: 'Helm Path', value: '~/plain-format/bin/helm' },
    ],
  },
]

/** Open every collapsed group card of the config sheet, so each row's expand is reachable. */
async function expandAllGroups(dialog: Locator): Promise<void> {
  const collapsed = dialog.locator('[data-testid^="group-header-"][aria-expanded="false"]')
  while ((await collapsed.count()) > 0) {
    const header = collapsed.first()
    const id = await header.getAttribute('data-testid')
    await header.click()
    await expect(dialog.locator(`[data-testid="${id}"]`)).toHaveAttribute('aria-expanded', 'true')
  }
}

/** The sheet's footer is drawn: Literal, Close and Save, and no Format control beside them. */
async function expectPlainFooter(sheet: Locator, where: string): Promise<void> {
  await expect(sheet.getByTestId('kind-dropdown'), `${where}: the footer shows Literal`).toHaveText('Literal')
  await expect(sheet.getByTestId('value-editor-cancel-button')).toHaveText('Close')
  await expect(sheet.getByTestId('value-editor-save-button')).toHaveText('Save')
  await expect(sheet.getByTestId('format-dropdown'), `${where}: no Format control`).toHaveCount(0)
  await expect(sheet.getByTestId('value-editor-string-format-button'), `${where}: no Format button`).toHaveCount(0)
}

async function closeSheet(page: Page, sheet: Locator): Promise<void> {
  await closeValueEditor(page, sheet)
  await expect(valueEditorSheet(page)).toBeHidden()
}

let testId = ''

test.describe('V-PATH-PLAIN-FORMAT-FUNCTIONAL: plain path rows lock to plain text', () => {
  test.afterAll(async ({ request }) => {
    if (testId) await deleteTest(request, testId)
  })

  test('every plain path row shows no Format control, and the value written through its sheet survives save and reload', async ({
    page,
    request,
  }) => {
    testId = await importValidateAndNavigate(page, FIXTURE, { rejectRepairs: true })

    for (const entry of PLAIN_BLOCKS) {
      await test.step(`${entry.block}: each row's sheet has no Format control; its value is written through the sheet`, async () => {
        const dialog = await openConfig(page, nodeId(entry.description))
        await expandAllGroups(dialog)
        for (const row of entry.rows) {
          const before = (FIXTURE.workflow.nodes as Json[]).find((node) => node.data.description === entry.description)!
            .data.config.values[row.param] as string
          await expect(fieldInput(dialog, row.param), `${entry.block} ${row.label} holds the seeded value`).toHaveValue(
            before,
          )
          const sheet = await openStringParamSheet(dialog, page, row.param)
          await expectPlainFooter(sheet, `${entry.block} ${row.label}`)
          await replaceValueEditorCode(page, sheet, row.value)
          await saveValueEditor(sheet)
          await closeSheet(page, sheet)
          await expect(fieldInput(dialog, row.param)).toHaveValue(row.value)
        }
        await saveConfig(dialog)
      })
    }

    await test.step('the saved Test stores each value as typed', async () => {
      await saveWorkbench(page)
      const stored = await persistedValues(request, testId)
      for (const entry of PLAIN_BLOCKS) {
        for (const row of entry.rows) {
          expect(stored[nodeId(entry.description)][row.param], `${entry.block} ${row.label}`).toBe(row.value)
        }
      }
    })

    await test.step('after a reload each row and its sheet hold the value, still with no Format control', async () => {
      await openTestOnCanvas(page, testId)
      for (const entry of PLAIN_BLOCKS) {
        const dialog = await openConfig(page, nodeId(entry.description))
        await expandAllGroups(dialog)
        for (const row of entry.rows) {
          await expect(fieldInput(dialog, row.param), `${entry.block} ${row.label} after reload`).toHaveValue(row.value)
          const sheet = await openStringParamSheet(dialog, page, row.param)
          await expect(valueEditorCode(sheet)).toHaveText(row.value)
          await expectPlainFooter(sheet, `${entry.block} ${row.label} after reload`)
          await closeSheet(page, sheet)
        }
        await closeConfig(dialog)
      }
    })
  })
})
