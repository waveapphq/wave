/** V-EXEC-RUNNING-TEST-01: the Execution page of a running Test (REQ-5.2.1.40). */

import { test, expect } from '../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../helpers/config'
import { exec } from '../../helpers/exec'
import { expectNear, rectOf } from '../../helpers/list-fields'
import { LOCAL_ENVIRONMENT_ID } from '../../helpers/seed-execution'
import { deleteEntities, executionStatus, seedHoldTest, startTrackedRun, stopRunsOf } from '../../helpers/tracked-run'

const TEST = 'Customer sign-in'
const HOLD_MS = 90_000

let testId = ''
let runId = ''

test.beforeAll(async ({ request }) => {
  exec('./tests/e2e/scripts/reset.sh')
  testId = await seedHoldTest(request, TEST, HOLD_MS)
  runId = await startTrackedRun(request, 'test', testId, LOCAL_ENVIRONMENT_ID)
})

test.afterAll(async ({ request }) => {
  await stopRunsOf(request, [testId])
  await request.delete(`${BACKEND_URL}/executions/${runId}`).catch(() => undefined)
  await deleteEntities(request, { tests: [testId] })
})

test('V-EXEC-RUNNING-TEST-01: Stop, View Running and Export, one row, no Report and no pager', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect.poll(() => executionStatus(request, runId), { message: 'the seeded run goes' }).toBe('running')
  await page.goto(`/executions/${runId}`)

  const viewRunning = page.getByRole('link', { name: 'View Running', exact: true })
  await expect(viewRunning, 'the page of the run opens').toBeVisible()
  expect(new URL(page.url()).pathname, 'the page stays').toBe(`/executions/${runId}`)
  await expect(page.getByRole('heading', { name: TEST, exact: true })).toBeVisible()

  await test.step('the buttons', async () => {
    const stop = await rectOf(page.getByRole('button', { name: 'Stop', exact: true }), 'Stop')
    const view = await rectOf(viewRunning, 'View Running')
    const save = await rectOf(page.getByRole('button', { name: 'Export', exact: true }), 'Export')
    await expect(page.getByRole('button', { name: 'Stop options', exact: true })).toBeVisible()
    expect(view.x, 'View Running stands right of Stop').toBeGreaterThanOrEqual(stop.x + stop.width)
    expect(save.x, 'Export stands right of View Running').toBeGreaterThanOrEqual(view.x + view.width)
    expectNear(view.y + view.height / 2, stop.y + stop.height / 2, 'Stop and View Running stand in one row')
    expectNear(save.y + save.height / 2, stop.y + stop.height / 2, 'Stop and Export stand in one row')
    await expect(page.getByTestId('report-button'), 'no Report').toHaveCount(0)
    for (const name of ['Re-run', 'Delete']) {
      await expect(page.getByRole('button', { name, exact: true }), `no ${name}`).toHaveCount(0)
    }
  })

  await test.step('the table', async () => {
    await expect(page.getByRole('columnheader')).toHaveText(['Name', 'Status', 'Tags', 'Duration', 'Actions'])
    const row = page.locator('tr[data-row-id]')
    await expect(row, 'one row').toHaveCount(1)
    await expect(row.getByText(TEST, { exact: true })).toBeVisible()
    await expect(row.getByText('Running', { exact: true })).toBeVisible()
    await expect(row.getByRole('cell').nth(3), 'the time so far').toHaveText(/^\d/)
    await expect(row.getByRole('button', { name: 'Download test', exact: true })).toBeVisible()
    await expect(row.getByRole('link', { name: 'Open test detail', exact: true }), 'no eye while it runs').toHaveCount(0)
    await expect(page.getByTestId('pagination'), 'no pager').toHaveCount(0)
    await expect(page.getByText('per page', { exact: true })).toHaveCount(0)
  })

  await test.step('the info and the Console', async () => {
    const info = page.getByTestId('execution-info-panel')
    await expect(info.getByText('Running', { exact: true })).toBeVisible()
    await expect(info.getByText('Local', { exact: true })).toBeVisible()
    await expect(page.getByTestId('execution-console')).toBeVisible()
  })
})
