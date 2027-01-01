/** V-LISTS-LIVE-REFRESH: the Tests, Suites, Regressions and Executions lists re-read while open, with no flash when nothing changed and every open row menu kept (REQ-5.2.1.35, LIST-4). */

import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import {
  deleteEntities,
  e2eEnvironmentId,
  executionsOf,
  seedHoldTest,
  seedQuickTest,
  seedRegression,
  seedSuite,
  startTrackedRun,
  stopRunsOf,
  uniqueName,
  waitForRunEnd,
} from '../../../helpers/tracked-run'
import {
  REFRESH_WAIT_MS,
  isSameRow,
  listRow,
  markRow,
  nextListRead,
  openList,
  watchPage,
  type ListName,
} from './list-helpers'

const PREFIX = 'zz-lists-refresh'
const HOLD_MS = 8_000

interface Seeded {
  /** The entity whose row the list shows and whose run the spec starts. */
  runId: string
  runType: 'test' | 'suite' | 'regression'
  name: string
  /** A row that never changes, for the no-change re-read. */
  stillId: string
}

const created = { tests: [] as string[], suites: [] as string[], regressions: [] as string[] }

async function seedFor(request: APIRequestContext, list: ListName): Promise<Seeded> {
  const name = uniqueName(`${PREFIX} ${list}`)
  const holdId = await seedHoldTest(request, `${name} hold`, HOLD_MS)
  const stillTestId = await seedQuickTest(request, `${name} still`)
  created.tests.push(holdId, stillTestId)
  if (list === 'suites') {
    const suiteId = await seedSuite(request, `${name} hold`, [holdId])
    const stillId = await seedSuite(request, `${name} still`, [stillTestId])
    created.suites.push(suiteId, stillId)
    return { runId: suiteId, runType: 'suite', name, stillId }
  }
  if (list === 'regressions') {
    const suiteId = await seedSuite(request, `${name} hold suite`, [holdId])
    const stillSuite = await seedSuite(request, `${name} still suite`, [stillTestId])
    const regressionId = await seedRegression(request, `${name} hold`, [suiteId])
    const stillId = await seedRegression(request, `${name} still`, [stillSuite])
    created.suites.push(suiteId, stillSuite)
    created.regressions.push(regressionId, stillId)
    return { runId: regressionId, runType: 'regression', name, stillId }
  }
  return { runId: holdId, runType: 'test', name, stillId: stillTestId }
}

