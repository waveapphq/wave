/** V-OPENSEARCH-LIST-CHECK: the Query editor's suggestion list stays open and usable while the server check answers (REQ-3.4.1.15). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { leaveExpressionEditor } from '../../../helpers/code-editor'
import { importValidateAndNavigate } from '../../../helpers/fixture-import'
import { validateTest } from '../../../helpers/fn-seed'
import { clearSettledWorkbenchSession } from '../../../helpers/k8s-run'
import { getLogTexts } from '../../../helpers/log-reader'
import { BACKEND_URL, CA_CERT_PEM, OPENSEARCH_PASSWORD } from '../../../helpers/config'
import {
  createOpenSearchIndex,
  deleteOpenSearchIndexes,
  F_LOGS,
  MAP_LOGS,
  openSearchIndexName,
  seedOpenSearch,
} from '../../../helpers/opensearch-stack'
import { deleteTest, openConfig } from '../../block-settings/file-picker/picker'
import { newToken, withToken } from '../../../functional/script-blocks/shell-blocks/shell-helpers'
import {
  closeConfigSheet,
  closeScriptSheet,
  openScriptSheet,
  tablesChip,
} from '../../../functional/script-blocks/python-block/editor-helpers'
import { holdChecks } from '../../sql/sql-editor/held-checks'

const NODE = 'f5a8c3e4-6d70-4192-8cb3-d4e5f6071829'
const TOKEN = newToken()
const APP_INDEX = openSearchIndexName(TOKEN, 'app-logs')
/** The DQL text typed, and the MAP-LOGS fields it offers. */
const TYPED = 'user.'
const USER_FIELDS = ['user.id', 'user.name', 'user.roles']
const CHECK_PATH = '/opensearch-tools/check'

const createdTests: string[] = []

interface FixtureNode {
  id: string
  data: { config: { values: Record<string, unknown> } }
}

interface Fixture {
  name: string
  workflow: { nodes: FixtureNode[]; edges: Array<Record<string, unknown>> }
  [key: string]: unknown
}

/** The fixture with this run's token, and the login and CA from config.ts. */
function listFixture(): Fixture {
  const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-list-check.json'), 'utf-8')) as Fixture
  const fixture = withToken(raw, TOKEN)
  const values = fixture.workflow.nodes.find((node) => node.id === NODE)!.data.config.values
  expect(values.index, 'the Search reads the run index').toBe(APP_INDEX)
  expect(values.query_language, 'the Query is DQL').toBe('dql')
  expect(values.password, 'the fixture stores no password').toBe('')
  expect(values.ca_cert, 'the fixture stores no CA').toBe('')
  values.password = OPENSEARCH_PASSWORD
  values.ca_cert = CA_CERT_PEM
  return fixture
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

/** Empty the editor, caret kept in it for the next keys. */
async function clearEditor(page: Page, sheet: Locator): Promise<void> {
  await editorContent(sheet).click()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await expect(editorContent(sheet)).toHaveText('')
  await leaveExpressionEditor(sheet)
  await editorContent(sheet).focus()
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

test.describe('V-OPENSEARCH-LIST-CHECK: the OpenSearch suggestion list while the server check answers', () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000)
    await createOpenSearchIndex(APP_INDEX, MAP_LOGS)
    await seedOpenSearch(APP_INDEX, F_LOGS)
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    while (createdTests.length > 0) {
      await deleteTest(request, createdTests.pop() as string)
    }
    await clearSettledWorkbenchSession(request)
    await deleteOpenSearchIndexes(TOKEN)
  })

  test('arrow keys move in the field list and a click inserts a field while the check answer arrives', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const testId = await importValidateAndNavigate(page, listFixture() as unknown as Record<string, unknown>, {
      injectHttp: true,
      rejectRepairs: true,
    })
    createdTests.push(testId)
    const validation = await validateTest(page.request, testId, 'run')
    expect(validation.errors, JSON.stringify(validation.errors)).toEqual([])
    // Expand the console before a sheet can sit over its header.
    await getLogTexts(page)
    const dialog = await openConfig(page, NODE)
    const sheet = await openScriptSheet(page, dialog, 'query')

    await test.step('the fields load, so the editor knows the index fields', async () => {
      await tablesChip(sheet).getByRole('button', { name: 'Get fields', exact: true }).click()
      await expect(tablesChip(sheet)).toHaveAttribute('data-state', /^(done|settled)$/, { timeout: 60_000 })
    })

    await clearEditor(page, sheet)
    const checks = await holdChecks(page, CHECK_PATH, (body) => String(body.text ?? ''))
    await page.keyboard.type(TYPED)
    await expect(editorContent(sheet)).toHaveText(TYPED)

    const list = await expectSuggestions(page)
    const labels = list.locator('.cm-completionLabel')
    const selected = list.locator('[aria-selected="true"] .cm-completionLabel')
    let names: string[] = []

    await test.step('the field list is open on the first field while the check is on its way', async () => {
      await expect(list.locator('.cm-completionSection')).toHaveText(['Fields'])
      await expect(labels).toHaveCount(USER_FIELDS.length)
      names = await labels.allTextContents()
      expect([...names].sort(), 'the list offers the user fields').toEqual(USER_FIELDS)
      await expect(selected).toHaveText(names[0])
      await expect
        .poll(() => checks.texts().includes(TYPED), { message: 'the editor sent the check of the typed text' })
        .toBe(true)
    })

    const answered = page.waitForResponse((response) => {
      if (response.request().method() !== 'POST' || !new URL(response.url()).pathname.endsWith(CHECK_PATH)) return false
      return (response.request().postDataJSON() as { text?: string }).text === TYPED
    })
    await checks.release()
    await answered
    await nextFrames(page)

    await test.step('the check answer leaves the list open, and the arrow keys still move in it', async () => {
      await expect(list, 'the list stays open after the check answered').toBeVisible()
      await expect(selected, 'the selection stays on the first field').toHaveText(names[0])
      await page.keyboard.press('ArrowDown')
      await expect(selected).toHaveText(names[1])
      await page.keyboard.press('ArrowDown')
      await expect(selected).toHaveText(names[2])
      await page.keyboard.press('ArrowUp')
      await expect(selected).toHaveText(names[1])
      await expect(editorContent(sheet), 'the arrows moved in the list, not the cursor').toHaveText(TYPED)
    })

    await test.step('a click on a row inserts that field', async () => {
      await optionOf(page, list, names[2]).click()
      await expect(editorContent(sheet)).toHaveText(names[2])
      await expect(list).toBeHidden()
    })

    await checks.done()
    await closeScriptSheet(page, sheet)
    await closeConfigSheet(page, dialog)
  })
})
