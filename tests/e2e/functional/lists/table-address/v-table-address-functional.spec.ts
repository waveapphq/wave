/** V-TABLE-ADDRESS: every table outside a dialog keeps its search, filters, page and page size in the address, one step per change (REQ-5.2.1.50, REQ-5.2.1.5). */

import { randomUUID } from 'node:crypto'
import { rootCertificates } from 'node:tls'
import type { Browser } from '@playwright/test'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, FRONTEND_URL } from '../../../helpers/config'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { publishLibraryFunction } from '../../../helpers/fn-seed'
import { addressOf, nextPage, pageLabel, pathOf, pickPageSize, rowOf, tableRows, toggleFilter } from '../../../helpers/list-page'
import { SSH_HOST_KEY } from '../../../helpers/network-settings'
import { seedProfile } from '../../../helpers/profiles'
import { LOCAL_ENVIRONMENT_ID } from '../../../helpers/seed-execution'
import {
  deleteEntities,
  e2eEnvironmentId,
  executionsOf,
  seedQuickTest,
  seedRegression,
  seedSuite,
  waitForRunEnd,
} from '../../../helpers/tracked-run'

/** Two more than the smallest page holds. */
const ITEMS = 12
/** Short, so that a Function can take the names made from it. */
const TOKEN = `zz-table-addr-${randomUUID().slice(0, 8)}`
const ITEM = `${TOKEN} item`
const ODD = `${TOKEN}-odd`
const nn = (n: number): string => String(n).padStart(2, '0')
const itemName = (n: number): string => `${ITEM} ${nn(n)}`
const hostName = (n: number): string => `${TOKEN}-${nn(n)}.example.test`
const tagsOf = (n: number): string[] => (n % 2 === 1 ? [ODD] : [])

const made = {
  tests: [] as string[],
  suites: [] as string[],
  regressions: [] as string[],
  functions: [] as string[],
  profiles: [] as string[],
  environments: [] as string[],
  hosts: [] as string[],
  certificates: [] as string[],
}
let allSuite = ''
let allRegression = ''
let suiteRun = ''
let regressionRun = ''
let builtInName = ''
let additionalName = ''

async function answerOf(resp: Awaited<ReturnType<APIRequestContext['get']>>, what: string): Promise<any> {
  const body = await resp.json().catch(() => null)
  expect(resp.ok(), `${what}: ${resp.status()} ${JSON.stringify(body)}`).toBeTruthy()
  return body?.data ?? body
}

async function runToPassed(request: APIRequestContext, data: Record<string, unknown>): Promise<string> {
  const run = String((await answerOf(await request.post(`${BACKEND_URL}/executions`, { data }), 'POST /executions')).id)
  expect(await waitForRunEnd(request, run)).toBe('passed')
  return run
}

