/** V-OPENSEARCH-DQL-LONG-CHAIN-FUNCTIONAL: a DQL `or` chain of 1,000 terms runs (OS-11, REQ-3.4.1.15). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionTable,
  sessionValue,
  type SessionVariables,
} from '../../../helpers/fixture-import'
import { clearSettledWorkbenchSession, finishRun, startRun } from '../../../helpers/k8s-run'
import { selectEnvironment } from '../../../helpers/workbench'
import { BACKEND_URL, CA_CERT_PEM, OPENSEARCH_PASSWORD, OPENSEARCH_USER } from '../../../helpers/config'
import {
  createOpenSearchIndex,
  deleteOpenSearchIndexes,
  openSearchIndexName,
  seedOpenSearch,
  type OpenSearchMappings,
} from '../../../helpers/opensearch-stack'
import { openFieldEditor } from '../../../helpers/config-sheet'
import { deleteTest, openConfig } from '../../block-settings/file-picker/picker'
import { newToken, withToken } from '../../../functional/script-blocks/shell-blocks/shell-helpers'

const FIXTURE_FILE = 'fixture-dql-long-chain.json'
const BOOKEND = 'dqlchain-done'
const NODE_SEARCH = '974ad83c-bc46-516b-adbb-46a80a1bc71f'
const CHAIN_PLACEHOLDER = '__CHAIN__'
const TERMS = 1_000

const TOKEN = newToken()
const INDEX = openSearchIndexName(TOKEN, 'chain')

const MAP_CHAIN: OpenSearchMappings = {
  properties: { '@timestamp': { type: 'date' }, id: { type: 'keyword' } },
}

const idOf = (n: number): string => `id-${String(n).padStart(4, '0')}`

/** The ids the chain names that the index holds, and two it does not name. */
const MATCHED = [3, 250, 500, 750, 999].map(idOf)
const UNNAMED = ['other-1', 'other-2']

/** `id:"id-0000" or id:"id-0001" or ...`, one term per id. */
const CHAIN = Array.from({ length: TERMS }, (_unused, n) => `id:"${idOf(n)}"`).join(' or ')

interface FixtureNode {
  id: string
  data: { config: { values: Record<string, unknown> } }
}

interface Fixture {
  name: string
  workflow: { nodes: FixtureNode[]; edges: Array<Record<string, unknown>> }
}

const createdTests: string[] = []

function loadFixture(): Fixture {
  const raw = fs.readFileSync(path.resolve(__dirname, FIXTURE_FILE), 'utf-8')
  expect(raw.includes(OPENSEARCH_PASSWORD), 'the fixture stores no cluster password').toBe(false)
  const fixture = withToken(JSON.parse(raw) as Fixture, TOKEN)
  const values = fixture.workflow.nodes.find((node) => node.id === NODE_SEARCH)!.data.config.values
  expect(values.index).toBe(INDEX)
  expect(values.query_language).toBe('dql')
  expect(values.query, 'the query is filled at load').toBe(CHAIN_PLACEHOLDER)
  expect(values.username).toBe(OPENSEARCH_USER)
  expect(values.on_error, 'Record and continue, so a failure is read back').toBe('record')
  values.query = CHAIN
  values.password = OPENSEARCH_PASSWORD
  values.ca_cert = CA_CERT_PEM
  expect(CHAIN.split(' or '), 'the chain holds 1,000 terms').toHaveLength(TERMS)
  return fixture
}

async function importChainTest(page: Page): Promise<void> {
  const testId = await importValidateAndNavigate(page, loadFixture() as unknown as Record<string, unknown>, {
    injectHttp: true,
    rejectRepairs: true,
  })
  createdTests.push(testId)
  await selectEnvironment(page)
}

test.describe('V-OPENSEARCH-DQL-LONG-CHAIN-FUNCTIONAL: a 1,000-term DQL or chain', () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000)
    await createOpenSearchIndex(INDEX, MAP_CHAIN)
    const docs = [...MATCHED, ...UNNAMED].map((id, n) => ({
      '@timestamp': `2026-09-25T10:0${n % 5}:1${n}.000Z`,
      id,
    }))
    expect(await seedOpenSearch(INDEX, docs), 'every document is indexed').toHaveLength(docs.length)
  })

  test.afterEach(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
  })

  test.afterAll(async ({ request }) => {
    try {
      await deleteOpenSearchIndexes(TOKEN)
    } finally {
      for (const testId of createdTests.splice(0)) await deleteTest(request, testId)
      await clearSettledWorkbenchSession(request)
    }
  })

  test('a 1,000-term or chain runs and returns the hits it names', async ({ page }) => {
    test.setTimeout(180_000)
    await importChainTest(page)
    const status = await startRun(page)
    await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 120_000 })
    await expect(status, 'the Search Block runs the chain and the run passes').toHaveAttribute('data-status', 'passed')
    const logs = await finishRun(page, status, BOOKEND, 120_000)
    const vars = (await getSessionVariables(page, await getActiveSessionId(page))) as SessionVariables

    expect(sessionValue(vars, 'chain_error'), 'the chain runs with no error').toBe('')
    expect(sessionValue(vars, 'chain_ok')).toBe(true)
    expect(sessionValue(vars, 'chain_total'), 'the five named ids').toBe(MATCHED.length)
    const results = sessionTable(vars, 'chain_rows')
    const idColumn = results.columns.findIndex((column) => column.name === 'id')
    expect(idColumn, 'Results holds the id column').toBeGreaterThanOrEqual(0)
    expect(results.rows.map((row) => String(row[idColumn])).sort()).toEqual([...MATCHED].sort())
    expect(logs).toContain(`dqlchain ok=True total=${MATCHED.length} reason= ${BOOKEND}`)
  })

  test('the editor check of a 1,000-term or chain stays silent', async ({ page }) => {
    test.setTimeout(120_000)
    await importChainTest(page)
    const dialog = await openConfig(page, NODE_SEARCH)
    const checked = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/opensearch-tools/check'),
    )
    const editor = await openFieldEditor(page, dialog, 'query')
    expect((await checked).ok(), 'the server check answers').toBe(true)
    await expect(editor.locator('.cm-content')).toContainText('id:"id-0999"')
    await expect(editor.locator('[data-testid="value-editor-validation"]'), 'the strip stays empty').toBeHidden()
  })
})
