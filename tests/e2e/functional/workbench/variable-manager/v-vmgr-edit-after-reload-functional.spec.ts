/** V-VMGR-EDIT-AFTER-RELOAD: a Current edit after a reload during a pause reaches the paused run (REQ-3.2.1.6). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { clickNodeKebabItem, waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
} from '../../../helpers/fixture-import'
import { recordRuns, waitForRunText } from '../../../helpers/log-reader'
import { expandVariableManager, variableRow } from '../../../helpers/variable-create'
import { selectEnvironment, setCurrentValue } from '../../../helpers/workbench'

const FIXTURE = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture.json'), 'utf-8')) as Record<string, unknown>
const BOOKEND = 'vmgr-reload-done'

const status = (page: Page) => page.locator('[data-testid="workflow-status"]')

/** The run's own status shows the pause; the paused Block ring is not read. */
async function expectPaused(page: Page, message: string): Promise<void> {
  await expect(status(page), message).toHaveAttribute('data-status', 'paused', { timeout: 30_000 })
}

/** Close the variable's watcher that a Current edit leaves open. */
async function closeWatcher(watcher: Locator): Promise<void> {
  await watcher.locator('[aria-label="Close inspector for count"]').click()
  await expect(watcher).toHaveCount(0)
}

/** The value the paused session holds for `count`. */
async function sessionCount(page: Page, sessionId: string): Promise<unknown> {
  return sessionValue(await getSessionVariables(page, sessionId), 'count')
}

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

test.afterEach(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
})

test.describe('V-VMGR-EDIT-AFTER-RELOAD: Current edits reach a paused run after a reload', () => {
  test('a second Current edit after a reload during a pause reaches the paused run and shows in the Variable Manager', async ({
    page,
    request,
  }) => {
    const testId = await importValidateAndNavigate(page, FIXTURE)
    await clickNodeKebabItem(page, 'gate', 'Toggle Breakpoint')
    await selectEnvironment(page)
    await page.locator('[data-testid="debug-button"]').click()
    await expectPaused(page, 'the run pauses at the breakpoint')
    const sessionId = await getActiveSessionId(page)
    expect(await sessionCount(page, sessionId), 'the run starts with the stored count').toBe(3)

    await test.step('a Current edit before the reload reaches the paused run', async () => {
      await closeWatcher(await setCurrentValue(page, 'count', 7))
      await expect.poll(() => sessionCount(page, sessionId), { message: 'the first edit in the session' }).toBe(7)
    })

    await test.step('the reload comes back to the same paused run', async () => {
      await page.reload()
      await waitForCanvasLoad(page)
      await expectPaused(page, 'the run is still paused')
      expect(await getActiveSessionId(page), 'the reload keeps the session').toBe(sessionId)
      await expandVariableManager(page)
    })

    await test.step('a second Current edit after the reload reaches the paused run', async () => {
      await closeWatcher(await setCurrentValue(page, 'count', 9))
      await expect.poll(() => sessionCount(page, sessionId), { message: 'the second edit in the session' }).toBe(9)
      await expect(variableRow(page, 'count').locator('[data-testid^="variable-value-"]')).toContainText('9')
    })

    await test.step('the run continues with the second value', async () => {
      await page.locator('[data-testid="action-continue-button"]').click()
      const texts = await waitForRunText(page, BOOKEND, 30_000)
      expect(texts, 'Read Count logs the second edit').toContain('count=9')
      await expect(status(page)).toHaveAttribute('data-status', 'passed', { timeout: 30_000 })
    })

    await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
  })
})
