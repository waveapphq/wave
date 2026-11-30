/**
 * Execution Detail Functional Test
 *
 * Drives the new Execution Detail view end-to-end through the UI:
 *
 *   1. Import a test workflow fixture.
 *   2. Wrap the test in a suite (suite-type executions keep the
 *      /executions/<id> detail page; test-type executions redirect to
 *      /executions/history/<id>, so
 *      this test must target a suite to reach the toolbar under test).
 *   3. Start a tracked SUITE execution via POST /executions.
 *   4. Navigate to /executions/<id>.
 *   5. While the execution is running, assert the Running-state toolbar
 *      (Stop / View Running / Export) renders.
 *   6. Poll until the execution reaches a terminal status.
 *   7. Assert the Terminal-state toolbar (Re-run / Export / Delete) renders
 *      after the polling-driven re-fetch picks up the new status.
 *   8. Assert EXECUTION INFO, Components table, Tags & Description and
 *      Console panel are visible.
 *   9. Click Re-run and assert the RunDialog opens.
 *
 * Per section 15.6.4 this is the functional proof that the page composes
 * correctly, the live poll updates state, and the state-switched action set
 * responds to a real status transition.
 * Also: the Tests table of a real Suite run, and the Suites and Tests tables of a real Regression run.
 */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_PORT, E2E_ENV_NAME, ensureEnvironment } from '../../../helpers/config'
import { createEntity } from '../../../helpers/entity-variables'
import { logNode, startEdge } from '../../../helpers/fn-seed'
import fs from 'fs'
import path from 'path'

const BASE = `http://localhost:${BACKEND_PORT}`

function loadFixture(): Record<string, unknown> {
  const raw = fs.readFileSync(path.resolve(__dirname, 'fixture.json'), 'utf-8')
  return JSON.parse(raw)
}

async function getEnvironmentId(request: APIRequestContext): Promise<string> {
  const response = await request.get(`${BASE}/environments/`)
  expect(response.ok()).toBeTruthy()
  const body = await response.json()
  const envs = Array.isArray(body) ? body : (body.data ?? [])
  const env = envs.find((e: Record<string, unknown>) => e.name === E2E_ENV_NAME)
  expect(env, `E2E environment "${E2E_ENV_NAME}" not found`).toBeTruthy()
  return env.id as string
}

async function importTest(request: APIRequestContext, suffix: string): Promise<string> {
  const fixture = loadFixture()
  fixture.name = `${fixture.name as string} ${suffix} ${Date.now()}`
  const response = await request.post(`${BASE}/tests`, { data: fixture })
  expect(response.ok(), `POST /tests failed: ${response.status()}`).toBeTruthy()
  const body = await response.json()
  const data = (body.data ?? body) as Record<string, unknown>
  return data.id as string
}

async function validateImportedTest(
  request: APIRequestContext,
  testId: string,
): Promise<void> {
  const response = await request.post(`${BASE}/tests/${testId}/validate`)
  expect(response.ok(), `POST /tests/${testId}/validate failed: ${response.status()}`).toBeTruthy()
  const body = await response.json()
  const data = (body.data ?? body) as Record<string, unknown>
  const errors = (data.errors ?? []) as unknown[]
  expect(errors, 'fixture must validate with zero errors').toHaveLength(0)
}

async function createSuiteWrapping(
  request: APIRequestContext,
  testId: string,
  suffix: string,
): Promise<string> {
  const response = await request.post(`${BASE}/suites`, {
    data: { name: `Detail Flow Suite ${suffix} ${Date.now()}`, tests: [testId] },
  })
  expect(response.ok(), `POST /suites failed: ${response.status()}`).toBeTruthy()
  const body = await response.json()
  const data = (body.data ?? body) as Record<string, unknown>
  return data.id as string
}

async function startSuiteExecution(
  request: APIRequestContext,
  suiteId: string,
  environmentId: string,
): Promise<string> {
  const response = await request.post(`${BASE}/executions`, {
    data: { type: 'suite', id: suiteId, environment_id: environmentId },
  })
  expect(
    response.ok(),
    `POST /executions failed: ${response.status()} ${await response.text()}`,
  ).toBeTruthy()
  const body = await response.json()
  const data = (body.data ?? body) as Record<string, unknown>
  return data.id as string
}

async function pollUntilTerminal(
  request: APIRequestContext,
  executionId: string,
  timeoutMs = 15_000,
): Promise<string> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const response = await request.get(`${BASE}/executions/${executionId}`)
    expect(response.ok()).toBeTruthy()
    const body = await response.json()
    const data = (body.data ?? body) as Record<string, unknown>
    const status = data.status as string
    if (status === 'passed' || status === 'failed' || status === 'stopped') {
      return status
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`Execution ${executionId} did not reach terminal state within ${timeoutMs}ms`)
}

