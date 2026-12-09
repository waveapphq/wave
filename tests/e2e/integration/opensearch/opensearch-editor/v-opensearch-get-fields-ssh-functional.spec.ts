/** V-OPENSEARCH-GET-FIELDS-SSH-FUNCTIONAL: Get fields through the live SSH sessions of the workbench (OS-12, OS-13). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { importValidateAndNavigate, injectServiceHost } from '../../../helpers/fixture-import'
import { clearSettledWorkbenchSession } from '../../../helpers/k8s-run'
import { selectEnvironment } from '../../../helpers/workbench'
import {
  BACKEND_URL,
  CA_CERT_PEM,
  OPENSEARCH_INTERNAL_PORT,
  OPENSEARCH_PASSWORD,
  OPENSEARCH_SERVICE,
  OPENSEARCH_USER,
  SSH_FIXTURE_HOST_SENTINEL,
  SSH_MAIN_PORT,
  SSH_NO_FWD_PORT,
  SSH_STACK_PASSWORD,
  SSH_TARGET_HOST,
} from '../../../helpers/config'
import {
  F_LOGS,
  MAP_LOGS,
  createOpenSearchIndex,
  deleteOpenSearchIndexes,
  openSearchIndexName,
  seedOpenSearch,
} from '../../../helpers/opensearch-stack'
import { deleteTest, openConfig } from '../../block-settings/file-picker/picker'
import { newToken, withToken } from '../../../functional/script-blocks/shell-blocks/shell-helpers'
import { closeConfigSheet, closeScriptSheet, openScriptSheet } from '../../../functional/script-blocks/python-block/editor-helpers'
import { runCurrentToEnd } from '../../../functional/functions/fn-local-vars-runtime/fn-adhoc-drive'
import {
  OPENSEARCH_CHIP,
  RUN_BOTH_FIRST,
  RUN_SESSION_FIRST,
  RUN_TUNNEL_FIRST,
  expectFailedPull,
  forwardingRefused,
  recordToasts,
  startButton,
  toastLog,
} from '../../sql/sql-editor/catalog-chip'

const FIXTURE_FILE = 'fixture-ssh.json'

const NODE = {
  sshOpen: '2dc5d86c-7d9a-59fd-819f-ec7ab930efb1',
  tunnel: 'fe5c2ce0-24a7-588a-8747-e3f666728b98',
  osTunnel: 'b4a10d46-4a15-5c92-9b37-5f7b7d11ed29',
  osRemote: '0d8a2aa4-f77e-5c75-a495-8e618d495fca',
  sshOpenNoFwd: 'cfebc096-46c8-5543-a5ff-6650053b0d48',
  osNoFwd: '582747d6-8c6d-572c-a679-f1652981fa2f',
} as const

/** The tunnel's fixed Local Port: a pull finds the tunnel by it, so the Cluster URL holds the same number. */
const LOCAL_PORT = 19574

const TOKEN = newToken()
const APP_INDEX = openSearchIndexName(TOKEN, 'app-logs')

interface FixtureNode {
  id: string
  data: { elementType: string; config: { values: Record<string, unknown> } }
}

interface Fixture {
  name: string
  workflow: { nodes: FixtureNode[]; edges: Array<Record<string, unknown>> }
  variables: Record<string, { value: unknown; secret?: boolean }>
}

const createdTests: string[] = []

function valuesOf(fixture: Fixture, id: string): Record<string, unknown> {
  const found = fixture.workflow.nodes.find((node) => node.id === id)
  expect(found, `the fixture declares node ${id}`).toBeTruthy()
  return found!.data.config.values
}

/** The fixture with this run's token, the stack's login and CA; it carries the stack targets it claims. */
function loadFixture(): Fixture {
  const raw = fs.readFileSync(path.resolve(__dirname, FIXTURE_FILE), 'utf-8')
  expect(raw.includes(OPENSEARCH_PASSWORD), 'the fixture stores no cluster password').toBe(false)
  const fixture = withToken(JSON.parse(raw) as Fixture, TOKEN)
  const ssh = valuesOf(fixture, NODE.sshOpen)
  expect(ssh.host, 'the SSH Block carries the sentinel the import rewrites').toBe(SSH_FIXTURE_HOST_SENTINEL)
  expect(String(ssh.port)).toBe(SSH_MAIN_PORT)
  expect(fixture.variables.ssh_pwd.value).toBe(SSH_STACK_PASSWORD)
  expect(String(valuesOf(fixture, NODE.sshOpenNoFwd).port), 'the second session opens on sshd-no-fwd').toBe(
    SSH_NO_FWD_PORT,
  )
  const tunnel = valuesOf(fixture, NODE.tunnel)
  expect(tunnel.local_port).toBe(LOCAL_PORT)
  expect(tunnel.remote_host).toBe(OPENSEARCH_SERVICE)
  expect(String(tunnel.remote_port)).toBe(OPENSEARCH_INTERNAL_PORT)
  expect(valuesOf(fixture, NODE.osTunnel).url, 'the tunnel leg dials the Local Port').toBe(
    `https://localhost:${LOCAL_PORT}`,
  )
  for (const id of [NODE.osRemote, NODE.osNoFwd]) {
    expect(valuesOf(fixture, id).url, 'the body dials the compose name only the remote host resolves').toBe(
      `https://${OPENSEARCH_SERVICE}:${OPENSEARCH_INTERNAL_PORT}`,
    )
  }
  for (const id of [NODE.osTunnel, NODE.osRemote, NODE.osNoFwd]) {
    const values = valuesOf(fixture, id)
    expect(values.username).toBe(OPENSEARCH_USER)
    expect(values.verify_ssl, 'Verify Server Certificate is on').toBe(true)
    expect(values.ca_cert, 'the CA row reads the stack CA variable').toBe('os_ca')
    values.password = OPENSEARCH_PASSWORD
  }
  fixture.variables.os_ca.value = CA_CERT_PEM
  return injectServiceHost(fixture as unknown as Record<string, unknown>, SSH_TARGET_HOST) as unknown as Fixture
}

