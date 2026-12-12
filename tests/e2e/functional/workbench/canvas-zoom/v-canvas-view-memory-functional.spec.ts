/** V-CANVAS-VIEW-MEMORY: the view set by hand stays until a fit the person asks for (REQ-3.1.1.1, REQ-3.2.1.3). */

import { test, expect, type Locator, type Page, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import {
  readViewport,
  waitForCanvasEmptyState,
  waitForCanvasLoad,
  waitForViewportSettled,
  type CanvasViewport,
} from '../../../helpers/canvas'
import { createValidTest, localFunctionNode, logNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { digIn, dragNodeBy, holdsFor, popToBreadcrumbSegment, saveTest, selectEnvironment } from '../../../helpers/workbench'
import { randomUUID } from 'node:crypto'

const STEP_1 = 'view-step-1'
const STEP_2 = 'view-step-2'
const STEP_3 = 'view-step-3'
const HELPER = 'view-helper'
const INNER_A = 'view-inner-a'
const INNER_B = 'view-inner-b'
const INNER_C = 'view-inner-c'
const HOLD_MS = 1500

interface SeededTest {
  id: string
  name: string
}

const created: string[] = []
let shared: SeededTest = { id: '', name: '' }

/** Start, Step 1, Step 2, a Local Function Helper of two Logs, Step 3, in a chain. */
async function seedTest(request: APIRequestContext, label: string): Promise<SeededTest> {
  const name = `V-CANVAS-VIEW-MEMORY ${label} ${Date.now()}-${randomUUID().slice(0, 4)}`
  const helper = localFunctionNode(
    HELPER,
    'Helper',
    {
      nodes: [
        logNode(INNER_A, 'Inner A', "'inner a'", { x: 120, y: 100 }),
        logNode(INNER_B, 'Inner B', "'inner b'", { x: 440, y: 100 }),
      ],
      edges: [startEdge(INNER_A), { id: 'e-inner-a-b', source: INNER_A, target: INNER_B }],
    },
    { x: 120, y: 260 },
  )
  const id = await createValidTest(request, {
    name,
    nodes: [
      logNode(STEP_1, 'Step 1', "'step 1'", { x: 120, y: 100 }),
      logNode(STEP_2, 'Step 2', "'step 2'", { x: 440, y: 100 }),
      helper,
      logNode(STEP_3, 'Step 3', "'step 3'", { x: 440, y: 260 }),
    ],
    edges: [
      startEdge(STEP_1),
      { id: 'e-step-1-2', source: STEP_1, target: STEP_2 },
      { id: 'e-step-2-helper', source: STEP_2, target: HELPER },
      { id: 'e-helper-step-3', source: HELPER, target: STEP_3 },
    ],
  })
  created.push(id)
  return { id, name }
}

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
  shared = await seedTest(request, 'shared')
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  for (const id of created) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
})

const block = (page: Page, nodeId: string): Locator => page.locator(`[data-testid="workflow-node-${nodeId}"]`)
const pane = (page: Page): Locator => page.locator('[data-testid="workflow-canvas"] .react-flow__pane')
const sidebarLink = (page: Page, name: string): Locator =>
  page.getByTestId('sidebar').getByRole('link', { name, exact: true })

function isSameView(actual: CanvasViewport, expected: CanvasViewport): boolean {
  return (
    Math.abs(actual.x - expected.x) <= 1 &&
    Math.abs(actual.y - expected.y) <= 1 &&
    Math.abs(actual.zoom - expected.zoom) <= 0.002
  )
}

function expectSameView(actual: CanvasViewport, expected: CanvasViewport, what: string): void {
  expect(isSameView(actual, expected), `${what}: ${JSON.stringify({ actual, expected })}`).toBe(true)
}

/** Read the view on every frame for a while: a fit at any moment of it fails the check. */
async function expectViewHolds(page: Page, expected: CanvasViewport, what: string): Promise<void> {
  await holdsFor(page, HOLD_MS, async () => {
    expectSameView(await readViewport(page), expected, `${what} keeps the view set by hand`)
  })
}

/** A fit starts frames after the open, so wait for the view to leave the one set by hand. */
async function expectViewLeaves(page: Page, handView: CanvasViewport, what: string): Promise<void> {
  await expect
    .poll(async () => isSameView(await readViewport(page), handView), {
      message: `${what} fits instead of keeping the view set by hand`,
    })
    .toBe(false)
  await waitForViewportSettled(page)
}

/** Zoom out once with the zoom controls, then pan by dragging an empty spot of the pane. */
async function setViewByHand(page: Page): Promise<CanvasViewport> {
  const before = await readViewport(page)
  await page.getByRole('button', { name: 'Zoom Out', exact: true }).click()
  await waitForViewportSettled(page)
  const box = await pane(page).boundingBox()
  expect(box, 'the pane has a box').toBeTruthy()
  const x = box!.x + box!.width - 40
  const y = box!.y + 40
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 80, y + 50, { steps: 8 })
  await page.mouse.up()
  await waitForViewportSettled(page)
  const hand = await readViewport(page)
  expect(isSameView(hand, before), 'zooming out and panning by hand change the view').toBe(false)
  return hand
}