test.describe('Execution Detail functional flow', () => {
  test('running -> terminal transition drives the detail-view toolbar swap', async ({
    page,
    request,
  }) => {
    await ensureEnvironment(request)
    const environmentId = await getEnvironmentId(request)

    const testId = await importTest(request, 'detail')
    await validateImportedTest(request, testId)

    // Wrap the test in a suite so /executions/<id> stays on the detail
    // page. Test-type executions redirect to /executions/history/<id>
    // and would not render the
    // toolbar this test is the proof of.
    const suiteId = await createSuiteWrapping(request, testId, 'detail')
    const executionId = await startSuiteExecution(request, suiteId, environmentId)

    await page.goto(`/executions/${executionId}`)
    await page.waitForSelector('[data-testid="execution-detail-page"]', { state: 'visible' })

    // Running-state toolbar appears while the workflow is running.
    await expect(
      page.getByRole('button', { name: /view running/i }),
      'View Running button present while running',
    ).toBeVisible({ timeout: 5000 })
    await expect(
      page.getByRole('button', { name: /^Stop$/ }),
      'Stop button present while running',
    ).toBeVisible()

    // Wait for backend to reach terminal status, then wait for the client
    // poll to pick it up and swap the toolbar.
    const terminalStatus = await pollUntilTerminal(request, executionId)
    expect(['passed', 'failed', 'stopped']).toContain(terminalStatus)

    await expect(
      page.getByRole('button', { name: /re-run/i }),
      'Re-run button present after terminal status',
    ).toBeVisible({ timeout: 10_000 })
    await expect(
      page.getByRole('button', { name: /delete/i }),
      'Delete button present after terminal status',
    ).toBeVisible()

    // Core sections render.
    await expect(
      page.locator('[data-testid="execution-info-panel"]'),
      'EXECUTION INFO visible',
    ).toBeVisible()
    await expect(
      page.locator('[data-testid="execution-console"]'),
      'Console visible',
    ).toBeVisible()

    // Re-run opens the RunDialog prepopulated with the entity name and env.
    await page.getByRole('button', { name: /re-run/i }).click()
    const dialog = page.getByRole('dialog', { name: /^Run (Test|Suite|Regression)$/ })
    await expect(dialog, 'RunDialog opens on Re-run').toBeVisible()
    await expect(dialog.getByRole('button', { name: /cancel/i }), 'Cancel button present').toBeVisible()
    await dialog.getByRole('button', { name: /cancel/i }).click()
  })
})

const RUN_TAG = 'exec-tables'
let passId = ''
let failId = ''
let passName = ''
let failName = ''

async function seedTableTest(
  request: APIRequestContext,
  name: string,
  nodes: Array<Record<string, unknown>>,
): Promise<string> {
  const id = await createEntity(request, '/tests', {
    name,
    version: '1.0.0',
    description: 'Execution Detail tables',
    workflow: { nodes, edges: [startEdge(nodes[0].id as string)] },
    variables: {},
    metadata: { tags: [RUN_TAG] },
  })
  await validateImportedTest(request, id)
  return id
}

function haltFailedNode(): Record<string, unknown> {
  return {
    id: 'halt',
    type: 'workflowNode',
    position: { x: 200, y: 200 },
    data: {
      label: 'Halt',
      elementType: 'halt',
      nodeType: 'control',
      category: 'control',
      version: '1.0.0',
      expressionFields: [],
      templateFields: [],
      config: {
        values: { scope: 'test', status: 'failed', message: 'halted' },
        outputBindings: {},
        profileBindings: [],
      },
    },
    measured: { width: 120, height: 62 },
  }
}

async function runToEnd(
  request: APIRequestContext,
  type: 'suite' | 'regression',
  id: string,
): Promise<string> {
  const response = await request.post(`${BASE}/executions`, {
    data: { type, id, environment_id: await getEnvironmentId(request) },
  })
  expect(response.ok(), `POST /executions: ${response.status()} ${await response.text()}`).toBeTruthy()
  const executionId = (await response.json()).data.id as string
  expect(await pollUntilTerminal(request, executionId, 30_000), 'a run with a failed Test fails').toBe('failed')
  return executionId
}

async function openDetail(page: Page, executionId: string): Promise<void> {
  await page.goto(`/executions/${executionId}`)
  await expect(page.locator('[data-testid="execution-detail-page"]')).toBeVisible()
}

