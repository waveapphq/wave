/** V-CANVAS-FN-EXEC-01: Local Function inside a Test runs end-to-end (REQ-3.2.1.1). */

import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { runLines, recordRuns } from '../../../helpers/log-reader'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_PORT, E2E_ENV_NAME, ensureEnvironment } from '../../../helpers/config'
import fs from 'fs'
import path from 'path'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

const BASE = `http://localhost:${BACKEND_PORT}`

function loadFixture(): Record<string, unknown> {
  const fixture = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, 'fixture-exec-end-to-end.json'), 'utf-8'),
  )
  return { ...fixture, name: `V-CANVAS-FN-EXEC-01 ${Date.now()}-${randomUUID().slice(0, 6)}` }
}

async function selectEnvironment(page: Page, envName: string) {
  const envSelector = page.locator('[data-testid="environment-selector"]')
  await envSelector.click()
  const envPopover = page.locator('[data-testid="environment-popover"]')
  await expect(envPopover).toBeVisible()
  await envPopover.locator(`button:has-text("${envName}")`).first().click()
  await expect(envPopover).not.toBeVisible()
}

test.describe('V-CANVAS-FN-EXEC-01: Local Function execution end-to-end', () => {
  test('Function passes, inner Log line surfaces in console, canvas node ends passed', async ({
    page,
  }) => {
    // STEP 1: seed Test + env, open in workbench
    await page.request.delete(`${BASE}/workbench/session`).catch(() => {})
    await ensureEnvironment(page.request)
    const seed = loadFixture()
    const createResp = await page.request.post(`${BASE}/tests`, { data: seed })
    const created = (await createResp.json()) as Record<string, unknown>
    expect(createResp.ok(), `POST /tests failed: ${createResp.status()}`).toBeTruthy()
    const testId = ((created.data as Record<string, unknown>)?.id as string) ?? (created.id as string)
    expect(testId).toBeTruthy()

    await page.goto(`/workbench?editTest=${testId}`)
    await page.evaluate(() => localStorage.clear())
    await page.goto(`/workbench?editTest=${testId}`)
    await waitForCanvasLoad(page)

    // STEP 2: pick env + Run, wait for terminal status
    await selectEnvironment(page, E2E_ENV_NAME)
    await page.locator('[data-testid="run-button"]').click()

    const statusIndicator = page.locator('[data-testid="workflow-status"]')
    await expect(statusIndicator).not.toHaveAttribute('data-status', 'idle', { timeout: 10_000 })
    await expect(statusIndicator).not.toHaveAttribute('data-status', 'running', {
      timeout: 20_000,
    })
    await expect(statusIndicator).toHaveAttribute('data-status', /passed|success/, {
      timeout: 5_000,
    })

    // STEP 3: Function canvas node reports success/passed (the canvas node uses `success` for completed runs; the workflow status indicator may use either string.
    const fnNode = page.locator('[data-testid="workflow-node-fn-exec-1"]')
    await expect(fnNode).toBeVisible()
    await expect(fnNode).toHaveAttribute('data-execution-status', /passed|success/, {
      timeout: 5_000,
    })

    // STEP 4: inner Log line surfaces in the console panel
    const logLines = await runLines(page)
    const matched = logLines.some((line) => line.includes('function ran'))
    expect(matched, `inner Log line must surface in console panel; got ${JSON.stringify(logLines)}`).toBe(true)
  })
})
