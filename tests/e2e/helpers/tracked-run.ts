/** Seeds Tests, Suites and Regressions through the backend API and drives tracked runs of them, for the one-run-at-a-time and list specs. */

import { randomUUID } from 'node:crypto'
import { expect, type APIRequestContext, type Page } from './playwright-fixtures'
import { BACKEND_URL, E2E_ENV_NAME, ensureEnvironment } from './config'
import { delayNode, logNode, startEdge } from './fn-seed'

/** The sentence every start answers while a run of the same user is in progress (REQ-5.2.7.10). */
export const RUN_IN_PROGRESS = 'Another run is in progress.'

/** The title of the toast a refused start shows (REQ-5.2.7.10). */
export const RUN_NOT_STARTED = 'Run not started'

const TERMINAL = new Set(['passed', 'failed', 'stopped', 'skipped'])

async function dataOf(resp: Awaited<ReturnType<APIRequestContext['get']>>, what: string): Promise<any> {
  const body = await resp.json().catch(() => null)
  expect(resp.ok(), `${what} failed: ${resp.status()} ${JSON.stringify(body)}`).toBeTruthy()
  return body?.data ?? body
}

/** A unique entity name under the spec's own prefix. */
export function uniqueName(prefix: string): string {
  return `${prefix} ${Date.now()}-${randomUUID().slice(0, 6)}`
}

/** The id of the shared E2E Environment, created when absent. */
export async function e2eEnvironmentId(request: APIRequestContext): Promise<string> {
  await ensureEnvironment(request)
  const rows = (await dataOf(await request.get(`${BACKEND_URL}/environments/?per_page=100`), 'GET /environments')) as Array<{ id: string; name: string }>
  const env = (Array.isArray(rows) ? rows : []).find((row) => row.name === E2E_ENV_NAME)
  expect(env, `the ${E2E_ENV_NAME} environment exists`).toBeTruthy()
  return env!.id
}

/** Create a Test whose one Delay Block holds a run open for `holdMs`, and prove it validates clean. */
export async function seedHoldTest(request: APIRequestContext, name: string, holdMs: number, tags: string[] = []): Promise<string> {
  return seedWorkflowTest(request, name, {
    nodes: [delayNode('hold-delay', 'Hold', holdMs, { x: 400, y: 150 })],
    edges: [startEdge('hold-delay')],
  }, tags)
}

/** Create a Test of one Log Block that passes at once, and prove it validates clean. */
export async function seedQuickTest(request: APIRequestContext, name: string, tags: string[] = []): Promise<string> {
  return seedWorkflowTest(request, name, {
    nodes: [logNode('quick-log', 'Say done', "'quick run done'", { x: 400, y: 150 })],
    edges: [startEdge('quick-log')],
  }, tags)
}

/** Create a Test that ends skipped: one Halt Block that skips `scope`, and prove it validates clean. */
export async function seedSkipTest(request: APIRequestContext, name: string, scope: 'test' | 'suite' = 'test'): Promise<string> {
  const halt = {
    id: 'halt-skip',
    type: 'workflowNode',
    position: { x: 400, y: 150 },
    data: {
      label: 'Halt',
      elementType: 'halt',
      nodeType: 'control',
      category: 'flow',
      version: '1.0.0',
      expressionFields: [],
      templateFields: [],
      config: { values: { scope, status: 'skipped', message: 'not here' }, outputBindings: {}, profileBindings: [] },
    },
    measured: { width: 120, height: 62 },
  }
  return seedWorkflowTest(request, name, { nodes: [halt], edges: [startEdge('halt-skip')] }, [])
}

async function seedWorkflowTest(
  request: APIRequestContext,
  name: string,
  workflow: Record<string, unknown>,
  tags: string[],
): Promise<string> {
  const created = await dataOf(
    await request.post(`${BACKEND_URL}/tests`, {
      data: { name, version: '1.0.0', description: name, workflow, variables: {}, metadata: { tags } },
    }),
    `POST /tests ${name}`,
  )
  const testId = String(created.id)
  const validated = await request.post(`${BACKEND_URL}/tests/${testId}/validate`)
  const body = await validated.json().catch(() => null)
  expect(validated.ok(), `POST /tests/${testId}/validate failed: ${validated.status()}`).toBeTruthy()
  expect(body?.data?.errors ?? [], `${name} validates clean`).toEqual([])
  return testId
}

