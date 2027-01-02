/** V-CANVAS-NODE-RUNSTATE-RING: a run state is a ring outside the Block, and its text never moves (REQ-3.2.2.16, CANVAS-81). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { createValidTest, delayNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { storedNode } from '../../../helpers/entry-behavior'
import { selectEnvironment } from '../../../helpers/workbench'
import {
  RING_COLOR,
  blockCard,
  cardLayout,
  expectNoRing,
  expectRing,
  pausedAmber,
  runRing,
} from '../../../helpers/run-ring'
import { randomUUID } from 'node:crypto'

const RESTART = 'runstate-restart'
const NAME = 'Restart'
const DESCRIPTION = 'Restart the service remotely'
let testId = ''

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
  const restart = delayNode(RESTART, NAME, 4000, { x: 200, y: 200 })
  ;(restart.data as Record<string, unknown>).description = DESCRIPTION
  testId = await createValidTest(request, {
    name: `V-CANVAS-NODE-RUNSTATE-RING ${Date.now()}-${randomUUID().slice(0, 4)}`,
    nodes: [restart],
    edges: [startEdge(RESTART)],
  })
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
})

async function toggleBreakpoint(page: Page, nodeId: string): Promise<void> {
  await blockCard(page, nodeId).click({ button: 'right' })
  const menu = page.locator('[role="menu"]')
  await expect(menu).toBeVisible()
  await menu.getByText('Toggle Breakpoint', { exact: true }).click()
  await expect(menu).not.toBeVisible()
  await expect(blockCard(page, nodeId).locator('[data-testid="node-breakpoint-dot"]')).toBeVisible()
}

async function selectRestart(page: Page): Promise<void> {
  await page.locator(`[data-testid="workflow-node-body-${RESTART}"]`).click()
  await expect(blockCard(page, RESTART)).toHaveAttribute('data-selected', 'true')
}

test('Restart keeps its text in place idle, paused, running and passed while a ring outside the card shows the state', async ({
  page,
  request,
}) => {
  const seeded = await storedNode(request, testId, RESTART)
  expect(seeded.data.description, 'the seed carries the description').toBe(DESCRIPTION)
  expect(seeded.width, 'the seed stores no width, so Restart draws at its minimum').toBeUndefined()

  await openTest(page, testId)
  const card = blockCard(page, RESTART)
  const badge = card.locator('[data-testid="node-run-state-badge"]')
  const status = page.locator('[data-testid="workflow-status"]')
  await toggleBreakpoint(page, RESTART)
  await expectNoRing(page, RESTART)
  const idle = await cardLayout(page, RESTART, NAME)
  expect(idle.descriptionLines, 'idle, the description takes two lines at the minimum width').toHaveLength(2)

  await selectEnvironment(page)
  await page.locator('[data-testid="debug-button"]').click()
  await expect(status).toHaveAttribute('data-status', 'paused', { timeout: 30_000 })
  await expect(card).toHaveAttribute('data-paused', 'true')

  // CANVAS-81: a paused Block shows a 3 px amber ring outside the card.
  await expectRing(page, RESTART, 3, await pausedAmber(page))
  expect(await cardLayout(page, RESTART, NAME), 'paused, the text sits and breaks as idle').toEqual(idle)
  await selectRestart(page)
  await expect(card, 'a paused Block shows no selection halo').toHaveCSS('outline-style', 'none')

  await page.locator('[data-testid="action-continue-button"]').click()
  await expect(badge, 'Restart runs').toHaveText('RUNNING', { timeout: 30_000 })
  await expectRing(page, RESTART, 2, RING_COLOR.running)
  await expect(runRing(page, RESTART), 'the running pulse animates the ring').toHaveCSS('animation-name', 'execution-pulse')
  await expect(card, 'the card itself does not pulse').toHaveCSS('animation-name', 'none')
  expect(await cardLayout(page, RESTART, NAME), 'running, the text sits and breaks as idle').toEqual(idle)

  await expect(status).toHaveAttribute('data-status', 'passed', { timeout: 30_000 })
  await expect(badge, 'Restart passed').toHaveText('PASS')
  await expectRing(page, RESTART, 2, RING_COLOR.success)
  await expect(runRing(page, RESTART), 'the pulse ends with the run').toHaveCSS('animation-name', 'none')
  expect(await cardLayout(page, RESTART, NAME), 'passed, the text sits and breaks as idle').toEqual(idle)

  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } })
  await selectRestart(page)
  await expect(card, 'a selected Block shows its halo').toHaveCSS('outline-style', 'dashed')
  const halo = await card.evaluate((el) => Number.parseFloat(getComputedStyle(el).outlineOffset))
  expect(halo, 'the halo sits outside the 2 px ring').toBeGreaterThan(2)
})
