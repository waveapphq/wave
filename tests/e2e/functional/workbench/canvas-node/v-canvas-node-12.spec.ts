/** V-CANVAS-NODE-12: the settings window of a running Block is read-only. */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { delayNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { openBlockSheet, selectEnvironment } from '../../../helpers/workbench'

const DELAY = 'v-canvas-node-12-delay'
let testId = ''

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
  const resp = await request.post(`${BACKEND_URL}/tests`, {
    data: {
      name: `V-CANVAS-NODE-12 ${Date.now()}`,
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

test('S1: the window of a running Delay shows READ-ONLY and no Save', async ({ page }) => {
  await openTest(page, testId)
  const node = page.locator(`[data-testid="workflow-node-${DELAY}"]`)
  const badge = node.locator('[data-testid="node-run-state-badge"]')
  const status = page.locator('[data-testid="workflow-status"]')
  await expect(node).toBeVisible()
  await expect(badge, 'no run state before the run').toHaveCount(0)

  await selectEnvironment(page)
  await page.locator('[data-testid="run-button"]').click()
  await expect(badge, 'the Delay runs').toHaveText('RUNNING', { timeout: 30_000 })

  const sheet = await openBlockSheet(page, DELAY)
  await expect(sheet.locator('[data-testid="element-config-read-only-pill"]')).toHaveText('READ-ONLY', {
    useInnerText: true,
  })
  await expect(sheet.getByRole('button', { name: 'Save', exact: true }), 'no Save').toHaveCount(0)
  await expect(sheet.getByRole('button', { name: 'Cancel', exact: true }), 'no Cancel').toHaveCount(0)
  await expect(sheet.locator('[data-testid="element-description-input"]'), 'the form is frozen').toBeDisabled()
  const close = sheet.getByRole('button', { name: 'Close', exact: true }).filter({ hasText: 'Close' })
  await expect(close, 'the footer offers Close').toBeVisible()
  expect(await badge.textContent(), 'the Delay still ran at every check').toBe('RUNNING')

  await close.click()
  await expect(sheet).toHaveCount(0)
  await expect(status).toHaveAttribute('data-status', 'passed', { timeout: 30_000 })
})
