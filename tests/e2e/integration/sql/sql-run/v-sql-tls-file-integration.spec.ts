/** V-SQL-TLS-FILE: a SQL Block whose TLS file is not PEM text fails as Validation before it connects (REQ-4.5.16). */

import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  BACKEND_URL,
  CA_CERT_PEM,
  SQL_TARGET_HOST,
  TLS_LAB_CLIENT_CERT_PEM,
  TLS_LAB_CLIENT_KEY_PEM,
} from '../../../helpers/config'
import {
  getActiveSessionId,
  getSessionVariables,
  importFixtureTest,
  injectServiceHost,
  sessionValue,
  type SessionVariables,
} from '../../../helpers/fixture-import'
import { openTest, validateTest } from '../../../helpers/fn-seed'
import { getNode } from '../../../helpers/element-types'
import { expectNodeStatus, finishRun, startRun } from '../../../helpers/k8s-run'
import { expectConsoleLine, formatEntries, getLogCopyTexts, type LogEntry } from '../../../helpers/log-reader'
import { withStackPassword } from '../../../helpers/sql-stack'
import { blockSource, consoleEntriesFromCopy } from '../../../functional/script-blocks/shell-blocks/shell-helpers'
import { derOf, notPemMessage, placeFiles, putWorkflow } from './tls-file'

interface FixtureNode {
  id: string
  data: {
    label: string
    elementType: string
    config: { values: Record<string, unknown>; outputBindings: Record<string, string> }
  }
}

interface Fixture {
  name: string
  workflow: { nodes: FixtureNode[]; edges: Array<Record<string, unknown>> }
  [key: string]: unknown
}

interface FileCase {
  /** The Block's Name. */
  name: string
  /** The prefix of the variables its outputs are bound to. */
  key: string
  /** The TLS row that names the DER file, and that row's label. */
  row: 'ca_cert' | 'client_cert' | 'client_key'
  label: string
  /** The placeholder the fixture holds in that row, and the file the spec puts in its place. */
  placeholder: string
  file: string
}

const FIXTURE_FILE = 'fixture-tls-file.json'
const BOOKEND = 'sqltls-done'
const CA_FILE = 'ca.der'
const CERT_FILE = 'client.der'
const KEY_FILE = 'client-key.der'

const CASES: readonly FileCase[] = [
  { name: 'CA not PEM', key: 'ca', row: 'ca_cert', label: 'CA Certificate', placeholder: '__CA_FILE__', file: CA_FILE },
  {
    name: 'Client certificate not PEM',
    key: 'cert',
    row: 'client_cert',
    label: 'Client Certificate',
    placeholder: '__CERT_FILE__',
    file: CERT_FILE,
  },
  {
    name: 'Client key not PEM',
    key: 'key',
    row: 'client_key',
    label: 'Client Key',
    placeholder: '__KEY_FILE__',
    file: KEY_FILE,
  },
]
const FAIL_BLOCK = 'CA not PEM fail'
const CATCH_BLOCK = 'CA under Fail the block'

const createdTests: string[] = []

function loadFixture(): Fixture {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, FIXTURE_FILE), 'utf-8')) as Fixture
}

function blockOf(fixture: Fixture, name: string): FixtureNode {
  const found = fixture.workflow.nodes.filter((node) => node.data.label === name)
  expect(found, `the fixture must declare one block named "${name}"`).toHaveLength(1)
  return found[0]
}

/** The fixture is the Test the cases describe: TLS on, Verify on, one DER placeholder per block, no PEM stored. */
function expectFixtureBlocks(fixture: Fixture): void {
  for (const c of CASES) {
    const values = blockOf(fixture, c.name).data.config.values
    expect(values.database_type, `"${c.name}" dials PostgreSQL`).toBe('postgresql')
    expect(values.tls, `"${c.name}" has TLS on`).toBe(true)
    expect(values.verify_ssl, `"${c.name}" verifies the server`).toBe(true)
    expect(values.on_error, `"${c.name}" records and continues`).toBe('record')
    expect(values[c.row], `"${c.name}" names its DER file in ${c.label}`).toBe(c.placeholder)
    for (const other of ['ca_cert', 'client_cert', 'client_key'].filter((row) => row !== c.row)) {
      expect(values[other], `"${c.name}" stores no ${other}`).toBe('')
    }
  }
  const failing = blockOf(fixture, FAIL_BLOCK).data.config.values
  expect(failing.on_error, `"${FAIL_BLOCK}" fails the block`).toBe('fail')
  expect(failing.ca_cert, `"${FAIL_BLOCK}" names the CA DER file`).toBe('__CA_FILE__')
}

/** The rows beside each DER file hold real PEM text, so only the DER file can be refused. */
function withPemRows(fixture: Fixture): Fixture {
  const copy = JSON.parse(JSON.stringify(fixture)) as Fixture
  Object.assign(blockOf(copy, 'Client certificate not PEM').data.config.values, {
    ca_cert: CA_CERT_PEM,
    client_key: TLS_LAB_CLIENT_KEY_PEM,
  })
  Object.assign(blockOf(copy, 'Client key not PEM').data.config.values, {
    ca_cert: CA_CERT_PEM,
    client_cert: TLS_LAB_CLIENT_CERT_PEM,
  })
  return injectServiceHost(withStackPassword(copy) as unknown as Record<string, unknown>, SQL_TARGET_HOST) as unknown as Fixture
}

