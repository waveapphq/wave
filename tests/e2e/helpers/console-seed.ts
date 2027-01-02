/** Tests, Functions and Blocks that fill the console, leave files or fail, for the console, options and run window specs. */

import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Page } from '@playwright/test'
import { expect } from './playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from './config'
import { controlBlock, createTest, logBlock, pluginBlock, type Rec } from './fn-block'
import { openTest, validateTest } from './fn-seed'
import { chooseEnvironmentForSetup } from './workbench'

export type Level = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL'

/** A name free on the shared stack. */
export const seedName = (what: string): string => `zz-${what}-${randomUUID().slice(0, 6)}`

/** The canvas column a chain of Blocks is stacked in. */
const at = (index: number): { x: number; y: number } => ({ x: 400, y: 60 + index * 130 })

/** A Log Block writing `message` at `level`. */
export const logLine = (id: string, message: string, level: Level = 'INFO'): Rec =>
  logBlock(id, id, `'${message}'`, { values: { level } })

/** A Log Block whose expression fails the run. */
export const failingBlock = (id: string): Rec => logBlock(id, id, '1/0')

export const holdBlock = (id: string, durationMs: number): Rec =>
  controlBlock(id, id, 'delay', 'timing', { values: { duration: durationMs } })

/** A File I/O Block writing one file of the run. */
export const writeFileBlock = (id: string, file: string): Rec =>
  pluginBlock(id, id, 'file-io', 'system', {
    values: { operation: 'write', path: `artifact://${file}`, content: file, if_exists: 'overwrite' },
  })

/** The text of one bulk line. */
export const bulkLine = (prefix: string, index: number): string => `${prefix} ${String(index).padStart(5, '0')}`

/** A Python Block printing `count` lines to the console, numbered from 0. */
export const bulkBlock = (id: string, prefix: string, count: number): Rec =>
  pluginBlock(id, id, 'python', 'system', {
    values: {
      script_type: 'source',
      script: `for index in range(${count}):\n    print(f'${prefix} {index:05d}')\n`,
      stream_output: true,
    },
  })

/** Stack `nodes` in one column, link them from Start, save the Test and prove it validates clean. */
export async function seedChain(
  request: APIRequestContext,
  name: string,
  nodes: Rec[],
  variables: Rec = {},
): Promise<string> {
  await ensureEnvironment(request)
  const placed = nodes.map((node, index) => ({ ...node, position: at(index) }))
  const testId = await createTest(request, { name, nodes: placed, variables })
  expect((await validateTest(request, testId, 'run')).errors, `${name} validates clean`).toEqual([])
  return testId
}

/** Open a Test with the E2E Environment chosen. */
export async function openReady(page: Page, testId: string): Promise<void> {
  await openTest(page, testId)
  await chooseEnvironmentForSetup(page)
}

export interface SessionLogs {
  lines: Array<{ level: string; source: string; message: string }>
  lowest_level: string | null
  all: number
  visible: number
  errors: number
}

/** The log read of the open canvas (GET /workbench/session/logs). */
export async function sessionLogs(
  request: APIRequestContext,
  query: Record<string, string | number | boolean> = {},
  baseUrl = BACKEND_URL,
): Promise<SessionLogs> {
  const response = await request.get(`${baseUrl}/workbench/session/logs`, { params: { limit: 500, ...query } })
  expect(response.status(), 'GET /workbench/session/logs').toBe(200)
  const body = await response.json()
  return (body.data ?? body) as SessionLogs
}

/** Wait until the open canvas's run ends in `verdict`. */
export async function expectRunStatus(page: Page, verdict: string | RegExp, timeout = 60_000): Promise<void> {
  await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', verdict, { timeout })
}

const RUN_POST = /\/(workbench|functions\/[^/]+)\/run$/

/** Do what starts a run of the open canvas, and wait until that very run ends in `verdict`; returns its session id. */
export async function runEnds(page: Page, start: () => Promise<void>, verdict = 'passed'): Promise<string> {
  const answered = page.waitForResponse(
    (response) => response.request().method() === 'POST' && RUN_POST.test(new URL(response.url()).pathname),
  )
  await start()
  const response = await answered
  expect(response.ok(), `the run started: ${response.status()} ${await response.text()}`).toBeTruthy()
  const sessionId = String((await response.json()).data.session_id)
  await expect
    .poll(
      async () => {
        const session = (await (await page.request.get(`${BACKEND_URL}/workbench/session`)).json()).data as {
          session_id?: string
          status?: string
        } | null
        return session?.session_id === sessionId ? session.status : 'another run'
      },
      { timeout: 60_000, intervals: [100, 250], message: `run ${sessionId} ends` },
    )
    .toBe(verdict)
  await expectRunStatus(page, verdict)
  return sessionId
}
