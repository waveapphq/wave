/** V-CANVAS-NODE-04: the validation alert badge, and the FAIL badge and red border of a failed run (REQ-3.2.2.16). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { dragPaletteItemToCanvas, waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_PORT, BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { startEdge } from '../../../helpers/fn-seed'
import { controlNode } from '../../../helpers/k8s-nodes'
import { resetRun, selectEnvironment } from '../../../helpers/workbench'

async function dropHttpWithoutUrl(page: Page) {
  const canvas = page.locator('[data-testid="workflow-canvas"]')
  const cb = await canvas.boundingBox()
  await dragPaletteItemToCanvas(page, 'http', { x: cb!.width / 2, y: cb!.height / 2 })
  return page.locator('[data-testid^="workflow-node-"][data-nodetype]').first()
}

test.describe('V-CANVAS-NODE-04: validation alert badge (structural)', () => {
  test.beforeEach(async ({ page }) => {
    await page.request.delete(`http://localhost:${BACKEND_PORT}/workbench/session`).catch(() => {})
    await page.goto('/')
    await page.evaluate(() => localStorage.clear())
  })

  test('S1: alert badge renders for an HTTP node with no URL set', async ({ page }) => {
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    const node = await dropHttpWithoutUrl(page)
    await expect(node).toBeVisible()

    // HTTP Client requires `url`; an unset URL is a design-time validation issue.
    await expect(node.locator('[data-testid="node-validation-alert"]')).toBeVisible()
  })

  test('S2: alert sits inside the left cluster of the persistent status bar', async ({ page }) => {
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    const node = await dropHttpWithoutUrl(page)
    await expect(node).toBeVisible()

    const left = node.locator('[data-testid="node-status-bar-left"]')
    await expect(left).toBeVisible()
    await expect(left.locator('[data-testid="node-validation-alert"]')).toHaveCount(1)
  })

  test('S3: body uses bg-elevated (no execution bg tint)', async ({ page }) => {
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    const node = await dropHttpWithoutUrl(page)
    const bodyButton = node.locator('[data-testid^="workflow-node-body-"]')
    await expect(bodyButton).toBeVisible()
    await expect(bodyButton).toHaveClass(/bg-elevated/)
  })
})

test.describe('V-CANVAS-NODE-04: a failed Block', () => {
  const ASSERT = 'v-canvas-node-04-assert'
  let testId = ''

  test.beforeAll(async ({ request }) => {
    await ensureEnvironment(request)
    const resp = await request.post(`${BACKEND_URL}/tests`, {
      data: {
        name: `V-CANVAS-NODE-04 ${Date.now()}`,
        version: '1.0.0',
        workflow: {
          nodes: [
            controlNode({
              id: ASSERT,
              label: 'Assert',
              elementType: 'assert',
              category: 'flow',
              description: '',
              values: {
                assertions: [{ type: 'expression', expression: 'False', id: 'fails' }],
                mode: 'single',
                fail_current_scope: true,
              },
            }),
          ],
          edges: [startEdge(ASSERT)],
        },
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

  test('S4: a failing Assert shows FAIL and the red border until Reset', async ({ page }) => {
    await page.goto(`/workbench?editTest=${testId}`)
    await waitForCanvasLoad(page)
    const node = page.locator(`[data-testid="workflow-node-${ASSERT}"]`)
    const badge = node.locator('[data-testid="node-run-state-badge"]')
    const red = 'rgb(239, 68, 68)'
    await expect(node).toBeVisible()
    await expect(badge, 'no run state before the run').toHaveCount(0)

    await selectEnvironment(page)
    await page.locator('[data-testid="run-button"]').click()

    await expect(badge, 'the Assert failed').toHaveText('FAIL', { timeout: 30_000 })
    await expect(node, 'the border is red').toHaveCSS('border-top-color', red)
    await expect(page.locator('[data-testid="workflow-status"]')).toHaveAttribute('data-status', 'failed')

    await resetRun(page)
    await expect(badge, 'Reset clears the badge').toHaveCount(0)
    await expect(node, 'Reset clears the border').toHaveCSS('border-top-width', '0px')
  })
})
