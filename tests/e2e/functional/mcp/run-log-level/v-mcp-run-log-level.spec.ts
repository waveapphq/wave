/** V-MCP-RUN-LOG-LEVEL: the run report and the failure report keep every Block's times and errors at any Run Log Level, and get_block explains the Parsers' queries (REQ-5.2.7.11, REQ-5.2.7.8, REQ-4.7.18, REQ-3.7.2.3). */

import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_PORT } from '../../../helpers/config'
import { failingBlock, holdBlock, logLine } from '../../../helpers/console-seed'
import { MCP_DEFAULTS, callTool, enableMcpUntilRestart, resetMcpSettings, type McpToolResult } from '../../../helpers/mcp'
import { callBackend, seedTestOn, waitForRunOn } from '../../../helpers/page-backend'
import { removeSpawnedBackends, spawnBackend, type SpawnedBackend } from '../../../helpers/spawn-backend'

const STACK_MCP_PORT = Number(BACKEND_PORT) + 765
/** The port of the backend a test starts itself; no other spec binds it. */
const OWN_MCP_PORT = Number(BACKEND_PORT) + 811
const HOLD_MS = 1_500
const HOLD = 'report-hold'
const QUIET = 'report-quiet'
const BAD = 'report-bad'

type Row = Record<string, any>

test.afterEach(async () => {
  await removeSpawnedBackends()
})

function answered(result: McpToolResult, tool: string): Row {
  expect(result.isError, `${tool}: ${JSON.stringify(result.payload)}`).toBe(false)
  return result.payload
}

async function ownBackendAt(request: APIRequestContext, level: string): Promise<SpawnedBackend> {
  const backend = await spawnBackend()
  await callBackend(request, backend, 'PUT', '/settings/log-level', { run_level: level })
  expect(await callBackend(request, backend, 'GET', '/settings/log-level')).toMatchObject({ run_level: level })
  await callBackend(request, backend, 'PUT', '/mcp/settings', { ...MCP_DEFAULTS, until_restart: true, port: OWN_MCP_PORT })
  await expect
    .poll(async () => (await callBackend(request, backend, 'GET', '/mcp/status')).running, { message: 'the MCP server runs' })
    .toBe(true)
  return backend
}

for (const level of ['INFO', 'FATAL']) {
  test(`at ${level} both reports have the times of quiet Blocks and the error of the failed one`, async ({ request }) => {
    test.setTimeout(180_000)
    const backend = await ownBackendAt(request, level)
    const testId = await seedTestOn(request, backend, `Report at ${level}`, [
      logLine(QUIET, 'report-debug', 'DEBUG'),
      holdBlock(HOLD, HOLD_MS),
      failingBlock(BAD),
    ])
    const started = answered(
      callTool(OWN_MCP_PORT, 'start_execution', { entity_type: 'test', ref: testId, environment: 'Local' }),
      'start_execution',
    )
    const executionId = String(started.execution_id)
    expect(await waitForRunOn(request, backend, executionId)).toBe('failed')

    const report = answered(
      callTool(OWN_MCP_PORT, 'get_run_report', { execution_id: executionId, format: 'json' }),
      'get_run_report',
    )
    await test.step('only written lines are in the report', () => {
      const written = (report.logs as Row[]).map((line) => String(line.level).toUpperCase())
      expect(written).not.toContain('DEBUG')
      expect(written.length === 0, 'FATAL leaves no line of this run').toBe(level === 'FATAL')
    })

    await test.step('every Block has its start, end and duration', () => {
      const rows = report.timeline.blocks as Row[]
      expect(rows.map((row) => row.block_id)).toEqual([QUIET, HOLD, BAD])
      for (const row of rows) {
        expect(row.started_at, `${row.block_id} started`).toBeTruthy()
        expect(row.ended_at, `${row.block_id} ended`).toBeTruthy()
        expect(row.duration, `${row.block_id} has a duration`).not.toBeNull()
      }
      const hold = rows.find((row) => row.block_id === HOLD)!
      expect(hold.duration, 'the Delay took its time').toBeGreaterThanOrEqual(HOLD_MS / 1_000 - 0.1)
      expect(hold.duration).toBeLessThan(HOLD_MS / 1_000 + 5)
    })

    await test.step('the error is in the run report and in the failure report', () => {
      expect((report.errors as Row[]).map((entry) => String(entry.message)).join('\n')).toMatch(/division by zero/i)
      const failure = answered(
        callTool(OWN_MCP_PORT, 'get_failure_report', { execution_id: executionId }),
        'get_failure_report',
      )
      const blocks = (failure.failed_tests as Row[])[0].failed_blocks as Row[]
      expect(blocks.map((entry) => entry.block_id)).toEqual([BAD])
      expect(String(blocks[0].error)).toMatch(/division by zero/i)
    })
  })
}

test('get_block of both Parsers says what each query name becomes', async ({ page }: { page: Page }) => {
  await enableMcpUntilRestart(page, STACK_MCP_PORT)
  try {
    for (const id of ['json-parser', 'xml-parser']) {
      const parser = answered(callTool(STACK_MCP_PORT, 'get_block', { block_id: id }), 'get_block')
      const queries = (parser.parameters as Row[]).find((row) => row.name === 'queries')!
      expect(queries.description, id).toContain(
        'In individual output mode each query name is its own output; in combined mode each result is returned in the ' +
          'results map with the query name as key.',
      )
    }
  } finally {
    await resetMcpSettings(page)
  }
})
