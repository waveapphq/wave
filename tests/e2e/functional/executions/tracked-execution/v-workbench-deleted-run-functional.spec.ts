/** V-WORKBENCH-DELETED-RUN: after an ended run is deleted on the Executions page, the Workbench opens the chosen Test (REQ-3.2.1.1). */

import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { releaseWorkbenchOwnership } from '../../../helpers/fn-seed'
import {
  deleteEntities,
  e2eEnvironmentId,
  executionsOf,
  seedQuickTest,
  startTrackedRun,
  uniqueName,
  waitForRunEnd,
} from '../../../helpers/tracked-run'

const testIds: string[] = []

/** The run the stored Workbench session names, or null when there is no session. */
async function sessionRun(request: APIRequestContext): Promise<string | null> {
  const resp = await request.get(`${BACKEND_URL}/workbench/session`)
  expect(resp.ok(), `GET /workbench/session: ${resp.status()}`).toBeTruthy()
  return (await resp.json()).data?.execution_id ?? null
}

/** A Test and one run of it that ended with no Workbench open. */
async function seedEndedRun(request: APIRequestContext, name: string): Promise<{ testId: string; runId: string }> {
  const testId = await seedQuickTest(request, name)
  testIds.push(testId)
  const runId = await startTrackedRun(request, 'test', testId, await e2eEnvironmentId(request))
  expect(await waitForRunEnd(request, runId), 'the run passes').toBe('passed')
  return { testId, runId }
}

async function openExecutions(page: Page, name: string, rows: number): Promise<void> {
  await page.goto(`/executions?search=${encodeURIComponent(name)}`)
  await expect(page.getByTestId('executions-page')).toBeVisible()
  await expect(page.getByTestId('execution-row').filter({ hasText: name })).toHaveCount(rows, { timeout: 15_000 })
}

async function confirmDelete(page: Page): Promise<void> {
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(dialog).toBeHidden()
}

/** Open the Workbench on a Test: its Blocks are on the live canvas and no page says a run cannot be loaded. */
async function expectWorkbenchOpens(page: Page, testId: string, name: string): Promise<void> {
  await page.goto(`/workbench?editTest=${testId}`)
  await waitForCanvasLoad(page)
  await expect(page).toHaveURL(/\/workbench(\?|$)/)
  await expect(page.getByTestId('canvas-breadcrumb'), 'the chosen Test is open').toContainText(name)
  await expect(page.getByTestId('workflow-node-quick-log'), 'with its Block on the canvas').toBeVisible()
  await expect(page.getByText('Unable to load execution')).toHaveCount(0)
}

test.beforeEach(async ({ request }) => {
  await releaseWorkbenchOwnership(request)
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
})

test.afterEach(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  for (const id of testIds) {
    for (const run of await executionsOf(request, id).catch(() => [])) {
      await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
  }
  await deleteEntities(request, { tests: testIds.splice(0) })
})

test.describe('V-WORKBENCH-DELETED-RUN: the Workbench after its last run was deleted', () => {
  test('one run deleted from its row: the Workbench opens the same Test, and another one', async ({ page, request }) => {
    const name = uniqueName('zz-deleted-run one')
    const { testId, runId } = await seedEndedRun(request, name)
    const otherName = uniqueName('zz-deleted-run other')
    const otherId = await seedQuickTest(request, otherName)
    testIds.push(otherId)
    expect(await sessionRun(request), 'the ended run left its Workbench session').toBe(runId)

    await openExecutions(page, name, 1)
    await page.locator(`[data-testid="execution-row"][data-row-id="${runId}"]`).getByTestId('row-action-delete').click()
    await confirmDelete(page)
    await expect(page.getByTestId('execution-row').filter({ hasText: name })).toHaveCount(0)

    expect(await sessionRun(request), 'the session that named the run is gone with it').toBeNull()
    await expectWorkbenchOpens(page, testId, name)
    await expectWorkbenchOpens(page, otherId, otherName)
  })

  test('several runs deleted at once: the Workbench opens the chosen Test', async ({ page, request }) => {
    const name = uniqueName('zz-deleted-run many')
    const { testId } = await seedEndedRun(request, name)
    const second = await startTrackedRun(request, 'test', testId, await e2eEnvironmentId(request))
    expect(await waitForRunEnd(request, second), 'the second run passes').toBe('passed')
    expect(await sessionRun(request), 'the session names the last run').toBe(second)

    await openExecutions(page, name, 2)
    await page.getByRole('button', { name: /Mass Action/i }).click()
    const rows = page.getByTestId('execution-row').filter({ hasText: name })
    for (const at of [0, 1]) await rows.nth(at).getByRole('checkbox').click()
    await page.getByTestId('selection-counter').click()
    await page.getByTestId('bulk-action-delete').click()
    await confirmDelete(page)
    await expect(rows).toHaveCount(0)

    expect(await sessionRun(request), 'no session names a deleted run').toBeNull()
    await expectWorkbenchOpens(page, testId, name)
  })
})
