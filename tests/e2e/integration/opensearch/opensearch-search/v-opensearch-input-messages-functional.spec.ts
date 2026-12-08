/** V-OPENSEARCH-INPUT-MESSAGES-FUNCTIONAL: a far-future time and a CA that is not PEM text fail with clear messages (REQ-3.4.1.15). */

import fs from 'fs'
import os from 'os'
import path from 'path'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
  type SessionVariables,
} from '../../../helpers/fixture-import'
import { clearSettledWorkbenchSession, finishRun, startRun } from '../../../helpers/k8s-run'
import { formatEntries, getLogCopyTexts, setConsoleMinimumLevel } from '../../../helpers/log-reader'
import { selectEnvironment } from '../../../helpers/workbench'
import { BACKEND_URL, CA_CERT_PEM, OPENSEARCH_PASSWORD, OPENSEARCH_USER } from '../../../helpers/config'
import {
  F_LOGS,
  MAP_LOGS,
  createOpenSearchIndex,
  deleteOpenSearchIndexes,
  openSearchIndexName,
  seedOpenSearch,
} from '../../../helpers/opensearch-stack'
import { deleteTest, openConfig } from '../../block-settings/file-picker/picker'
import { consoleEntriesFromCopy, newToken, withToken } from '../../../functional/script-blocks/shell-blocks/shell-helpers'
import { closeConfigSheet, closeScriptSheet, openScriptSheet } from '../../../functional/script-blocks/python-block/editor-helpers'
import { OPENSEARCH_CHIP, expectFailedPull, recordToasts, startButton } from '../../sql/sql-editor/catalog-chip'
import { blockEntries } from './search-helpers'

const FIXTURE_FILE = 'fixture-input-messages.json'
const BOOKEND = 'osinput-done'
const CA_PLACEHOLDER = '__CA_BINARY__'
const FAR = 'now+100000y'

const NODE = {
  toFar: 'ba73d99d-82d6-59b9-80a1-8f0336e019fc',
  fromFar: 'ff938440-e053-5259-a98c-6e1c2cdbd996',
  caBinary: '57a3b3a6-efca-514d-bb5e-539d9e081c69',
  ipv6: '333a2945-be47-565d-8340-8fdf2563fb3a',
  log: 'f8f0dd6e-3e9b-5f99-88fd-f84129a233d4',
} as const

// --- the exact texts (REQ-3.4.1.15) ---------------------------------------------
const pastYear = (row: 'From' | 'To', value: string): string =>
  `${row} '${value}' is past the year 9999, the last date OpenSearch can search: use a nearer time`
const CA_NOT_PEM = 'CA Certificate is not PEM text: paste the certificate that starts with -----BEGIN CERTIFICATE-----'
const IPV6_BROKEN = 'Cluster URL needs a host, such as https://opensearch.internal:9200'

const TOKEN = newToken()
const APP_INDEX = openSearchIndexName(TOKEN, 'app-logs')

/** A CA Certificate file of DER-like bytes: not UTF-8 text. */
const CA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wave-e2e-osinput-'))
const CA_FILE = path.join(CA_DIR, 'ca-binary.der')

interface FixtureNode {
  id: string
  data: { label: string; config: { values: Record<string, unknown> } }
}

interface Fixture {
  name: string
  workflow: { nodes: FixtureNode[]; edges: Array<Record<string, unknown>> }
}

const createdTests: string[] = []

function valuesOf(fixture: Fixture, id: string): Record<string, unknown> {
  const found = fixture.workflow.nodes.find((node) => node.id === id)
  expect(found, `the fixture declares node ${id}`).toBeTruthy()
  return found!.data.config.values
}

/** The fixture with the run's token, the stack's login and CA, and the binary CA file's path. */
function loadFixture(): Fixture {
  const raw = fs.readFileSync(path.resolve(__dirname, FIXTURE_FILE), 'utf-8')
  expect(raw.includes(OPENSEARCH_PASSWORD), 'the fixture stores no cluster password').toBe(false)
  const fixture = withToken(JSON.parse(raw) as Fixture, TOKEN)
  expect(valuesOf(fixture, NODE.toFar).to).toBe(FAR)
  expect(valuesOf(fixture, NODE.fromFar).from).toBe(FAR)
  expect(valuesOf(fixture, NODE.ipv6).url).toBe('https://[::1')
  expect(valuesOf(fixture, NODE.caBinary).ca_cert).toBe(CA_PLACEHOLDER)
  for (const id of [NODE.toFar, NODE.fromFar, NODE.caBinary, NODE.ipv6]) {
    const values = valuesOf(fixture, id)
    expect(values.username).toBe(OPENSEARCH_USER)
    expect(values.on_error, 'Record and continue, so each outcome is read back').toBe('record')
    values.password = OPENSEARCH_PASSWORD
    values.ca_cert = id === NODE.caBinary ? CA_FILE : CA_CERT_PEM
  }
  return fixture
}

/** The fixture with the IPv6 Block alone between Start and the Log, whose line reads the unset outcomes as declared. */
function ipv6Only(fixture: Fixture): Fixture {
  const dropped = new Set<string>([NODE.toFar, NODE.fromFar, NODE.caBinary])
  fixture.workflow.nodes = fixture.workflow.nodes.filter((node) => !dropped.has(node.id))
  fixture.workflow.edges = fixture.workflow.edges
    .filter((edge) => !dropped.has(edge.target as string))
    .map((edge) => (edge.source === NODE.caBinary ? { ...edge, source: 'start-node' } : edge))
  expect(fixture.workflow.nodes.map((node) => node.id), 'the IPv6 Block and the Log are left').toEqual([NODE.ipv6, NODE.log])
  expect(fixture.workflow.edges.map((edge) => [edge.source, edge.target])).toEqual([
    ['start-node', NODE.ipv6],
    [NODE.ipv6, NODE.log],
  ])
  return fixture
}

