/** V-CANVAS-NODE-05: a running Block shows RUNNING and a pulsing blue ring (REQ-3.2.2.16). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { delayNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { selectEnvironment } from '../../../helpers/workbench'
import { RING_COLOR, expectRing, runRing } from '../../../helpers/run-ring'

const DELAY = 'v-canvas-node-05-delay'
let testId = ''

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
  const resp = await request.post(`${BACKEND_URL}/tests`, {
    data: {
      name: `V-CANVAS-NODE-05 ${Date.now()}`,
      version: '1.0.0',
      workflow: { nodes: [delayNode(DELAY, 'Delay', 5000)], edges: [startEdge(DELAY)] },
      variables: {},
    },
  })
  expect(resp.ok(), `POST /tests: ${resp.status()} ${await resp.text()}`).toBeTruthy()
  testId = (await resp.json()).data.id
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => {})
  await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => {})
})

test('S1: a running Delay shows RUNNING and the pulsing ring until it ends', async ({ page }) => {
  await openTest(page, testId)
  const node = page.locator(`[data-testid="workflow-node-${DELAY}"]`)
  const badge = node.locator('[data-testid="node-run-state-badge"]')
  const status = page.locator('[data-testid="workflow-status"]')
  await expect(node).toBeVisible()
  await expect(badge, 'no run state before the run').toHaveCount(0)
  await expect(node).not.toHaveClass(/animate-execution-pulse/)

  await selectEnvironment(page)
  await page.locator('[data-testid="run-button"]').click()

  await expect(badge, 'the Delay runs').toHaveText('RUNNING', { timeout: 30_000 })
  await expectRing(page, DELAY, 2, RING_COLOR.running)
  await expect(runRing(page, DELAY), 'the ring pulses').toHaveCSS('animation-name', 'execution-pulse')

  await expect(status).toHaveAttribute('data-status', 'passed', { timeout: 30_000 })
  await expect(badge, 'the Delay ended').toHaveText('PASS')
  await expect(runRing(page, DELAY), 'the pulse ends with the run').toHaveCSS('animation-name', 'none')
})
