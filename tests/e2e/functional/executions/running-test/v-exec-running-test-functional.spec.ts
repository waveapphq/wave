/** V-EXEC-RUNNING-TEST: a running Test run opens its own Execution page, live, which stays when the run ends (REQ-5.2.1.40). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { seedName } from '../../../helpers/console-seed'
import { cleanUp } from '../../../helpers/fn-block'
import { waitForLogText } from '../../../helpers/log-reader'
import { expectHolderOfRun, freeWorkbench, seedFollowed, type FollowedTest } from '../../../helpers/run-tabs'
import { e2eEnvironmentId, executionsOf, startTrackedRun, stopRunsOf, waitForRunEnd } from '../../../helpers/tracked-run'

const TAG = 'runningpage'
const testIds: string[] = []

async function start(request: APIRequestContext, what: string, holds: number[]): Promise<{ run: string; seeded: FollowedTest }> {
  const seeded = await seedFollowed(request, seedName(what), TAG, holds)
  testIds.push(seeded.id)
  return { run: await startTrackedRun(request, 'test', seeded.id, await e2eEnvironmentId(request)), seeded }
}

test.beforeEach(async ({ request }) => {
  await freeWorkbench(request)
})

test.afterEach(async ({ request }) => {
  await stopRunsOf(request, testIds)
  await freeWorkbench(request)
  for (const id of testIds) {
    for (const run of await executionsOf(request, id).catch(() => [])) {
      await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
  }
  await cleanUp(request, testIds)
})

const detail = (page: Page): Locator => page.getByTestId('execution-detail-page')
const row = (page: Page): Locator => detail(page).locator('tbody tr')
const eye = (page: Page): Locator => row(page).getByRole('link', { name: 'Open test detail', exact: true })
const listRow = (page: Page, run: string): Locator => page.locator(`[data-testid="execution-row"][data-row-id="${run}"]`)
const pageUrl = (run: string): RegExp => new RegExp(`/executions/${run}$`)

/** Open the run from its row on the Executions list. */
async function openFromList(page: Page, run: string, name: string): Promise<void> {
  await page.goto(`/executions?search=${encodeURIComponent(name)}`)
  await expect(listRow(page, run)).toBeVisible({ timeout: 15_000 })
  await listRow(page, run).getByText(name, { exact: true }).click()
}

async function secondsShown(page: Page): Promise<number> {
  const text = await row(page).first().innerText()
  const found = /(?:(\d+)m )?(\d+(?:\.\d+)?)s/.exec(text)
  return found ? Number(found[1] ?? 0) * 60 + Number(found[2]) : 0
}

test('from the list to the page: live status, duration and Console; at the end the page stays with its four buttons and the eye opens history', async ({
  page,
  request,
}) => {
  const { run, seeded } = await start(request, 'running page', [8_000, 4_000])
  await openFromList(page, run, seeded.name)
  await expect(page).toHaveURL(pageUrl(run))

  await test.step('while it runs: one row, Stop, View Running and Export, no Report', async () => {
    await expect(row(page)).toHaveCount(1)
    await expect(row(page)).toContainText(seeded.name)
    await expect(row(page).getByTestId('status-badge-running')).toBeVisible()
    await expect(detail(page).getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
    await expect(detail(page).getByRole('link', { name: 'View Running', exact: true })).toBeVisible()
    await expect(detail(page).getByRole('button', { name: 'Export', exact: true })).toBeVisible()
    await expect(detail(page).getByTestId('report-button')).toHaveCount(0)
    await expect(detail(page).getByRole('button', { name: 'Re-run', exact: true })).toHaveCount(0)
    await expect(eye(page), 'no eye before the end').toHaveCount(0)
    await expect(row(page).getByRole('button', { name: 'Download test', exact: true })).toBeVisible()
    await expect(detail(page).getByTestId('pagination-navigation'), 'one Test needs no pages').toHaveCount(0)
  })
  await test.step('the duration and the Console move with the run', async () => {
    const texts = await waitForLogText(page, seeded.lines[0])
    expect(texts, 'the last line is still to come').not.toContain(seeded.lines[2])
    const first = await secondsShown(page)
    await expect.poll(() => secondsShown(page), { timeout: 8_000, message: 'the duration grows' }).toBeGreaterThan(first)
    await waitForLogText(page, seeded.lines[1])
    await waitForLogText(page, seeded.lines[2], 20_000)
  })
  expect(await waitForRunEnd(request, run)).toBe('passed')
  await test.step('at the end the page stays, with the buttons of a finished run', async () => {
    await expect(detail(page).getByRole('button', { name: 'Re-run', exact: true })).toBeVisible({ timeout: 10_000 })
    await expect(page).toHaveURL(pageUrl(run))
    await expect(detail(page).getByTestId('report-button')).toBeVisible()
    await expect(detail(page).getByRole('button', { name: 'Export', exact: true })).toBeVisible()
    await expect(detail(page).getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    await expect(detail(page).getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
    await expect(detail(page).getByRole('link', { name: 'View Running', exact: true })).toHaveCount(0)
    await expect(row(page).getByTestId('status-badge-passed')).toBeVisible()
    await expect(row(page).getByRole('button', { name: 'Download test', exact: true })).toBeVisible()
  })
  await test.step('the eye opens the history view, and so does the finished row of the list', async () => {
    await eye(page).click()
    await expect(page).toHaveURL(new RegExp(`/executions/history/${run}$`))
    await openFromList(page, run, seeded.name)
    await expect(page).toHaveURL(new RegExp(`/executions/history/${run}$`))
  })
  await test.step('opened after the end, the page goes on to the history view', async () => {
    await page.goto(`/executions/${run}`)
    await expect(page).toHaveURL(new RegExp(`/executions/history/${run}$`))
  })
})

test('Stop on the page of a running Test stops it, and the page stays', async ({ page, request }) => {
  const { run, seeded } = await start(request, 'running stop', [60_000])
  await openFromList(page, run, seeded.name)
  await expect(page).toHaveURL(pageUrl(run))
  await detail(page).getByRole('button', { name: 'Stop', exact: true }).click()
  await page.getByTestId('stop-confirm-immediate').click()
  expect(await waitForRunEnd(request, run, 20_000)).toBe('stopped')
  await expect(row(page).getByTestId('status-badge-stopped')).toBeVisible({ timeout: 10_000 })
  await expect(page).toHaveURL(pageUrl(run))
  await expect(detail(page).getByRole('button', { name: 'Re-run', exact: true })).toBeVisible()
})

test('View Running opens the run live in the Workbench', async ({ page, request }) => {
  const { run, seeded } = await start(request, 'running view', [40_000])
  await openFromList(page, run, seeded.name)
  await expect(page).toHaveURL(pageUrl(run))
  await detail(page).getByRole('link', { name: 'View Running', exact: true }).click()
  await expect(page).toHaveURL(/\/workbench(\?|$)/)
  await expectHolderOfRun(page, 'the tab')
  await expect(page.getByTestId('breadcrumb-path')).toContainText(seeded.name)
  await expect(page.getByTestId(`workflow-node-${TAG}-log-0`)).toHaveAttribute('data-execution-status', 'success')
})