async function importInputTest(page: Page, shape: (fixture: Fixture) => Fixture = (fixture) => fixture): Promise<Fixture> {
  const fixture = shape(loadFixture())
  const testId = await importValidateAndNavigate(page, fixture as unknown as Record<string, unknown>, {
    injectHttp: true,
    rejectRepairs: true,
  })
  createdTests.push(testId)
  await selectEnvironment(page)
  return fixture
}

test.describe('V-OPENSEARCH-INPUT-MESSAGES-FUNCTIONAL: far-future times and a CA that is not PEM text', () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000)
    fs.writeFileSync(CA_FILE, Buffer.from([0x30, 0x82, 0x03, 0x8c, 0xa0, 0x03, 0x02, 0x01, 0x02, 0x02, 0x14, 0xff, 0xfe]))
    expect(() => new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(CA_FILE)), 'the CA file is not text').toThrow()
    await createOpenSearchIndex(APP_INDEX, MAP_LOGS)
    await seedOpenSearch(APP_INDEX, F_LOGS)
  })

  test.afterEach(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
  })

  test.afterAll(async ({ request }) => {
    try {
      await deleteOpenSearchIndexes(TOKEN)
    } finally {
      fs.rmSync(CA_DIR, { recursive: true, force: true })
      for (const testId of createdTests.splice(0)) await deleteTest(request, testId)
      await clearSettledWorkbenchSession(request)
    }
  })

  test('Get fields with a CA Certificate that is not PEM text names the CA in the chip tooltip and the toast', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    await importInputTest(page)
    await recordToasts(page)
    const dialog = await openConfig(page, NODE.caBinary)
    const sheet = await openScriptSheet(page, dialog, 'query')
    await startButton(sheet, OPENSEARCH_CHIP).click()
    await expectFailedPull(page, sheet, OPENSEARCH_CHIP, CA_NOT_PEM)
    await closeScriptSheet(page, sheet)
    await closeConfigSheet(page, dialog)
  })

  test('a run fails a far-future From or To and a CA that is not PEM text before connecting, reason Validation', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const fixture = await importInputTest(page)
    const labelOf = (id: string): string => fixture.workflow.nodes.find((node) => node.id === id)!.data.label
    await setConsoleMinimumLevel(page, 'DEBUG')
    const refused = [
      ['to_far', NODE.toFar, pastYear('To', FAR)],
      ['from_far', NODE.fromFar, pastYear('From', FAR)],
      ['ca_bin', NODE.caBinary, CA_NOT_PEM],
    ] as const
    const status = await startRun(page)
    await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 120_000 })
    const vars = (await getSessionVariables(page, await getActiveSessionId(page))) as SessionVariables

    for (const [key, id, text] of refused) {
      await test.step(`${labelOf(id)}: ${text}`, () => {
        expect(sessionValue(vars, `${key}_error`), `${key}: the message`).toBe(text)
        expect(sessionValue(vars, `${key}_reason`), `${key}: refused before connecting`).toBe('Validation')
        expect(sessionValue(vars, `${key}_ok`)).toBe(false)
      })
    }

    await expect(status, 'each Block records its refusal and the run passes').toHaveAttribute('data-status', 'passed')
    const logs = await finishRun(page, status, BOOKEND, 120_000)
    const entries = consoleEntriesFromCopy(await getLogCopyTexts(page))

    for (const [key, id, text] of refused) {
      await test.step(`${labelOf(id)}: one WARN line and nothing sent`, () => {
        const own = blockEntries(entries, labelOf(id))
        const shown = own.filter((entry) => entry.level !== 'DEBUG')
        expect(shown.map((entry) => entry.level), `${key}: one WARN line.\n${formatEntries(entries)}`).toEqual(['WARN'])
        expect(shown[0].message, `${key}: the WARN line carries the message`).toContain(text)
        expect(
          own.filter((entry) => entry.level === 'DEBUG' && /^(GET|POST) \//.test(entry.message)),
          `${key}: nothing is sent to the cluster`,
        ).toEqual([])
      })
    }

    await test.step('the run ends on its bookend', () => {
      expect(logs).toContain(`osinput to=False/Validation from=False/Validation ca=False/Validation ipv6=False ${BOOKEND}`)
    })
  })

  test('a broken IPv6 Cluster URL keeps its message', async ({ page }) => {
    test.setTimeout(180_000)
    await importInputTest(page, ipv6Only)
    const status = await startRun(page)
    const logs = await finishRun(page, status, BOOKEND, 120_000)
    const vars = (await getSessionVariables(page, await getActiveSessionId(page))) as SessionVariables
    expect(sessionValue(vars, 'ipv6_error')).toBe(IPV6_BROKEN)
    expect(sessionValue(vars, 'ipv6_ok')).toBe(false)
    expect(logs, 'the dropped Blocks read as declared').toContain(
      `osinput to=False/ from=False/ ca=False/ ipv6=False ${BOOKEND}`,
    )
  })
})
