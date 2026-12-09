/** V-OPENSEARCH-TLS-FILE: a Search whose CA Certificate is not PEM text fails as Validation before it sends anything (REQ-4.5.16). */

import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  BACKEND_URL,
  CA_CERT_PEM,
  HTTP_TARGET_HOST,
  OPENSEARCH_PASSWORD,
  OPENSEARCH_PORT,
} from '../../../helpers/config'
import {
  getActiveSessionId,
  getSessionVariables,
  importFixtureTest,
  injectHttpHost,
  sessionTable,
  sessionValue,
  type SessionVariables,
} from '../../../helpers/fixture-import'
import { openTest, validateTest } from '../../../helpers/fn-seed'
import { getNode } from '../../../helpers/element-types'
import { expectNodeStatus, startRun } from '../../../helpers/k8s-run'
import {
  expectConsoleLine,
  formatEntries,
  getLogCopyTexts,
  setConsoleMinimumLevel,
  waitForLogText,
  type LogEntry,
} from '../../../helpers/log-reader'
import { blockSource, consoleEntriesFromCopy, newToken, withToken } from '../../../functional/script-blocks/shell-blocks/shell-helpers'
import { derOf, notPemMessage, placeFiles, putWorkflow } from '../../sql/sql-run/tls-file'

interface FixtureNode {
  id: string
  data: { label: string; elementType: string; config: { values: Record<string, unknown> } }
}

interface Fixture {
  name: string
  workflow: { nodes: FixtureNode[]; edges: Array<Record<string, unknown>> }
  [key: string]: unknown
}

const FIXTURE_FILE = 'fixture-tls-file.json'
const BOOKEND = 'ostls-done'
/** The SYSTEM line every run writes last, whatever its verdict. */
const RUN_END = ' halted with status: '
const RECORDED = 'CA not PEM'
const FAIL_BLOCK = 'CA not PEM fail'
const CA_FILE = 'ca.der'
const CA_PLACEHOLDER = '__CA_FILE__'

const createdTests: string[] = []

function loadFixture(): Fixture {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, FIXTURE_FILE), 'utf-8')) as Fixture
}

function blockOf(fixture: Fixture, name: string): FixtureNode {
  const found = fixture.workflow.nodes.filter((node) => node.data.label === name)
  expect(found, `the fixture must declare one block named "${name}"`).toHaveLength(1)
  return found[0]
}

/** Both Searches dial the cluster with the stack login and name the DER file; the spec fills the password. */
function prepare(template: Fixture): Fixture {
  const fixture = injectHttpHost(
    withToken(template, newToken()) as unknown as Record<string, unknown>,
  ) as unknown as Fixture
  for (const [name, onError] of [
    [RECORDED, 'record'],
    [FAIL_BLOCK, 'fail'],
  ]) {
    const values = blockOf(fixture, name).data.config.values
    expect(values.url, `"${name}" dials the stack's cluster`).toBe(`https://${HTTP_TARGET_HOST}:${OPENSEARCH_PORT}`)
    expect(values.verify_ssl, `"${name}" verifies the server`).toBe(true)
    expect(values.ca_cert, `"${name}" names the DER file`).toBe(CA_PLACEHOLDER)
    expect(values.password, `"${name}" stores no password`).toBe('')
    expect(values.on_error, `the On error of "${name}"`).toBe(onError)
    values.password = OPENSEARCH_PASSWORD
  }
  return fixture
}

/** The console entries one Search wrote. */
function blockEntries(entries: readonly LogEntry[], name: string): LogEntry[] {
  const source = blockSource('OpenSearch', name)
  return entries.filter((entry) => entry.source === source)
}

