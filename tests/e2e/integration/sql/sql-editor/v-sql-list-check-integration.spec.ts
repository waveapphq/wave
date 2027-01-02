/** V-SQL-LIST-CHECK: the SQL editor's suggestion list stays open and usable while the server check answers (REQ-3.4.1.6). */

import { randomUUID } from 'node:crypto'
import fs from 'fs'
import path from 'path'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { leaveExpressionEditor } from '../../../helpers/code-editor'
import { importValidateAndNavigate, injectServiceHost } from '../../../helpers/fixture-import'
import { createValidTest, validateTest } from '../../../helpers/fn-seed'
import { clearSettledWorkbenchSession, runTrackedTest } from '../../../helpers/k8s-run'
import { getLogTexts } from '../../../helpers/log-reader'
import {
  BACKEND_URL,
  POSTGRES_PORT,
  SQL_STACK_DATABASE,
  SQL_STACK_PASSWORD,
  SQL_STACK_USER,
  SQL_TARGET_HOST,
} from '../../../helpers/config'
import { deleteTest, openConfig } from '../../block-settings/file-picker/picker'
import { newToken, withToken } from '../../../functional/script-blocks/shell-blocks/shell-helpers'
import {
  closeConfigSheet,
  closeScriptSheet,
  openScriptSheet,
  tablesChip,
} from '../../../functional/script-blocks/python-block/editor-helpers'
import { holdChecks } from './held-checks'

const NODE = 'd3f6a1c2-4b5e-4f70-8a91-b2c3d4e5f607'
const TOKEN = newToken()
const ORDERS = `sqlck_${TOKEN}_orders`
const COLUMNS = ['id', 'status', 'total']
const CHECK_PATH = '/sql-tools/check'

const createdTests: string[] = []

interface FixtureNode {
  id: string
  data: { config: { values: Record<string, unknown> } }
}

interface Fixture {
  name: string
  workflow: { nodes: FixtureNode[]; edges: Array<Record<string, unknown>> }
  variables: Record<string, unknown>
}

/** The fixture with this run's token, the stack login from config.ts and the mode's host. */
function sqlFixture(file: string): Fixture {
  const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, file), 'utf-8')) as Fixture
  const fixture = withToken(raw, TOKEN)
  for (const node of fixture.workflow.nodes) {
    Object.assign(node.data.config.values, {
      port: Number(POSTGRES_PORT),
      database: SQL_STACK_DATABASE,
      username: SQL_STACK_USER,
      password: SQL_STACK_PASSWORD,
    })
  }
  return injectServiceHost(fixture as unknown as Record<string, unknown>, SQL_TARGET_HOST) as unknown as Fixture
}

/** Run one statement script on the stack's PostgreSQL as a tracked run. */
async function runAdmin(request: APIRequestContext, sql: string): Promise<void> {
  const fixture = sqlFixture('fixture-admin.json')
  Object.assign(fixture.workflow.nodes[0].data.config.values, { sql, parameters: {} })
  const testId = await createValidTest(request, {
    name: `${fixture.name} ${Date.now()}-${randomUUID().slice(0, 6)}`,
    nodes: fixture.workflow.nodes as unknown as Array<Record<string, unknown>>,
    edges: fixture.workflow.edges,
    variables: fixture.variables,
  })
  try {
    const validation = await validateTest(request, testId, 'run')
    expect(validation.errors, JSON.stringify(validation.errors)).toEqual([])
    const { verdict } = await runTrackedTest(request, testId)
    expect(verdict, `the admin statement must pass: ${sql}`).toBe('passed')
  } finally {
    await deleteTest(request, testId)
  }
}

function editorContent(sheet: Locator): Locator {
  return sheet.locator('.cm-content').first()
}

/** Two animation frames: the editor has painted whatever the last update brought. */
async function nextFrames(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
}

/** Replace the editor text without the auto-closing brackets and quotes typing would add. */
async function setEditorText(page: Page, sheet: Locator, text: string): Promise<void> {
  await editorContent(sheet).click()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await page.keyboard.insertText(text)
  await expect(editorContent(sheet)).toHaveText(text)
  await leaveExpressionEditor(sheet)
}

