/** V-PLUGIN-FILEIO-NON-UTF8-FAILURE-FUNCTIONAL: a failed run that listed a name that is not UTF-8 keeps its statuses, variables and failure report (REQ-4.6.9). */

import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'
import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_PORT, BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { validateTest } from '../../../helpers/fn-seed'
import { clearSettledWorkbenchSession, expectNodeStatus, openRunHistory, runTrackedTest } from '../../../helpers/k8s-run'
import { callTool, enableMcpUntilRestart, resetMcpSettings } from '../../../helpers/mcp'
import { deleteTest } from '../../../integration/block-settings/file-picker/picker'

type Json = Record<string, any>

const FIXTURE = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, 'non-utf8-failure.fixture.json'), 'utf-8'),
) as Json
const MCP_PORT = Number(BACKEND_PORT) + 765
const LATIN_NAME = 'caf\\xe9.txt'
const ASSERT_ERROR = "Block 'Assert' failed: Assertion failed: 1 of 1 assertions failed"

function nodeId(description: string): string {
  const node = (FIXTURE.workflow.nodes as Json[]).find((entry) => entry.data.description === description)
  expect(node, `the fixture holds a block described "${description}"`).toBeTruthy()
  return node!.id as string
}

const MAKE = nodeId('Make a name that is not UTF-8')
const LIST = nodeId('List the folder')
const ASSERT = nodeId('Count is five')

async function seed(request: APIRequestContext, name: string): Promise<string> {
  await ensureEnvironment(request)
  const created = await request.post(`${BACKEND_URL}/tests`, { data: { ...FIXTURE, name } })
  const body = await created.json().catch(() => null)
  expect(created.ok(), `POST /tests: ${created.status()} ${JSON.stringify(body)}`).toBeTruthy()
  const testId = (body.data?.id ?? body.id) as string
  const validation = await validateTest(request, testId, 'run')
  expect(validation.status, `validate answered ${validation.status}`).toBe(200)
  expect(validation.errors, JSON.stringify(validation.errors)).toEqual([])
  return testId
}

let testId = ''
const testName = `${FIXTURE.name} ${randomUUID().slice(0, 8)}`

test.describe('V-PLUGIN-FILEIO-NON-UTF8-FAILURE-FUNCTIONAL: a failed run with a name that is not UTF-8', () => {
  test.beforeAll(async ({ request }) => {
    testId = await seed(request, testName)
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    if (testId) await deleteTest(request, testId)
  })

  test('the failed run keeps each Block status and variable, and its failure report names the failed Assert', async ({
    page,
    request,
  }) => {
    await clearSettledWorkbenchSession(request)
    const { executionId, verdict } = await runTrackedTest(request, testId)
    expect(verdict, 'the Assert fails the run').toBe('failed')

    const response = await request.get(`${BACKEND_URL}/executions/history/${executionId}`)
    expect(response.ok(), `GET /executions/history/${executionId}: ${response.status()}`).toBeTruthy()
    const history = (await response.json()).data as {
      block_states: Record<string, string>
      variables: Record<string, unknown>
    }

    await test.step('every Block keeps its status', () => {
      expect({
        make: history.block_states[MAKE] ?? null,
        list: history.block_states[LIST] ?? null,
        assert: history.block_states[ASSERT] ?? null,
      }).toEqual({ make: 'passed', list: 'passed', assert: 'failed' })
    })

    await test.step('the stored variables hold the listed name as \\xNN', () => {
      expect(String(history.variables.make_out ?? '').trim()).toBe('names-made')
      expect(history.variables.names_count).toBe(1)
      expect(JSON.stringify(history.variables.names)).toContain(JSON.stringify(LATIN_NAME).slice(1, -1))
    })

    await test.step('the failure report names the failed Assert and its error', async () => {
      await enableMcpUntilRestart(page, MCP_PORT)
      try {
        const report = callTool(MCP_PORT, 'get_failure_report', { execution_id: executionId })
        expect(report.isError, JSON.stringify(report.payload)).toBe(false)
        expect(report.payload.outcome).toBe('failed')
        const failed = (report.payload.failed_tests ?? []) as Json[]
        expect(failed.map((row) => row.name)).toEqual([testName])
        expect(
          (failed[0].failed_blocks as Json[]).map((block) => ({ id: block.block_id, error: block.error })),
        ).toEqual([{ id: ASSERT, error: ASSERT_ERROR }])
      } finally {
        await resetMcpSettings(page)
      }
    })

    await test.step('the run opens in Executions with the Assert painted failed', async () => {
      await openRunHistory(page, executionId)
      await expectNodeStatus(page, MAKE, 'success')
      await expectNodeStatus(page, LIST, 'success')
      await expectNodeStatus(page, ASSERT, 'failed')
    })
  })
})
