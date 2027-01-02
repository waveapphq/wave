/** A file body sent with Retry Count 1 goes whole on each attempt (REQ-3.4.1.4). */

import { randomUUID } from 'node:crypto'
import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import {
  getActiveSessionId,
  getSessionVariables,
  injectHttpHost,
  sessionValue,
  type SessionVariables,
} from '../../../helpers/fixture-import'
import { openTest, releaseWorkbenchOwnership, validateTest } from '../../../helpers/fn-seed'
import { expectNodesSuccess, finishRun, startRun } from '../../../helpers/k8s-run'
import { readTestDataContent, uploadTestData } from '../../../helpers/testdata'

const RUN_KEY = `${Date.now()}-${randomUUID().slice(0, 6)}`
const BOOKEND = `file-body-retry-done-${RUN_KEY}`
const PAYLOAD_FILE = 'retry-payload.json'
const PAYLOAD = `{"run": "${RUN_KEY}", "note": "sent whole on every attempt"}\n`

const NODE = {
  after503: '3165c16b-1855-4db3-b065-c36dd957bc58',
  armTimeout: '8158acf7-4466-4273-b3dd-96339aa7a27f',
  afterTimeout: 'f18f0f3e-a941-4ec5-9179-b74cda88b53f',
  bookend: '37564a0d-4394-47cf-9975-2b841ad53c57',
} as const

interface FixtureShape {
  name: string
  workflow: { nodes: Array<Record<string, any>>; edges: unknown[] }
  variables: Record<string, { value: unknown; type: string; scope: string }>
}

function loadFixture(): FixtureShape {
  const raw = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, 'fixture-file-body-retry.json'), 'utf-8'),
  ) as FixtureShape
  raw.name = `${raw.name} ${RUN_KEY}`
  raw.variables.run_key.value = RUN_KEY
  return injectHttpHost(raw as unknown as Record<string, unknown>) as unknown as FixtureShape
}

/** http-echo answers JSON; the body output holds it as text or as a parsed map. */
function echoed(variables: SessionVariables, name: string): unknown {
  const raw = sessionValue(variables, name)
  return typeof raw === 'string' ? JSON.parse(raw) : raw
}

let testId = ''

test.describe('V-HTTP-FILE-BODY-RETRY: a file body is resent whole on a retry', () => {
  test.beforeAll(async ({ request }) => {
    await ensureEnvironment(request)
    const created = await request.post(`${BACKEND_URL}/tests`, { data: loadFixture() })
    const body = await created.json().catch(() => null)
    expect(created.ok(), `POST /tests failed: ${created.status()} ${JSON.stringify(body)}`).toBeTruthy()
    testId = body.data.id as string
    await uploadTestData(request, testId, '', PAYLOAD_FILE, PAYLOAD, { mimeType: 'application/json' })
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
    await releaseWorkbenchOwnership(request)
    if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
  })

  test('file body with Retry Count 1 against a 503-then-200 target passes', async ({ page, request }) => {
    await test.step('the seeded Test holds the file body Blocks and its Test Data file', async () => {
      expect(await readTestDataContent(request, testId, PAYLOAD_FILE)).toBe(PAYLOAD)
      const stored = await request.get(`${BACKEND_URL}/tests/${testId}`)
      expect(stored.ok(), `GET /tests/${testId} failed: ${stored.status()}`).toBeTruthy()
      const nodes = ((await stored.json()).data.workflow.nodes ?? []) as Array<Record<string, any>>
      for (const id of [NODE.after503, NODE.afterTimeout]) {
        const values = nodes.find((n) => n.id === id)?.data?.config?.values ?? {}
        expect(values.body_mode, `${id} sends a file body`).toBe('file')
        expect(values.file_source).toBe(`testdata://${PAYLOAD_FILE}`)
        expect(values.retry_count).toBe(1)
      }
      const validation = await validateTest(request, testId, 'run')
      expect(validation.errors, `the Test must validate clean: ${JSON.stringify(validation.errors)}`).toEqual([])
    })

    await openTest(page, testId)
    const status = await startRun(page)

    const logs = await finishRun(page, status, BOOKEND)
    await expectNodesSuccess(page, Object.values(NODE))

    await test.step('each Block was retried once and the retry carried the whole file', async () => {
      expect(logs, 'the 503 was retried').toContain('Retryable status code 503, retrying (1/1)')
      expect(
        logs.filter((line) => /^Request failed: .*, retrying \(1\/1\)$/.test(line)),
        'the timed out attempt was retried',
      ).toHaveLength(1)
      expect(
        logs.filter((line) => line.includes('Too little data for declared Content-Length')),
        'no attempt sent less than the declared length',
      ).toEqual([])

      const variables = await getSessionVariables(page, await getActiveSessionId(page))
      expect(sessionValue(variables, 'status_after_503')).toBe(200)
      expect(echoed(variables, 'body_after_503'), 'http-echo answered the second attempt').toEqual({
        attempt: 2,
        fail_count: 1,
        message: 'Success after retries',
      })
      expect(sessionValue(variables, 'status_after_timeout')).toBe(200)
      expect(echoed(variables, 'body_after_timeout'), 'the retry after the timeout was answered').toEqual({
        message: 'Timeout test passed',
        key: `file-timeout-${RUN_KEY}`,
      })
    })
  })
})
