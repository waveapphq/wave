/** V-CANVAS-LOADING-FUNCTIONAL: no Draft Workflow frame before a running Test's canvas, and no other Test's name or status while one opens (REQ-3.1.1.12.4, REQ-5.2.1.25). */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { apiPathMatcher, holdApiRoute } from '../../../helpers/api-route'
import { createValidTest, delayNode, logNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { clearSettledWorkbenchSession, resolveEnvironmentId } from '../../../helpers/k8s-run'
import { pollFor } from '../../../helpers/poll'
import { getActiveSessionId } from '../../../helpers/fixture-import'
import { selectEnvironment } from '../../../helpers/workbench'

const DELAY_ID = 'canvas-loading-delay'
const LOG_ID = 'canvas-loading-log'
const RUN_MS = 20_000

const createdTests: string[] = []
const createdSuites: string[] = []
const startedRuns: string[] = []

const runningNode = (page: Page) => page.locator(`[data-testid="workflow-node-${DELAY_ID}"]`)
const breadcrumbPath = (page: Page) => page.getByTestId('breadcrumb-path')
const workflowStatus = (page: Page) => page.getByTestId('workflow-status')

interface Frame {
  crumb: string
  status: string | null
  overlayReady: boolean
  nodes: number
}

/** Sample every painted frame of the Workbench chrome until stopFrames is called. */
const FRAME_RECORDER = (): void => {
  const w = window as unknown as { __frames: Frame[]; __recording: boolean }
  w.__frames = []
  w.__recording = true
  const tick = (): void => {
    if (!w.__recording) return
    const crumb = document.querySelector('[data-testid="canvas-breadcrumb"]')
    if (crumb) {
      const overlay = document.querySelector('[data-testid="canvas-loading-overlay"]')
      w.__frames.push({
        crumb: crumb.querySelector('[data-testid="breadcrumb-path"]')?.textContent ?? '',
        status: crumb.querySelector('[data-testid="workflow-status"]')?.getAttribute('data-status') ?? null,
        overlayReady: overlay?.classList.contains('opacity-0') ?? true,
        nodes: document.querySelectorAll('[data-testid^="workflow-node-"][data-nodetype]').length,
      })
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

async function startFrames(page: Page): Promise<void> {
  await page.evaluate(FRAME_RECORDER)
}

async function stopFrames(page: Page): Promise<Frame[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __frames: Frame[]; __recording: boolean }
    w.__recording = false
    return w.__frames
  })
}

/** Frames a person sees that are not the running Test: a Draft Workflow crumb, or an uncovered empty canvas. */
function draftFrames(frames: Frame[]): Frame[] {
  return frames.filter((frame) => frame.crumb.includes('Draft Workflow') || (frame.overlayReady && frame.nodes === 0))
}

async function seedDelayTest(request: APIRequestContext, label: string): Promise<{ id: string; name: string }> {
  const name = `Canvas loading ${label} ${randomUUID().slice(0, 8)}`
  const id = await createValidTest(request, {
    name,
    nodes: [delayNode(DELAY_ID, 'Delay', RUN_MS)],
    edges: [startEdge(DELAY_ID)],
  })
  createdTests.push(id)
  return { id, name }
}

async function startExecution(request: APIRequestContext, type: 'test' | 'suite', id: string): Promise<string> {
  const environmentId = await resolveEnvironmentId(request)
  const resp = await request.post(`${BACKEND_URL}/executions`, { data: { type, id, environment_id: environmentId } })
  expect(resp.ok(), `POST /executions: ${resp.status()} ${await resp.text()}`).toBeTruthy()
  const executionId = ((await resp.json()).data ?? {}).id as string
  startedRuns.push(executionId)
  return executionId
}

async function executionStatus(request: APIRequestContext, executionId: string): Promise<string> {
  const resp = await request.get(`${BACKEND_URL}/executions/${executionId}`)
  return (((await resp.json()).data ?? {}).status ?? '') as string
}

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
})

test.afterEach(async ({ request }) => {
  for (const id of startedRuns.splice(0)) await request.put(`${BACKEND_URL}/executions/${id}/stop`).catch(() => undefined)
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  for (const id of createdSuites.splice(0)) await request.delete(`${BACKEND_URL}/suites/${id}`).catch(() => undefined)
  for (const id of createdTests.splice(0)) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
})

