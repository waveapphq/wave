/** V-TESTS-RUNNING-ROW: a Test reads Running on its Tests row during a Workbench run and while paused in debug (REQ-5.2.1.35, LIST-7). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { openTest } from '../../../helpers/fn-seed'
import { selectEnvironment } from '../../../helpers/workbench'
import { deleteEntities, seedHoldTest, uniqueName } from '../../../helpers/tracked-run'
import { setDebugOption } from '../../runs/debug-step/helpers'

const PREFIX = 'zz-tests-running-row'
const HOLD_MS = 12_000

const created: string[] = []

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
})

test.afterEach(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await deleteEntities(request, { tests: created.splice(0) })
})

/** The Test's row on a Tests list opened in a second tab of the same browser. */
async function testsRowInSecondTab(page: Page, testId: string, name: string) {
  const list = await page.context().newPage()
  await list.goto(`/tests?search=${encodeURIComponent(name)}`)
  await list.waitForSelector('[data-testid="tests-page"][aria-busy="false"]', { state: 'attached' })
  const row = list.locator(`[data-testid="test-row"][data-row-id="${testId}"]`)
  await expect(row, 'the Tests list shows the Test').toBeVisible({ timeout: 15_000 })
  return { list, row }
}

test.describe('V-TESTS-RUNNING-ROW: Running on the Tests row for Workbench runs', () => {
  test('a Workbench Run reads Running with its start time on the Tests row, and no longer once it ends', async ({ page, request }) => {
    const name = uniqueName(`${PREFIX} run`)
    const testId = await seedHoldTest(request, name, HOLD_MS)
    created.push(testId)
    await openTest(page, testId)
    await selectEnvironment(page)
    await page.getByTestId('run-button').click()
    await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'running', { timeout: 15_000 })

    const { list, row } = await testsRowInSecondTab(page, testId, name)
    await expect(row.getByTestId('status-badge-running'), 'the Workbench run reads Running').toHaveText('Running')
    await expect(row.getByTestId('test-last-run'), 'Last Run shows the start time while running').not.toHaveText('Never')

    await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'passed', { timeout: 60_000 })
    await list.reload()
    await expect(row, 'the Tests list shows the Test again').toBeVisible({ timeout: 15_000 })
    await expect(row.getByTestId('status-badge-running'), 'the ended run no longer reads Running').toHaveCount(0)
    await list.close()
  })

  test('a debug run paused on a Block reads Running on the Tests row', async ({ page, request }) => {
    const name = uniqueName(`${PREFIX} paused`)
    const testId = await seedHoldTest(request, name, HOLD_MS)
    created.push(testId)
    await openTest(page, testId)
    await selectEnvironment(page)
    await setDebugOption(page, 'first', true)
    await page.getByTestId('debug-button').click()
    await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'paused', { timeout: 30_000 })

    const { list, row } = await testsRowInSecondTab(page, testId, name)
    await expect(row.getByTestId('status-badge-running'), 'the paused debug run reads Running').toHaveText('Running')
    await expect(row.getByTestId('test-last-run'), 'Last Run shows the start time while paused').not.toHaveText('Never')
    await list.close()

    await page.getByTestId('action-stop-button').click()
    await expect(page.getByTestId('stop-confirmation-dialog')).toBeVisible()
    await page.getByTestId('stop-confirm-immediate').click()
    await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'stopped', { timeout: 15_000 })
  })
})