/** Create a Suite of the given Tests. */
export async function seedSuite(request: APIRequestContext, name: string, testIds: string[], tags: string[] = []): Promise<string> {
  const created = await dataOf(
    await request.post(`${BACKEND_URL}/suites`, { data: { name, description: name, tags, tests: testIds } }),
    `POST /suites ${name}`,
  )
  return String(created.id)
}

/** Create a Regression of the given Suites. */
export async function seedRegression(request: APIRequestContext, name: string, suiteIds: string[], tags: string[] = []): Promise<string> {
  const created = await dataOf(
    await request.post(`${BACKEND_URL}/regressions`, { data: { name, description: name, tags, suites: suiteIds } }),
    `POST /regressions ${name}`,
  )
  return String(created.id)
}

/** Start a tracked run through POST /executions, as every Run dialog does; returns its id. */
export async function startTrackedRun(
  request: APIRequestContext,
  type: 'test' | 'suite' | 'regression',
  id: string,
  environmentId: string,
): Promise<string> {
  const data = await dataOf(
    await request.post(`${BACKEND_URL}/executions`, { data: { type, id, environment_id: environmentId } }),
    `POST /executions ${type} ${id}`,
  )
  return String(data.id)
}

/** Open the Workbench as Run in a Run window, Re-run and View Running do: the navigation names the run the tab follows. */
export async function openWorkbenchFollowing(page: Page, executionId: string): Promise<void> {
  await page.goto('/executions')
  await expect(page.getByTestId('executions-page')).toBeVisible()
  await page.evaluate((followRun) => {
    window.history.replaceState({ usr: { followRun }, key: 'e2e-follow', idx: 0 }, '', '/workbench')
  }, executionId)
  await page.reload()
}

/** The status GET /executions/{id} holds now. */
export async function executionStatus(request: APIRequestContext, executionId: string): Promise<string> {
  const data = await dataOf(await request.get(`${BACKEND_URL}/executions/${executionId}`), `GET /executions/${executionId}`)
  return String(data.status ?? '')
}

/** Wait until the run has ended; returns its final status. */
export async function waitForRunEnd(request: APIRequestContext, executionId: string, timeout = 90_000): Promise<string> {
  let status = ''
  await expect
    .poll(async () => {
      status = await executionStatus(request, executionId)
      return TERMINAL.has(status)
    }, { timeout, intervals: [250, 500, 1_000], message: `execution ${executionId} ends` })
    .toBe(true)
  return status
}

/** Every stored run of one Test, Suite or Regression. */
export async function executionsOf(request: APIRequestContext, entityId: string): Promise<Array<Record<string, any>>> {
  const rows = await dataOf(
    await request.get(`${BACKEND_URL}/executions?entity_id=${encodeURIComponent(entityId)}&per_page=100`),
    `GET /executions for ${entityId}`,
  )
  return (Array.isArray(rows) ? rows : (rows?.executions ?? [])) as Array<Record<string, any>>
}

/** Stop every run of these entities that is still going, and wait for each to end. */
export async function stopRunsOf(request: APIRequestContext, entityIds: string[]): Promise<void> {
  for (const entityId of entityIds) {
    for (const run of await executionsOf(request, entityId).catch(() => [])) {
      if (TERMINAL.has(String(run.status))) continue
      await request.put(`${BACKEND_URL}/executions/${run.id}/stop`).catch(() => undefined)
      await waitForRunEnd(request, String(run.id), 30_000).catch(() => undefined)
    }
  }
}

/** Delete the given Regressions, Suites and Tests, in that order. */
export async function deleteEntities(
  request: APIRequestContext,
  ids: { regressions?: string[]; suites?: string[]; tests?: string[] },
): Promise<void> {
  for (const id of ids.regressions ?? []) await request.delete(`${BACKEND_URL}/regressions/${id}`).catch(() => undefined)
  for (const id of ids.suites ?? []) await request.delete(`${BACKEND_URL}/suites/${id}`).catch(() => undefined)
  for (const id of ids.tests ?? []) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
}