/** The field names of every Get fields answer that loaded, in arrival order. */
function watchFieldAnswers(page: Page): string[][] {
  const answers: string[][] = []
  page.on('response', async (response) => {
    if (!new URL(response.url()).pathname.includes('/opensearch-tools/fields')) return
    const body = (await response.json().catch(() => null)) as {
      data?: { status?: string; cached?: boolean; fields?: Array<{ name: string }> }
    } | null
    const data = body?.data
    const loaded = data?.fields && (data.status === 'done' || data.cached === true)
    if (loaded) answers.push(data.fields!.map((field) => field.name))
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

/** Open a Block's Query editor, start Get fields (or its retry), and return the open sheets. */
async function pullFields(page: Page, nodeId: string): Promise<{ dialog: Locator; sheet: Locator }> {
  const dialog = await openConfig(page, nodeId)
  const sheet = await openScriptSheet(page, dialog, 'query')
  await startButton(sheet, OPENSEARCH_CHIP).click()
  return { dialog, sheet }
}

async function closeEditor(page: Page, sheets: { dialog: Locator; sheet: Locator }): Promise<void> {
  await closeScriptSheet(page, sheets.sheet)
  await closeConfigSheet(page, sheets.dialog)
}

/** Get fields on the Block fails with `reason`, one new toast after the earlier ones. */
async function expectPullRefused(page: Page, nodeId: string, reason: string): Promise<void> {
  const earlier = await toastLog(page)
  const sheets = await pullFields(page, nodeId)
  await expectFailedPull(page, sheets.sheet, OPENSEARCH_CHIP, reason, earlier)
  await closeEditor(page, sheets)
}

/** Get fields on the Block loads the index's fields, with no toast. */
async function expectPullLoads(page: Page, nodeId: string, answers: string[][]): Promise<void> {
  const before = answers.length
  const earlier = await toastLog(page)
  const sheets = await pullFields(page, nodeId)
  await expect(
    sheets.sheet.getByRole('button', { name: OPENSEARCH_CHIP.loaded }),
    'the pull loads the fields',
  ).toBeVisible({ timeout: 60_000 })
  await expect.poll(() => answers.length, { message: 'the pull answered its fields' }).toBeGreaterThan(before)
  expect(answers.at(-1), `the answer holds the fields of ${APP_INDEX}`).toContain('log.level')
  await expect(sheets.sheet.getByRole('button', { name: /^Could not get fields/ })).toHaveCount(0)
  expect(await toastLog(page), 'a pull that loads raises no toast').toEqual(earlier)
  await closeEditor(page, sheets)
}

test.describe('V-OPENSEARCH-GET-FIELDS-SSH-FUNCTIONAL: Get fields through the live SSH sessions', () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000)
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
      for (const testId of createdTests.splice(0)) await deleteTest(request, testId)
      await clearSettledWorkbenchSession(request)
    }
  })

  test('with no live session each pull names the SSH Blocks to run; the remote host session alone reaches its cluster', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    const answers = watchFieldAnswers(page)
    await importSshTest(page)

    await test.step('before any Run Current the tunnel Block names both SSH Blocks', async () => {
      await expectPullRefused(page, NODE.osTunnel, RUN_BOTH_FIRST)
    })

    await test.step('before any Run Current the Remote Execution body Block names SSH Session Open', async () => {
      await expectPullRefused(page, NODE.osRemote, RUN_SESSION_FIRST)
    })

    await test.step('Run Current of SSH Session Open leaves its session live', async () => {
      await runCurrentToEnd(page, NODE.sshOpen)
    })

    await test.step('with the session live and no tunnel the tunnel Block names SSH Tunnel Open', async () => {
      await expectPullRefused(page, NODE.osTunnel, RUN_TUNNEL_FIRST)
    })

    await test.step('the Remote Execution body Block gets the fields from the remote host', async () => {
      await expectPullLoads(page, NODE.osRemote, answers)
    })
  })

  test('a remote host whose SSH server refuses port forwarding is named with the cluster it cannot reach', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    await importSshTest(page)
    await runCurrentToEnd(page, NODE.sshOpenNoFwd)
    await expectPullRefused(
      page,
      NODE.osNoFwd,
      forwardingRefused(SSH_TARGET_HOST, OPENSEARCH_SERVICE, OPENSEARCH_INTERNAL_PORT),
    )
  })

  test('after Run Current of both SSH Blocks the tunnel Block gets the fields through the live tunnel', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const answers = watchFieldAnswers(page)
    await importSshTest(page)
    await runCurrentToEnd(page, NODE.sshOpen)
    await runCurrentToEnd(page, NODE.tunnel)
    await expectPullLoads(page, NODE.osTunnel, answers)
  })
})