test.describe('V-CANVAS-LOADING-FUNCTIONAL: the running Test opens behind the loading cover', () => {
  test('View Running on a running suite shows no Draft Workflow frame before the running Test', async ({ page, request }) => {
    await clearSettledWorkbenchSession(request)
    const seeded = await seedDelayTest(request, 'view-running')
    const suite = await request.post(`${BACKEND_URL}/suites`, {
      data: { name: `Canvas loading suite ${randomUUID().slice(0, 8)}`, tests: [seeded.id] },
    })
    expect(suite.ok(), `POST /suites: ${suite.status()}`).toBeTruthy()
    const suiteId = ((await suite.json()).data ?? {}).id as string
    createdSuites.push(suiteId)
    const executionId = await startExecution(request, 'suite', suiteId)

    await page.goto(`/executions/${executionId}`)
    const viewRunning = page.getByRole('button', { name: 'View Running' })
    await expect(viewRunning).toBeVisible({ timeout: 10_000 })

    await startFrames(page)
    await viewRunning.click()
    await expect(runningNode(page)).toBeVisible({ timeout: 15_000 })
    await expect(breadcrumbPath(page)).toContainText(seeded.name)
    const frames = await stopFrames(page)

    expect(frames.length, 'the Workbench painted while it opened').toBeGreaterThan(0)
    expect(draftFrames(frames), 'no frame shows Draft Workflow or an empty uncovered canvas').toEqual([])
    expect(await executionStatus(request, executionId), 'the suite still runs').toBe('running')
  })

  test('Re-run from the Executions list shows no Draft Workflow frame before the running Test', async ({ page, request }) => {
    await clearSettledWorkbenchSession(request)
    const quick = `Canvas loading rerun ${randomUUID().slice(0, 8)}`
    const testId = await createValidTest(request, {
      name: quick,
      nodes: [delayNode(DELAY_ID, 'Delay', 1_500)],
      edges: [startEdge(DELAY_ID)],
    })
    createdTests.push(testId)
    const first = await startExecution(request, 'test', testId)
    await pollFor(async () => {
      const status = await executionStatus(request, first)
      return ['passed', 'failed', 'stopped'].includes(status) ? status : undefined
    }, { timeout: 30_000, intervals: [250], message: 'the first run did not finish' })
    await clearSettledWorkbenchSession(request)

    await page.goto(`/executions?search=${encodeURIComponent(quick)}`)
    const row = page.getByTestId('execution-row').filter({ hasText: quick }).first()
    await expect(row).toBeVisible({ timeout: 10_000 })
    await row.getByRole('button', { name: `Re-run ${quick}`, exact: true }).click()
    const dialog = page.getByTestId('run-dialog-content')
    await expect(dialog).toBeVisible()

    await startFrames(page)
    await dialog.getByTestId('run-dialog-run').click()
    await expect(runningNode(page)).toBeVisible({ timeout: 15_000 })
    await expect(breadcrumbPath(page)).toContainText(quick)
    const frames = await stopFrames(page)

    expect(frames.length, 'the Workbench painted while it opened').toBeGreaterThan(0)
    expect(draftFrames(frames), 'no frame shows Draft Workflow or an empty uncovered canvas').toEqual([])
  })

  test('a reload during a live Workbench run shows no Draft Workflow frame before the running Test', async ({ page }) => {
    const seeded = await seedDelayTest(page.request, 'reload')
    await openTest(page, seeded.id)
    await selectEnvironment(page)
    await page.getByTestId('run-button').click()
    await expect(workflowStatus(page)).toHaveAttribute('data-status', 'running', { timeout: 15_000 })

    await page.addInitScript(FRAME_RECORDER)
    await page.reload()
    await expect(runningNode(page)).toBeVisible({ timeout: 15_000 })
    await expect(breadcrumbPath(page)).toContainText(seeded.name)
    const frames = await stopFrames(page)

    expect(frames.length, 'the Workbench painted while it opened').toBeGreaterThan(0)
    expect(draftFrames(frames), 'no frame shows Draft Workflow or an empty uncovered canvas').toEqual([])
    const sessionId = await getActiveSessionId(page)
    await page.request.post(`${BACKEND_URL}/workbench/${sessionId}/stop`)
    await clearSettledWorkbenchSession(page.request)
  })
})

test.describe('V-CANVAS-LOADING-FUNCTIONAL: the breadcrumb and status chip while a Test opens', () => {
  test('opening another Test from the Tests list shows a skeleton and its own status, never the previous Test', async ({
    page,
    request,
  }) => {
    const first = await createValidTest(request, {
      name: `Canvas loading first ${randomUUID().slice(0, 8)}`,
      nodes: [logNode(LOG_ID, 'Log', "'first'")],
      edges: [startEdge(LOG_ID)],
    })
    createdTests.push(first)
    const firstName = (((await (await request.get(`${BACKEND_URL}/tests/${first}`)).json()).data ?? {}).name ?? '') as string
    const second = await seedDelayTest(request, 'second')

    await openTest(page, first)
    await expect(breadcrumbPath(page)).toContainText(firstName)
    await expect(workflowStatus(page)).toHaveAttribute('data-status', 'idle')

    await page.goto(`/tests?search=${encodeURIComponent(second.name)}`)
    const row = page.getByTestId('test-row').filter({ hasText: second.name }).first()
    await expect(row).toBeVisible({ timeout: 10_000 })
    const release = await holdApiRoute(page, apiPathMatcher(`/tests/${second.id}`))

    await startFrames(page)
    await row.getByTestId('test-name').click()
    await expect(page.getByTestId('canvas-breadcrumb')).toBeVisible({ timeout: 10_000 })
    await expect(breadcrumbPath(page).locator('.skeleton'), 'the test segment is a skeleton while the Test loads').toBeVisible()
    await expect(breadcrumbPath(page)).not.toContainText(firstName)
    await expect(workflowStatus(page), 'the chip shows the loading Test idle status').toHaveAttribute('data-status', 'idle')

    release()
    await waitForCanvasLoad(page)
    await expect(breadcrumbPath(page)).toContainText(second.name)
    const frames = await stopFrames(page)

    expect(
      frames.filter((frame) => frame.crumb.includes(firstName)),
      'no frame shows the previous Test name',
    ).toEqual([])
    expect(
      frames.filter((frame) => frame.status !== 'idle'),
      'every frame shows the loading Test idle status',
    ).toEqual([])
  })
})
