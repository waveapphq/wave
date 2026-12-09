/** V-SQL-DRIVER-OPTIONS-TLS-FUNCTIONAL: Driver options that undo the TLS rows are refused before connecting (REQ-3.4.1.19). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
  type SessionVariables,
} from '../../../helpers/fixture-import'
import { clearSettledWorkbenchSession, finishRun, startRun } from '../../../helpers/k8s-run'
import { formatEntries, getLogCopyTexts, type LogEntry } from '../../../helpers/log-reader'
import { selectEnvironment } from '../../../helpers/workbench'
import { BACKEND_URL, CA_CERT_PEM, SQL_STACK_PASSWORD } from '../../../helpers/config'
import { withSqlStack } from '../../../helpers/sql-stack'
import { deleteTest, openConfig } from '../../block-settings/file-picker/picker'
import { blockSource, consoleEntriesFromCopy, newToken, withToken } from '../../../functional/script-blocks/shell-blocks/shell-helpers'
import { closeConfigSheet, closeScriptSheet, openScriptSheet } from '../../../functional/script-blocks/python-block/editor-helpers'
import { SQL_CHIP, expectFailedPull, recordToasts, startButton, toastLog } from '../sql-editor/catalog-chip'
import { withOracleCa } from '../oracle-tls'

const FIXTURE_FILE = 'fixture-driver-options-tls.json'
const BOOKEND = 'tlsopt-done'

interface FixtureNode {
  id: string
  position: { x: number; y: number }
  measured: { width: number; height: number }
  data: {
    label: string
    elementType: string
    elementTypes?: Record<string, Record<string, string>>
    config: { values: Record<string, unknown> }
  }
}

interface Fixture {
  name: string
  workflow: { nodes: FixtureNode[]; edges: Array<Record<string, unknown>> }
  variables: Record<string, { value: unknown }>
  [key: string]: unknown
}

type Database = 'PostgreSQL' | 'MySQL / MariaDB' | 'Oracle' | 'SQL Server'

interface Case {
  key: string
  id: string
  database: Database
  tls: boolean
  option: string
  value: boolean | string
  /** The refusal text; undefined for a Block that still connects. */
  text?: string
}

// --- the exact texts (REQ-3.4.1.19) ---------------------------------------------
const turnsOff = (database: Database, option: string, value: string): string =>
  `${database} Driver option ${option} '${value}' turns TLS off but TLS is on: turn TLS off with the TLS row instead`
const changesCheck = (database: Database, option: string, value: string): string =>
  `${database} Driver option ${option} '${value}' changes the certificate check the TLS rows set: use CA Certificate and Verify Server Certificate instead`
const turnsOn = (database: Database, option: string, value: string): string =>
  `${database} Driver option ${option} '${value}' uses TLS but TLS is off: turn TLS on, so the block's certificate rows apply`
const FAST_OPEN = "Oracle Driver option use_tcp_fast_open 'true' sends data before TLS starts but TLS is on: remove it"

