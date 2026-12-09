/** V-SQL-ORACLE-TLS-FUNCTIONAL: Oracle over TLS checks the name the TLS rows ask for (SQL-8, REQ-5.1.4; SQL-5 for the Unreachable reason). */

import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  injectServiceHost,
  sessionTable,
  sessionValue,
  type SessionVariables,
} from '../../../helpers/fixture-import'
import { clearSettledWorkbenchSession, expectNodeStatus, finishRun, startRun } from '../../../helpers/k8s-run'
import { escapeRegExp, formatEntries, getLogCopyTexts, type LogEntry } from '../../../helpers/log-reader'
import { selectEnvironment } from '../../../helpers/workbench'
import {
  BACKEND_URL,
  ORACLE_CONTAINER,
  ORACLE_INTERNAL_PORT,
  ORACLE_SERVICE,
  ORACLE_SERVICE_NAME,
  SQL_STACK_PASSWORD,
  SSH_FIXTURE_HOST_SENTINEL,
  SSH_MAIN_PORT,
  SSH_TARGET_HOST,
} from '../../../helpers/config'
import { withStackPassword } from '../../../helpers/sql-stack'
import { deleteTest } from '../../block-settings/file-picker/picker'
import { blockSource, consoleEntriesFromCopy } from '../../../functional/script-blocks/shell-blocks/shell-helpers'
import { withOracleCa } from '../oracle-tls'

const FIXTURE_FILE = 'fixture-oracle-tls.json'
const BOOKEND = 'oratls-done'
const LOOPBACK_IP = '127.0.0.1'

/** The tunnels' fixed Local Ports: to the listed name, and to the unlisted one. */
const LISTED_PORT = 19575
const UNLISTED_PORT = 19576
const DSN = `tcps://${LOOPBACK_IP}:${LISTED_PORT}/${ORACLE_SERVICE_NAME}`

const NODE = {
  sshOpen: '7d227f3a-8640-582e-abf3-c073068defc1',
  tunnelListed: '53464d83-606e-5ccf-ae68-ab98a51290b3',
  tunnelUnlisted: '7c627791-e895-52b7-afba-9c06d576576b',
  oraHost: '3819c24b-d8e5-552b-9d6a-93716bac14dd',
  oraDsn: '67a4dc11-75e8-56d9-9a4a-91b42eaf6962',
  oraOff: 'bbbc60e0-f292-5d18-b39f-9ade53d68301',
  oraBad: 'f8339a39-bf9d-5e49-90dc-bb999d8290d7',
  close: '0767483c-1978-58ad-b906-09571775f9fe',
  log: 'b109449e-15ba-5dab-988b-2b8e84f474d8',
} as const

interface FixtureNode {
  id: string
  data: { label: string; elementType: string; expressionFields: string[]; config: { values: Record<string, unknown> } }
}

interface Fixture {
  name: string
  workflow: { nodes: FixtureNode[]; edges: Array<Record<string, unknown>> }
  variables: Record<string, { value: unknown }>
  [key: string]: unknown
}

const createdTests: string[] = []

function nodeOf(fixture: Fixture, id: string): FixtureNode {
  const found = fixture.workflow.nodes.find((node) => node.id === id)
  expect(found, `the fixture declares node ${id}`).toBeTruthy()
  return found!
}

/** The fixture with the stack's password and the Oracle CA; it carries the targets it claims. */
function loadFixture(): Fixture {
  const raw = fs.readFileSync(path.resolve(__dirname, FIXTURE_FILE), 'utf-8')
  expect(raw.includes(SQL_STACK_PASSWORD), 'the fixture stores no database password').toBe(false)
  const template = JSON.parse(raw) as Fixture
  const ssh = nodeOf(template, NODE.sshOpen).data.config.values
  expect(ssh.host).toBe(SSH_FIXTURE_HOST_SENTINEL)
  expect(String(ssh.port)).toBe(SSH_MAIN_PORT)
  for (const [id, host, port] of [
    [NODE.tunnelListed, ORACLE_SERVICE, LISTED_PORT],
    [NODE.tunnelUnlisted, ORACLE_CONTAINER, UNLISTED_PORT],
  ] as const) {
    const tunnel = nodeOf(template, id).data.config.values
    expect(tunnel.remote_host, 'the tunnel far host').toBe(host)
    expect(String(tunnel.remote_port)).toBe(ORACLE_INTERNAL_PORT)
    expect(tunnel.local_port, 'a fixed Local Port the Oracle Blocks name').toBe(port)
  }
  for (const [id, port, verify] of [
    [NODE.oraHost, LISTED_PORT, true],
    [NODE.oraOff, UNLISTED_PORT, false],
    [NODE.oraBad, UNLISTED_PORT, true],
  ] as const) {
    const node = nodeOf(template, id)
    expect(node.data.config.values.host, 'Host 127.0.0.1 as an expression, which the import leaves alone').toBe(
      `'${LOOPBACK_IP}'`,
    )
    expect(node.data.expressionFields).toContain('host')
    expect(node.data.config.values.port).toBe(port)
    expect(node.data.config.values.tls).toBe(true)
    expect(node.data.config.values.verify_ssl, 'Verify Server Certificate').toBe(verify)
    expect(node.data.config.values.on_error).toBe('record')
  }
  expect(nodeOf(template, NODE.oraDsn).data.config.values.driver_options, 'the dsn names the listed Local Port').toEqual({
    dsn: DSN,
  })
  const verifying = template.workflow.nodes
    .filter((node) => node.data.config.values.database_type === 'oracle' && node.data.config.values.verify_ssl === true)
  expect(verifying.map((node) => node.id).sort()).toEqual([NODE.oraHost, NODE.oraDsn, NODE.oraBad].sort())
  const withCa = withOracleCa(withStackPassword(template), undefined, [nodeOf(template, NODE.oraOff).data.label])
  return injectServiceHost(withCa as unknown as Record<string, unknown>, SSH_TARGET_HOST) as unknown as Fixture
}

