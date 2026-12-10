/** V-DBG-RELOAD-PAUSED-FUNCTIONAL: a reload while a Debug run is paused keeps its breakpoints and paused Block; Skip while paused applies (REQ-3.2.2.3, REQ-3.2.2.1). */

import fs from 'fs'
import path from 'path'
import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { openTest } from '../../../helpers/fn-seed'
import { clearSettledWorkbenchSession } from '../../../helpers/k8s-run'
import { expectRing, pausedAmber } from '../../../helpers/run-ring'
import { clickNodeContextMenuItem, selectEnvironment } from '../../../helpers/workbench'

const SKIP_ERROR = 'Skip Update Error'
const created: string[] = []

const node = (page: Page, id: string) => page.locator(`[data-testid="workflow-node-${id}"]`)
const dot = (page: Page, id: string) => node(page, id).getByTestId('node-breakpoint-dot')
const status = (page: Page) => page.getByTestId('workflow-status')
const skipErrorToast = (page: Page) => page.locator('[data-toast]').filter({ hasText: SKIP_ERROR })

async function seedFlat(page: Page, label: string): Promise<string> {
  await ensureEnvironment(page.request)
  const fixture = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-flat.json'), 'utf-8'))
  fixture.name = `Debug reload ${label} ${randomUUID().slice(0, 8)}`
  const resp = await page.request.post(`${BACKEND_URL}/tests`, { data: fixture })
  expect(resp.ok(), `POST /tests: ${resp.status()}`).toBeTruthy()
  const id = ((await resp.json()).data ?? {}).id as string
  created.push(id)
  return id
}

async function toggleBreakpoint(page: Page, nodeId: string): Promise<void> {
  await clickNodeContextMenuItem(page, nodeId, 'Toggle Breakpoint')
  await expect(dot(page, nodeId)).toBeVisible()
}

async function expectPausedAt(page: Page, nodeId: string): Promise<void> {
  await expect(status(page)).toHaveAttribute('data-status', 'paused', { timeout: 15_000 })
  await expect(node(page, nodeId)).toHaveAttribute('data-paused', 'true')
}

async function clickContinue(page: Page): Promise<void> {
  const button = page.getByTestId('action-continue-button')
  await expect(button).toBeEnabled()
  await button.click()
}

/** Open the flat chain, break on log-2 and log-4, and Debug until it pauses at log-2. */
async function pauseAtSecond(page: Page, label: string): Promise<void> {
  const testId = await seedFlat(page, label)
  await openTest(page, testId)
  await toggleBreakpoint(page, 'log-2')
  await toggleBreakpoint(page, 'log-4')
  await selectEnvironment(page)
  await page.getByTestId('debug-button').click()
  await expectPausedAt(page, 'log-2')
}

test.afterEach(async ({ request }) => {
  const session = await request.get(`${BACKEND_URL}/workbench/session`).catch(() => null)
  const sessionId = ((await session?.json().catch(() => null))?.data ?? {}).session_id as string | undefined
  if (sessionId) await request.post(`${BACKEND_URL}/workbench/${sessionId}/stop`).catch(() => undefined)
  await clearSettledWorkbenchSession(request).catch(() => undefined)
  for (const id of created.splice(0)) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
})

test.describe('V-DBG-RELOAD-PAUSED-FUNCTIONAL: a reload of a paused Debug run', () => {
  test('the reload keeps both breakpoint dots, the amber ring and PAUSED mark on the paused Block, and no toast', async ({
    page,
  }) => {
    await pauseAtSecond(page, 'reload')
    const amber = await pausedAmber(page)
    await expectRing(page, 'log-2', 3, amber)

    await page.reload()
    await waitForCanvasLoad(page)

    await expect(status(page)).toHaveAttribute('data-status', 'paused', { timeout: 15_000 })
    await expect(dot(page, 'log-2'), 'the breakpoint on the paused Block is back').toBeVisible()
    await expect(dot(page, 'log-4'), 'the breakpoint further on is back').toBeVisible()
    await expect(node(page, 'log-2')).toHaveAttribute('data-paused', 'true')
    await expect(node(page, 'log-2').getByTestId('node-run-state-badge')).toHaveText('PAUSED')
    await expectRing(page, 'log-2', 3, await pausedAmber(page))
    await expect(skipErrorToast(page)).toHaveCount(0)
    await expect(page.locator('[data-toast]').filter({ has: page.locator('[data-toast-icon="error"]') })).toHaveCount(0)
  })

  test('Continue after the reload stops at the next breakpoint, then runs to the end', async ({ page }) => {
    await pauseAtSecond(page, 'continue')
    await page.reload()
    await waitForCanvasLoad(page)
    await expect(dot(page, 'log-4')).toBeVisible({ timeout: 15_000 })
    await expectPausedAt(page, 'log-2')

    await clickContinue(page)
    await expectPausedAt(page, 'log-4')
    await expect(node(page, 'log-3')).toHaveAttribute('data-execution-status', 'success')

    await clickContinue(page)
    await expect(status(page)).toHaveAttribute('data-status', 'passed', { timeout: 15_000 })
  })

  test('a Skip set while paused is accepted and applies on Continue', async ({ page }) => {
    await pauseAtSecond(page, 'skip')
    await clickNodeContextMenuItem(page, 'log-3', /^Skip$/)
    await expect(skipErrorToast(page), 'the paused run accepts the Skip').toHaveCount(0)

    await clickContinue(page)
    await expectPausedAt(page, 'log-4')
    // A user-skipped Block is muted: it shows SKIP and carries no execution status.
    await expect(node(page, 'log-3')).toHaveAttribute('data-skipped', 'true')
    await expect(skipErrorToast(page)).toHaveCount(0)

    await clickContinue(page)
    await expect(status(page)).toHaveAttribute('data-status', 'passed', { timeout: 15_000 })
  })
})
