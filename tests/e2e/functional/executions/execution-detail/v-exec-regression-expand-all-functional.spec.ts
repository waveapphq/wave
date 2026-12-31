/** V-EXEC-REGRESSION-EXPAND-ALL: Expand All and Collapse All on a Regression run's page act on the Suites of the page as shown, and a page keeps its Suites with all their Tests (REQ-5.2.1.40, REQ-5.2.1.50). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { leaveAndGoBack, reloadPage } from '../../../helpers/layout-kept'
import { nextPage, pageLabel, pickPageSize } from '../../../helpers/list-page'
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
import { holdsFor } from '../../../helpers/workbench'

const PREFIX = 'zz-expand-all'
const SUITES = 12
const PAGE_SIZE = 10

let tests: Array<{ id: string; name: string }> = []
let suites: Array<{ id: string; name: string }> = []
let regressionId = ''
let bigRun = ''
let bigRunTwo = ''

test.beforeAll(async ({ request }) => {
  test.setTimeout(240_000)
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  const environmentId = await e2eEnvironmentId(request)
  for (const what of ['apple', 'pear', 'plum']) {
    const name = uniqueName(`${PREFIX} ${what}`)
    tests.push({ id: await seedQuickTest(request, name), name })
  }
  const lone = uniqueName(`${PREFIX} lonely`)
  tests.push({ id: await seedQuickTest(request, lone), name: lone })
  for (let at = 1; at <= SUITES; at++) {
    const name = uniqueName(`${PREFIX} suite ${String(at).padStart(2, '0')}`)
    // The third Suite alone holds the lonely Test, for a search with one match.
    const members = at === 3 ? [tests[0].id, tests[3].id] : tests.slice(0, 3).map(({ id }) => id)
    suites.push({ id: await seedSuite(request, name, members), name })
  }
  regressionId = await seedRegression(request, uniqueName(`${PREFIX} regression`), suites.map(({ id }) => id))
  bigRun = await startTrackedRun(request, 'regression', regressionId, environmentId)
  expect(await waitForRunEnd(request, bigRun, 120_000)).toBe('passed')
  bigRunTwo = await startTrackedRun(request, 'regression', regressionId, environmentId)
  expect(await waitForRunEnd(request, bigRunTwo, 120_000)).toBe('passed')
})

test.afterAll(async ({ request }) => {
  for (const run of await executionsOf(request, regressionId).catch(() => [])) {
    await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
  }
  await deleteEntities(request, { regressions: [regressionId], suites: suites.map(({ id }) => id), tests: tests.map(({ id }) => id) })
  tests = []
  suites = []
})

const detail = (page: Page): Locator => page.getByTestId('execution-detail-page')
const rows = (page: Page): Locator => detail(page).locator('tbody tr')
const search = (page: Page): Locator => detail(page).getByLabel('Search suites')
const expandAll = (page: Page): Locator => detail(page).getByRole('button', { name: 'Expand All', exact: true })
const collapseAll = (page: Page): Locator => detail(page).getByRole('button', { name: 'Collapse All', exact: true })
const toggle = (page: Page, word: 'Expand' | 'Collapse', suite: string): Locator =>
  detail(page).getByRole('button', { name: `${word} ${suite}`, exact: true })

async function openRun(page: Page, run: string): Promise<void> {
  await page.goto(`/executions/${run}`)
  await expect(rows(page).first()).toBeVisible({ timeout: 15_000 })
}

/** The names of a Suite's Tests in this Regression. */
const membersOf = (at: number): string[] => (at === 2 ? [tests[0], tests[3]] : tests.slice(0, 3)).map(({ name }) => name)

/** The table shows these Suites, each with all its Tests when open, in run order. */
async function expectSuites(page: Page, shown: Array<{ at: number; open: boolean }>, what: string): Promise<void> {
  const names = shown.flatMap(({ at, open }) => [suites[at].name, ...(open ? membersOf(at) : [])])
  await expect(rows(page), what).toHaveCount(names.length)
  const texts = await rows(page).allInnerTexts()
  for (const [index, name] of names.entries()) expect(texts[index], `${what}: row ${index + 1}`).toContain(name)
}

const range = (from: number, to: number, open: boolean): Array<{ at: number; open: boolean }> =>
  Array.from({ length: to - from }, (_, index) => ({ at: from + index, open }))

async function expectOn(page: Page, expand: boolean, collapse: boolean, what: string): Promise<void> {
  await expect(expandAll(page), `${what}: Expand All`).toBeEnabled({ enabled: expand })
  await expect(collapseAll(page), `${what}: Collapse All`).toBeEnabled({ enabled: collapse })
}

