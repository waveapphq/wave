/** V-CANVAS-FN-INNER-CONFIG-01: Inner-Function plugin config modal opens, edits, persists (REQ-3.1.1.4). */

import { randomUUID } from 'node:crypto'
import { test, expect, type Page, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_PORT } from '../../../helpers/config'
import { configSheet, openBlockSheet } from '../../../helpers/workbench'
import fs from 'fs'
import path from 'path'

const BASE = `http://localhost:${BACKEND_PORT}`

function loadFixture(): Record<string, unknown> {
  const fixture = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture.json'), 'utf-8'))
  return { ...fixture, name: `V-CANVAS-FN-INNER-CONFIG-01 ${Date.now()}-${randomUUID().slice(0, 6)}` }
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

async function drillIn(page: Page) {
  await page.locator('[data-testid="workflow-node-fn-1"] [data-testid="node-dig-in"]').click()
  await expect(page.locator('[data-testid="workflow-node-inner-log"]')).toBeVisible()
}

async function openInnerLogConfig(page: Page) {
  const innerLog = page.locator('[data-testid="workflow-node-inner-log"]')
  // Select the node so the action cluster is interactive.
  await innerLog.locator('button').first().dispatchEvent('click')
  await openBlockSheet(page, 'inner-log')
}

test.describe('V-CANVAS-FN-INNER-CONFIG-01: inner-Function plugin config modal', () => {
  test('config modal opens with the inner Log values and persists edits', async ({ page, request }) => {
    const testId = await seedFixture(request)
    await openTest(page, testId)

    await drillIn(page)
    // Inner Block config opens: the gear click below must not no-op.
    await openInnerLogConfig(page)

    // ElementConfigModal is open with the inner Log's pre-seeded message.
    const messageField = page.locator('[data-testid="param-input-message"]')
    await expect(messageField).toBeVisible()
    const messageEditor = messageField.locator('.cm-content').first()
    await expect(messageEditor).toContainText("'hello before'")

    // Edit + save.
    await messageEditor.click()
    await page.keyboard.press('Control+a')
    await page.keyboard.type("'hello after'")
    await configSheet(page).getByRole('button', { name: 'Save', exact: true }).click()

    // Save the Test.
    const saveBtn = page.locator('[data-testid="toolbar-save-button"]')
    await expect(saveBtn).toBeEnabled()
    await saveBtn.click()
    await expect(saveBtn).toBeDisabled({ timeout: 10_000 })

    // Reload from scratch and drill back in.
    await openTest(page, testId)
    await drillIn(page)
    await openInnerLogConfig(page)

    const reopenedField = page.locator('[data-testid="param-input-message"]')
    await expect(reopenedField).toBeVisible()
    await expect(reopenedField.locator('.cm-content').first()).toContainText("'hello after'")
  })
})
