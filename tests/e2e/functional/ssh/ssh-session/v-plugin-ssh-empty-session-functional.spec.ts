/** V-PLUGIN-SSH-EMPTY-SESSION-FUNCTIONAL: an empty Session ID or Tunnel ID names the SSH Block that should fill it (REQ-3.4.1.3, REQ-3.4.1.8, REQ-3.1.3.21). */

import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'
import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { getActiveSessionId, getSessionVariables, sessionValue, type SessionVariables } from '../../../helpers/fixture-import'
import { openTest, validateTest } from '../../../helpers/fn-seed'
import { expectNodeStatus, finishRun, startRun } from '../../../helpers/k8s-run'
import { expectConsoleLine, formatEntries, recordRuns, runEntries, waitForRunText } from '../../../helpers/log-reader'
import { deleteTest } from '../../../integration/block-settings/file-picker/picker'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

// Exact texts

const SESSION_EMPTY =
  "Parameter 'session_id' is set but what it points at is empty: check it names the variable an SSH " +
  "Session Open block assigns its 'session_id' output to, and that Session Open ran before this block"
const TUNNEL_EMPTY =
  "Parameter 'tunnel_id' is set but what it points at is empty: check it names the variable an SSH " +
  "Tunnel Open block assigns its 'tunnel_id' output to, and that Tunnel Open ran before this block"
const SESSION_NULL = "'session_id' is null"
const TUNNEL_NULL = "'tunnel_id' is null"
const OLD_SESSION_MISSING = 'Missing required parameter: session_id'
const OLD_TUNNEL_MISSING = 'Missing required parameter: tunnel_id'

const BOOKEND = 'ssh-empty-ref-done'
const CAUGHT_PREFIX = 'Try-path error caught: '
const REMOTE_LABEL = 'Remote Execution'

// Fixtures

type Json = Record<string, any>

function readFixture(file: string): Json {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, file), 'utf-8')) as Json
}

function nodeByDescription(fixture: Json, description: string): Json {
  const node = (fixture.workflow.nodes as Json[]).find((entry) => entry.data.description === description)
  expect(node, `the fixture holds a block described "${description}"`).toBeTruthy()
  return node as Json
}

/** The Remote Execution fixture with its Session ID variable set to `value`. */
function remoteFixture(value: string | null): Json {
  const fixture = readFixture('fixture-empty-session-remote.json')
  fixture.variables.remote_ref.value = value
  return fixture
}

/** POST /tests under a unique name, refuse repairs, and require a clean run validation. */
async function seed(request: APIRequestContext, fixture: Json): Promise<string> {
  await ensureEnvironment(request)
  const created = await request.post(`${BACKEND_URL}/tests`, {
    data: { ...fixture, name: `${fixture.name} ${randomUUID().slice(0, 8)}` },
  })
  const body = await created.json().catch(() => null)
  expect(created.ok(), `POST /tests: ${created.status()} ${JSON.stringify(body)}`).toBeTruthy()
  expect(body.repairs ?? [], 'POST /tests repaired the fixture').toEqual([])
  const testId = (body.data?.id ?? body.id) as string
  const validation = await validateTest(request, testId, 'run')
  expect(validation.status, `validate answered ${validation.status}`).toBe(200)
  expect(validation.errors, JSON.stringify(validation.errors)).toEqual([])
  return testId
}

// One leg per Try/Catch of fixture-empty-session.json

interface Leg {
  key: string
  description: string
  elementType: string
  message: string
  oldMessage: string
}

const BLOCKS: Array<{ key: string; label: string; elementType: string; ref: 'Session' | 'Tunnel' }> = [
  { key: 'exec', label: 'SSH Session Exec', elementType: 'ssh-session-exec', ref: 'Session' },
  { key: 'script', label: 'SSH Session Script', elementType: 'ssh-session-script', ref: 'Session' },
  { key: 'close', label: 'SSH Session Close', elementType: 'ssh-session-close', ref: 'Session' },
  { key: 'tunnel_open', label: 'SSH Tunnel Open', elementType: 'ssh-tunnel-open', ref: 'Session' },
  { key: 'tunnel_close', label: 'SSH Tunnel Close', elementType: 'ssh-tunnel-close', ref: 'Tunnel' },
  { key: 'sftp', label: 'SFTP', elementType: 'sftp', ref: 'Session' },
]

