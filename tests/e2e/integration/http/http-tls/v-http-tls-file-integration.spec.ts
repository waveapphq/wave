/** V-HTTP-TLS-FILE: an HTTP Block whose CA Certificate is not PEM text fails as Validation before it connects (REQ-4.5.16). */

import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, CA_CERT_PEM, HTTP_TARGET_HOST, TLS_LAB_TLS12_PORT } from '../../../helpers/config'
import {
  getActiveSessionId,
  getSessionVariables,
  importFixtureTest,
  injectHttpHost,
  sessionValue,
  type SessionVariables,
} from '../../../helpers/fixture-import'
import { openTest, validateTest } from '../../../helpers/fn-seed'
import { getNode } from '../../../helpers/element-types'
import { expectNodeStatus, finishRun, startRun } from '../../../helpers/k8s-run'
import {
  expectConsoleLine,
  formatEntries,
  getLogCopyTexts,
  setConsoleMinimumLevel,
} from '../../../helpers/log-reader'
import { blockSource, consoleEntriesFromCopy } from '../../../functional/script-blocks/shell-blocks/shell-helpers'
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
const BOOKEND = 'httptls-done status=0'
const HTTP_BLOCK = 'CA not PEM'
const CA_FILE = 'ca.der'
const CA_PLACEHOLDER = '__CA_FILE__'
/** The connect entry the HTTP Block writes once its TLS handshake is done. */
const CONNECT_ENTRY = /TLS TLSv1(\.\d)?, cipher /

const createdTests: string[] = []

function loadFixture(): Fixture {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, FIXTURE_FILE), 'utf-8')) as Fixture
}

function blockOf(fixture: Fixture, name: string): FixtureNode {
  const found = fixture.workflow.nodes.filter((node) => node.data.label === name)
  expect(found, `the fixture must declare one block named "${name}"`).toHaveLength(1)
  return found[0]
}

test.describe('V-HTTP-TLS-FILE: a CA Certificate that is not PEM text fails the HTTP Block before it connects', () => {
  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    for (const testId of createdTests.splice(0)) {
      await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
    }
  })

  test('a DER CA Certificate fails the Block as Validation with the row label and the path, and is caught', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const template = loadFixture()
    const values = blockOf(template, HTTP_BLOCK).data.config.values
    expect(values.url, 'the Block dials the tls-lab TLS 1.2 listener').toBe('https://127.0.0.1:9454/')
    expect(values.verify_ssl, 'the Block verifies the server').toBe(true)
    expect(values.ca_cert, 'CA Certificate holds the placeholder of the DER file').toBe(CA_PLACEHOLDER)
    expect(values.retry_count, 'one try only').toBe(0)
    const fixture = injectHttpHost(template as unknown as Record<string, unknown>) as unknown as Fixture
    expect(blockOf(fixture, HTTP_BLOCK).data.config.values.url, 'the Block dials the stack host').toBe(
      `https://${HTTP_TARGET_HOST}:${TLS_LAB_TLS12_PORT}/`,
    )
    const idOf = (name: string): string => blockOf(fixture, name).id

    await page.request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    const testId = await importFixtureTest(page, fixture as unknown as Record<string, unknown>, { rejectRepairs: true })
    createdTests.push(testId)

    const files = await placeFiles(page.request, testId, { [CA_FILE]: derOf(CA_CERT_PEM) })
    const workflow = JSON.parse(
      JSON.stringify(fixture.workflow).split(CA_PLACEHOLDER).join(files[CA_FILE]),
    ) as Record<string, unknown>
    await putWorkflow(page.request, testId, workflow)
    const placed = await getNode(page.request, testId, idOf(HTTP_BLOCK))
    expect(placed.data.config.values.ca_cert, 'CA Certificate names the DER file').toBe(files[CA_FILE])

    const validation = await validateTest(page.request, testId, 'run')
    expect(validation.status, `validate answered ${validation.status}`).toBe(200)
    expect(validation.errors, `zero errors. Got: ${JSON.stringify(validation.errors)}`).toHaveLength(0)

    await openTest(page, testId)
    await setConsoleMinimumLevel(page, 'DEBUG')
    const status = await startRun(page)
    await finishRun(page, status, BOOKEND, 120_000)

    const variables = (await getSessionVariables(page, await getActiveSessionId(page))) as SessionVariables
    const copies = await getLogCopyTexts(page)
    const entries = consoleEntriesFromCopy(copies)
    const message = notPemMessage('CA Certificate', files[CA_FILE])

    await test.step('the Block fails with the row label and the path', async () => {
      expectConsoleLine(entries, 'ERROR', `Block '${HTTP_BLOCK}' failed: ${message}`)
      const caught = sessionValue(variables, 'http_error') as Record<string, unknown>
      expect(caught.message, 'the caught error is the refusal, unchanged').toBe(message)
      expect(caught.node_id, 'the caught error points at the HTTP Block').toBe(idOf(HTTP_BLOCK))
      expect(sessionValue(variables, 'http_caught'), 'the Try / Catch caught the failure').toBe(true)
      expectConsoleLine(entries, 'INFO', `httptls-caught ${message}`)
      await expectNodeStatus(page, idOf(HTTP_BLOCK), 'failed')
    })

    await test.step('nothing was sent: no TLS connect entry and no status', () => {
      const source = blockSource('HTTP', HTTP_BLOCK)
      const own = entries.filter((entry) => entry.source === source)
      expect(
        own.filter((entry) => CONNECT_ENTRY.test(entry.message)),
        `the Block never completed a handshake.\n${formatEntries(own)}`,
      ).toEqual([])
      expect(sessionValue(variables, 'http_status'), 'no response reached the Block').toBe(0)
    })
  })
})