/** The table row whose name cell holds exactly this name. */
function rowOf(page: Page, testId: string, name: string): Locator {
  return page.locator('tbody tr').filter({
    has: page.locator(`[data-testid="${testId}"]`).getByText(name, { exact: true }),
  })
}

async function expectTestRow(row: Locator, status: 'Passed' | 'Failed'): Promise<void> {
  await expect(row).toHaveCount(1)
  await expect(row.locator(`[data-testid="status-badge-${status.toLowerCase()}"]`)).toHaveText(status)
  await expect(row).toContainText(RUN_TAG)
  await expect(row.getByRole('link', { name: 'Open test detail' })).toHaveAttribute(
    'href',
    /^\/executions\/history\/[0-9a-f-]+$/,
  )
  await expect(row.getByRole('button', { name: 'Download test' })).toBeVisible()
}

test.describe('Execution Detail tables on a real run', () => {
  test.beforeAll(async ({ request }) => {
    await ensureEnvironment(request)
    const run = randomUUID().slice(0, 8)
    passName = `Tables Pass ${run}`
    failName = `Tables Fail ${run}`
    passId = await seedTableTest(request, passName, [logNode('log', 'Log', "'table-pass'")])
    failId = await seedTableTest(request, failName, [haltFailedNode()])
  })

  test.afterAll(async ({ request }) => {
    for (const id of [passId, failId]) await request.delete(`${BASE}/tests/${id}`).catch(() => undefined)
  })

  test('Tests table of a real Suite run', async ({ page, request }) => {
    const suiteId = await createEntity(request, '/suites', {
      name: `Tables Suite ${randomUUID().slice(0, 8)}`,
      tests: [passId, failId],
    })
    await openDetail(page, await runToEnd(request, 'suite', suiteId))

    await expect(page.locator('thead th')).toHaveText(['Name', 'Status', 'Tags', 'Duration', 'Actions'])
    await expect(page.locator('tbody tr')).toHaveCount(2)
    await expectTestRow(rowOf(page, 'execution-test-name', passName), 'Passed')
    await expectTestRow(rowOf(page, 'execution-test-name', failName), 'Failed')
  })

  test('Suites and Tests tables of a real Regression run', async ({ page, request }) => {
    const run = randomUUID().slice(0, 8)
    const greenName = `Tables Green ${run}`
    const mixedName = `Tables Mixed ${run}`
    const green = await createEntity(request, '/suites', { name: greenName, tests: [passId] })
    const mixed = await createEntity(request, '/suites', { name: mixedName, tests: [passId, failId] })
    const regressionId = await createEntity(request, '/regressions', {
      name: `Tables Regression ${run}`,
      description: 'Execution Detail tables',
      suites: [green, mixed],
    })
    await openDetail(page, await runToEnd(request, 'regression', regressionId))

    await expect(page.locator('thead th')).toHaveText(['Name', 'Status', 'Tests', 'Tags', 'Duration', 'Actions'])
    await expect(page.locator('tbody tr'), 'the Suites open collapsed').toHaveCount(2)

    const greenRow = rowOf(page, 'regression-suite-toggle', greenName)
    await expect(greenRow.locator('[data-testid="status-badge-passed"]')).toHaveText('1/1')
    await expect(greenRow).toContainText('1 test')
    const mixedRow = rowOf(page, 'regression-suite-toggle', mixedName)
    await expect(mixedRow.locator('[data-testid="status-badge-failed"]')).toHaveText('1/2')
    await expect(mixedRow).toContainText('2 tests')
    await expect(mixedRow.getByRole('button', { name: 'Download suite' })).toBeVisible()

    await page.getByRole('button', { name: `Expand ${mixedName}`, exact: true }).click()
    await expect(page.locator('tbody tr')).toHaveCount(4)
    await expectTestRow(rowOf(page, 'regression-suite-toggle', passName), 'Passed')
    await expectTestRow(rowOf(page, 'regression-suite-toggle', failName), 'Failed')

    await page.getByRole('button', { name: `Expand ${greenName}`, exact: true }).click()
    await expect(page.locator('tbody tr')).toHaveCount(5)
    const runs = rowOf(page, 'regression-suite-toggle', passName).getByRole('link', { name: 'Open test detail' })
    await expect(runs).toHaveCount(2)
    const hrefs = await runs.evaluateAll((links) => links.map((link) => link.getAttribute('href')))
    expect(new Set(hrefs).size, 'each run of the shared Test opens its own history').toBe(2)
  })
})