async function pressControlsFitView(page: Page): Promise<CanvasViewport> {
  await page.getByRole('button', { name: 'Fit View', exact: true }).click()
  await waitForViewportSettled(page)
  return readViewport(page)
}

/** The menu Fit View is a store request that starts frames later, so wait for its view to land. */
async function pickMenuFitView(page: Page, expected: CanvasViewport): Promise<void> {
  const box = await pane(page).boundingBox()
  await page.mouse.click(box!.x + box!.width - 40, box!.y + 40, { button: 'right' })
  const menu = page.locator('[role="menu"]')
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Fit View' }).click()
  await expect(menu).toHaveCount(0)
  await expect
    .poll(async () => isSameView(await readViewport(page), expected), {
      message: 'the canvas menu Fit View fits the Test as its first open did',
    })
    .toBe(true)
  await waitForViewportSettled(page)
}

async function toggleBreakpoint(page: Page, nodeId: string): Promise<void> {
  await block(page, nodeId).click({ button: 'right' })
  const menu = page.locator('[role="menu"]')
  await expect(menu).toBeVisible()
  await menu.getByText('Toggle Breakpoint', { exact: true }).click()
  await expect(menu).not.toBeVisible()
  await expect(block(page, nodeId).locator('[data-testid="node-breakpoint-dot"]')).toBeVisible()
}

async function stopPausedRun(page: Page): Promise<void> {
  await page.locator('[data-testid="action-stop-button"]').click()
  await expect(page.locator('[data-testid="stop-confirmation-dialog"]')).toBeVisible()
  await page.locator('[data-testid="stop-confirm-immediate"]').click()
}

test('drilling into a Function and back, a page change and back, and a save keep each view set by hand', async ({
  page,
  request,
}) => {
  const own = await seedTest(request, 'drill')
  await openTest(page, own.id)
  await expect(block(page, HELPER), 'the seed shows the Helper Function Block').toBeVisible()
  const testView = await setViewByHand(page)

  await digIn(page, HELPER)
  await expect(block(page, INNER_A), 'the Helper body opens').toBeVisible({ timeout: 10_000 })
  await expectViewLeaves(page, testView, 'the first open of the Function')
  const firstOpen = await readViewport(page)
  expectSameView(await pressControlsFitView(page), firstOpen, 'the first open of the Function fits its body')
  const functionView = await setViewByHand(page)

  await popToBreadcrumbSegment(page, own.name)
  await expect(block(page, STEP_1), 'the Test canvas shows again').toBeVisible()
  await expectViewHolds(page, testView, 'the return from the Function')

  await digIn(page, HELPER)
  await expect(block(page, INNER_A), 'the Helper body opens again').toBeVisible({ timeout: 10_000 })
  await expectViewHolds(page, functionView, 'a second open of the same Function')

  await popToBreadcrumbSegment(page, own.name)
  await expect(block(page, STEP_1)).toBeVisible()
  await expectViewHolds(page, testView, 'the second return from the Function')

  await page.locator('a[href="/tests"]').first().click()
  await expect(page.locator('[data-testid="tests-page"]'), 'the Tests page shows').toBeVisible()
  await sidebarLink(page, 'Workbench').click()
  await waitForCanvasLoad(page)
  await expect(block(page, STEP_1), 'the open Test is back on the canvas').toBeVisible()
  await expectViewHolds(page, testView, 'a page change and back to the Workbench')

  await dragNodeBy(page, STEP_3, { dx: 30, dy: 20 })
  await saveTest(page)
  await expectViewHolds(page, testView, 'a save')
})

test('a pause at a breakpoint, a step, Continue and a Run after a Stop while paused keep the view set by hand', async ({
  page,
}) => {
  const status = page.locator('[data-testid="workflow-status"]')
  await openTest(page, shared.id)
  await toggleBreakpoint(page, STEP_1)
  const testView = await setViewByHand(page)

  await selectEnvironment(page)
  await page.locator('[data-testid="debug-button"]').click()
  await expect(status).toHaveAttribute('data-status', 'paused', { timeout: 30_000 })
  await expect(block(page, STEP_1), 'the run pauses on Step 1').toHaveAttribute('data-paused', 'true')
  await expectViewHolds(page, testView, 'a pause at a breakpoint on a root Block')

  await page.locator('[data-testid="action-step-over-button"]').click()
  await expect(block(page, STEP_2), 'the step pauses on Step 2').toHaveAttribute('data-paused', 'true', {
    timeout: 30_000,
  })
  await expectViewHolds(page, testView, 'a step')

  await page.locator('[data-testid="action-continue-button"]').click()
  await expect(status).toHaveAttribute('data-status', 'passed', { timeout: 30_000 })
  await expectViewHolds(page, testView, 'Continue to the end of the run')

  await page.locator('[data-testid="debug-button"]').click()
  await expect(status).toHaveAttribute('data-status', 'paused', { timeout: 30_000 })
  await expect(block(page, STEP_1)).toHaveAttribute('data-paused', 'true')
  await expectViewHolds(page, testView, 'a second pause at the breakpoint')

  await stopPausedRun(page)
  await expect(status).toHaveAttribute('data-status', 'stopped', { timeout: 10_000 })
  await expectViewHolds(page, testView, 'a Stop while paused')

  await page.locator('[data-testid="run-button"]').click()
  await expect(status).toHaveAttribute('data-status', 'passed', { timeout: 30_000 })
  await expectViewHolds(page, testView, 'a Run after a Stop while paused')
})