test.afterEach(async ({ request }) => {
  await stopRunsOf(request, [...created.tests, ...created.suites, ...created.regressions])
  for (const id of [...created.tests, ...created.suites, ...created.regressions]) {
    for (const run of await executionsOf(request, id).catch(() => [])) {
      await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
  }
  await deleteEntities(request, {
    regressions: created.regressions.splice(0),
    suites: created.suites.splice(0),
    tests: created.tests.splice(0),
  })
})

for (const list of ['tests', 'suites', 'regressions'] as const) {
  test(`the ${list} list re-reads with no flash, then shows a run start and its end within about 5 s`, async ({ page, request }) => {
    const seeded = await seedFor(request, list)
    const environmentId = await e2eEnvironmentId(request)
    await openList(page, list, seeded.name)
    const still = listRow(page, list, seeded.stillId)
    const running = listRow(page, list, seeded.runId)
    await expect(still, 'the unchanged row shows').toBeVisible({ timeout: 15_000 })
    await expect(running, 'the row the run will change shows').toBeVisible()
    await markRow(still)
    const watched = await watchPage(page, list)

    await test.step('two re-reads with no change move nothing on screen', async () => {
      await nextListRead(page, list, REFRESH_WAIT_MS)
      await nextListRead(page, list, REFRESH_WAIT_MS)
      expect(await isSameRow(still), 'the unchanged row is the same element, not re-mounted').toBe(true)
      expect(await watched(), 'no loading state and no page load').toEqual({ busy: 0, loads: 0 })
    })

    await test.step('a run start shows as Running and its end as Passed, with no reload', async () => {
      const executionId = await startTrackedRun(request, seeded.runType, seeded.runId, environmentId)
      await expect(running.getByText('Running', { exact: true }), 'the run start shows').toBeVisible({ timeout: REFRESH_WAIT_MS })
      expect(await waitForRunEnd(request, executionId)).toBe('passed')
      await expect(running.getByText('Passed', { exact: true }), 'the run end shows').toBeVisible({ timeout: REFRESH_WAIT_MS })
      expect(await isSameRow(still), 'the unchanged row stayed the same element').toBe(true)
      expect((await watched()).loads, 'the page never reloaded').toBe(0)
    })
  })
}

test('the executions list re-reads with no flash, then shows a new run and its end within about 5 s', async ({ page, request }) => {
  const seeded = await seedFor(request, 'executions')
  const environmentId = await e2eEnvironmentId(request)
  const stillRun = await startTrackedRun(request, 'test', seeded.stillId, environmentId)
  expect(await waitForRunEnd(request, stillRun)).toBe('passed')

  await openList(page, 'executions')
  const still = listRow(page, 'executions', stillRun)
  await expect(still, 'the finished run shows').toBeVisible({ timeout: 15_000 })
  await markRow(still)
  const watched = await watchPage(page, 'executions')

  await test.step('two re-reads with no change move nothing on screen', async () => {
    await nextListRead(page, 'executions', REFRESH_WAIT_MS)
    await nextListRead(page, 'executions', REFRESH_WAIT_MS)
    expect(await isSameRow(still), 'the unchanged row is the same element, not re-mounted').toBe(true)
    expect(await watched(), 'no loading state and no page load').toEqual({ busy: 0, loads: 0 })
  })

  await test.step('a new run shows as Running and its end as Passed, with no reload', async () => {
    const executionId = await startTrackedRun(request, 'test', seeded.runId, environmentId)
    const row = listRow(page, 'executions', executionId)
    await expect(row.getByText('Running', { exact: true }), 'the new run shows').toBeVisible({ timeout: REFRESH_WAIT_MS })
    expect(await waitForRunEnd(request, executionId)).toBe('passed')
    await expect(row.getByText('Passed', { exact: true }), 'the run end shows').toBeVisible({ timeout: REFRESH_WAIT_MS })
    expect(await isSameRow(still), 'the unchanged row stayed the same element').toBe(true)
    expect((await watched()).loads, 'the page never reloaded').toBe(0)
  })
})

/** The export window opened for the row named `name`. */
async function expectExportOf(page: Page, name: string): Promise<void> {
  const dialog = page.getByTestId('export-dialog')
  await expect(dialog, 'Export opens its window').toBeVisible()
  await expect(dialog.getByText(name, { exact: true }), 'the window is for the row that was used').toBeVisible()
}

for (const list of ['tests', 'suites', 'regressions'] as const) {
  test(`an open row menu of the ${list} list stays open while another row's run starts and ends, and its Export works`, async ({ page, request }) => {
    const seeded = await seedFor(request, list)
    const environmentId = await e2eEnvironmentId(request)
    await openList(page, list, seeded.name)
    const running = listRow(page, list, seeded.runId)
    await expect(running, 'the row the run will change shows').toBeVisible({ timeout: 15_000 })
    const stillName = `${seeded.name} still`
    await listRow(page, list, seeded.stillId).getByRole('button', { name: `More actions for ${stillName}`, exact: true }).click()
    const menu = page.getByRole('menu')
    await expect(menu, 'the menu opens').toBeVisible()

    const executionId = await startTrackedRun(request, seeded.runType, seeded.runId, environmentId)
    await expect(running.getByText('Running', { exact: true }), 'the run start shows').toBeVisible({ timeout: REFRESH_WAIT_MS })
    await expect(menu, 'the menu is still open once the start shows').toBeVisible()
    expect(await waitForRunEnd(request, executionId)).toBe('passed')
    await expect(running.getByText('Passed', { exact: true }), 'the run end shows').toBeVisible({ timeout: REFRESH_WAIT_MS })
    await expect(menu, 'the menu is still open once the end shows').toBeVisible()

    await menu.getByRole('menuitem', { name: 'Export', exact: true }).click()
    await expectExportOf(page, stillName)
  })
}

test("a row's Export button on the executions list keeps the focus while another run starts and ends, and it works", async ({ page, request }) => {
  const seeded = await seedFor(request, 'executions')
  const environmentId = await e2eEnvironmentId(request)
  const stillRun = await startTrackedRun(request, 'test', seeded.stillId, environmentId)
  expect(await waitForRunEnd(request, stillRun)).toBe('passed')

  await openList(page, 'executions')
  const stillName = `${seeded.name} still`
  const exportButton = listRow(page, 'executions', stillRun).getByRole('button', { name: `Export ${stillName}`, exact: true })
  await expect(exportButton, 'the finished run shows').toBeVisible({ timeout: 15_000 })
  await exportButton.focus()
  await expect(exportButton).toBeFocused()

  const executionId = await startTrackedRun(request, 'test', seeded.runId, environmentId)
  const running = listRow(page, 'executions', executionId)
  await expect(running.getByText('Running', { exact: true }), 'the new run shows').toBeVisible({ timeout: REFRESH_WAIT_MS })
  await expect(exportButton, 'the focus is still on Export once the new run shows').toBeFocused()
  expect(await waitForRunEnd(request, executionId)).toBe('passed')
  await expect(running.getByText('Passed', { exact: true }), 'the run end shows').toBeVisible({ timeout: REFRESH_WAIT_MS })
  await expect(exportButton, 'the focus is still on Export once the end shows').toBeFocused()

  await page.keyboard.press('Enter')
  await expectExportOf(page, stillName)
})
