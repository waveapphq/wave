/** V-PLUGIN-FILEIO-TILDE-FUNCTIONAL: on WAVE, ~ and ~/ mean the home folder in a File I/O path (REQ-3.4.3.12). */

import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'
import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import {
  getActiveSessionId,
  getSessionVariables,
  sessionTable,
  sessionValue,
  type WaveTable,
} from '../../../helpers/fixture-import'
import { openTest, validateTest } from '../../../helpers/fn-seed'
import { expectNodeStatus, startRun } from '../../../helpers/k8s-run'
import { formatEntries, recordRuns, runEntries, waitForRunText } from '../../../helpers/log-reader'
import { deleteTest } from '../../../integration/block-settings/file-picker/picker'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

const FIXTURE_FILE = 'tilde.fixture.json'
const BODY = 'tilde-probe-body'
const NAME_BODY = 'tilde-name-body'
const BOOKEND = 'fileio-tilde-done'

type Json = Record<string, any>

const FIXTURE = JSON.parse(fs.readFileSync(path.resolve(__dirname, FIXTURE_FILE), 'utf-8')) as Json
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

/** Seed the Test with a file name no other run or worker uses. */
async function seed(request: APIRequestContext, probeName: string): Promise<string> {
  await ensureEnvironment(request)
  const variables = { ...FIXTURE.variables, probe_name: { ...FIXTURE.variables.probe_name, value: probeName } }
  const created = await request.post(`${BACKEND_URL}/tests`, {
    data: { ...FIXTURE, variables, name: `${FIXTURE.name} ${randomUUID().slice(0, 8)}` },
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
let probeName = ''

test.describe('V-PLUGIN-FILEIO-TILDE-FUNCTIONAL: ~ is the home folder on WAVE', () => {
  test.beforeAll(async ({ request }, testInfo) => {
    probeName = `wave-tilde-${randomUUID().slice(0, 12)}-w${testInfo.workerIndex}.txt`
    testId = await seed(request, probeName)
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    if (testId) await deleteTest(request, testId)
  })

  test('a Write to ~/<name> is read back as <name>, makes no folder named ~, and is deleted again', async ({
    page,
  }) => {
    const stored = await page.request.get(`${BACKEND_URL}/tests/${testId}`)
    expect(stored.ok(), `GET /tests/${testId}: ${stored.status()}`).toBeTruthy()
    const storedBody = await stored.json()
    expect((storedBody.data ?? storedBody).variables.probe_name.value, 'the Test holds this run\'s file name').toBe(
      probeName,
    )

    await openTest(page, testId)
    const status = await startRun(page)
    await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 60_000 })
    await expectNodeStatus(page, nodeId('Write to ~/ plus the probe name'), 'success')
    const variables = await getSessionVariables(page, await getActiveSessionId(page))

    await test.step('the relative path reads the file ~/ wrote, and so does ~/ itself', () => {
      expect(sessionValue(variables, 'read_plain'), '<name> and ~/<name> are the same file').toBe(BODY)
      expect(sessionValue(variables, 'read_tilde')).toBe(BODY)
    })

    await test.step('no folder named ~ holds the file', () => {
      expect(sessionValue(variables, 'literal_exists'), './~/<name> does not exist').toBe(false)
    })

    await test.step('~ alone and ~/ name the home folder itself', () => {
      expect(sessionValue(variables, 'home_exists')).toBe(true)
      expect(sessionValue(variables, 'home_type')).toBe('folder')
      const entries = sessionTable(variables, 'home_entries')
      expect(column(entries, 'name'), 'List of ~/ finds the file at the top of home').toEqual([probeName])
      expect(column(entries, 'path')).toEqual([probeName])
      expect(sessionValue(variables, 'home_count')).toBe(1)
    })

    await test.step('~<name> stays a literal name, read back as ./~<name>', () => {
      expect(sessionValue(variables, 'read_literal_name')).toBe(NAME_BODY)
    })

    await test.step('both files are deleted again', () => {
      expect(sessionValue(variables, 'gone_exists'), 'the ~/<name> file is gone').toBe(false)
      expect(sessionValue(variables, 'literal_name_gone'), 'the ~<name> file is gone').toBe(false)
    })

    await test.step('the run logs the read text, and every Block passes', async () => {
      const texts = await waitForRunText(page, BOOKEND, 30_000)
      const entries = await runEntries(page)
      expect(texts, formatEntries(entries)).toContain(`fileio-tilde-read=${BODY}`)
      for (const id of NODE_IDS) await expectNodeStatus(page, id, 'success')
      await expect(status).toHaveAttribute('data-status', 'passed')
    })
  })
})