/** The requests one Search's DEBUG lines name: what it sent to the cluster. */
function requestLines(entries: readonly LogEntry[], name: string): string[] {
  return blockEntries(entries, name)
    .filter((entry) => entry.level === 'DEBUG' && /^(GET|POST) \//.test(entry.message))
    .map((entry) => entry.message)
}

test.describe('V-OPENSEARCH-TLS-FILE: a CA Certificate that is not PEM text fails the Search before it sends anything', () => {
  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    for (const testId of createdTests.splice(0)) {
      await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
    }
  })

  test('a DER CA Certificate is recorded as Validation, and under Fail the block fails the Block and is caught', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const fixture = prepare(loadFixture())
    const idOf = (name: string): string => blockOf(fixture, name).id

    await page.request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    const testId = await importFixtureTest(page, fixture as unknown as Record<string, unknown>, { rejectRepairs: true })
    createdTests.push(testId)

    const files = await placeFiles(page.request, testId, { [CA_FILE]: derOf(CA_CERT_PEM) })
    const workflow = JSON.parse(
      JSON.stringify(fixture.workflow).split(CA_PLACEHOLDER).join(files[CA_FILE]),
    ) as Record<string, unknown>
    await putWorkflow(page.request, testId, workflow)
    for (const name of [RECORDED, FAIL_BLOCK]) {
      const stored = await getNode(page.request, testId, idOf(name))
      expect(stored.data.config.values.ca_cert, `"${name}" names the DER file`).toBe(files[CA_FILE])
    }

    const validation = await validateTest(page.request, testId, 'run')
    expect(validation.status, `validate answered ${validation.status}`).toBe(200)
    expect(validation.errors, `zero errors. Got: ${JSON.stringify(validation.errors)}`).toHaveLength(0)

    await openTest(page, testId)
    await setConsoleMinimumLevel(page, 'DEBUG')
    const status = await startRun(page)
    await expect(status, 'the run ends').not.toHaveAttribute('data-status', 'running', { timeout: 120_000 })
    await waitForLogText(page, RUN_END, 30_000)

    const variables = (await getSessionVariables(page, await getActiveSessionId(page))) as SessionVariables
    const entries = consoleEntriesFromCopy(await getLogCopyTexts(page))
    const message = notPemMessage('CA Certificate', files[CA_FILE])

    await test.step('recorded: Reason Validation with the row label and the path, nothing sent', async () => {
      const own = blockEntries(entries, RECORDED)
      expect(
        own.filter((entry) => entry.level !== 'DEBUG').map((entry) => `${entry.level} ${entry.message}`),
        `the Search writes only its Validation line.\n${formatEntries(own)}`,
      ).toEqual([`WARN Search failed (Validation): ${message}`])
      await expect(status, 'the recorded refusal leaves the run passing').toHaveAttribute('data-status', 'passed')
      expectConsoleLine(entries, 'INFO', BOOKEND)
      expect(sessionValue(variables, 'ca_reason'), 'Reason').toBe('Validation')
      expect(sessionValue(variables, 'ca_error'), 'Error').toBe(message)
      expect(sessionValue(variables, 'ca_ok'), 'Success').toBe(false)
      expect(sessionValue(variables, 'ca_total'), 'Total results').toBe(0)
      expect(sessionTable(variables, 'ca_rows'), 'Results').toEqual({ columns: [], rows: [] })
      expect(requestLines(entries, RECORDED), 'the Search sent nothing to the cluster').toEqual([])
      expectConsoleLine(entries, 'INFO', 'ostls-recorded reason=Validation')
      await expectNodeStatus(page, idOf(RECORDED), 'warning')
    })

    await test.step('under Fail the block the CA refusal fails the Block and is caught', async () => {
      expectConsoleLine(entries, 'ERROR', `Block '${FAIL_BLOCK}' failed: ${message}`)
      expect(requestLines(entries, FAIL_BLOCK), 'the Search sent nothing to the cluster').toEqual([])
      const caught = sessionValue(variables, 'fail_error') as Record<string, unknown>
      expect(caught.message, 'the caught error is the refusal, unchanged').toBe(message)
      expect(caught.node_id, 'the caught error points at the Search').toBe(idOf(FAIL_BLOCK))
      expect(sessionValue(variables, 'fail_caught'), 'the Try / Catch caught the failure').toBe(true)
      expectConsoleLine(entries, 'INFO', `ostls-caught ${message}`)
      await expectNodeStatus(page, idOf(FAIL_BLOCK), 'failed')
    })
  })
})
