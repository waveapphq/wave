/** A tab that came to the Workbench for a run that already ended goes on to its history; a tab that did not come for it stays (REQ-3.2.1.1). */

import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_PORT, E2E_ENV_NAME, ensureEnvironment } from '../../../helpers/config'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import fs from 'fs'
import path from 'path'
import { pollFor } from '../../../helpers/poll'
import { openWorkbenchFollowing } from '../../../helpers/tracked-run'

const BASE = `http://localhost:${BACKEND_PORT}`

const HISTORY_FIXTURE_PATH = path.resolve(
  __dirname,
  '..',
  'historical-test-canvas',
  'fixture.json',
)

function loadPassingFixture(): Record<string, unknown> {
  const raw = fs.readFileSync(HISTORY_FIXTURE_PATH, 'utf-8')
  return JSON.parse(raw)
}

/** Tiny halt-with-skip workflow: a single Halt control with scope=test, status=skipped so the tracked run finishes with status=skipped. */
function buildHaltSkipFixture(): Record<string, unknown> {
  // `_find_entry_points` (backend/.../workbench/graph.py:49) only returns nodes whose incoming edge starts at the implicit `start-node`.
  return {
    name: `Halt Skip ${Date.now()}`,
    version: '1.0.0',
    description: 'Halt with status=skipped to exercise the terminal-redirect path.',
    workflow: {
      nodes: [
        {
          id: 'halt-skip',
          type: 'workflowNode',
          position: { x: 400, y: 100 },
          data: {
            label: 'Halt',
            elementType: 'halt',
            nodeType: 'control',
            category: 'flow',
            version: '1.0.0',
            description: 'Halt (skip)',
            hasNewerVersion: false,
            expressionFields: [],
            templateFields: [],
            config: {
              values: {
                scope: 'test',
                status: 'skipped',
                message: 'e2e-halt-skip',
              },
              outputBindings: {},
              profileBindings: [],
            },
          },
          measured: { width: 120, height: 62 },
        },
      ],
      edges: [
        {
          id: 'e-start-halt',
          source: 'start-node',
          target: 'halt-skip',
          type: 'default',
        },
      ],
    },
  }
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

async function importTest(
  request: APIRequestContext,
  payload: Record<string, unknown>,
): Promise<string> {
  const response = await request.post(`${BASE}/tests`, { data: payload })
  expect(response.ok(), `POST /tests failed: ${response.status()}`).toBeTruthy()
  const body = await response.json()
  const data = (body.data ?? body) as Record<string, unknown>
  return data.id as string
}

async function startExecution(
  request: APIRequestContext,
  testId: string,
  environmentId: string,
): Promise<string> {
  const response = await request.post(`${BASE}/executions`, {
    data: { type: 'test', id: testId, environment_id: environmentId },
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
  timeoutMs = 20_000,
): Promise<string> {
  return pollFor(async () => {
    const response = await request.get(`${BASE}/executions/${executionId}`)
    expect(response.ok()).toBeTruthy()
    const body = await response.json()
    const data = (body.data ?? body) as Record<string, unknown>
    const status = data.status as string
    if (['passed', 'failed', 'stopped', 'skipped'].includes(status)) {
      return status
    }
    return undefined
  }, { timeout: timeoutMs, intervals: [200], message: `Execution ${executionId} did not reach terminal state within ${timeoutMs}ms` })
}

async function assertWorkbenchRedirectsToHistory(page: Page, executionId: string): Promise<void> {
  await openWorkbenchFollowing(page, executionId)
  // The way there: /workbench, whose navigation names the run -> /executions/<execId> -> /executions/history/<execId>.
  await expect(page, 'the Workbench sends the tab of a fast-completing run to its history canvas')
    .toHaveURL(new RegExp(`/executions/history/${executionId}$`), { timeout: 15_000 })
  await expect(page.locator('[data-testid="workbench-page"]')).toBeVisible()
  await expect(page.locator('[data-testid="workbench-page"]')).toHaveAttribute('data-mode', 'history')
}

test.describe('tracked-session terminal redirect from /workbench', () => {
  test('fast-completing passed run redirects to history', async ({ page, request }) => {
    await ensureEnvironment(request)
    const environmentId = await getEnvironmentId(request)
    const testId = await importTest(request, {
      ...loadPassingFixture(),
      name: `Terminal Redirect Passed ${Date.now()}`,
    })
    const executionId = await startExecution(request, testId, environmentId)
    const terminal = await pollUntilTerminal(request, executionId)
    expect(['passed', 'failed', 'stopped']).toContain(terminal)

    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await expect(page.getByTestId('workflow-status'), 'a tab that did not come for the run opens the plain Workbench').toHaveAttribute('data-status', 'idle')
    await expect(page).toHaveURL(/\/workbench$/)

    await assertWorkbenchRedirectsToHistory(page, executionId)
  })

  test('halt-with-skip run also redirects to history', async ({ page, request }) => {
    // Asserts the full contract: halt(scope=test, status=skipped) settles the execution as `skipped` AND the Workbench redirect path handles that terminal status the same way as `passed`.
    await ensureEnvironment(request)
    const environmentId = await getEnvironmentId(request)
    const testId = await importTest(request, buildHaltSkipFixture())
    const executionId = await startExecution(request, testId, environmentId)
    const terminal = await pollUntilTerminal(request, executionId)
    expect(terminal, 'halt(scope=test, status=skipped) settles the run as skipped').toBe('skipped')

    await assertWorkbenchRedirectsToHistory(page, executionId)
  })
})
