/** V-PLUGIN-FILEIO-NON-UTF8-FUNCTIONAL: File I/O on WAVE shows a name byte that is not UTF-8 as \xNN and reads \xNN back (REQ-4.6.9, REQ-3.4.1.10). */

import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'
import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, STORAGE_BASE_PATH, ensureEnvironment } from '../../../helpers/config'
import {
  getActiveSessionId,
  getSessionVariables,
  sessionTable,
  sessionValue,
  type SessionVariables,
  type WaveTable,
} from '../../../helpers/fixture-import'
import { openTest, validateTest } from '../../../helpers/fn-seed'
import {
  clearSettledWorkbenchSession,
  expectNodeStatus,
  openRunHistory,
  runTrackedTest,
  startRun,
} from '../../../helpers/k8s-run'
import { formatEntries, recordRuns, runEntries, waitForRunText } from '../../../helpers/log-reader'
import { expectNotBlocked } from '../../../helpers/page-block'
import { listStoreFiles } from '../../../helpers/secret-canary'
import { deleteTest } from '../../../integration/block-settings/file-picker/picker'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

// The names as WAVE shows them: one byte E9 that is not UTF-8, and the same name in UTF-8.
const LATIN_NAME = 'caf\\xe9.txt'
const UTF8_NAME = 'café.txt'
const MOVED_NAME = 'moved-caf\\xe9.txt'
const LATIN_BODY = 'latin body'
const BOOKEND = 'fileio-nonutf8-done'
const FIXTURE_FILE = 'non-utf8.fixture.json'

type Json = Record<string, any>

function readFixture(): Json {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, FIXTURE_FILE), 'utf-8')) as Json
}

const FIXTURE = readFixture()
const NODE_IDS = (FIXTURE.workflow.nodes as Json[]).map((node) => node.id as string)

function nodeId(description: string): string {
  const node = (FIXTURE.workflow.nodes as Json[]).find((entry) => entry.data.description === description)
  expect(node, `the fixture holds a block described "${description}"`).toBeTruthy()
  return node!.id as string
}

function column(table: WaveTable, name: string): unknown[] {
  const index = table.columns.findIndex((entry) => entry.name === name)
  expect(index, `the table has a ${name} column`).toBeGreaterThanOrEqual(0)
  return table.rows.map((row) => row[index])
}

const trimmed = (value: unknown): string => String(value ?? '').trim()

