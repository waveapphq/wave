/** V-CANVAS-05: Running Toolbar - Pause Button Hidden (CANVAS-74..78, REQ-3.2.2.3). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_PORT, ensureEnvironment } from '../../../helpers/config'
import { runtimeOptionsButton } from '../../../helpers/runtime-options'
import { selectEnvironment } from '../../../helpers/workbench'
import fs from 'fs'
import path from 'path'

function loadFixture(nameSuffix: string): Record<string, unknown> {
  const raw = fs.readFileSync(
    path.resolve(__dirname, '../../runs/debug-run/fixture-delay.json'),
    'utf-8',
  )
  const fixture = JSON.parse(raw)
  // Backend rejects duplicate test names with a 500.
  fixture.name = `V-CANVAS-05 - ${nameSuffix} ${Date.now()}`
  return fixture
}

async function importAndNavigate(page: Page, nameSuffix: string): Promise<string> {
  await page.request
    .delete(`http://localhost:${BACKEND_PORT}/workbench/session/`)
    .catch(() => {})
  await ensureEnvironment(page.request)

  const createResp = await page.request.post(`http://localhost:${BACKEND_PORT}/tests`, {
    data: loadFixture(nameSuffix),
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

async function confirmStop(page: Page): Promise<void> {
  await page.locator('[data-testid="action-stop-button"]').click()
  const dialog = page.locator('[data-testid="stop-confirmation-dialog"]')
  await expect(dialog).toBeVisible()
  await page.locator('[data-testid="stop-confirm-immediate"]').click()
}

async function startAndWaitForRunning(page: Page): Promise<void> {
  await selectEnvironment(page)

  await page.locator('[data-testid="run-button"]').click()

  const status = page.locator('[data-testid="workflow-status"]')
  await expect(status).toHaveAttribute('data-status', 'running', { timeout: 10_000 })
}

async function waitTerminal(page: Page): Promise<void> {
  const status = page.locator('[data-testid="workflow-status"]')
  // Delay fixture completes with passed; Stop would yield stopped. Either is fine.
  await expect
    .poll(async () => {
      const s = await status.getAttribute('data-status')
      return ['passed', 'failed', 'stopped', 'skipped'].includes(s || '')
    }, { timeout: 10_000 })
    .toBe(true)
}

test.describe('V-CANVAS-05: Running toolbar hides Pause', () => {
  test('V-CANVAS-05-S1: Running toolbar renders Stop and Focus Current', async ({ page }) => {
    await importAndNavigate(page, 'S1')
    await startAndWaitForRunning(page)

    await expect(page.locator('[data-testid="action-stop-button"]')).toBeVisible()
    await expect(page.locator('[data-testid="action-focus-current-button"]')).toBeVisible()

    // Stop to end the run so fixture doesn't leak into the next test.
    await confirmStop(page)
    await waitTerminal(page)
  })

  test('V-CANVAS-05-S2: No Pause button rendered in Running state', async ({ page }) => {
    await importAndNavigate(page, 'S2')
    await startAndWaitForRunning(page)

    // No manual Pause: the button is hidden entirely. Neither the testid nor a
    // role=button with accessible name "Pause" should be found.
    await expect(page.locator('[data-testid="action-pause-button"]')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toHaveCount(0)

    await confirmStop(page)
    await waitTerminal(page)
  })

  test('V-CANVAS-05-S3: Run and Debug hidden, Runtime Options right before Stop while Running', async ({
    page,
  }) => {
    await importAndNavigate(page, 'S3')
    await startAndWaitForRunning(page)

    await expect(page.locator('[data-testid="run-button"]')).toHaveCount(0)
    await expect(page.locator('[data-testid="debug-button"]')).toHaveCount(0)
    await expect(runtimeOptionsButton(page)).toBeEnabled()
    const options = await runtimeOptionsButton(page).boundingBox()
    const stop = await page.getByTestId('action-stop-button').boundingBox()
    expect(options!.x + options!.width, 'Runtime Options is right before Stop').toBeLessThanOrEqual(stop!.x)
    for (const name of ['Save', 'Edit']) {
      const button = page.getByTestId('toolbar-left-group').getByRole('button', { name, exact: true })
      await expect(button.locator('svg'), `${name} shows its icon`).toBeVisible()
      expect((await button.boundingBox())!.width, `${name} is an icon alone`).toBeLessThanOrEqual(36)
    }

    await confirmStop(page)
    await waitTerminal(page)
  })
})
