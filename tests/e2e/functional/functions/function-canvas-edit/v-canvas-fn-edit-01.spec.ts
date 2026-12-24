/** V-CANVAS-FN-EDIT-01: Edit inside a drilled-in local Function persists through Save/reload (REQ-3.1.1.4). */

import { randomUUID } from 'node:crypto'
import { test, expect, type Page, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad, dragPaletteItemToCanvas, waitForViewportSettled } from '../../../helpers/canvas'
import { BACKEND_PORT } from '../../../helpers/config'
import { configSheet, openNodeSheet } from '../../../helpers/workbench'
import { setStringParam } from '../../../helpers/param-config'
import fs from 'fs'
import path from 'path'

const BASE = `http://localhost:${BACKEND_PORT}`

function loadFixture(): Record<string, unknown> {
  const fixture = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture.json'), 'utf-8'))
  return { ...fixture, name: `V-CANVAS-FN-EDIT-01 ${Date.now()}-${randomUUID().slice(0, 6)}` }
}

async function seedFixture(request: APIRequestContext): Promise<string> {
  const resp = await request.post(`${BASE}/tests`, { data: loadFixture() })
  const body = await resp.json().catch(() => null)
  expect(body?.success === true, `POST /tests failed: ${resp.status()} - ${JSON.stringify(body)}`).toBeTruthy()
  return body.data.id
}

async function openTest(page: Page, testId: string) {
  await page.request.delete(`${BASE}/workbench/session`).catch(() => {})
  await page.goto(`/workbench?editTest=${testId}`)
  await page.evaluate(() => localStorage.clear())
  await page.goto(`/workbench?editTest=${testId}`)
  await waitForCanvasLoad(page)
}

async function clickSaveAndWaitClean(page: Page) {
  const saveBtn = page.locator('[data-testid="toolbar-save-button"]')
  await expect(saveBtn).toBeEnabled({ timeout: 10_000 })
  await saveBtn.click()
  await expect(saveBtn).toBeDisabled({ timeout: 10_000 })
}

test.describe('V-CANVAS-FN-EDIT-01: edit inside drilled-in Function persists', () => {
  test('drop plugin, save, reload, drill back - inner Log survives', async ({ page, request }) => {
    const testId = await seedFixture(request)
    await openTest(page, testId)

    // Drill in via the glyph.
    const outer = page.locator('[data-testid="workflow-node-fn-1"]')
    await expect(outer).toBeVisible()
    await outer.locator('[data-testid="node-dig-in"]').click()

    // Inner canvas is empty.
    const onboardingHint = page.locator('[data-testid="onboarding-hint"]')
    await expect(onboardingHint).toBeVisible()
    await expect(onboardingHint).toHaveText('Drag a Block from the palette or press Ctrl+Space.', { useInnerText: true })

    // Drop a Log plugin BELOW the start-node so the canvas proximity check auto-connects it via a start-node -> Log edge.
    await waitForViewportSettled(page)
    const canvas = page.locator('[data-testid="workflow-canvas"]')
    const canvasBox = await canvas.boundingBox()
    expect(canvasBox).toBeTruthy()
    const startNode = page.locator('[data-testid="start-node"]')
    await expect(startNode).toBeVisible()
    const startBox = await startNode.boundingBox()
    expect(startBox).toBeTruthy()
    // Coordinates are relative to the canvas's top-left corner.
    await dragPaletteItemToCanvas(page, 'log', {
      x: Math.round(startBox!.x + startBox!.width / 2 - canvasBox!.x),
      y: Math.round(startBox!.y + startBox!.height + 30 - canvasBox!.y),
    })

    // The dropped Log node appears inside Function_1.
    const innerLog = page.locator('[data-testid^="workflow-node-"][data-nodetype="plugin"]')
    await expect(innerLog).toHaveCount(1)

    // Fill in the inner Log's required `message` so save passes the
    // REQUIRED_PARAM_MISSING validator.
    await innerLog.locator('button').first().dispatchEvent('click')
    await openNodeSheet(page, innerLog)
    // A literal string message edits through the shared "Edit value" sheet.
    await setStringParam(configSheet(page), page, 'message', 'hi')
    await configSheet(page).getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.locator('[data-testid="param-expand-message"]')).toHaveCount(0)

    // Save the Test.
    await clickSaveAndWaitClean(page)

    // Reload: a full page reload of /workbench with the same editTest restores the Test from disk.
    await openTest(page, testId)

    await expect(outer).toBeVisible()
    await outer.locator('[data-testid="node-dig-in"]').click()

    // Inner Log persisted.
    await expect(page.locator('[data-testid^="workflow-node-"][data-nodetype="plugin"]')).toHaveCount(1)

    // Pop back to root - inner Log stays in storage (non-destructive).
    await page.locator('[data-testid="breadcrumb-back-arrow"]').click()
    await expect(outer).toBeVisible()

    // Drill back in once more and verify the Log node is still present.
    await outer.locator('[data-testid="node-dig-in"]').click()
    await expect(page.locator('[data-testid^="workflow-node-"][data-nodetype="plugin"]')).toHaveCount(1)
  })
})