async function seed(request: APIRequestContext): Promise<string> {
  await ensureEnvironment(request)
  const created = await request.post(`${BACKEND_URL}/tests`, {
    data: { ...FIXTURE, name: `${FIXTURE.name} ${randomUUID().slice(0, 8)}` },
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

let testId = ''
// The tracked run keeps its files, names that are not UTF-8 among them, until it is deleted.
let trackedId = ''

/** Delete the run and check that the store keeps no file of it. */
async function deleteTrackedRun(request: APIRequestContext, executionId: string): Promise<void> {
  const deleted = await request.delete(`${BACKEND_URL}/executions/${executionId}`)
  expect(deleted.status(), `DELETE /executions/${executionId}`).toBe(204)
  const left = listStoreFiles(STORAGE_BASE_PATH).filter((file) => file.includes(executionId))
  expect(left.map((file) => file.toString('latin1')), 'no file of the run is left').toEqual([])
}

test.describe('V-PLUGIN-FILEIO-NON-UTF8-FUNCTIONAL: names that are not UTF-8 in the run artifacts', () => {
  test.beforeAll(async ({ request }) => {
    testId = await seed(request)
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    if (trackedId) await deleteTrackedRun(request, trackedId)
    if (testId) await deleteTest(request, testId)
  })

  test('List shows caf\\xe9.txt; Read, Stats, Copy, Move and Delete act on the listed and the typed path', async ({
    page,
  }) => {
    await openTest(page, testId)
    const status = await startRun(page)
    await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 60_000 })
    await expectNodeStatus(page, nodeId('Make names not UTF-8'), 'success')
    await expectNodeStatus(page, nodeId('List both names'), 'success')
    await expectNodeStatus(page, nodeId('List the one name'), 'success')
    const sessionId = await getActiveSessionId(page)

    const read = await page.request.get(`${BACKEND_URL}/workbench/${sessionId}/variables`)
    expect(read.status(), 'the session variables read with a listed name that is not UTF-8').toBe(200)

    const variables: SessionVariables = await getSessionVariables(page, sessionId)
    expect(trimmed(sessionValue(variables, 'make_out')), 'the Shell Script made the names').toBe('names-made')
    const both = sessionTable(variables, 'both_entries')
    expect((column(both, 'name') as string[]).sort(), 'List shows both names').toEqual([LATIN_NAME, UTF8_NAME].sort())

    await test.step('List keeps the path column in the same form and counts both', () => {
      expect((column(both, 'path') as string[]).sort()).toEqual([LATIN_NAME, UTF8_NAME].sort())
      expect(sessionValue(variables, 'both_count')).toBe(2)
      const one = sessionTable(variables, 'one_entries')
      expect(column(one, 'name')).toEqual([LATIN_NAME])
      expect(column(one, 'path')).toEqual([LATIN_NAME])
    })

    await test.step('Read and Stats of the listed path reach the file', () => {
      expect(sessionValue(variables, 'read_listed')).toBe(LATIN_BODY)
      expect(sessionValue(variables, 'listed_exists')).toBe(true)
      expect(sessionValue(variables, 'listed_type')).toBe('file')
      expect(sessionValue(variables, 'read_upper'), 'an upper-case \\xE9 reads the same byte').toBe(LATIN_BODY)
    })

    await test.step('Copy lands the original byte; Move and Delete leave only the moved file', () => {
      expect(trimmed(sessionValue(variables, 'copy_check'))).toBe('copy-bytes-kept')
      expect(sessionValue(variables, 'gone_exists'), 'the deleted path is gone').toBe(false)
      const after = sessionTable(variables, 'after_entries')
      expect(column(after, 'name')).toEqual([MOVED_NAME])
      expect(sessionValue(variables, 'after_count')).toBe(1)
      expect(trimmed(sessionValue(variables, 'final_check'))).toBe('final-bytes-ok')
    })

    await test.step('a backslash that is not \\x80 to \\xff stays as typed', () => {
      expect(sessionValue(variables, 'plain_exists')).toBe(true)
    })

    await test.step('Log templates print the shown names, and every Block passed', async () => {
      const texts = await waitForRunText(page, BOOKEND, 30_000)
      const entries = await runEntries(page)
      const names = texts.find((text) => text.startsWith('fileio-names='))
      expect(names, formatEntries(entries)).toBeTruthy()
      expect(names!.slice('fileio-names='.length).split('|').sort()).toEqual([LATIN_NAME, UTF8_NAME].sort())
      expect(texts, formatEntries(entries)).toContain(`fileio-path=${LATIN_NAME}`)
      for (const id of NODE_IDS) await expectNodeStatus(page, id, 'success')
      await expect(status).toHaveAttribute('data-status', 'passed')
    })
  })

  test('the Session Artifacts sheet loads and lists caf\\xe9.txt by the \\xNN rule', async ({ page }) => {
    await openTest(page, testId)
    const status = await startRun(page)
    await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 60_000 })
    await expectNodeStatus(page, nodeId('Make names not UTF-8'), 'success')

    const listing = await page.request.get(`${BACKEND_URL}/workbench/session/artifacts`)
    expect(listing.status(), 'the session artifacts list with a name that is not UTF-8').toBe(200)
    const paths = ((await listing.json()) as { items: Array<{ path: string }> }).items.map((item) => item.path)
    expect(paths, 'the listing shows each name the run left').toEqual(
      expect.arrayContaining([`nonutf8/both/${LATIN_NAME}`, `nonutf8/both/${UTF8_NAME}`, `nonutf8/one/${MOVED_NAME}`]),
    )

    await test.step('the sheet lists the names and the Workbench stays usable', async () => {
      await page.locator('[data-testid="breadcrumb-artifacts-chip"]').click()
      const sheet = page.locator('[data-testid="session-artifacts-sheet"]')
      await expect(sheet).toBeVisible()
      for (const [name, folder] of [
        [LATIN_NAME, 'nonutf8/both'],
        [UTF8_NAME, 'nonutf8/both'],
        [MOVED_NAME, 'nonutf8/one'],
      ]) {
        const row = sheet
          .locator('[data-testid="file-row"]')
          .filter({ has: page.getByRole('button', { name: `Download ${name}`, exact: true }) })
        await expect(row, `the sheet lists ${name}`).toHaveCount(1)
        await expect(row.getByTestId('artifact-file-subtitle')).toHaveText(folder)
      }
      await expectNotBlocked(page)
    })
  })

  test('a tracked run keeps its Block statuses and variables in Executions', async ({ page, request }) => {
    await clearSettledWorkbenchSession(request)
    const { executionId, verdict } = await runTrackedTest(request, testId)
    trackedId = executionId

    const response = await request.get(`${BACKEND_URL}/executions/history/${executionId}`)
    expect(response.ok(), `GET /executions/history/${executionId}: ${response.status()}`).toBeTruthy()
    const history = (await response.json()).data as {
      block_states: Record<string, string>
      variables: Record<string, unknown>
    }
    expect(verdict, 'the tracked run passed').toBe('passed')
    expect(
      Object.fromEntries(NODE_IDS.map((id) => [id, history.block_states[id] ?? null])),
      'every Block keeps its status',
    ).toEqual(Object.fromEntries(NODE_IDS.map((id) => [id, 'passed'])))

    await test.step('the stored variables hold what the run read and listed', () => {
      expect(history.variables.read_listed).toBe(LATIN_BODY)
      expect(history.variables.both_count).toBe(2)
      expect(history.variables.after_count).toBe(1)
      expect(trimmed(history.variables.final_check)).toBe('final-bytes-ok')
      const listed = JSON.stringify(history.variables.both_entries)
      expect(listed).toContain(JSON.stringify(LATIN_NAME).slice(1, -1))
      expect(listed).toContain(UTF8_NAME)
    })

    await test.step('the run opens in Executions with every Block painted passed', async () => {
      await openRunHistory(page, executionId)
      for (const id of NODE_IDS) await expectNodeStatus(page, id, 'success')
    })
  })
})