test.beforeAll(async ({ request }) => {
  test.setTimeout(300_000)
  const environment_id = await e2eEnvironmentId(request)
  // One more than the pages show: the run tables leave it out as Excluded.
  for (let n = 1; n <= ITEMS + 1; n++) {
    made.tests.push(await seedQuickTest(request, n > ITEMS ? `${TOKEN} left out` : itemName(n), tagsOf(n)))
    made.suites.push(await seedSuite(request, n > ITEMS ? `${TOKEN} left out` : itemName(n), [made.tests[n - 1]], tagsOf(n)))
  }
  for (let n = 1; n <= ITEMS + 1; n++) {
    const name = n > ITEMS ? `${TOKEN} left out` : itemName(n)
    made.regressions.push(await seedRegression(request, name, [made.suites[n - 1]], tagsOf(n)))
    made.functions.push((await publishLibraryFunction(request, { name, tags: tagsOf(n) })).functionId)
    const values =
      n % 2 === 1
        ? { type: 'custom', config: { user: { type: 'string', secret: false, value: 'u' } } }
        : { type: 'ssh', environment_values: { [LOCAL_ENVIRONMENT_ID]: { host: 'ssh.example', port: 22 } } }
    made.profiles.push((await seedProfile(request, { name, ...values })).id)
    const environment = await request.post(`${BACKEND_URL}/environments/`, { data: { name, description: '', tags: tagsOf(n) } })
    made.environments.push(String((await answerOf(environment, 'POST /environments')).id))
  }
  allSuite = await seedSuite(request, `${TOKEN} all`, made.tests)
  allRegression = await seedRegression(request, `${TOKEN} all`, made.suites)

  const hosts = Array.from({ length: ITEMS }, (_, i) => ({ host: hostName(i + 1), port: 22, key_type: 'ED25519', key: SSH_HOST_KEY }))
  const view = await answerOf(await request.patch(`${BACKEND_URL}/network/ssh-hosts`, { data: { add: hosts } }), 'PATCH /network/ssh-hosts')
  made.hosts = (view.hosts as Array<{ id: string; host: string }>).filter((row) => row.host.startsWith(TOKEN)).map((row) => row.id)
  const before = await answerOf(await request.get(`${BACKEND_URL}/network/certificates`), 'GET /network/certificates')
  const had = new Set((before.additional as Array<{ id: string }>).map((row) => row.id))
  const pems = rootCertificates.slice(0, ITEMS)
  const after = await answerOf(
    await request.patch(`${BACKEND_URL}/network/certificates`, { data: { add: pems, remove: [] } }),
    'PATCH /network/certificates',
  )
  const added = (after.additional as Array<{ id: string; name: string }>).filter((row) => !had.has(row.id))
  made.certificates = added.map((row) => row.id)
  additionalName = added[0].name
  builtInName = (await answerOf(await request.get(`${BACKEND_URL}/network/certificates/builtin`), 'GET builtin')).certificates[0].name

  for (const id of made.tests.slice(0, ITEMS)) {
    const run = await runToPassed(request, { type: 'test', id, environment_id })
    // The report gives the run its row on the Artifacts list.
    await answerOf(await request.post(`${BACKEND_URL}/executions/${run}/report?format=json`), 'POST report')
  }
  suiteRun = await runToPassed(request, { type: 'suite', id: allSuite, environment_id, selected_tests: made.tests.slice(0, ITEMS) })
  const selected_tests = made.suites.slice(0, ITEMS).map((suite_id, i) => ({ suite_id, test_id: made.tests[i] }))
  regressionRun = await runToPassed(request, { type: 'regression', id: allRegression, environment_id, selected_tests })
  await answerOf(await request.post(`${BACKEND_URL}/executions/${suiteRun}/report?format=json`), 'POST report')
})

