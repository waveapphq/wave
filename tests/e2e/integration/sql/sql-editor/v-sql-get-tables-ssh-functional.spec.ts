/** V-SQL-GET-TABLES-SSH-FUNCTIONAL: Get Tables through the live SSH sessions of the workbench (SQL-12, REQ-3.4.1.6). */

import fs from 'fs'
import path from 'path'
import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { importValidateAndNavigate, injectServiceHost } from '../../../helpers/fixture-import'
import { createValidTest, validateTest } from '../../../helpers/fn-seed'
import { clearSettledWorkbenchSession, runTrackedTest } from '../../../helpers/k8s-run'
import { selectEnvironment } from '../../../helpers/workbench'
import {
  BACKEND_URL,
  POSTGRES_INTERNAL_PORT,
  POSTGRES_PORT,
  POSTGRES_SERVICE,
  SQL_STACK_DATABASE,
  SQL_STACK_PASSWORD,
  SQL_STACK_USER,
  SQL_TARGET_HOST,
  SSH_FIXTURE_HOST_SENTINEL,
  SSH_MAIN_PORT,
  SSH_NO_FWD_PORT,
  SSH_STACK_PASSWORD,
  SSH_TARGET_HOST,
  ensureEnvironment,
} from '../../../helpers/config'
import { withStackPassword } from '../../../helpers/sql-stack'
import { deleteTest, openConfig } from '../../block-settings/file-picker/picker'
import { newToken, withToken } from '../../../functional/script-blocks/shell-blocks/shell-helpers'
import { closeConfigSheet, closeScriptSheet, openScriptSheet } from '../../../functional/script-blocks/python-block/editor-helpers'
import { runCurrentToEnd } from '../../../functional/functions/fn-local-vars-runtime/fn-adhoc-drive'
import {
  RUN_BOTH_FIRST,
  RUN_SESSION_FIRST,
  RUN_TUNNEL_FIRST,
  SQL_CHIP,
  expectFailedPull,
  forwardingRefused,
  recordToasts,
  startButton,
  toastLog,
  type ToastRecord,
} from './catalog-chip'

const FIXTURE_FILE = 'fixture-ssh.json'

const NODE = {
  sshOpen: 'fa5393f2-06bf-5c90-af19-ac8d3d8ad31a',
  tunnel: '85d8fe8b-6f6b-5a13-9fd1-0a5386dce46b',
  sqlTunnel: '100c69d8-16c4-584f-8397-0a4c4601a161',
  remote: 'bafaa2a9-519f-5098-868a-9802b14286b8',
  sqlRemote: '14228fe5-21f5-5a24-8e83-b9569031ef1a',
  sshOpenNoFwd: 'e7e514d8-85dd-53f1-9c9c-9b45aa2e4e17',
  remoteNoFwd: 'aaa13172-76e4-5642-b3d7-6fda456fed08',
  sqlNoFwd: '6254f103-f446-5337-9b39-1a102934e940',
} as const

/** The tunnel's fixed Local Port: a pull finds the tunnel by it, so the Port row holds the same number. */
const LOCAL_PORT = 19573

const TOKEN = newToken()
const TABLE = `sqlssh_${TOKEN}_orders`

const CATALOG_JOB = /\/sql-tools\/catalog\/[0-9a-f]{32}(\?.*)?$/

interface FixtureNode {
  id: string
  data: { elementType: string; config: { values: Record<string, unknown> } }
}

interface Fixture {
  name: string
  workflow: { nodes: FixtureNode[]; edges: Array<Record<string, unknown>> }
  variables: Record<string, { value: unknown; secret?: boolean }>
  [key: string]: unknown
}

const createdTests: string[] = []

function valuesOf(fixture: Fixture, id: string): Record<string, unknown> {
  const found = fixture.workflow.nodes.find((node) => node.id === id)
  expect(found, `the fixture declares node ${id}`).toBeTruthy()
  return found!.data.config.values
}