/** Open the suggestion list at the cursor, asking for it when typing did not. */
async function expectSuggestions(page: Page): Promise<Locator> {
  const list = page.locator('.cm-tooltip-autocomplete')
  if (!(await list.isVisible())) {
    await list.waitFor({ state: 'visible', timeout: 3_000 }).catch(() => page.keyboard.press('Control+Space'))
  }
  await expect(list).toBeVisible({ timeout: 10_000 })
  return list
}

/** The list row whose label is exactly `label`. */
function optionOf(page: Page, list: Locator, label: string): Locator {
  return list
    .getByRole('option')
    .filter({ has: page.locator('.cm-completionLabel').getByText(label, { exact: true }) })
}

test.describe('V-SQL-LIST-CHECK: the SQL suggestion list while the server check answers', () => {
  test.beforeAll(async ({ request }) => {
    await runAdmin(request, `CREATE TABLE ${ORDERS} (id integer PRIMARY KEY, status text, total integer)`)
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    await runAdmin(request, `DROP TABLE IF EXISTS ${ORDERS}`)
    while (createdTests.length > 0) {
      await deleteTest(request, createdTests.pop() as string)
    }
    await clearSettledWorkbenchSession(request)
  })

  test('arrow keys move in the column list and a click inserts a column while the check answer arrives', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    createdTests.push(
      await importValidateAndNavigate(page, sqlFixture('fixture-list-check.json') as unknown as Record<string, unknown>, {
        rejectRepairs: true,
      }),
    )
    // Expand the console before a sheet can sit over its header.
    await getLogTexts(page)
    const dialog = await openConfig(page, NODE)
    const sheet = await openScriptSheet(page, dialog, 'sql')

    await test.step('the tables load, so the editor knows the columns', async () => {
      await tablesChip(sheet).getByRole('button', { name: 'Get Tables' }).click()
      await expect(tablesChip(sheet)).toHaveAttribute('data-state', /^(done|settled)$/, { timeout: 60_000 })
    })

    const typed = `SELECT * FROM ${ORDERS} WHERE ${ORDERS}.`
    await setEditorText(page, sheet, `SELECT * FROM ${ORDERS}`)
    await editorContent(sheet).click()
    await page.keyboard.press('Control+End')
    const checks = await holdChecks(page, CHECK_PATH, (body) => String(body.script ?? ''))
    await page.keyboard.type(` WHERE ${ORDERS}.`)
    await expect(editorContent(sheet)).toHaveText(typed)

    const list = await expectSuggestions(page)
    const labels = list.locator('.cm-completionLabel')
    const selected = list.locator('[aria-selected="true"] .cm-completionLabel')
    let names: string[] = []

    await test.step('the column list is open on the first column while the check is on its way', async () => {
      await expect(labels).toHaveCount(COLUMNS.length)
      names = await labels.allTextContents()
      expect([...names].sort(), 'the list offers the table columns').toEqual(COLUMNS)
      await expect(selected).toHaveText(names[0])
      await expect
        .poll(() => checks.texts().includes(typed), { message: 'the editor sent the check of the typed text' })
        .toBe(true)
      await page.keyboard.press('ArrowDown')
      await expect(selected).toHaveText(names[1])
    })

    const answered = page.waitForResponse((response) => {
      if (response.request().method() !== 'POST' || !new URL(response.url()).pathname.endsWith(CHECK_PATH)) return false
      return (response.request().postDataJSON() as { script?: string }).script === typed
    })
    await checks.release()
    await answered
    await nextFrames(page)

    await test.step('the check answer leaves the list open, and the arrow keys still move in it', async () => {
      await expect(list, 'the list stays open after the check answered').toBeVisible()
      await expect(selected, 'the selection stays where the arrow put it').toHaveText(names[1])
      await page.keyboard.press('ArrowDown')
      await expect(selected).toHaveText(names[2])
      await page.keyboard.press('ArrowUp')
      await expect(selected).toHaveText(names[1])
      await expect(editorContent(sheet), 'the arrows moved in the list, not the cursor').toHaveText(typed)
    })

    await test.step('a click on a row inserts that column', async () => {
      await optionOf(page, list, names[2]).click()
      await expect(editorContent(sheet)).toHaveText(`${typed}${names[2]}`)
      await expect(list).toBeHidden()
    })

    await checks.done()
    await closeScriptSheet(page, sheet)
    await closeConfigSheet(page, dialog)
  })
})
