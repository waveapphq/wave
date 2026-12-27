/** V-DBG-PERSISTENCE-FUNCTIONAL: Debug - Persistence Semantics (REQ-3.2.1.2, REQ-3.2.2.1). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_PORT, ensureEnvironment } from '../../../helpers/config'
import { expectRuntimeOptions, setRuntimeOption } from '../../../helpers/runtime-options'
import fs from 'fs'
import path from 'path'

function loadFixture(): Record<string, unknown> {
  const raw = fs.readFileSync(path.resolve(__dirname, 'fixture-flat.json'), 'utf-8')
  const fixture = JSON.parse(raw)
  fixture.name = 'Debug - persistence m'
  return fixture
}

async function importAndNavigate(page: Page, fixture: Record<string, unknown>): Promise<string> {
  await page.request
    .delete(`http://localhost:${BACKEND_PORT}/workbench/session/`)
    .catch(() => {})
  await ensureEnvironment(page.request)

  const createResp = await page.request.post(`http://localhost:${BACKEND_PORT}/tests`, {
    data: fixture,
  })
  const body = await createResp.json().catch(() => null)
  expect(
    createResp.ok(),
    `POST /tests failed: ${createResp.status()} - ${JSON.stringify(body)}`,
  ).toBeTruthy()
  const testId = body.data?.id || body.id

  await page.goto(`/workbench?editTest=${testId}`)
  await page.evaluate(() => localStorage.clear())
  await page.goto(`/workbench?editTest=${testId}`)
  await waitForCanvasLoad(page)
  return testId
}

async function toggleBreakpoint(page: Page, nodeId: string): Promise<void> {
  const node = page.locator(`[data-testid="workflow-node-${nodeId}"]`)
  await expect(node).toBeVisible()
  await node.click({ button: 'right' })
  const menu = page.locator('[role="menu"]')
  await expect(menu).toBeVisible()
  await menu.getByText('Toggle Breakpoint', { exact: true }).click()
  await expect(menu).not.toBeVisible()
}

test.describe('V-DBG-PERSISTENCE: Debug - Reload Semantics', () => {
  test('(m) runtime options hold for the open Test across a reload; breakpoints do NOT', async ({ page }) => {
    await importAndNavigate(page, loadFixture())

    await setRuntimeOption(page, 'Pause on First Block', true)

    await toggleBreakpoint(page, 'log-2')
    await expect(
      page.locator('[data-testid="workflow-node-log-2"] [data-testid="node-breakpoint-dot"]'),
    ).toBeVisible()

    await page.reload()
    await waitForCanvasLoad(page)

    await expectRuntimeOptions(page, { 'Pause on First Block': true, 'Pause on Errors': false })

    // Breakpoint on log-2 is gone (breakpoints are in-memory only).
    await expect(
      page.locator('[data-testid="workflow-node-log-2"] [data-testid="node-breakpoint-dot"]'),
    ).toHaveCount(0)
  })
})