/** The fixture with this run's token and the stack's password; it carries the stack targets it claims. */
function loadFixture(): Fixture {
  const raw = fs.readFileSync(path.resolve(__dirname, FIXTURE_FILE), 'utf-8')
  expect(raw.includes(SQL_STACK_PASSWORD), 'the fixture stores no database password').toBe(false)
  const fixture = withStackPassword(withToken(JSON.parse(raw) as Fixture, TOKEN))
  const ssh = valuesOf(fixture, NODE.sshOpen)
  expect(ssh.host, 'the SSH Block carries the sentinel the import rewrites').toBe(SSH_FIXTURE_HOST_SENTINEL)
  expect(String(ssh.port)).toBe(SSH_MAIN_PORT)
  expect(fixture.variables.ssh_pwd.value).toBe(SSH_STACK_PASSWORD)
  expect(String(valuesOf(fixture, NODE.sshOpenNoFwd).port), 'the second session opens on sshd-no-fwd').toBe(
    SSH_NO_FWD_PORT,
  )
  const tunnel = valuesOf(fixture, NODE.tunnel)
  expect(tunnel.local_port).toBe(LOCAL_PORT)
  expect(tunnel.remote_host).toBe(POSTGRES_SERVICE)
  expect(String(tunnel.remote_port)).toBe(POSTGRES_INTERNAL_PORT)
  const onTunnel = valuesOf(fixture, NODE.sqlTunnel)
  expect(onTunnel.host, 'the tunnel leg dials the loopback of WAVE, which the import leaves alone').toBe('localhost')
  expect(onTunnel.port, 'the Port row is the tunnel Local Port').toBe(LOCAL_PORT)
  for (const id of [NODE.sqlRemote, NODE.sqlNoFwd]) {
    const values = valuesOf(fixture, id)
    expect(values.host, 'the body dials the compose name only the remote host resolves').toBe(POSTGRES_SERVICE)
    expect(String(values.port)).toBe(POSTGRES_INTERNAL_PORT)
  }
  for (const id of [NODE.sqlTunnel, NODE.sqlRemote, NODE.sqlNoFwd]) {
    const values = valuesOf(fixture, id)
    expect(values.database).toBe(SQL_STACK_DATABASE)
    expect(values.username).toBe(SQL_STACK_USER)
    expect(values.password).toBe(SQL_STACK_PASSWORD)
  }
  return injectServiceHost(fixture as unknown as Record<string, unknown>, SSH_TARGET_HOST) as unknown as Fixture
}

/** One statement on the stack's PostgreSQL as a tracked run of its own Test. */
async function runOnPostgres(request: APIRequestContext, name: string, sql: string): Promise<void> {
  await ensureEnvironment(request)
  const nodeId = randomUUID()
  const testId = await createValidTest(request, {
    name: `${name} ${TOKEN}`,
    nodes: [
      {
        id: nodeId,
        type: 'workflowNode',
        position: { x: 200, y: 100 },
        data: {
          label: 'SQL',
          elementType: 'sql-client',
          nodeType: 'plugin',
          category: 'database',
          version: '1.0.0',
          description: '',
          hasNewerVersion: false,
          expressionFields: [],
          templateFields: [],
          config: {
            values: {
              operation: 'run_sql',
              database_type: 'postgresql',
              host: SQL_TARGET_HOST,
              port: Number(POSTGRES_PORT),
              database: SQL_STACK_DATABASE,
              username: SQL_STACK_USER,
              password: SQL_STACK_PASSWORD,
              script_type: 'source',
              sql,
            },
            outputBindings: {},
            profileBindings: [],
          },
        },
        measured: { width: 120, height: 62 },
      },
    ],
    edges: [{ id: randomUUID(), source: 'start-node', target: nodeId, type: 'default' }],
    variables: {},
  })
  try {
    const validation = await validateTest(request, testId, 'run')
    expect(validation.errors, JSON.stringify(validation.errors)).toEqual([])
    const run = await runTrackedTest(request, testId)
    expect(run.verdict, `${name} (execution ${run.executionId})`).toBe('passed')
  } finally {
    await deleteTest(request, testId)
  }
}

/** The table names of every catalog answer that loaded, in arrival order. */
function watchCatalogAnswers(page: Page): string[][] {
  const answers: string[][] = []
  page.on('response', async (response) => {
    if (response.request().method() !== 'GET' || !CATALOG_JOB.test(response.url())) return
    const body = (await response.json().catch(() => null)) as {
      data?: { tables?: Array<{ name: string }> }
    } | null
    if (body?.data?.tables) answers.push(body.data.tables.map((table) => table.name))
  })
  return answers
}

async function importSshTest(page: Page): Promise<void> {
  const testId = await importValidateAndNavigate(page, loadFixture() as unknown as Record<string, unknown>, {
    rejectRepairs: true,
  })
  createdTests.push(testId)
  await selectEnvironment(page)
  await recordToasts(page)
}

