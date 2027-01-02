/** V-FN-REGRESSION-GUARDS: Guards that don't naturally belong on a specific lifecycle wireframe. */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad, dragSourceToCanvas, expandPalette } from '../../../helpers/canvas'
import { BACKEND_PORT } from '../../../helpers/config'
import { randomUUID } from 'node:crypto'

const BASE = `http://localhost:${BACKEND_PORT}`

async function openWorkbench(page: Page, testId: string) {
  await page.request.delete(`${BASE}/workbench/session`).catch(() => {})
  await page.goto(`/workbench?editTest=${testId}`)
  await page.evaluate(() => localStorage.clear())
  await page.goto(`/workbench?editTest=${testId}`)
  await waitForCanvasLoad(page)
}

test.describe('V-FN-REGRESSION-GUARDS', () => {

  test('Ctrl+A then Delete removes all selected nodes (regression guard)', async ({
    request,
    page,
  }) => {
    // Delete goes through the global workbench shortcut bag, so Ctrl+A then Delete
    // works wherever focus is.
    const seedResp = await request.post(`${BASE}/tests`, {
      data: {
        name: `V-FN-REGRESSION delete ${Date.now()}-${randomUUID().slice(0, 4)}`,
        version: '1.0.0',
        description: 'regression guard - Ctrl+A + Delete',
        workflow: { nodes: [], edges: [] },
        variables: {},
        metadata: {},
      },
    })
    expect(seedResp.ok()).toBeTruthy()
    const testId = (await seedResp.json()).data.id
    await openWorkbench(page, testId)

    // Drop two local Functions on the canvas so we have something to
    // select-all + delete.
    await expandPalette(page)
    const newFnBtn = page.locator('[data-testid="palette-new-block-button"]')
    const canvas = page.locator('[data-testid="workflow-canvas"]')
    const box = await canvas.boundingBox()
    expect(box).toBeTruthy()
    await dragSourceToCanvas(page, newFnBtn, { x: box!.width * 0.3, y: box!.height * 0.4 })
    await dragSourceToCanvas(page, newFnBtn, { x: box!.width * 0.6, y: box!.height * 0.4 })

    const nodes = page.locator('[data-testid^="workflow-node-"][data-nodetype="function"]')
    await expect(nodes).toHaveCount(2)

    // Focus the canvas (not the React Flow inner wrapper), select-all,
    // then Delete.
    await canvas.click({ position: { x: 50, y: 50 } })
    const isMac = process.platform === 'darwin'
    await page.keyboard.press(`${isMac ? 'Meta' : 'Control'}+A`)
    await page.keyboard.press('Delete')

    await expect(nodes).toHaveCount(0, { timeout: 5_000 })
  })
})
