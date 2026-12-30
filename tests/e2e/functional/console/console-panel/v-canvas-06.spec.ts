/** V-CANVAS-06: Console Expanded with Filtering and Details (REQ-3.7.2.6, REQ-3.7.2.8). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { logNode, startEdge } from '../../../helpers/fn-seed'
import {
  DISPLAY_OPTIONS,
  clearConsoleButton,
  consoleHeader,
  copyLogsButton,
  displaySwitch,
  downloadLogsButton,
  openDisplayOptions,
  setShow,
  showLevels,
  showSelect,
} from '../../../helpers/console-panel'
import { selectEnvironment as selectE2eEnvironment } from '../../../helpers/workbench'

/** Helper to expand the console panel */
async function expandConsole(page: Page) {
  const toggleButton = page.locator('[data-testid="console-panel-header"] button[aria-label="Toggle console"]')
  await toggleButton.click()
  await expect(page.locator('[data-testid="console-panel"]').first()).toHaveAttribute('data-state', 'expanded')
}

/** An empty canvas, with no run another spec left. */
async function openEmptyWorkbench(page: Page) {
  await page.request.delete(`${BACKEND_URL}/workbench/session`)
  await page.goto('/workbench')
  await waitForCanvasLoad(page)
}

test.describe('V-CANVAS-06: Console Expanded with Filtering', () => {
  // Empty-state tests use global setup for reset - no beforeAll needed

  let seededTestId = ''

  test.afterEach(async ({ request }) => {
    if (!seededTestId) return
    const id = seededTestId
    seededTestId = ''
    await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
    await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
  })

  // Level Dropdown Tests

  test('V-CANVAS-06-S1: Show lists only the levels being written, INFO and higher', async ({ page }) => {
    await openEmptyWorkbench(page)
    await expect(consoleHeader(page).getByText('Show:', { exact: true })).toBeVisible()
    expect(await showLevels(page)).toEqual(['INFO', 'WARN', 'ERROR', 'FATAL'])
  })

  test('V-CANVAS-06-S2: Show starts at INFO', async ({ page }) => {
    await openEmptyWorkbench(page)
    await expect(showSelect(page)).toHaveText('INFO')
  })

  test('V-CANVAS-06-S3: Show can be changed', async ({ page }) => {
    await openEmptyWorkbench(page)
    await setShow(page, 'WARN')
  })

  // Display Options

  test('V-CANVAS-06-S4: the gear opens Display Options with its groups and Manage Defaults', async ({ page }) => {
    await openEmptyWorkbench(page)
    const menu = await openDisplayOptions(page)
    await expect(menu.getByText('Columns', { exact: true })).toBeVisible()
    await expect(menu.getByText('Lines', { exact: true })).toBeVisible()
    await expect(menu.getByRole('button', { name: 'Manage Defaults', exact: true })).toBeVisible()
    await expect(menu.getByRole('button', { name: 'Restore Defaults', exact: true })).toHaveCount(0)
  })

  for (const [index, option] of DISPLAY_OPTIONS.entries()) {
    test(`V-CANVAS-06-S${index + 5}: Display Options has a ${option} switch, on by default`, async ({ page }) => {
      await openEmptyWorkbench(page)
      await openDisplayOptions(page)
      await expect(displaySwitch(page, option)).toBeChecked()
    })
  }

  test('V-CANVAS-06-S9: the Text Size buttons step the size from 12', async ({ page }) => {
    await openEmptyWorkbench(page)
    const menu = await openDisplayOptions(page)
    await expect(menu.getByText('Text Size', { exact: true })).toBeVisible()
    await expect(menu.getByText('12', { exact: true })).toBeVisible()
    const increase = menu.getByRole('button', { name: 'Increase text size', exact: true })
    await increase.click()
    await expect(menu.getByText('13', { exact: true })).toBeVisible()
    await increase.click()
    await expect(menu.getByText('14', { exact: true })).toBeVisible()
    await expect(menu.getByRole('button', { name: 'Restore Defaults', exact: true })).toBeVisible()
  })

  // Error Badge and Filter Tests (with execution)

  test('V-CANVAS-06-S11: Error badge visibility depends on error count', async ({ page }) => {
    // Another spec's leftover run would open a dialog over the page.
    await page.request.delete(`${BACKEND_URL}/workbench/session`)
    await page.goto('/workbench')
    await waitForCanvasLoad(page)

    // Wait for console panel to fully render
    const header = page.locator('[data-testid="console-panel-header"]')
    await expect(header).toBeVisible()

    // No run, so no errors and no badge
    await expect(page.locator('[data-testid="error-badge"]')).toHaveCount(0)

    const resp = await page.request.post(`${BACKEND_URL}/tests`, {
      data: {
        name: `V-CANVAS-06-S11 ${Date.now()}`,
        version: '1.0.0',
        workflow: {
          nodes: [logNode('v-canvas-06-fail', 'Log', '1/0')],
          edges: [startEdge('v-canvas-06-fail')],
        },
        variables: {},
      },
    })
    expect(resp.ok(), `POST /tests: ${resp.status()} ${await resp.text()}`).toBeTruthy()
    seededTestId = (await resp.json()).data.id
    await ensureEnvironment(page.request)
    await page.goto(`/workbench?editTest=${seededTestId}`)
    await waitForCanvasLoad(page)
    await selectE2eEnvironment(page)
    await page.locator('[data-testid="run-button"]').click()

    await expect(page.locator('[data-testid="workflow-status"]')).toHaveAttribute('data-status', 'failed', {
      timeout: 30_000,
    })
    await expect(page.locator('[data-testid="error-badge"]'), 'a failing run shows the badge').toBeVisible()
  })

  // Log Entry Format Tests (structural)

  test('V-CANVAS-06-S12: Console content area has proper ARIA role', async ({ page }) => {
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await expandConsole(page)

    // Content area should have role="log"
    const logArea = page.locator('[role="log"]')
    await expect(logArea, 'Log area should have role="log"').toBeVisible()
  })

  test('V-CANVAS-06-S13: Console has proper toolbar role in header', async ({ page }) => {
    await page.goto('/workbench')
    await waitForCanvasLoad(page)

    const header = page.locator('[data-testid="console-panel-header"]')
    await expect(header).toHaveAttribute('role', 'toolbar')
  })

  test('V-CANVAS-06-S17: a switch can be set off and on again', async ({ page }) => {
    await openEmptyWorkbench(page)
    await openDisplayOptions(page)
    const timestamps = displaySwitch(page, 'Timestamps')
    await timestamps.click()
    await expect(timestamps).not.toBeChecked()
    await timestamps.click()
    await expect(timestamps).toBeChecked()
  })

  // Text Size limits

  for (const { id, button, steps, limit } of [
    { id: 'S18', button: 'Decrease text size', steps: 2, limit: '10' },
    { id: 'S19', button: 'Increase text size', steps: 6, limit: '18' },
  ]) {
    test(`V-CANVAS-06-${id}: ${button} stops at ${limit}`, async ({ page }) => {
      await openEmptyWorkbench(page)
      const menu = await openDisplayOptions(page)
      const step = menu.getByRole('button', { name: button, exact: true })
      for (let i = 0; i < steps; i++) await step.click()
      await expect(menu.getByText(limit, { exact: true })).toBeVisible()
      await expect(step).toBeDisabled()
    })
  }

  // Header Button Order Tests

  test('V-CANVAS-06-S20: Header controls in order: Show, Copy, Download, Settings, Clear', async ({ page }) => {
    await openEmptyWorkbench(page)
    const controls = [
      showSelect(page),
      copyLogsButton(page),
      downloadLogsButton(page),
      page.locator('button[aria-label="Console settings"]'),
      clearConsoleButton(page),
    ]
    const lefts: number[] = []
    for (const control of controls) {
      await expect(control).toBeVisible()
      lefts.push((await control.boundingBox())!.x)
    }
    expect(lefts, 'left to right').toEqual([...lefts].sort((a, b) => a - b))
  })

  // Console Icon Style Tests

  test('V-CANVAS-06-S21: Console icon has emerald styling', async ({ page }) => {
    await page.goto('/workbench')
    await waitForCanvasLoad(page)

    const consoleIcon = page.locator('[data-testid="console-icon"]')
    await expect(consoleIcon).toBeVisible()

    // Should have emerald color classes
    await expect(consoleIcon).toHaveClass(/text-emerald-400/)
    await expect(consoleIcon).toHaveClass(/bg-emerald-500\/10/)
  })
})