const CASES: readonly Case[] = [
  { key: 'pg_a', id: 'cd043970-6f35-54a8-b84a-7bb70b537210', database: 'PostgreSQL', tls: true, option: 'ssl_context', value: false, text: turnsOff('PostgreSQL', 'ssl_context', 'false') },
  { key: 'pg_b', id: '4de9d0e8-a1a8-52b8-9bbf-6aec2fed22b9', database: 'PostgreSQL', tls: true, option: 'ssl_context', value: true, text: changesCheck('PostgreSQL', 'ssl_context', 'true') },
  { key: 'pg_c', id: 'c52e3ac7-49a6-5e2c-b03b-01ce37b7ec5a', database: 'PostgreSQL', tls: false, option: 'ssl_context', value: true, text: turnsOn('PostgreSQL', 'ssl_context', 'true') },
  { key: 'my_a', id: 'fbff04c7-2950-5502-b45c-2a8abe0eda47', database: 'MySQL / MariaDB', tls: true, option: 'ssl_disabled', value: true, text: turnsOff('MySQL / MariaDB', 'ssl_disabled', 'true') },
  { key: 'my_b', id: '7e505a3f-3b59-5efd-a2d7-757f20d211c1', database: 'MySQL / MariaDB', tls: true, option: 'ssl_verify_cert', value: false, text: changesCheck('MySQL / MariaDB', 'ssl_verify_cert', 'false') },
  { key: 'my_c', id: 'cec223bc-4416-5523-8cf2-ee4b72a421e1', database: 'MySQL / MariaDB', tls: false, option: 'ssl_verify_cert', value: true, text: turnsOn('MySQL / MariaDB', 'ssl_verify_cert', 'true') },
  { key: 'ora_b', id: '994059b1-9f40-56fc-9f58-f327ddf6ade9', database: 'Oracle', tls: true, option: 'ssl_server_dn_match', value: false, text: changesCheck('Oracle', 'ssl_server_dn_match', 'false') },
  { key: 'ora_c', id: 'e66c22d2-95d3-5441-afcf-8bbfba7b92d6', database: 'Oracle', tls: false, option: 'ssl_server_dn_match', value: true, text: turnsOn('Oracle', 'ssl_server_dn_match', 'true') },
  { key: 'ora_d', id: '0f14703c-56ee-5892-bc13-993f6b3bc726', database: 'Oracle', tls: true, option: 'use_tcp_fast_open', value: true, text: FAST_OPEN },
  { key: 'ms_a', id: '7d0c527c-7810-523f-9637-92d252d79902', database: 'SQL Server', tls: true, option: 'enc_login_only', value: true, text: turnsOff('SQL Server', 'enc_login_only', 'true') },
  { key: 'ms_b', id: 'a8d5434d-da6e-5930-acd9-d86544a0ba1c', database: 'SQL Server', tls: true, option: 'validate_host', value: false, text: changesCheck('SQL Server', 'validate_host', 'false') },
  { key: 'ms_c', id: '1e1c6ff9-e241-5220-981a-39d082817f8d', database: 'SQL Server', tls: false, option: 'enc_login_only', value: true, text: turnsOn('SQL Server', 'enc_login_only', 'true') },
  { key: 'ora_sni', id: 'a3853559-aaf2-56ad-adee-4788802764ad', database: 'Oracle', tls: true, option: 'use_sni', value: true },
  { key: 'pg_ok', id: 'b7d900cb-7c16-5b08-80b0-96c7ebe209c5', database: 'PostgreSQL', tls: true, option: 'application_name', value: 'tlsopt-__TOKEN__' },
]

const REFUSED = CASES.filter((c) => c.text !== undefined)
const CONNECTING = CASES.filter((c) => c.text === undefined)

const createdTests: string[] = []

/** Two Blocks closer than a Block's height let a selected Block's handle cover the next one. */
function expectBlocksApart(nodes: readonly FixtureNode[]): void {
  for (const [i, a] of nodes.entries()) {
    for (const b of nodes.slice(i + 1)) {
      const gap = Math.min(a.measured.height, b.measured.height)
      const apartX = Math.abs(a.position.x - b.position.x) >= Math.max(a.measured.width, b.measured.width) + gap
      const apartY = Math.abs(a.position.y - b.position.y) >= Math.max(a.measured.height, b.measured.height) + gap
      expect(apartX || apartY, `${a.data.label} and ${b.data.label} sit a Block's height apart`).toBe(true)
    }
  }
}

/** The fixture with this run's token, the stack's rows and both CAs; each Block holds its one option. */
function loadFixture(token: string): Fixture {
  const raw = fs.readFileSync(path.resolve(__dirname, FIXTURE_FILE), 'utf-8')
  expect(raw.includes(SQL_STACK_PASSWORD), 'the fixture stores no database password').toBe(false)
  const template = JSON.parse(raw) as Fixture
  expectBlocksApart(template.workflow.nodes)
  for (const c of CASES) {
    const node = template.workflow.nodes.find((candidate) => candidate.id === c.id)
    expect(node, `the fixture declares the Block of ${c.key}`).toBeTruthy()
    const values = node!.data.config.values
    expect(values.tls, `${c.key}: the TLS row`).toBe(c.tls)
    expect(values.driver_options, `${c.key}: its one Driver option`).toEqual({ [c.option]: c.value })
    expect(node!.data.elementTypes?.driver_options?.[c.option], `${c.key}: the option's type`).toBe(
      typeof c.value === 'boolean' ? 'boolean' : 'string',
    )
    expect(values.on_error, `${c.key}: Record and continue`).toBe('record')
  }
  const fixture = withToken(template, token)
  fixture.variables.db_ca.value = CA_CERT_PEM
  const oracleOff = CASES.filter((c) => c.database === 'Oracle' && !c.tls).map(
    (c) => template.workflow.nodes.find((node) => node.id === c.id)!.data.label,
  )
  return withSqlStack(withOracleCa(fixture, undefined, oracleOff))
}