test.afterAll(async ({ request }) => {
  for (const id of [...made.tests, allSuite, allRegression].filter(Boolean)) {
    for (const run of await executionsOf(request, id).catch(() => [])) {
      await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
  }
  await deleteEntities(request, {
    regressions: [...made.regressions, allRegression],
    suites: [...made.suites, allSuite],
    tests: made.tests,
  })
  for (const id of made.functions) await request.delete(`${BACKEND_URL}/functions/${id}?cascade=true`).catch(() => undefined)
  for (const id of made.profiles) await request.delete(`${BACKEND_URL}/profiles/${id}`).catch(() => undefined)
  for (const id of made.environments) await request.delete(`${BACKEND_URL}/environments/${id}`).catch(() => undefined)
  await request.patch(`${BACKEND_URL}/network/ssh-hosts`, { data: { remove: made.hosts } }).catch(() => undefined)
  await request.patch(`${BACKEND_URL}/network/certificates`, { data: { add: [], remove: made.certificates } }).catch(() => undefined)
})

type Step = 'size' | 'page' | 'search'

interface TableCase {
  table: string
  at: () => string
  /** The one table, where a page shows two or its search stands inside it. */
  scope?: string
  /** What every name of this table starts with in the address. */
  prefix?: string
  /** Typed first, so the table holds only the seeded rows. */
  narrow?: string
  /** A search that leaves fewer rows. */
  find: () => string
  sizes: [from: number, to: number]
  steps: Step[]
  /** Another part of the address, which must stay. */
  keep?: [key: string, value: () => string]
}

const LIST: Pick<TableCase, 'narrow' | 'find' | 'sizes' | 'steps'> = {
  narrow: ITEM,
  find: () => itemName(3),
  sizes: [25, 10],
  steps: ['size', 'page', 'search'],
}
const NETWORK: Pick<TableCase, 'sizes' | 'steps'> = { sizes: [10, 25], steps: ['page', 'size', 'search'] }

/** The lists whose address held the search, the filters and the page before, but not as steps. */
const LISTS: TableCase[] = [
  { table: 'the Tests list', at: () => '/tests', ...LIST },
  { table: 'the Suites list', at: () => '/suites', ...LIST },
  { table: 'the Regressions list', at: () => '/regressions', ...LIST },
  { table: 'the Functions list', at: () => '/functions', ...LIST },
  { table: 'the Profiles list', at: () => '/profiles', ...LIST },
  // These lists open with 10 rows a page, so the address asks for the size the steps start from.
  { table: 'the Executions list', at: () => '/executions?pageSize=25', ...LIST },
  { table: 'the Reports list', at: () => '/reports?pageSize=25', ...LIST },
]

const TABLES: TableCase[] = [
  { table: 'the Artifacts list', at: () => '/artifacts?pageSize=25', ...LIST },
  { table: 'the Environments table', at: () => '/settings/environments', ...LIST },
  {
    table: 'the Trusted SSH Hosts table',
    at: () => '/settings/network/ssh-hosts?session=kept',
    scope: 'trusted-hosts-table',
    narrow: TOKEN,
    find: () => hostName(3),
    keep: ['session', () => 'kept'],
    ...NETWORK,
  },
  {
    table: 'the Built-in Authorities table',
    at: () => '/settings/network/certificates',
    scope: 'built-in-authorities-table',
    prefix: 'builtin-',
    find: () => builtInName,
    ...NETWORK,
  },
  {
    table: 'the Additional Certificates table',
    at: () => '/settings/network/certificates',
    scope: 'additional-certificates-table',
    prefix: 'additional-',
    find: () => additionalName,
    ...NETWORK,
  },
  {
    table: 'the Tests table of a Suite page',
    at: () => `/suites/${allSuite}?regressionId=${allRegression}`,
    ...LIST,
    keep: ['regressionId', () => allRegression],
  },
  { table: 'the Suites table of a Regression page', at: () => `/regressions/${allRegression}`, ...LIST },
  { table: 'the Tests table of a Suite run', at: () => `/executions/${suiteRun}`, ...LIST, narrow: undefined },
  { table: 'the Suites table of a Regression run', at: () => `/executions/${regressionRun}`, ...LIST, narrow: undefined },
]

const scopeOf = (page: Page, c: TableCase): Page | Locator => (c.scope ? page.getByTestId(c.scope) : page)
const boxOf = (page: Page, c: TableCase): Locator =>
  (c.scope ? page.getByTestId(c.scope) : page.getByTestId('filters-section')).getByRole('searchbox')

/** What the table shows: its search, page, size and rows. */
async function shown(page: Page, c: TableCase): Promise<Record<string, unknown>> {
  const scope = scopeOf(page, c)
  const text = async (locator: Locator): Promise<string | null> =>
    (await locator.count()) === 1 ? locator.innerText().catch(() => null) : null
  return {
    search: await boxOf(page, c).inputValue({ timeout: 1_000 }).catch(() => null),
    page: await text(pageLabel(scope)),
    size: await text(scope.getByTestId('page-size-selector')),
    rows: await tableRows(scope).evaluateAll((rows) => rows.map((row) => row.getAttribute('data-row-id'))),
  }
}

/** Do one change and wait until the table shows other rows. */
async function change(page: Page, c: TableCase, step: Step | 'narrow'): Promise<void> {
  const scope = scopeOf(page, c)
  const before = JSON.stringify((await shown(page, c)).rows)
  if (step === 'size') await pickPageSize(page, scope, c.sizes[1])
  else if (step === 'page') await nextPage(scope)
  else await boxOf(page, c).fill(step === 'narrow' ? c.narrow! : c.find())
  await expect
    .poll(async () => {
      const rows = (await shown(page, c)).rows as string[]
      return rows.length > 0 && JSON.stringify(rows) !== before
    }, { message: `${step} changes the rows of ${c.table}` })
    .toBe(true)
}

/** The parts of the address this table owns, page 1 the same as no page. */
function held(page: Page, c: TableCase): Record<string, string | null> {
  const p = c.prefix ?? ''
  const parts = addressOf(page, [`${p}search`, `${p}page`, `${p}pageSize`, ...(c.keep ? [c.keep[0]] : [])])
  return { ...parts, [`${p}page`]: parts[`${p}page`] ?? '1' }
}

/** What the address must hold after a change, given what it held before. */
function after(c: TableCase, before: Record<string, string | null>, step: Step): Record<string, string | null> {
  const p = c.prefix ?? ''
  if (step === 'page') return { ...before, [`${p}page`]: '2' }
  if (step === 'size') return { ...before, [`${p}page`]: '1', [`${p}pageSize`]: String(c.sizes[1]) }
  return { ...before, [`${p}page`]: '1', [`${p}search`]: c.find() }
}

async function expectSharedLink(browser: Browser, address: string, c: TableCase, look: Record<string, unknown>): Promise<void> {
  const context = await browser.newContext({ baseURL: FRONTEND_URL })
  const page = await context.newPage()
  await page.goto(address)
  await expect.poll(() => shown(page, c), { message: `a second browser shows the same at ${address}`, timeout: 15_000 }).toEqual(look)
  await context.close()
}

/** Open the table, narrow it to the seeded rows, and prove they stand there. */
async function openTable(page: Page, c: TableCase): Promise<void> {
  await page.goto(c.at())
  await expect(tableRows(scopeOf(page, c)).first()).toBeVisible({ timeout: 20_000 })
  if (!c.narrow) return
  // Down to one row first: the seeded rows coming back prove that the typed search took effect, not only that it was typed.
  await boxOf(page, c).fill(c.find())
  await expect(tableRows(scopeOf(page, c)), `${c.table} finds one seeded row`).toHaveCount(1, { timeout: 15_000 })
  await boxOf(page, c).fill(c.narrow)
  const seeded = c.steps[0] === 'page' ? c.sizes[0] : ITEMS
  await expect(tableRows(scopeOf(page, c)), `${c.table} shows the seeded rows`).toHaveCount(seeded, { timeout: 15_000 })
}

for (const [group, cases] of [['a list', LISTS], ['a table', TABLES]] as const) {
  test.describe(`V-TABLE-ADDRESS: ${group} follows its address`, () => {
    for (const c of cases) {
      test(`${c.table} keeps page, size and search in the address, and Back and Forward go one change at a time`, async ({
        page,
        browser,
      }) => {
        const p = c.prefix ?? ''
        await openTable(page, c)
        const states = [{ look: await shown(page, c), address: pathOf(page) }]
        let before = held(page, c)
        if (c.narrow) before = { ...before, [`${p}search`]: c.narrow }

        for (const step of c.steps) {
          await change(page, c, step)
          before = after(c, before, step)
          // A size nobody picked may stand in the address of a table or be left out of it.
          const wanted = c.steps.indexOf(step) < c.steps.indexOf('size') ? { ...before, [`${p}pageSize`]: held(page, c)[`${p}pageSize`] } : before
          await expect.poll(() => held(page, c), { message: `${step} of ${c.table} stands in the address` }).toEqual(wanted)
          states.push({ look: await shown(page, c), address: pathOf(page) })
        }

        const last = states.length - 1
        for (let at = last - 1; at >= 0; at--) {
          await page.goBack()
          await expect.poll(() => shown(page, c), { message: `Back undoes ${c.steps[at]} of ${c.table}` }).toEqual(states[at].look)
          const size = held(page, c)[`${p}pageSize`]
          expect(c.steps[at] === 'size' ? size : String(c.sizes[0]), 'the entry left by the first size change holds the old size').toBe(String(c.sizes[0]))
        }
        for (let at = 1; at <= last; at++) {
          await page.goForward()
          await expect.poll(() => shown(page, c), { message: `Forward does ${c.steps[at - 1]} of ${c.table} again` }).toEqual(states[at].look)
        }

        await page.reload()
        await expect.poll(() => shown(page, c), { message: 'a reload shows the same', timeout: 15_000 }).toEqual(states[last].look)
        await expectSharedLink(browser, states[last].address, c, states[last].look)
        await expectSharedLink(browser, states[last - 1].address, c, states[last - 1].look)
      })
    }
  })
}

interface FilterCase {
  table: TableCase
  filter: 'status' | 'type' | 'tags'
  choice: string
  value: string
  rows: number
}

const find = (table: string): TableCase => [...LISTS, ...TABLES].find((c) => c.table === table)!

const FILTERS_OF_LISTS: FilterCase[] = [
  { table: find('the Tests list'), filter: 'tags', choice: ODD, value: ODD, rows: 6 },
  { table: find('the Suites list'), filter: 'status', choice: 'Never Run', value: 'never_run', rows: 12 },
  { table: find('the Regressions list'), filter: 'status', choice: 'Never Run', value: 'never_run', rows: 12 },
  { table: find('the Functions list'), filter: 'tags', choice: ODD, value: ODD, rows: 6 },
  { table: find('the Profiles list'), filter: 'type', choice: 'ssh', value: 'ssh', rows: 6 },
  { table: find('the Executions list'), filter: 'type', choice: 'Test', value: 'test', rows: 12 },
  { table: find('the Reports list'), filter: 'status', choice: 'Passed', value: 'passed', rows: 12 },
]

const FILTERS: FilterCase[] = [
  { table: find('the Artifacts list'), filter: 'type', choice: 'Test', value: 'test', rows: 12 },
  { table: find('the Environments table'), filter: 'tags', choice: ODD, value: ODD, rows: 6 },
  { table: find('the Tests table of a Suite page'), filter: 'tags', choice: ODD, value: ODD, rows: 6 },
  { table: find('the Suites table of a Regression page'), filter: 'tags', choice: ODD, value: ODD, rows: 6 },
]

for (const [group, cases] of [['a list', FILTERS_OF_LISTS], ['a table', FILTERS]] as const) {
  test.describe(`V-TABLE-ADDRESS: a filter of ${group} stands in the address`, () => {
    for (const { table: c, filter, choice, value, rows } of cases) {
      test(`the ${filter} filter of ${c.table} is one step, and a reload keeps it`, async ({ page, browser }) => {
        await openTable(page, c)
        await toggleFilter(page, `filter-${filter}`, [choice])
        await expect(tableRows(page)).toHaveCount(rows)
        await expect.poll(() => addressOf(page, [filter, 'search']), { message: `the ${filter} filter stands in the address` }).toEqual({
          [filter]: value,
          search: c.narrow!,
        })
        const filtered = { look: await shown(page, c), address: pathOf(page), button: await page.getByTestId(`filter-${filter}`).innerText() }

        await page.goBack()
        await expect.poll(() => addressOf(page, [filter, 'search']), { message: 'Back takes the filter away and keeps the search' }).toEqual({
          [filter]: null,
          search: c.narrow!,
        })
        await expect(tableRows(page)).toHaveCount(ITEMS)
        await page.goForward()
        await expect(page.getByTestId(`filter-${filter}`)).toHaveText(filtered.button)
        await expect(tableRows(page)).toHaveCount(rows)

        await page.reload()
        await expect(page.getByTestId(`filter-${filter}`), 'a reload keeps the filter').toHaveText(filtered.button)
        await expect(tableRows(page)).toHaveCount(rows)
        await expectSharedLink(browser, filtered.address, c, filtered.look)
      })
    }
  })
}

test.describe('V-TABLE-ADDRESS: the status filter of a run', () => {
  const SHOWN = ['Passed', 'Failed', 'Running', 'Pending', 'Skipped', 'Stopped']
  const RUNS: Array<[what: string, at: () => string]> = [
    ['Suite', () => `/executions/${suiteRun}`],
    ['Regression', () => `/executions/${regressionRun}`],
  ]
  for (const [what, at] of RUNS) {
    test(`a ${what} run names no status while Excluded is hidden, and status=all once the filter is cleared`, async ({ page }) => {
      await page.goto(at())
      await expect(tableRows(page), 'the excluded one is hidden').toHaveCount(ITEMS, { timeout: 20_000 })
      expect(addressOf(page, ['status']), 'the default stands in no address').toEqual({ status: null })

      await toggleFilter(page, 'filter-status', SHOWN)
      await expect(tableRows(page), 'a cleared filter shows the excluded one').toHaveCount(ITEMS + 1)
      await expect.poll(() => addressOf(page, ['status']), { message: 'a cleared filter is named' }).toEqual({ status: 'all' })

      await page.reload()
      await expect(tableRows(page), 'a reload keeps it cleared').toHaveCount(ITEMS + 1, { timeout: 20_000 })
      for (let step = 0; step < SHOWN.length; step++) await page.goBack()
      await expect.poll(() => addressOf(page, ['status']), { message: 'one Back per choice' }).toEqual({ status: null })
      await expect(tableRows(page)).toHaveCount(ITEMS)
    })
  }
})

test.describe('V-TABLE-ADDRESS: what is a step and what is not', () => {
  test('a search typed letter by letter is one step, taken when the typing stops', async ({ page }) => {
    const c = find('the Suites list')
    await page.goto('/suites')
    await expect(tableRows(page).first()).toBeVisible()
    const entries = await page.evaluate(() => history.length)
    await boxOf(page, c).pressSequentially(itemName(3), { delay: 30 })
    await expect(tableRows(page)).toHaveCount(1)
    await expect.poll(() => addressOf(page, ['search'])).toEqual({ search: itemName(3) })
    expect(await page.evaluate(() => history.length), 'the whole word is one step').toBe(entries + 1)
    await page.goBack()
    await expect(boxOf(page, c), 'Back empties the search').toHaveValue('')
    await expect(page.getByTestId('suites-page')).toBeVisible()
  })

  test('the two Certificates tables keep their own search and page in one address', async ({ page }) => {
    const [builtin, additional] = [find('the Built-in Authorities table'), find('the Additional Certificates table')]
    await page.goto('/settings/network/certificates')
    await expect(tableRows(scopeOf(page, builtin))).toHaveCount(10, { timeout: 20_000 })
    await expect(tableRows(scopeOf(page, additional))).toHaveCount(10)

    await nextPage(scopeOf(page, builtin))
    await expect(pageLabel(scopeOf(page, builtin))).toHaveText(/^Page 2 of/)
    await boxOf(page, additional).fill(additionalName)
    const keys = ['builtin-search', 'builtin-page', 'additional-search', 'search', 'page']
    await expect.poll(() => addressOf(page, keys), { message: 'each table has its own names' }).toEqual({
      'builtin-search': null,
      'builtin-page': '2',
      'additional-search': additionalName,
      search: null,
      page: null,
    })
    await expect(pageLabel(scopeOf(page, builtin)), 'a search of one leaves the page of the other').toHaveText(/^Page 2 of/)
    await expect(boxOf(page, builtin)).toHaveValue('')

    await page.reload()
    await expect(pageLabel(scopeOf(page, builtin))).toHaveText(/^Page 2 of/, { timeout: 20_000 })
    await expect(boxOf(page, additional)).toHaveValue(additionalName)
    await page.goBack()
    await expect(boxOf(page, additional), 'Back undoes the last change only').toHaveValue('')
    await expect(pageLabel(scopeOf(page, builtin))).toHaveText(/^Page 2 of/)
  })

  test('no table writes its sort to the address', async ({ page }) => {
    const sorted: Array<() => string> = [
      ...['/tests', '/suites', '/regressions', '/functions', '/profiles', '/executions', '/settings/environments'].map((at) => () => at),
      () => `/suites/${allSuite}`,
      () => `/regressions/${allRegression}`,
    ]
    for (const at of sorted) {
      await test.step(at(), async () => {
        await page.goto(at())
        await expect(tableRows(page).first()).toBeVisible({ timeout: 20_000 })
        const header = page.getByRole('columnheader', { name: 'Name', exact: true })
        const before = await header.getAttribute('aria-sort')
        await header.click()
        await expect(header).not.toHaveAttribute('aria-sort', before ?? 'missing')
        expect(pathOf(page), 'the address says nothing of the sort').toBe(at())
      })
    }
  })
})

test.describe('V-TABLE-ADDRESS: a name clicked before the typed search settles', () => {
  /** Longer than a search waits after the last key. */
  const PAST_THE_WAIT_MS = 1_000

  interface Leave {
    list: string
    name: string
    row: () => string
    opens: () => string
    /** What the opened page shows. */
    shows: (page: Page) => Promise<void>
  }
  const LEAVES: Leave[] = [
    {
      list: 'tests',
      name: 'test-name',
      row: () => made.tests[2],
      opens: () => `/workbench?editTest=${made.tests[2]}`,
      shows: async (page) => {
        await waitForCanvasLoad(page)
        await expect(page.getByTestId('canvas-breadcrumb'), 'the clicked Test is open').toContainText(itemName(3))
      },
    },
    {
      list: 'suites',
      name: 'suite-name',
      row: () => made.suites[2],
      opens: () => `/suites/${made.suites[2]}`,
      shows: async (page) => {
        await expect(page.getByTestId('suite-detail-page')).toBeVisible({ timeout: 20_000 })
        await expect(page.getByTestId('filters-section').getByRole('searchbox'), 'the Suite page has no search').toHaveValue('')
      },
    },
  ]
  // Read in the page, so an address written a moment ago is never missed.
  const addressNow = (page: Page): Promise<string> => page.evaluate(() => `${location.pathname}${location.search}`)

  for (const { list, name, row, opens, shows } of LEAVES) {
    test(`on the ${list} list opens what was clicked, and the search writes nothing after`, async ({ page, request }) => {
      await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
      await page.goto(`/${list}?search=${encodeURIComponent(ITEM)}`)
      await expect(tableRows(page), 'the list holds the seeded rows').toHaveCount(ITEMS, { timeout: 20_000 })

      // The code of the next page is held, so the list is still drawn when the search would settle.
      let release = (): void => undefined
      const loaded = new Promise<void>((resolve) => { release = resolve })
      let held = 0
      await page.route('**/assets/*.js', async (route) => {
        held += 1
        await loaded
        await route.continue()
      })
      // The clock of the page stands still, so the click always comes before the search settles.
      const now = Date.now()
      await page.clock.install({ time: now })
      await page.clock.pauseAt(now + 10_000)

      await page.getByTestId('filters-section').getByRole('searchbox').fill(itemName(3))
      await rowOf(page, row()).getByTestId(name).click()
      await expect.poll(() => addressNow(page), { message: 'the click moves the address' }).toBe(opens())
      await expect.poll(() => held, { message: 'the next page is still loading' }).toBeGreaterThan(0)
      await expect(page.getByTestId(`${list}-page`), 'the list is still drawn').toBeVisible()

      await page.clock.runFor(PAST_THE_WAIT_MS)
      expect(await addressNow(page), 'the waiting search leaves the new address alone').toBe(opens())

      await page.clock.resume()
      release()
      await shows(page)
      expect(await addressNow(page), 'the address still names what was clicked').toBe(opens())
    })
  }
})