function blockLines(entries: readonly LogEntry[], label: string): string[] {
  const source = blockSource('SQL', label)
  return entries.filter((entry) => entry.source === source && entry.level !== 'DEBUG').map((entry) => `${entry.level} ${entry.message}`)
}

test.describe('V-SQL-ORACLE-TLS-FUNCTIONAL: Oracle over TLS', () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
  })

  test.afterAll(async ({ request }) => {
    for (const testId of createdTests.splice(0)) await deleteTest(request, testId)
    await clearSettledWorkbenchSession(request)
  })

  test('Verify off skips the name check; Verify on checks the far host by Host and by a dsn on the Local Port', async ({
    page,
  }) => {
    test.setTimeout(300_000)
    const fixture = loadFixture()
    const labelOf = (id: string): string => nodeOf(fixture, id).data.label
    const testId = await importValidateAndNavigate(page, fixture as unknown as Record<string, unknown>, {
      rejectRepairs: true,
    })
    createdTests.push(testId)
    await selectEnvironment(page)

    const status = await startRun(page)
    const logs = await finishRun(page, status, BOOKEND, 240_000)
    const vars = (await getSessionVariables(page, await getActiveSessionId(page))) as SessionVariables
    const entries = consoleEntriesFromCopy(await getLogCopyTexts(page))
    const all = formatEntries(entries)

    const expectConnected = (id: string, key: string, at: string): void => {
      const connected = new RegExp(`^INFO Connected to Oracle \\S+ at ${escapeRegExp(at)}$`)
      expect(
        blockLines(entries, labelOf(id)).filter((line) => connected.test(line)),
        `"${labelOf(id)}" connects at ${at}.\n${all}`,
      ).toHaveLength(1)
      expect(sessionValue(vars, `${key}_ok`), `"${labelOf(id)}" succeeds: ${String(sessionValue(vars, `${key}_error`))}`).toBe(true)
      expect(sessionTable(vars, `${key}_rows`).rows, 'the session runs over TLS').toEqual([['tcps']])
    }

    await test.step('Verify on, Host 127.0.0.1 on the tunnel to the listed name: the far host is checked and passes', () => {
      expectConnected(NODE.oraHost, 'ora_host', `${LOOPBACK_IP}:${LISTED_PORT}`)
    })

    await test.step('Verify on, a dsn naming the Local Port of that tunnel: the far host is checked and passes', () => {
      expectConnected(NODE.oraDsn, 'ora_dsn', DSN)
    })

    await test.step('Verify off past a name the certificate does not list: no name check, it connects', () => {
      expectConnected(NODE.oraOff, 'ora_off', `${LOOPBACK_IP}:${UNLISTED_PORT}`)
    })

    await test.step('Verify on past that name: the far host is checked and refused', async () => {
      const error = String(sessionValue(vars, 'ora_bad_error'))
      expect(sessionValue(vars, 'ora_bad_ok'), 'Record and continue: Success is false').toBe(false)
      expect(sessionValue(vars, 'ora_bad_reason'), 'a refused certificate is Unreachable').toBe('Unreachable')
      expect(error, 'the refusal names the far host the certificate does not list').toMatch(
        new RegExp(
          `^Could not connect to Oracle at ${escapeRegExp(LOOPBACK_IP)}:${UNLISTED_PORT}: .*certificate is not valid for '${escapeRegExp(ORACLE_CONTAINER)}'`,
          's',
        ),
      )
      expect(blockLines(entries, labelOf(NODE.oraBad)), `one WARN line.\n${all}`).toEqual([
        `WARN Run SQL failed (Unreachable): ${error}`,
      ])
      await expectNodeStatus(page, NODE.oraBad, 'warning')
    })

    await test.step('the session closes, the run ends on its bookend, no password is shown', () => {
      expect(logs).toContain(`oratls host=True dsn=True off=True bad=False/Unreachable ${BOOKEND}`)
      expect(all.includes(SQL_STACK_PASSWORD), 'the database password never reaches the console').toBe(false)
    })
  })
})
