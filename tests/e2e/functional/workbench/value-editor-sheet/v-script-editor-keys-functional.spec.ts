/** V-SCRIPT-EDITOR-KEYS: one cursor and a Shift+Enter that only runs, in every script editor with Run (REQ-4.2.5). */

import fs from 'fs'
import path from 'path'
import { randomBytes } from 'node:crypto'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { importValidateAndNavigate } from '../../../helpers/fixture-import'
import { openBlockSheet, selectEnvironment } from '../../../helpers/workbench'
import { openScriptSheet, workflowStatus } from '../../script-blocks/python-block/editor-helpers'

interface EditorCase {
  name: string
  block: string
  row: string
  text: string
  /** 1-based line and 0-based column inside a word of the first line. */
  at: { line: number; column: number }
  /** How the run of this Block alone ends: the OpenSearch Blocks aim at a closed port. */
  verdict: 'passed' | 'failed'
}

const CASES: readonly EditorCase[] = [
  {
    name: 'Python',
    block: '12c830f7-551b-47b9-a24e-769e4fe1efee',
    row: 'script',
    text: 'total = 1 + 2\nprint(total)',
    at: { line: 1, column: 3 },
    verdict: 'passed',
  },
  {
    name: 'SQL',
    block: 'f2ba918c-6a71-4fae-b9fa-316a3de464e6',
    row: 'sql',
    text: 'SELECT 1 AS one,\n  2 AS two;',
    at: { line: 1, column: 3 },
    verdict: 'passed',
  },
  {
    name: 'DQL',
    block: '546bd2e3-2ce0-40f6-9a10-2603a6c22063',
    row: 'query',
    text: 'log.level: ERROR\nor log.level: WARN',
    at: { line: 1, column: 6 },
    verdict: 'failed',
  },
  {
    name: 'Query DSL',
    block: '1f0ba65f-d182-4919-ab22-d189b589b669',
    row: 'query',
    text: '{\n  "query": { "match_all": {} }\n}',
    at: { line: 2, column: 5 },
    verdict: 'failed',
  },
]

const createdTests: string[] = []

function loadFixture(token: string): Record<string, unknown> {
  const raw = fs.readFileSync(path.resolve(__dirname, 'fixture-keys.json'), 'utf-8')
  return JSON.parse(raw.split('__TOKEN__').join(token)) as Record<string, unknown>
}

/** The editor's text, line by line. */
function editorText(sheet: Locator): Promise<string> {
  return sheet
    .locator('.cm-content')
    .first()
    .evaluate((element) =>
      Array.from(element.querySelectorAll('.cm-line'))
        .map((line) => line.textContent ?? '')
        .join('\n'),
    )
}

async function expectText(sheet: Locator, text: string, what: string): Promise<void> {
  await expect.poll(() => editorText(sheet), { message: `${what}: the text is unchanged` }).toBe(text)
}

/** Let the editor draw its cursor and selection layers, which it does on the next animation frames. */
async function editorDrawn(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
}

/** One cursor and nothing selected: no text selected, no second cursor and no selection drawn. */
async function expectOneCursor(sheet: Locator, what: string): Promise<void> {
  const page = sheet.page()
  await editorDrawn(page)
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? ''), `${what}: no text is selected`).toBe('')
  const editor = sheet.locator('.cm-editor').first()
  await expect(editor.locator('.cm-cursor-secondary'), `${what}: no second cursor`).toHaveCount(0)
  await expect(editor.locator('.cm-selectionBackground'), `${what}: nothing is selected`).toHaveCount(0)
}

/** Put the cursor at a 1-based line and 0-based column with keys alone. */
async function placeCursor(page: Page, sheet: Locator, at: { line: number; column: number }): Promise<void> {
  await sheet.locator('.cm-content').first().click()
  await page.keyboard.press('Control+Home')
  for (let i = 1; i < at.line; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Home')
  for (let i = 0; i < at.column; i++) await page.keyboard.press('ArrowRight')
}

/** Hold Alt and drag from the start of the first line to inside the second. */
async function altDrag(page: Page, sheet: Locator): Promise<void> {
  const lines = sheet.locator('.cm-content .cm-line')
  const first = await lines.nth(0).boundingBox()
  const second = await lines.nth(1).boundingBox()
  expect(first && second, 'the first two lines are laid out').toBeTruthy()
  await page.keyboard.down('Alt')
  await page.mouse.move(first!.x + 2, first!.y + first!.height / 2)
  await page.mouse.down()
  await page.mouse.move(second!.x + 40, second!.y + second!.height / 2, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
}

test.describe('V-SCRIPT-EDITOR-KEYS: the Python, SQL, DQL and Query DSL editors', () => {
  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    for (const id of createdTests.splice(0)) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
  })

  for (const editorCase of CASES) {
    test(`${editorCase.name}: Ctrl+D, Ctrl+Alt+Up, Ctrl+Alt+Down and Alt+drag leave one cursor; Shift+Enter runs and leaves the text unchanged`, async ({
      page,
    }) => {
      const testId = await importValidateAndNavigate(page, loadFixture(`k${randomBytes(4).toString('hex')}`))
      createdTests.push(testId)
      await selectEnvironment(page)
      const dialog = await openBlockSheet(page, editorCase.block)
      const sheet = await openScriptSheet(page, dialog, editorCase.row)
      await expectText(sheet, editorCase.text, 'as seeded')

      await test.step('Ctrl+D inside a word selects nothing and adds no cursor', async () => {
        await placeCursor(page, sheet, editorCase.at)
        await expectOneCursor(sheet, 'before Ctrl+D')
        await page.keyboard.press('Control+d')
        await expectOneCursor(sheet, 'after Ctrl+D')
        await page.keyboard.press('Control+d')
        await expectOneCursor(sheet, 'after a second Ctrl+D')
        await expect(sheet, 'Ctrl+D leaves the editor open').toBeVisible()
        await expectText(sheet, editorCase.text, 'after Ctrl+D')
      })

      await test.step('Ctrl+Alt+Down and Ctrl+Alt+Up add no cursor', async () => {
        await placeCursor(page, sheet, editorCase.at)
        await page.keyboard.press('Control+Alt+ArrowDown')
        await expectOneCursor(sheet, 'after Ctrl+Alt+Down')
        await placeCursor(page, sheet, { line: 2, column: 1 })
        await page.keyboard.press('Control+Alt+ArrowUp')
        await expectOneCursor(sheet, 'after Ctrl+Alt+Up')
        await expectText(sheet, editorCase.text, 'after Ctrl+Alt+Up and Down')
      })

      await test.step('Alt+drag across two lines draws no second cursor', async () => {
        await altDrag(page, sheet)
        await editorDrawn(page)
        await expect(sheet.locator('.cm-editor .cm-cursor-secondary'), 'Alt+drag: no second cursor').toHaveCount(0)
        await expectText(sheet, editorCase.text, 'after Alt+drag')
      })

      await test.step('Shift+Enter mid-line leaves the text unchanged and runs the Block', async () => {
        await expect(workflowStatus(page), 'nothing has run yet').toHaveAttribute('data-status', 'idle')
        await placeCursor(page, sheet, editorCase.at)
        await page.keyboard.press('Shift+Enter')
        await expectText(sheet, editorCase.text, 'after Shift+Enter')
        await expect(workflowStatus(page), 'Shift+Enter ran the Block').toHaveAttribute('data-status', editorCase.verdict, {
          timeout: 90_000,
        })
        await expectText(sheet, editorCase.text, 'after the run')
      })
    })
  }
})
