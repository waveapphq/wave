/** V-LAST-STATUS: every list shows, filters and sorts the six last statuses, Skipped included, and the Suite and Regression pages show real rows (LIST-7, REQ-5.2.1.35, REQ-5.2.1.36, REQ-5.2.1.37). */

import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { filterChoices, rowOf, tableRows, toggleFilter } from '../../../helpers/list-page'
import { REGRESSION_PAGE, SUITE_PAGE, editMembers, openMemberPicker } from '../../../helpers/member-lists'
import { seedFinishedRun, type FinalStatus } from '../../../helpers/seed-execution'
import {
  deleteEntities,
  e2eEnvironmentId,
  executionsOf,
  seedHoldTest,
  seedQuickTest,
  seedRegression,
  seedSkipTest,
  seedSuite,
  startTrackedRun,
  stopRunsOf,
  uniqueName,
  waitForRunEnd,
} from '../../../helpers/tracked-run'

/** The order every filter and every sort by status has. */
const SIX = ['Running', 'Passed', 'Failed', 'Stopped', 'Skipped', 'Never Run'] as const
type Label = (typeof SIX)[number]
type Kind = 'test' | 'suite' | 'regression'
const KINDS: Kind[] = ['test', 'suite', 'regression']
// Never Run is seeded first, so a sort that cannot place Skipped leaves it behind Never Run.
const ENDED: Array<[label: Label, status: FinalStatus | null]> = [
  ['Never Run', null],
  ['Skipped', 'skipped'],
  ['Stopped', 'stopped'],
  ['Failed', 'failed'],
  ['Passed', 'passed'],
]

const TOKEN = uniqueName('zz-last-status')
const ENDED_HOURS_AGO = 3
const ENDED_AGO = `${ENDED_HOURS_AGO} hours ago`
/** The last run of the rows that did not end hours ago. */
const LAST_RUN: Partial<Record<Label, RegExp>> = { 'Never Run': /^Never$/, Running: /^(?!Never).+/ }

const ids: Record<Kind, Partial<Record<Label, string>>> = { test: {}, suite: {}, regression: {} }
const runs: string[] = []
let memberSuite = ''
let memberRegression = ''

const nameOf = (kind: Kind, label: Label): string => `${TOKEN} ${kind} ${label}`
const badge = (label: Label): string => `status-badge-${label.toLowerCase().replace(' ', '-')}`

/** Create one entity of a kind; a Suite holds a Test and a Regression a Suite, of the same status. */
async function make(request: APIRequestContext, kind: Kind, label: Label): Promise<string> {
  const name = nameOf(kind, label)
  if (kind === 'test') return label === 'Running' ? seedHoldTest(request, name, 90_000) : seedQuickTest(request, name)
  if (kind === 'suite') return seedSuite(request, name, [ids.test[label]!])
  return seedRegression(request, name, [ids.suite[label]!])
}

test.beforeAll(async ({ request }) => {
  test.setTimeout(120_000)
  for (const kind of KINDS) {
    ids[kind].Running = await make(request, kind, 'Running')
    for (const [label, status] of ENDED) {
      const id = await make(request, kind, label)
      ids[kind][label] = id
      if (!status) continue
      const window = { startedHoursAgo: ENDED_HOURS_AGO + 2, endedHoursAgo: ENDED_HOURS_AGO }
      runs.push((await seedFinishedRun(request, { entityType: kind, entityId: id, name: nameOf(kind, label), status, ...window })).id)
    }
  }
  memberSuite = await seedSuite(request, `${TOKEN} all tests`, SIX.map((label) => ids.test[label]!))
  memberRegression = await seedRegression(request, `${TOKEN} all suites`, SIX.map((label) => ids.suite[label]!))
})

test.afterEach(async ({ request }) => {
  await stopRunsOf(request, KINDS.map((kind) => ids[kind].Running!).filter(Boolean))
})