function blockLines(entries: readonly LogEntry[], label: string): string[] {
  const source = blockSource('SQL', label)
  return entries.filter((entry) => entry.source === source && entry.level !== 'DEBUG').map((entry) => `${entry.level} ${entry.message}`)
}

async function importTlsTest(page: Page, token: string): Promise<Fixture> {
  const fixture = loadFixture(token)
  const testId = await importValidateAndNavigate(page, fixture as unknown as Record<string, unknown>, {
    rejectRepairs: true,
  })
  createdTests.push(testId)
  await selectEnvironment(page)
  return fixture
}

async function closeEditor(page: Page, dialog: Locator, sheet: Locator): Promise<void> {
  await closeScriptSheet(page, sheet)
  await closeConfigSheet(page, dialog)
}

test.describe('V-SQL-DRIVER-OPTIONS-TLS-FUNCTIONAL: Driver options that undo the TLS rows', () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
  })

  test.afterAll(async ({ request }) => {
    for (const testId of createdTests.splice(0)) await deleteTest(request, testId)
    await clearSettledWorkbenchSession(request)
  })

  test('Get Tables refuses each option before connecting, with its text in the chip tooltip and the toast', async ({
    page,
  }) => {
    test.setTimeout(300_000)
    await importTlsTest(page, newToken())
    await recordToasts(page)

    for (const c of REFUSED) {
      await test.step(`${c.database} ${c.option} ${String(c.value)}, TLS ${c.tls ? 'on' : 'off'}`, async () => {
        const earlier = await toastLog(page)
        const dialog = await openConfig(page, c.id)
        const sheet = await openScriptSheet(page, dialog, 'sql')
        await startButton(sheet, SQL_CHIP).click()
        await expectFailedPull(page, sheet, SQL_CHIP, c.text!, earlier)
        await closeEditor(page, dialog, sheet)
      })
    }
  })

  test('a run refuses each option before connecting, reason Validation; use_sni and a harmless option still run', async ({
    page,
  }) => {
    test.setTimeout(300_000)
    const token = newToken()
    const fixture = await importTlsTest(page, token)
    const labelOf = (c: Case): string => fixture.workflow.nodes.find((node) => node.id === c.id)!.data.label

    const status = await startRun(page)
    const logs = await finishRun(page, status, BOOKEND, 240_000)
    const vars = (await getSessionVariables(page, await getActiveSessionId(page))) as SessionVariables
    const entries = consoleEntriesFromCopy(await getLogCopyTexts(page))

    for (const c of REFUSED) {
      await test.step(`refused: ${labelOf(c)}`, () => {
        expect(sessionValue(vars, `${c.key}_error`), `${c.key}: the refusal text`).toBe(c.text)
        expect(sessionValue(vars, `${c.key}_reason`), `${c.key}: refused before connecting`).toBe('Validation')
        expect(sessionValue(vars, `${c.key}_ok`), `${c.key}: Success`).toBe(false)
        expect(blockLines(entries, labelOf(c)), `${c.key}: its only line.\n${formatEntries(entries)}`).toEqual([
          `WARN Run SQL failed (Validation): ${c.text}`,
        ])
      })
    }

    for (const c of CONNECTING) {
      await test.step(`still runs: ${labelOf(c)}`, () => {
        expect(sessionValue(vars, `${c.key}_error`), `${c.key}: no error`).toBe('')
        expect(sessionValue(vars, `${c.key}_ok`), `${c.key}: Success`).toBe(true)
        expect(
          blockLines(entries, labelOf(c)).filter((line) => line.startsWith(`INFO Connected to ${c.database === 'Oracle' ? 'Oracle' : 'PostgreSQL'} `)),
          `${c.key}: one Connected line.\n${formatEntries(entries)}`,
        ).toHaveLength(1)
      })
    }

    await test.step('the run ends on its bookend', () => {
      const outcomes = CASES.map((c) => `${c.key}=${c.text === undefined ? 'True/' : 'False/Validation'}`).join(' ')
      expect(logs).toContain(`tlsopt ${outcomes} ${BOOKEND}`)
    })
  })
})
