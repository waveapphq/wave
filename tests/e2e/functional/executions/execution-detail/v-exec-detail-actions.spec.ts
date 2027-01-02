/** Execution actions: Re-run from the Executions list row and from a run's page, whose Console starts over, and Delete. */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { holdBlock, logLine, seedChain, seedName } from '../../../helpers/console-seed'
import { createEntity } from '../../../helpers/entity-variables'
import { exec } from '../../../helpers/exec'
import { createValidTest, logNode, releaseWorkbenchOwnership, startEdge, validateTest } from '../../../helpers/fn-seed'
import { clearSettledWorkbenchSession, runTrackedTest } from '../../../helpers/k8s-run'
import { getLogRows, waitForLogText } from '../../../helpers/log-reader'
import { expectCanStart, startButton } from '../../../helpers/run-windows'
import { deleteEntities, e2eEnvironmentId, seedSuite, startTrackedRun, waitForRunEnd } from '../../../helpers/tracked-run'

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

test.describe('Re-run from the page of a Suite run', () => {
  test("the new run's Console starts empty and holds only its own lines", async ({ page, request }) => {
    const marker = 'rerun-console-marker'
    const testId = await seedChain(request, seedName('rerun console'), [holdBlock('rerun-hold', 5_000), logLine('rerun-log', marker)])
    const suiteId = await seedSuite(request, seedName('rerun console suite'), [testId])
    const firstRun = await startTrackedRun(request, 'suite', suiteId, await e2eEnvironmentId(request))
    expect(await waitForRunEnd(request, firstRun)).toBe('passed')

    await page.goto(`/executions/${firstRun}`)
    expect((await waitForLogText(page, marker)).filter((text) => text === marker), 'the first run wrote its line').toHaveLength(1)
    const oldTimes = (await getLogRows(page)).map((row) => row.timestamp)
    await page.getByRole('button', { name: 'Re-run', exact: true }).click()
    const dialog = page.getByTestId('run-dialog-content')
    await expectCanStart(dialog, 'the Re-run window')
    await startButton(dialog).click()
    await expect(page).not.toHaveURL(new RegExp(`/executions/${firstRun}$`))
    const secondRun = new URL(page.url()).pathname.split('/').pop()!

    await expect(page.getByRole('link', { name: 'View Running', exact: true }), 'the new run goes').toBeVisible()
    await waitForLogText(page, 'Delay: waiting')
    const early = await getLogRows(page)
    expect(early.map((row) => row.message), 'no line of the run before').not.toContain(marker)
    expect(early.filter((row) => oldTimes.includes(row.timestamp))).toEqual([])
    expect(await waitForRunEnd(request, secondRun)).toBe('passed')
    const all = await waitForLogText(page, marker)
    expect(all.filter((text) => text === marker), 'its own line once').toHaveLength(1)

    for (const run of [firstRun, secondRun]) await request.delete(`${BACKEND_URL}/executions/${run}`)
    await deleteEntities(request, { suites: [suiteId], tests: [testId] })
  })
})

test.describe('Delete navigates back to /executions and removes the row', () => {
  test.beforeAll(() => {
    exec('./tests/e2e/fixtures/executions/v-exec-01/01-seed.sh')
  })

  test('toolbar Delete -> list URL + deleted row not in list', async ({ page }) => {
    await page.goto(`/executions/${SUITE_EXEC_ID}`)
    await page.waitForSelector('[data-testid="execution-detail-page"]', { state: 'visible' })

    // Open the toolbar's delete confirmation dialog.
    const header = page.locator('[data-testid="execution-detail-page"]').first()
    await header.getByRole('button', { name: /^delete$/i }).first().click()

    // The modal is an AlertDialog with the confirm button testid `delete-confirm`.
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