/** Open a Block's SQL editor, start Get Tables (or its retry), and return the open sheets. */
async function pullTables(page: Page, nodeId: string): Promise<{ dialog: Locator; sheet: Locator }> {
  const dialog = await openConfig(page, nodeId)
  const sheet = await openScriptSheet(page, dialog, 'sql')
  await startButton(sheet, SQL_CHIP).click()
  return { dialog, sheet }
}

async function closeEditor(page: Page, sheets: { dialog: Locator; sheet: Locator }): Promise<void> {
  await closeScriptSheet(page, sheets.sheet)
  await closeConfigSheet(page, sheets.dialog)
}

/** Get Tables on the Block fails with `reason`, one new toast after the earlier ones. */
async function expectPullRefused(page: Page, nodeId: string, reason: string): Promise<void> {
  const earlier: ToastRecord[] = await toastLog(page)
  const sheets = await pullTables(page, nodeId)
  await expectFailedPull(page, sheets.sheet, SQL_CHIP, reason, earlier)
  await closeEditor(page, sheets)
}

/** Get Tables on the Block loads the tables, this run's table among them, with no toast. */
async function expectPullLoads(page: Page, nodeId: string, answers: string[][]): Promise<void> {
  const before = answers.length
  const earlier = await toastLog(page)
  const sheets = await pullTables(page, nodeId)
  await expect(
    sheets.sheet.getByRole('button', { name: SQL_CHIP.loaded }),
    'the pull loads the tables',
  ).toBeVisible({ timeout: 60_000 })
  await expect.poll(() => answers.length, { message: 'the pull answered its tables' }).toBeGreaterThan(before)
  expect(answers.at(-1), `the answer holds ${TABLE}`).toContain(TABLE)
  await expect(sheets.sheet.getByRole('button', { name: /^Could not get tables/ })).toHaveCount(0)
  expect(await toastLog(page), 'a pull that loads raises no toast').toEqual(earlier)
  await closeEditor(page, sheets)
}

test.describe('V-SQL-GET-TABLES-SSH-FUNCTIONAL: Get Tables through the live SSH sessions', () => {
  test.beforeAll(async ({ request }) => {
    test.setTimeout(120_000)
    await runOnPostgres(request, 'V-SQL-GET-TABLES-SSH seed', `CREATE TABLE ${TABLE} (id integer, status text)`)
  })

  test.afterEach(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
  })

  test.afterAll(async ({ request }) => {
    test.setTimeout(120_000)
    try {
      await runOnPostgres(request, 'V-SQL-GET-TABLES-SSH cleanup', `DROP TABLE IF EXISTS ${TABLE}`)
    } finally {
      for (const testId of createdTests.splice(0)) await deleteTest(request, testId)
      await clearSettledWorkbenchSession(request)
    }
  })

  test('with no live session each pull names the SSH Blocks to run; the remote host session alone reaches its database', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    const answers = watchCatalogAnswers(page)
    await importSshTest(page)

    await test.step('before any Run Current the tunnel Block names both SSH Blocks', async () => {
      await expectPullRefused(page, NODE.sqlTunnel, RUN_BOTH_FIRST)
    })

    await test.step('before any Run Current the Remote Execution body Block names SSH Session Open', async () => {
      await expectPullRefused(page, NODE.sqlRemote, RUN_SESSION_FIRST)
    })

    await test.step('Run Current of SSH Session Open leaves its session live', async () => {
      await runCurrentToEnd(page, NODE.sshOpen)
    })

    await test.step('with the session live and no tunnel the tunnel Block names SSH Tunnel Open', async () => {
      await expectPullRefused(page, NODE.sqlTunnel, RUN_TUNNEL_FIRST)
    })

    await test.step('the Remote Execution body Block gets the tables from the remote host', async () => {
      await expectPullLoads(page, NODE.sqlRemote, answers)
    })
  })

  test('a remote host whose SSH server refuses port forwarding is named with the database it cannot reach', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    await importSshTest(page)
    await runCurrentToEnd(page, NODE.sshOpenNoFwd)
    await expectPullRefused(
      page,
      NODE.sqlNoFwd,
      forwardingRefused(SSH_TARGET_HOST, POSTGRES_SERVICE, POSTGRES_INTERNAL_PORT),
    )
  })

  test('after Run Current of both SSH Blocks the tunnel Block gets the tables through the live tunnel', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const answers = watchCatalogAnswers(page)
    await importSshTest(page)
    await runCurrentToEnd(page, NODE.sshOpen)
    await runCurrentToEnd(page, NODE.tunnel)
    await expectPullLoads(page, NODE.sqlTunnel, answers)
  })
})