test('both open and close every Suite, are off with nothing to do, keep their tooltip, and are kept as single clicks are', async ({ page }) => {
  await openRun(page, bigRun)
  await expectOn(page, true, false, 'all closed')
  await expectSuites(page, range(0, SUITES, false), 'all closed')
  await expandAll(page).click()
  await expectSuites(page, range(0, SUITES, true), 'after Expand All every Suite stands with all its Tests')
  await expectOn(page, false, true, 'all open')
  await page.mouse.move(0, 0)
  await expandAll(page).hover({ force: true })
  await expect(page.getByRole('tooltip').first(), 'an off button keeps its tooltip').toContainText('Expand All')

  await toggle(page, 'Collapse', suites[1].name).click()
  await expectOn(page, true, true, 'one closed by hand')
  const oneClosed = range(0, SUITES, true).map((entry) => (entry.at === 1 ? { ...entry, open: false } : entry))
  await expectSuites(page, oneClosed, 'one closed by hand')
  await leaveAndGoBack(page, detail(page))
  await expectSuites(page, oneClosed, 'after leaving')
  await reloadPage(page, detail(page))
  await expectSuites(page, oneClosed, 'after a reload')

  await collapseAll(page).click()
  await expectSuites(page, range(0, SUITES, false), 'after Collapse All')
  await expectOn(page, true, false, 'all closed again')
  await page.mouse.move(0, 0)
  await collapseAll(page).hover({ force: true })
  await expect(page.getByRole('tooltip').first()).toContainText('Collapse All')
  await reloadPage(page, detail(page))
  await expectSuites(page, range(0, SUITES, false), 'the closed Suites after a reload')
})

test('in a search they act on the result only and are forgotten with it; with no Suite shown both are off', async ({ page }) => {
  await openRun(page, bigRunTwo)
  await toggle(page, 'Expand', suites[0].name).click()
  const before = range(0, SUITES, false).map((entry) => (entry.at === 0 ? { ...entry, open: true } : entry))
  await expectSuites(page, before, 'one open by hand')

  await search(page).fill('lonely')
  await expect(rows(page), 'the search opens the Suite of the match').toHaveCount(2)
  await expectOn(page, false, true, 'the result is open')
  await collapseAll(page).click()
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toContainText(suites[2].name)
  await expectOn(page, true, false, 'the result is closed')
  await expandAll(page).click()
  await expect(rows(page)).toHaveCount(2)
  await search(page).fill('no such name anywhere')
  await expectOn(page, false, false, 'no Suite shows')
  await search(page).fill('')
  await expectSuites(page, before, 'cleared, the Suites are as they were')
})

test('they act on the Suites of the page on screen, and a page counts Suites only', async ({ page }) => {
  await openRun(page, bigRun)
  await pickPageSize(page, detail(page), PAGE_SIZE)
  await expect(pageLabel(detail(page))).toHaveText('Page 1 of 2')
  await expectOn(page, true, false, 'page one')
  await expandAll(page).click()
  await expectSuites(page, range(0, PAGE_SIZE, true), 'page one keeps its ten Suites, each with all its Tests')
  await expect(pageLabel(detail(page)), 'open Suites push none to another page').toHaveText('Page 1 of 2')

  await nextPage(detail(page))
  await expect(pageLabel(detail(page))).toHaveText('Page 2 of 2')
  await expectSuites(page, range(PAGE_SIZE, SUITES, false), 'page two was not opened')
  await expectOn(page, true, false, 'page two')
  await expandAll(page).click()
  await expectSuites(page, range(PAGE_SIZE, SUITES, true), 'page two opened')
  await collapseAll(page).click()
  await detail(page).getByRole('button', { name: 'Previous page', exact: true }).click()
  await expectSuites(page, range(0, PAGE_SIZE, true), 'page one is as it was left')
})

test('Tab reaches them after Name, and Enter and Space press them without touching the order of the rows', async ({ page }) => {
  await openRun(page, bigRunTwo)
  await expect(expandAll(page)).toBeVisible()
  const start = await rows(page).count()
  await detail(page).getByRole('columnheader', { name: /Name/ }).first().focus()
  await page.keyboard.press('Tab')
  await expect(expandAll(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expectSuites(page, range(0, SUITES, true), 'Enter opens every Suite, in run order')
  expect(await rows(page).count()).toBeGreaterThan(start)
  await page.keyboard.press('Tab')
  await expect(collapseAll(page)).toBeFocused()
  await page.keyboard.press('Space')
  await expectSuites(page, range(0, SUITES, false), 'Space closes every Suite, in run order')
})

test('during a run they work the same, and the refresh keeps what is open', async ({ page, request }) => {
  const hold = await seedHoldTest(request, uniqueName(`${PREFIX} hold`), 60_000)
  const names = [uniqueName(`${PREFIX} live one`), uniqueName(`${PREFIX} live two`)]
  const live = [await seedSuite(request, names[0], [tests[0].id, hold]), await seedSuite(request, names[1], [tests[1].id])]
  const regression = await seedRegression(request, uniqueName(`${PREFIX} live`), live)
  try {
    const run = await startTrackedRun(request, 'regression', regression, await e2eEnvironmentId(request))
    await openRun(page, run)
    await expect(rows(page)).toHaveCount(2)
    await expectOn(page, true, false, 'during the run')
    await expandAll(page).click()
    await expect(rows(page)).toHaveCount(5)
    await holdsFor(page, 4_000, async () => {
      expect(await rows(page).count(), 'two refreshes keep the Suites open').toBe(5)
    })
    await expect(rows(page).nth(1).getByTestId('status-badge-passed')).toBeVisible()
    await collapseAll(page).click()
    await holdsFor(page, 4_000, async () => {
      expect(await rows(page).count(), 'and closed ones closed').toBe(2)
    })
  } finally {
    await stopRunsOf(request, [regression])
    for (const entry of await executionsOf(request, regression)) await request.delete(`${BACKEND_URL}/executions/${entry.id}`)
    await deleteEntities(request, { regressions: [regression], suites: live, tests: [hold] })
  }
})