test.afterAll(async ({ request }) => {
  for (const id of runs) await request.delete(`${BACKEND_URL}/executions/${id}`).catch(() => undefined)
  for (const kind of KINDS) {
    if (!ids[kind].Running) continue
    for (const run of await executionsOf(request, ids[kind].Running!).catch(() => [])) {
      await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
  }
  await deleteEntities(request, {
    regressions: [...Object.values(ids.regression), memberRegression],
    suites: [...Object.values(ids.suite), memberSuite],
    tests: Object.values(ids.test),
  })
})

/** Start the run that makes the Running one run. */
async function startRunning(request: APIRequestContext, kind: Kind): Promise<void> {
  await startTrackedRun(request, kind, ids[kind].Running!, await e2eEnvironmentId(request))
}

async function openKind(page: Page, kind: Kind): Promise<void> {
  await page.goto(`/${kind}s?search=${encodeURIComponent(`${TOKEN} ${kind}`)}`)
  await expect(tableRows(page)).toHaveCount(SIX.length, { timeout: 15_000 })
}

/** Turn on table columns that are hidden at first. */
async function showColumns(page: Page, labels: string[]): Promise<void> {
  await page.getByTestId('columns-button').click()
  for (const label of labels) await page.getByRole('menuitemcheckbox', { name: label, exact: true }).click()
  await page.keyboard.press('Escape')
  for (const label of labels) await expect(page.getByRole('columnheader', { name: label, exact: true })).toBeVisible()
}

test.describe('V-LAST-STATUS: the lists', () => {
  for (const kind of KINDS) {
    test(`the ${kind}s list filters by each of the six statuses`, async ({ page, request }) => {
      test.setTimeout(150_000)
      await startRunning(request, kind)
      await openKind(page, kind)
      expect(await filterChoices(page, 'filter-status'), 'the filter offers the six in order').toEqual([...SIX])
      for (const label of SIX) {
        await toggleFilter(page, 'filter-status', [label])
        await expect(tableRows(page), `${label} alone is listed`).toHaveCount(1)
        await expect(rowOf(page, ids[kind][label]!).getByTestId(badge(label))).toHaveText(label)
        await toggleFilter(page, 'filter-status', [label])
        await expect(tableRows(page)).toHaveCount(SIX.length)
      }
    })

    test(`the ${kind}s list sorts by status in the same order`, async ({ page, request }) => {
      await startRunning(request, kind)
      await openKind(page, kind)
      const header = page.getByRole('columnheader', { name: 'Status', exact: true })
      const shown = () => page.locator('tr[data-row-id] [data-testid^="status-badge-"]').allInnerTexts()
      for (const [direction, order] of [['ascending', [...SIX]], ['descending', [...SIX].reverse()]] as const) {
        await header.click()
        await expect(header).toHaveAttribute('aria-sort', direction)
        await expect.poll(shown, { message: `${direction} by status` }).toEqual(order)
      }
    })
  }

  test('a Regression whose every Test was skipped reads Skipped, not Running, in gray', async ({ page, request }) => {
    const skip = await seedSkipTest(request, uniqueName('zz-last-status skip'), 'suite')
    const suite = await seedSuite(request, uniqueName('zz-last-status skip suite'), [skip])
    const name = uniqueName('zz-last-status skip regression')
    const regression = await seedRegression(request, name, [suite])
    const run = await startTrackedRun(request, 'regression', regression, await e2eEnvironmentId(request))
    expect(await waitForRunEnd(request, run), 'the run ends skipped').toBe('skipped')

    await page.goto(`/regressions?search=${encodeURIComponent(name)}`)
    const skipped = rowOf(page, regression).getByTestId('status-badge-skipped')
    await expect(skipped, 'the ended run reads Skipped').toHaveText('Skipped')
    await expect(rowOf(page, regression).getByTestId('status-badge-running')).toHaveCount(0)
    const gray = await skipped.evaluate((el) => getComputedStyle(el).color)
    await openKind(page, 'test')
    await expect(rowOf(page, ids.test['Never Run']!).getByTestId('status-badge-never-run'), 'the gray of Never Run').toHaveCSS('color', gray)

    await request.delete(`${BACKEND_URL}/executions/${run}`)
    await deleteEntities(request, { regressions: [regression], suites: [suite], tests: [skip] })
  })
})

test.describe('V-LAST-STATUS: the Suite and Regression pages', () => {
  for (const on of [SUITE_PAGE, REGRESSION_PAGE]) {
    const kind: Kind = on.what === 'Suite' ? 'test' : 'suite'
    const open = () => `/${on.route}/${on.what === 'Suite' ? memberSuite : memberRegression}`

    test(`the ${kind}s of a ${on.what} page show their real status, last run and dates`, async ({ page, request }) => {
      await startRunning(request, kind)
      await page.goto(open())
      await expect(tableRows(page)).toHaveCount(SIX.length)
      await showColumns(page, ['Created At', 'Updated At'])
      for (const label of SIX) {
        const row = rowOf(page, ids[kind][label]!)
        await expect(row.locator('[data-testid^="status-badge-"]'), `the ${label} row`).toHaveText(label)
        await expect(row.getByTestId(`${kind}-last-run`), `the last run of the ${label} row`).toHaveText(LAST_RUN[label] ?? ENDED_AGO)
        for (const column of ['created-at', 'updated-at']) {
          await expect(row.getByTestId(`${kind}-${column}`)).not.toHaveText(/^(Never|-|)$/)
        }
      }
    })

    test(`the Status filter of a ${on.what} page offers the six and narrows its table`, async ({ page, request }) => {
      await startRunning(request, kind)
      await page.goto(open())
      await expect(tableRows(page)).toHaveCount(SIX.length)
      expect(await filterChoices(page, 'filter-status'), 'the filter offers the six in order').toEqual([...SIX])
      for (const label of SIX) {
        await toggleFilter(page, 'filter-status', [label])
        await expect(tableRows(page), `${label} alone is listed`).toHaveCount(1)
        await expect(rowOf(page, ids[kind][label]!)).toBeVisible()
        await toggleFilter(page, 'filter-status', [label])
      }
    })

    test(`the window that adds ${kind}s to a ${on.what} shows each status`, async ({ page, request }) => {
      await startRunning(request, kind)
      const name = uniqueName('zz-last-status empty')
      const empty = on.what === 'Suite' ? await seedSuite(request, name, []) : await seedRegression(request, name, [])
      await page.goto(`/${on.route}/${empty}`)
      await editMembers(page, on)
      const picker = await openMemberPicker(page, on, `${TOKEN} ${kind}`)
      await expect(picker.getByTestId(on.pickerRow)).toHaveCount(SIX.length)
      for (const label of [...SIX].reverse()) {
        const row = picker.getByTestId(on.pickerRow).filter({ hasText: nameOf(kind, label) })
        await expect(row.getByText(label, { exact: true }), `${label} in the window`).toBeVisible()
      }
      await deleteEntities(request, on.what === 'Suite' ? { suites: [empty] } : { regressions: [empty] })
    })
  }
})

test.describe('V-LAST-STATUS: a skipped run elsewhere', () => {
  let skipTest = ''
  let name = ''
  let run = ''

  test.beforeAll(async ({ request }) => {
    name = uniqueName('zz-last-status skipped run')
    skipTest = await seedSkipTest(request, name)
    run = await startTrackedRun(request, 'test', skipTest, await e2eEnvironmentId(request))
    expect(await waitForRunEnd(request, run)).toBe('skipped')
    await request.post(`${BACKEND_URL}/executions/${run}/report?format=json`)
    await expect
      .poll(async () => (await (await request.get(`${BACKEND_URL}/executions/${run}/report?format=json`)).json()).data?.status, {
        message: 'the report of the skipped run is written',
      })
      .toBe('completed')
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/executions/${run}`).catch(() => undefined)
    await deleteEntities(request, { tests: [skipTest] })
  })

  for (const list of ['reports', 'artifacts'] as const) {
    test(`the ${list} list filters by Skipped`, async ({ page }) => {
      await page.goto(`/${list}`)
      await expect(rowOf(page, run).getByTestId('status-badge-skipped')).toHaveText('Skipped', { timeout: 15_000 })
      expect(await filterChoices(page, 'filter-status'), 'Skipped comes after Stopped').toEqual(['Passed', 'Failed', 'Stopped', 'Skipped'])
      await toggleFilter(page, 'filter-status', ['Skipped'])
      await expect(rowOf(page, run)).toBeVisible()
      await expect(page.getByTestId('error-state')).toHaveCount(0)
      expect(await page.locator('tr[data-row-id] [data-testid^="status-badge-"]').allInnerTexts()).not.toContain('Passed')
      await toggleFilter(page, 'filter-status', ['Skipped'])
      await toggleFilter(page, 'filter-status', ['Stopped'])
      await expect(rowOf(page, run)).toHaveCount(0)
    })
  }

  test('the Dashboard and the Executions list read Skipped', async ({ page }) => {
    await page.goto('/dashboard')
    const card = page.getByTestId('execution-card').filter({ hasText: name })
    await expect(card.getByTestId('execution-status-info')).toContainText('Skipped', { timeout: 15_000 })
    await page.goto(`/executions?search=${encodeURIComponent(name)}`)
    await expect(rowOf(page, run).getByTestId('status-badge-skipped')).toHaveText('Skipped')
  })
})