/** Every line one SQL Block wrote above DEBUG, as "LEVEL message". */
function blockLines(entries: readonly LogEntry[], name: string): string[] {
  const source = blockSource('SQL', name)
  return entries
    .filter((entry) => entry.source === source && entry.level !== 'DEBUG')
    .map((entry) => `${entry.level} ${entry.message}`)
}

test.describe('V-SQL-TLS-FILE: a TLS file that is not PEM text fails the SQL Block before it connects', () => {
  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    for (const testId of createdTests.splice(0)) {
      await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
    }
  })

  test('a DER CA Certificate, Client Certificate and Client Key each fail as Validation with the row label and the path', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const template = loadFixture()
    expectFixtureBlocks(template)
    const fixture = withPemRows(template)
    const idOf = (name: string): string => blockOf(fixture, name).id

    await page.request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    const testId = await importFixtureTest(page, fixture as unknown as Record<string, unknown>, { rejectRepairs: true })
    createdTests.push(testId)

    const files = await placeFiles(page.request, testId, {
      [CA_FILE]: derOf(CA_CERT_PEM),
      [CERT_FILE]: derOf(TLS_LAB_CLIENT_CERT_PEM),
      [KEY_FILE]: derOf(TLS_LAB_CLIENT_KEY_PEM),
    })
    const placed = JSON.parse(
      CASES.reduce(
        (text, c) => text.split(c.placeholder).join(files[c.file]),
        JSON.stringify(fixture.workflow),
      ),
    ) as Record<string, unknown>
    await putWorkflow(page.request, testId, placed)

    const caStored = await getNode(page.request, testId, idOf('CA not PEM'))
    expect(caStored.data.config.values.ca_cert, 'CA Certificate names the DER file').toBe(files[CA_FILE])
    const certStored = await getNode(page.request, testId, idOf('Client certificate not PEM'))
    expect(certStored.data.config.values.client_cert, 'Client Certificate names the DER file').toBe(files[CERT_FILE])
    const failStored = await getNode(page.request, testId, idOf(FAIL_BLOCK))
    expect(failStored.data.config.values.ca_cert, `"${FAIL_BLOCK}" names the CA DER file`).toBe(files[CA_FILE])

    const validation = await validateTest(page.request, testId, 'run')
    expect(validation.status, `validate answered ${validation.status}`).toBe(200)
    expect(validation.errors, `zero errors. Got: ${JSON.stringify(validation.errors)}`).toHaveLength(0)

    await openTest(page, testId)
    const status = await startRun(page)
    await finishRun(page, status, BOOKEND, 120_000)

    const variables = (await getSessionVariables(page, await getActiveSessionId(page))) as SessionVariables
    const entries = consoleEntriesFromCopy(await getLogCopyTexts(page))

    for (const c of CASES) {
      await test.step(`${c.label}: recorded as Validation before connecting`, async () => {
        const message = notPemMessage(c.label, files[c.file])
        expect(
          blockLines(entries, c.name),
          `"${c.name}" writes only its Validation line, no Connected line.\n${formatEntries(entries)}`,
        ).toEqual([`WARN Run SQL failed (Validation): ${message}`])
        expect(sessionValue(variables, `${c.key}_reason`), `Reason of "${c.name}"`).toBe('Validation')
        expect(sessionValue(variables, `${c.key}_error`), `Error of "${c.name}"`).toBe(message)
        expect(sessionValue(variables, `${c.key}_ok`), `Success of "${c.name}"`).toBe(false)
        await expectNodeStatus(page, idOf(c.name), 'warning')
      })
    }

    await test.step('the recorded reasons reach a downstream Log', () => {
      expectConsoleLine(entries, 'INFO', 'sqltls-recorded ca=Validation cert=Validation key=Validation')
    })

    await test.step('under Fail the block the CA refusal fails the Block and is caught', async () => {
      const message = notPemMessage('CA Certificate', files[CA_FILE])
      expect(blockLines(entries, FAIL_BLOCK), `"${FAIL_BLOCK}" never connects.\n${formatEntries(entries)}`).toEqual([])
      expectConsoleLine(entries, 'ERROR', `Block '${FAIL_BLOCK}' failed: ${message}`)
      expectConsoleLine(entries, 'INFO', `sqltls-caught ${message}`)
      expect(sessionValue(variables, 'fail_caught'), `"${CATCH_BLOCK}" caught the failure`).toBe(true)
      const caught = sessionValue(variables, 'fail_error') as Record<string, unknown>
      expect(caught.message, 'the caught error is the refusal, unchanged').toBe(message)
      expect(caught.node_id, 'the caught error points at the SQL Block').toBe(idOf(FAIL_BLOCK))
      await expectNodeStatus(page, idOf(FAIL_BLOCK), 'failed')
    })
  })
})
