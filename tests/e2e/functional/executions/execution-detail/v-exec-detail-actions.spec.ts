/**
 * Execution actions: Re-run from the Executions list row and Delete.
 *
 * Delete on a terminal execution uses the new `onDeleted` prop on
 *     ExecutionToolbar to navigate back to /executions and removes the
 *     row from the list.
 *
 * Fixtures reused:
 *   - v-exec-01 (suite-type) for Delete, so it has a non-test row to work
 *     on (test-type rows redirect to /executions/history before the
 *     toolbar renders).
 */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { createEntity } from '../../../helpers/entity-variables'
import { exec } from '../../../helpers/exec'
import { createValidTest, logNode, releaseWorkbenchOwnership, startEdge, validateTest } from '../../../helpers/fn-seed'
import { clearSettledWorkbenchSession, runTrackedTest } from '../../../helpers/k8s-run'

const SUITE_EXEC_ID = 'd0000001-0000-0000-0000-000000000001'
const SUITE_EXEC_NAME = 'Authentication Suite'

/** The id of the environment named Local, created when it is missing. */
async function localEnvironmentId(request: APIRequestContext): Promise<string> {
  const response = await request.get(`${BACKEND_URL}/environments/`)
  expect(response.ok(), `GET /environments/: ${response.status()}`).toBeTruthy()
  const local = ((await response.json()).data as Array<{ id: string; name: string }>).find((env) => env.name === 'Local')
  return local?.id ?? (await createEntity(request, '/environments/', { name: 'Local', description: '' }))
}

/** Every run id of one Test, as the Executions list returns it. */
async function runIds(request: APIRequestContext, name: string): Promise<string[]> {
  const response = await request.get(`${BACKEND_URL}/executions?search=${encodeURIComponent(name)}`)
  expect(response.ok(), `GET /executions: ${response.status()}`).toBeTruthy()
  return ((await response.json()).data as Array<{ id: string; name: string }>)
    .filter((run) => run.name === name)
    .map((run) => run.id)
}

test.describe('Test-type Re-run routes to /workbench', () => {
  test('B7-S1 row Re-run', async ({ page, request }) => {
    const environmentId = await localEnvironmentId(request)
    const name = `Row Re-run ${randomUUID().slice(0, 8)}`
    const testId = await createValidTest(request, {
      name,
      nodes: [logNode('log', 'Log', "'row-rerun'")],
      edges: [startEdge('log')],
    })
    expect((await validateTest(request, testId)).errors, 'the seeded Test is valid').toEqual([])
    await releaseWorkbenchOwnership(request)
    const { executionId, verdict } = await runTrackedTest(request, testId)
    expect(verdict).toBe('passed')
    await clearSettledWorkbenchSession(request)
    expect(await runIds(request, name)).toEqual([executionId])

    await page.goto('/executions')
    await page.getByRole('button', { name: `Re-run ${name}`, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Run Test', exact: true })
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('[data-testid="run-dialog-subtitle"]')).toHaveText(name)
    await dialog.locator(`[data-testid="all-environments"] [data-env-id="${environmentId}"]`).click()
    await dialog.getByRole('button', { name: 'Run', exact: true }).click()

    await expect(page).toHaveURL(/\/workbench($|\?|#)/)
    await expect.poll(async () => (await runIds(request, name)).length, 'Run started a second run').toBe(2)
    const rerunId = (await runIds(request, name)).find((id) => id !== executionId)
    await expect
      .poll(async () => (await (await request.get(`${BACKEND_URL}/executions/${rerunId}`)).json()).data, { timeout: 30_000 })
      .toMatchObject({ status: 'passed', environment_id: environmentId })
  })
})

test.describe('Delete navigates back to /executions and removes the row', () => {
  test.beforeAll(() => {
    exec('./tests/e2e/fixtures/executions/v-exec-01/01-seed.sh')
  })

  test('toolbar Delete -> list URL + deleted row not in list', async ({ page }) => {
    await page.goto(`/executions/${SUITE_EXEC_ID}`)
    await page.waitForSelector('[data-testid="execution-detail-page"]', { state: 'visible' })

    // Open the toolbar's delete confirmation dialog. There can be
    // multiple "Delete" labels on the page (row-level Delete from the
    // Components table, etc.) - scope to the DetailHeader so we only
    // hit the toolbar.
    const header = page.locator('[data-testid="execution-detail-page"]').first()
    await header.getByRole('button', { name: /^delete$/i }).first().click()

    // The modal is an AlertDialog with the confirm button testid
    // `delete-confirm`. Prefer the testid over role/name so the scoped
    // lookup is deterministic.
    const confirm = page.locator('[data-testid="delete-confirm"]')
    await confirm.click()

    // onDeleted navigates back to the list.
    await expect(page).toHaveURL(/\/executions(\?.*)?$/)
    // The deleted row's name should not appear in the table.
    await expect(
      page.getByRole('cell', { name: SUITE_EXEC_NAME, exact: true }),
      'deleted execution no longer visible in list',
    ).toHaveCount(0)
  })
})