const EMPTY_LEGS: Leg[] = BLOCKS.map((block) => ({
  key: `${block.key}_empty`,
  description: `${block.label} Empty ${block.ref} ID`,
  elementType: block.elementType,
  message: block.ref === 'Tunnel' ? TUNNEL_EMPTY : SESSION_EMPTY,
  oldMessage: block.ref === 'Tunnel' ? OLD_TUNNEL_MISSING : OLD_SESSION_MISSING,
}))

const NULL_LEGS: Leg[] = BLOCKS.map((block) => ({
  key: `${block.key}_null`,
  description: `${block.label} Null ${block.ref} ID`,
  elementType: block.elementType,
  message: block.ref === 'Tunnel' ? TUNNEL_NULL : SESSION_NULL,
  oldMessage: '',
}))

// Suite

const seeded = { blocks: '', remoteEmpty: '', remoteNull: '' }

test.describe('V-PLUGIN-SSH-EMPTY-SESSION-FUNCTIONAL: an empty Session ID or Tunnel ID', () => {
  test.beforeAll(async ({ request }) => {
    seeded.blocks = await seed(request, readFixture('fixture-empty-session.json'))
    seeded.remoteEmpty = await seed(request, remoteFixture(''))
    seeded.remoteNull = await seed(request, remoteFixture(null))
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    for (const testId of Object.values(seeded)) if (testId) await deleteTest(request, testId)
  })

  test('each SSH Block names its empty Session ID or Tunnel ID; a never-written one keeps the null message', async ({
    page,
    request,
  }) => {
    const fixture = readFixture('fixture-empty-session.json')
    const locate = (leg: Leg) => ({
      ...leg,
      blockId: nodeByDescription(fixture, leg.description).id as string,
      catchId: nodeByDescription(fixture, `Caught ${leg.description}`).id as string,
    })
    const emptyLegs = EMPTY_LEGS.map(locate)
    const nullLegs = NULL_LEGS.map(locate)

    await test.step('the seeded Test holds an empty and a never-written reference', async () => {
      const response = await request.get(`${BACKEND_URL}/tests/${seeded.blocks}`)
      expect(response.ok()).toBeTruthy()
      const variables = (await response.json()).data.variables as Json
      expect(variables.empty_ref.value).toBe('')
      expect(variables.null_ref.value ?? null).toBeNull()
    })

    await openTest(page, seeded.blocks)
    const status = await startRun(page)
    await finishRun(page, status, BOOKEND)
    const entries = await runEntries(page)
    const variables: SessionVariables = await getSessionVariables(page, await getActiveSessionId(page))
    const caughtError = (key: string): Json => sessionValue(variables, `${key}_error`) as Json

    for (const leg of nullLegs) {
      await test.step(`${leg.description}: the Try/Catch holds "${leg.message}"`, async () => {
        expect(sessionValue(variables, `${leg.key}_caught`), `${leg.key} was caught`).toBe(true)
        expect(caughtError(leg.key).message, leg.description).toBe(leg.message)
        expect(caughtError(leg.key).node_id, 'the error points at the SSH block').toBe(leg.blockId)
        await expectNodeStatus(page, leg.blockId, 'failed')
        await expectNodeStatus(page, leg.catchId, 'success')
      })
    }

    const firstEmpty = emptyLegs[0]
    expect(caughtError(firstEmpty.key).message, firstEmpty.description).toBe(firstEmpty.message)

    for (const leg of emptyLegs) {
      await test.step(`${leg.description}: the Try/Catch holds the set-but-empty sentence`, async () => {
        expect(sessionValue(variables, `${leg.key}_caught`), `${leg.key} was caught`).toBe(true)
        const error = caughtError(leg.key)
        expect(error.message, leg.description).toBe(leg.message)
        expect(error.message, 'an empty reference no longer reads as missing').not.toBe(leg.oldMessage)
        expect(error.node_id, 'the error points at the SSH block').toBe(leg.blockId)
        expect(error.element_type).toBe(leg.elementType)
        await expectNodeStatus(page, leg.blockId, 'failed')
        await expectNodeStatus(page, leg.catchId, 'success')
        expectConsoleLine(entries, 'WARN', `empty-ref caught ${leg.key}`)
      })
    }

    await test.step('every refusal is its own sentence, and no block opened a connection', () => {
      const caught = entries
        .filter((entry) => entry.level === 'WARN' && entry.message.startsWith(CAUGHT_PREFIX))
        .map((entry) => entry.message.slice(CAUGHT_PREFIX.length))
      expect(caught.sort(), formatEntries(entries)).toEqual(
        [...emptyLegs, ...nullLegs].map((leg) => leg.message).sort(),
      )
      expect(
        entries.filter((entry) => entry.message.startsWith('Connecting to ')),
        formatEntries(entries),
      ).toEqual([])
    })
  })

  test('Remote Execution with an empty Session ID fails before any connect with the set-but-empty sentence', async ({
    page,
  }) => {
    const fixture = remoteFixture('')
    const containerId = nodeByDescription(fixture, 'Remote Execution Session ID').id as string
    const bodyId = nodeByDescription(fixture, 'Body never runs').id as string
    const thenId = nodeByDescription(fixture, 'Then never runs').id as string

    await openTest(page, seeded.remoteEmpty)
    const status = await startRun(page)
    await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 60_000 })
    const failedLine = `Block '${REMOTE_LABEL}' failed: ${SESSION_EMPTY}`
    const texts = await waitForRunText(page, `Block '${REMOTE_LABEL}' failed: `, 15_000)
    expect(texts, texts.join('\n')).toContain(failedLine)

    await test.step('the container failed, neither lane ran and nothing connected', async () => {
      await expect(status).toHaveAttribute('data-status', 'failed')
      await expectNodeStatus(page, containerId, 'failed')
      for (const id of [bodyId, thenId]) {
        await expect(page.locator(`[data-testid="workflow-node-${id}"]`)).not.toHaveAttribute(
          'data-execution-status',
          'success',
        )
      }
      const entries = await runEntries(page)
      expect(entries.filter((entry) => entry.message === failedLine), formatEntries(entries)).toHaveLength(1)
      expect(entries.map((entry) => entry.message)).not.toContain(`Block '${REMOTE_LABEL}' failed: ${OLD_SESSION_MISSING}`)
      expect(
        entries.filter((entry) => /remote-(body|then)-ran/.test(entry.message) || entry.message.startsWith('Connecting to ')),
        formatEntries(entries),
      ).toEqual([])
    })
  })

  test('Remote Execution with a never-written Session ID keeps the null message', async ({ page }) => {
    const fixture = remoteFixture(null)
    const containerId = nodeByDescription(fixture, 'Remote Execution Session ID').id as string

    await openTest(page, seeded.remoteNull)
    const status = await startRun(page)
    await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 60_000 })
    const failedLine = `Block '${REMOTE_LABEL}' failed: ${SESSION_NULL}`
    const texts = await waitForRunText(page, `Block '${REMOTE_LABEL}' failed: `, 15_000)
    expect(texts, texts.join('\n')).toContain(failedLine)
    await expect(status).toHaveAttribute('data-status', 'failed')
    await expectNodeStatus(page, containerId, 'failed')
    const entries = await runEntries(page)
    expect(
      entries.filter((entry) => /remote-(body|then)-ran/.test(entry.message) || entry.message.startsWith('Connecting to ')),
      formatEntries(entries),
    ).toEqual([])
  })
})