test('both Fit View controls fit, and the first open after a close fits instead of the view set by hand', async ({
  page,
}) => {
  await openTest(page, shared.id)
  const firstOpen = await readViewport(page)

  await setViewByHand(page)
  expectSameView(await pressControlsFitView(page), firstOpen, 'the zoom controls Fit View fits the Test as its first open did')
  await setViewByHand(page)
  await pickMenuFitView(page, firstOpen)
  const testView = await setViewByHand(page)

  await page.locator('[data-testid="toolbar-close-button"]').click()
  await waitForCanvasEmptyState(page)
  await page.locator('a[href="/tests"]').first().click()
  await expect(page.locator('[data-testid="tests-page"]')).toBeVisible()
  await page.locator('[data-testid="search-input"] input').fill(shared.name)
  const nameCell = page.locator(`[data-testid="test-row"][data-row-id="${shared.id}"] [data-testid="test-name"]`)
  await expect(nameCell).toBeVisible()
  await nameCell.click()
  await waitForCanvasLoad(page)
  await expect(block(page, STEP_1), 'the reopened Test is on the canvas').toBeVisible()
  const reopened = await readViewport(page)
  expect(isSameView(reopened, testView), 'the reopened Test does not keep the view set before the close').toBe(false)
  expectSameView(reopened, firstOpen, 'the first open after a close fits the Test')
})

/** Start, Step 1, a Local Function Helper of three Logs, Step 3, in a chain. */
async function seedThreeInnerTest(request: APIRequestContext): Promise<SeededTest> {
  const name = `V-CANVAS-VIEW-MEMORY debug-inside ${Date.now()}-${randomUUID().slice(0, 4)}`
  const helper = localFunctionNode(
    HELPER,
    'Helper',
    {
      nodes: [
        logNode(INNER_A, 'Inner A', "'inner a'", { x: 120, y: 100 }),
        logNode(INNER_B, 'Inner B', "'inner b'", { x: 440, y: 100 }),
        logNode(INNER_C, 'Inner C', "'inner c'", { x: 760, y: 100 }),
      ],
      edges: [
        startEdge(INNER_A),
        { id: 'e-inner-a-b', source: INNER_A, target: INNER_B },
        { id: 'e-inner-b-c', source: INNER_B, target: INNER_C },
      ],
    },
    { x: 120, y: 260 },
  )
  const id = await createValidTest(request, {
    name,
    nodes: [logNode(STEP_1, 'Step 1', "'step 1'", { x: 120, y: 100 }), helper, logNode(STEP_3, 'Step 3', "'step 3'", { x: 440, y: 260 })],
    edges: [
      startEdge(STEP_1),
      { id: 'e-step-1-helper', source: STEP_1, target: HELPER },
      { id: 'e-helper-step-3', source: HELPER, target: STEP_3 },
    ],
  })
  created.push(id)
  return { id, name }
}

test('inside a Function, Step Over and Continue to a pause in the same Function keep the view set by hand', async ({
  page,
  request,
}) => {
  const status = page.locator('[data-testid="workflow-status"]')
  const own = await seedThreeInnerTest(request)
  await openTest(page, own.id)
  await digIn(page, HELPER)
  await expect(block(page, INNER_A), 'the Helper body opens').toBeVisible({ timeout: 10_000 })
  await toggleBreakpoint(page, INNER_A)
  await toggleBreakpoint(page, INNER_C)
  await popToBreadcrumbSegment(page, own.name)
  await expect(block(page, STEP_1), 'the Test canvas shows again').toBeVisible()

  await selectEnvironment(page)
  await page.locator('[data-testid="debug-button"]').click()
  await expect(status).toHaveAttribute('data-status', 'paused', { timeout: 30_000 })
  await expect(block(page, INNER_A), 'the run pauses on Inner A inside the Helper').toHaveAttribute('data-paused', 'true')
  const functionView = await setViewByHand(page)

  await page.locator('[data-testid="action-step-over-button"]').click()
  await expect(block(page, INNER_B), 'the step pauses on Inner B').toHaveAttribute('data-paused', 'true', { timeout: 30_000 })
  await expectViewHolds(page, functionView, 'a Step Over inside the Function')

  await page.locator('[data-testid="action-continue-button"]').click()
  await expect(block(page, INNER_C), 'Continue pauses on Inner C in the same Function').toHaveAttribute('data-paused', 'true', {
    timeout: 30_000,
  })
  await expectViewHolds(page, functionView, 'a Continue to a pause in the same Function')

  await page.locator('[data-testid="action-continue-button"]').click()
  await expect(status).toHaveAttribute('data-status', 'passed', { timeout: 30_000 })
})
