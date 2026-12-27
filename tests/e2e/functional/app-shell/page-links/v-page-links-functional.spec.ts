/** V-PAGE-LINKS: a control that only opens a page is a link: Ctrl and middle click open it in a new tab, a plain click in this one (REQ-5.2.1.5). */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { stubSessionRecovery, waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import {
  createValidTest,
  localFunctionNode,
  logNode,
  openTest,
  publishLibraryFunction,
  startEdge,
  type SeededLibraryFunction,
} from '../../../helpers/fn-seed'
import { pathOf, rowOf } from '../../../helpers/list-page'
import { mockMcpSessions, mockOwnershipHolder, resetOwnership } from '../../../helpers/ownership'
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
  waitForRunEnd,
} from '../../../helpers/tracked-run'
import { toastWith } from '../../../helpers/toasts'
import { digIn } from '../../../helpers/workbench'

const PREFIX = 'zzl'
const HOLD_MS = 90_000
const LONG = Array(2).fill('a rather long name that leaves the header no room').join(' ')
const MISSING_FUNCTION = randomUUID()

interface Named {
  id: string
  name: string
}

interface Seeded {
  inOne: Named
  inTwo: Named
  suite: Named
  otherSuite: Named
  regression: Named
  longSuite: Named
  longRegression: Named
  hold: Named
  holdSuite: Named
  fn: SeededLibraryFunction
  suiteRun: string
  testRun: string
}

let s: Seeded

/** A short name, so a page title and its breadcrumb fit side by side. */
const shortName = (what: string): string => `${PREFIX} ${what} ${randomUUID().slice(0, 6)}`

async function named(what: string, make: (name: string) => Promise<string>): Promise<Named> {
  const name = shortName(what)
  return { id: await make(name), name }
}

async function finishedRun(request: APIRequestContext, type: 'test' | 'suite', id: string): Promise<string> {
  const run = await startTrackedRun(request, type, id, await e2eEnvironmentId(request))
  expect(await waitForRunEnd(request, run)).toBe('passed')
  return run
}

test.beforeAll(async ({ request }) => {
  test.setTimeout(120_000)
  const inOne = await named('one', (name) => seedQuickTest(request, name))
  const inTwo = await named('two', (name) => seedQuickTest(request, name))
  const suite = await named('suite', (name) => seedSuite(request, name, [inOne.id, inTwo.id]))
  const otherSuite = await named('other', (name) => seedSuite(request, name, [inTwo.id]))
  const regression = await named('reg', (name) => seedRegression(request, name, [suite.id]))
  const longSuite = await named(LONG, (name) => seedSuite(request, name, []))
  const longRegression = await named(LONG, (name) => seedRegression(request, name, [longSuite.id]))
  const hold = await named('hold', (name) => seedHoldTest(request, name, HOLD_MS))
  const holdSuite = await named('hold suite', (name) => seedSuite(request, name, [hold.id]))
  const fn = await publishLibraryFunction(request, { name: shortName('function') })
  const suiteRun = await finishedRun(request, 'suite', suite.id)
  const testRun = await finishedRun(request, 'test', inOne.id)
  // A report on disk gives the run a View report icon and a row on the Artifacts list.
  await request.post(`${BACKEND_URL}/executions/${suiteRun}/report?format=json`)
  await expect
    .poll(async () => (await (await request.get(`${BACKEND_URL}/executions/${suiteRun}/report?format=json`)).json()).data?.status, {
      message: 'the report of the Suite run is written',
    })
    .toBe('completed')
  s = { inOne, inTwo, suite, otherSuite, regression, longSuite, longRegression, hold, holdSuite, fn, suiteRun, testRun }
})

test.afterAll(async ({ request }) => {
  if (!s) return
  const run = [s.inOne.id, s.suite.id, s.hold.id, s.holdSuite.id]
  await stopRunsOf(request, run)
  for (const id of run) {
    for (const { id: executionId } of await executionsOf(request, id).catch(() => [])) {
      await request.delete(`${BACKEND_URL}/executions/${executionId}`).catch(() => undefined)
    }
  }
  await deleteEntities(request, {
    regressions: [s.regression.id, s.longRegression.id],
    suites: [s.suite.id, s.otherSuite.id, s.longSuite.id, s.holdSuite.id],
    tests: [s.inOne.id, s.inTwo.id, s.hold.id],
  })
  await request.delete(`${BACKEND_URL}/functions/${s.fn.functionId}?cascade=true`).catch(() => undefined)
})

interface LinkCase {
  control: string
  /** The page the control stands on. */
  at: () => string
  /** The control, found by what it is and says. */
  link: (page: Page) => Locator
  href: () => string
  /** Where the page then stands, when it moves on from the address by itself. */
  lands?: () => string | RegExp
  /** What a person opens first to see the control. */
  reveal?: (page: Page) => Promise<void>
}

const back = (page: Page): Locator => page.getByRole('link', { name: 'Back', exact: true })
const nameIn = (page: Page, id: string, name: string): Locator => rowOf(page, id).getByRole('link', { name, exact: true })
/** The icon link of a row, beside the one its name is. */
const iconIn = (page: Page, id: string, name: string): Locator =>
  rowOf(page, id).locator('a[href]').filter({ hasNotText: name }).filter({ has: page.locator('svg') })
const list = (route: string, name: string) => `/${route}?search=${encodeURIComponent(name)}`
const testId = (page: Page, id: string): Locator => page.getByTestId(id)

async function openRowMenu(page: Page, id: string): Promise<void> {
  await rowOf(page, id).getByTestId('row-actions-menu').click()
}

const CASES: LinkCase[] = [
  {
    control: 'an entry of the Settings menu',
    at: () => '/settings',
    link: (page) => testId(page, 'settings-sections').getByRole('link', { name: 'Environments', exact: true }),
    href: () => '/settings/environments',
  },
  {
    control: 'a page of the Network group in the Settings menu',
    at: () => '/settings/network',
    link: (page) => testId(page, 'settings-sections').getByRole('link', { name: 'Certificates', exact: true }),
    href: () => '/settings/network/certificates',
  },
  { control: 'the Back arrow of a Suite', at: () => `/suites/${s.suite.id}`, link: back, href: () => '/suites' },
  {
    control: 'the Back arrow of a Suite opened from a Regression',
    at: () => `/suites/${s.suite.id}?regressionId=${s.regression.id}`,
    link: back,
    href: () => `/regressions/${s.regression.id}`,
  },
  { control: 'the Back arrow of a Regression', at: () => `/regressions/${s.regression.id}`, link: back, href: () => '/regressions' },
  { control: 'the Back arrow of a run', at: () => `/executions/${s.suiteRun}`, link: back, href: () => '/executions' },
  { control: 'the Back arrow of a Function', at: () => `/functions/${s.fn.functionId}`, link: back, href: () => '/functions' },
  { control: 'the Back arrow of the artifacts of a run', at: () => `/artifacts/${s.suiteRun}`, link: back, href: () => '/artifacts' },
  { control: 'the Back arrow of a report', at: () => `/reports/${s.suiteRun}`, link: back, href: () => '/reports' },
  {
    control: 'a hidden part of a long breadcrumb',
    at: () => `/suites/${s.longSuite.id}?regressionId=${s.longRegression.id}`,
    // The list closes when the name of the Regression arrives, so it is opened until it shows that name.
    reveal: async (page) => {
      const parents = testId(page, 'detail-breadcrumb-parents-list')
      await expect(async () => {
        if (!(await parents.isVisible())) await testId(page, 'detail-breadcrumb-collapse-button').click({ timeout: 2_000 })
        await expect(parents).toContainText(s.longRegression.name, { timeout: 2_000 })
      }).toPass({ timeout: 15_000 })
    },
    link: (page) => testId(page, 'detail-breadcrumb-parents-list').getByRole('link', { name: s.longRegression.name }),
    href: () => `/regressions/${s.longRegression.id}`,
  },
  {
    control: 'the Go back arrow of the Workbench',
    at: () => `/workbench?editTest=${s.inOne.id}`,
    link: (page) => testId(page, 'canvas-breadcrumb').getByRole('link', { name: 'Go back', exact: true }),
    href: () => '/tests',
  },
  {
    control: 'the Go back arrow of a past run on the canvas',
    at: () => `/executions/history/${s.testRun}`,
    link: (page) => testId(page, 'canvas-breadcrumb').getByRole('link', { name: 'Go back', exact: true }),
    href: () => '/executions',
  },
  {
    control: 'the Report button of a past run on the canvas',
    at: () => `/executions/history/${s.testRun}`,
    link: (page) => page.getByRole('link', { name: 'Report', exact: true }),
    href: () => `/reports/${s.testRun}`,
  },
  {
    control: 'a name on the Suites list',
    at: () => list('suites', s.suite.name),
    link: (page) => nameIn(page, s.suite.id, s.suite.name),
    href: () => `/suites/${s.suite.id}`,
  },
  {
    control: 'a name on the Regressions list',
    at: () => list('regressions', s.regression.name),
    link: (page) => nameIn(page, s.regression.id, s.regression.name),
    href: () => `/regressions/${s.regression.id}/edit`,
  },
  {
    control: 'a name on the Functions list',
    at: () => list('functions', s.fn.name),
    link: (page) => nameIn(page, s.fn.functionId, s.fn.name),
    href: () => `/functions/${s.fn.functionId}`,
  },
  {
    control: 'the View icon of the Functions list',
    at: () => list('functions', s.fn.name),
    link: (page) => nameIn(page, s.fn.functionId, `View ${s.fn.name}`),
    href: () => `/functions/${s.fn.functionId}`,
  },
  {
    control: 'a name on the Executions list',
    at: () => list('executions', s.suite.name),
    link: (page) => nameIn(page, s.suiteRun, s.suite.name),
    href: () => `/executions/${s.suiteRun}`,
  },
  {
    control: 'the View icon of the Executions list',
    at: () => list('executions', s.suite.name),
    link: (page) => nameIn(page, s.suiteRun, `View ${s.suite.name}`),
    href: () => `/executions/${s.suiteRun}`,
  },
  {
    control: 'a name on the Reports list',
    at: () => list('reports', s.suite.name),
    link: (page) => nameIn(page, s.suiteRun, s.suite.name),
    href: () => `/reports/${s.suiteRun}`,
  },
  {
    control: 'the View report icon of the Reports list',
    at: () => list('reports', s.suite.name),
    link: (page) => nameIn(page, s.suiteRun, 'View report'),
    href: () => `/reports/${s.suiteRun}`,
  },
  {
    control: 'a name on the Artifacts list',
    at: () => '/artifacts',
    link: (page) => nameIn(page, s.suiteRun, s.suite.name),
    href: () => `/artifacts/${s.suiteRun}`,
  },
  {
    control: 'the Open icon of the Artifacts list',
    at: () => '/artifacts',
    link: (page) => nameIn(page, s.suiteRun, `Open ${s.suite.name}`),
    href: () => `/artifacts/${s.suiteRun}`,
  },
  {
    control: 'the Suite of a Test in one Suite, on the Tests list',
    at: () => list('tests', s.inOne.name),
    link: (page) => rowOf(page, s.inOne.id).getByRole('link', { name: `Open suite ${s.suite.name}`, exact: true }),
    href: () => `/suites/${s.suite.id}`,
  },
  {
    control: 'a Suite in the window of a Test in two Suites, on the Tests list',
    at: () => list('tests', s.inTwo.name),
    reveal: async (page) => rowOf(page, s.inTwo.id).getByTestId('test-suite').click(),
    link: (page) => testId(page, 'test-suite-list').getByRole('link', { name: s.otherSuite.name, exact: true }),
    href: () => `/suites/${s.otherSuite.id}`,
  },
  {
    control: 'Edit in the menu of a Suites row',
    at: () => list('suites', s.suite.name),
    reveal: (page) => openRowMenu(page, s.suite.id),
    link: (page) => page.locator(`a[href="/suites/${s.suite.id}"]`).filter({ hasText: /^\s*Edit\s*$/ }),
    href: () => `/suites/${s.suite.id}`,
  },
  {
    control: 'Edit in the menu of a Regressions row',
    at: () => list('regressions', s.regression.name),
    reveal: (page) => openRowMenu(page, s.regression.id),
    link: (page) => page.locator(`a[href="/regressions/${s.regression.id}/edit"]`).filter({ hasText: /^\s*Edit\s*$/ }),
    href: () => `/regressions/${s.regression.id}/edit`,
  },
  {
    control: 'a Test name on a Suite page',
    at: () => `/suites/${s.suite.id}`,
    link: (page) => nameIn(page, s.inOne.id, s.inOne.name),
    href: () => `/workbench?editTest=${s.inOne.id}&suiteId=${s.suite.id}`,
    lands: () => new RegExp(`^/workbench\\?.*editTest=${s.inOne.id}`),
  },
  {
    control: 'the pencil of a Test on a Suite page',
    at: () => `/suites/${s.suite.id}`,
    link: (page) => iconIn(page, s.inOne.id, s.inOne.name),
    href: () => `/workbench?editTest=${s.inOne.id}&suiteId=${s.suite.id}`,
    lands: () => new RegExp(`^/workbench\\?.*editTest=${s.inOne.id}`),
  },
  {
    control: 'a Suite name on a Regression page',
    at: () => `/regressions/${s.regression.id}`,
    link: (page) => nameIn(page, s.suite.id, s.suite.name),
    href: () => `/suites/${s.suite.id}?regressionId=${s.regression.id}`,
  },
  {
    control: 'the pencil of a Suite on a Regression page',
    at: () => `/regressions/${s.regression.id}`,
    link: (page) => iconIn(page, s.suite.id, s.suite.name),
    href: () => `/suites/${s.suite.id}?regressionId=${s.regression.id}`,
  },
  ...(['Tests', 'Suites', 'Regressions', 'Executions'] as const).map((what): LinkCase => ({
    control: `the ${what} card of the Dashboard`,
    at: () => '/dashboard',
    link: (page) => testId(page, 'dashboard-metrics-row').getByRole('link', { name: new RegExp(`^${what}\\b.*: `) }),
    href: () => `/${what.toLowerCase()}`,
  })),
  {
    control: 'a run on the Dashboard',
    at: () => '/dashboard',
    link: (page) => testId(page, 'recent-executions-section').getByRole('link', { name: s.suite.name }),
    href: () => `/executions/${s.suiteRun}`,
  },
  {
    control: 'New Test on the Dashboard',
    at: () => '/dashboard',
    link: (page) => testId(page, 'quick-actions-section').getByRole('link', { name: 'New Test', exact: true }),
    href: () => '/tests/new',
    lands: () => /^\/workbench(\?.*)?$/,
  },
  {
    control: 'Run Regression on the Dashboard',
    at: () => '/dashboard',
    link: (page) => testId(page, 'quick-actions-section').getByRole('link', { name: 'Run Regression', exact: true }),
    href: () => '/regressions',
  },
  {
    control: 'View Reports on the Dashboard',
    at: () => '/dashboard',
    link: (page) => testId(page, 'quick-actions-section').getByRole('link', { name: 'View Reports', exact: true }),
    href: () => '/reports',
  },
  {
    control: 'the Report button of a run',
    at: () => `/executions/${s.suiteRun}`,
    link: (page) => testId(page, 'execution-detail-page').getByRole('link', { name: 'Report', exact: true }),
    href: () => `/reports/${s.suiteRun}`,
  },
  {
    control: 'View workflow on a Function page',
    at: () => `/functions/${s.fn.functionId}`,
    link: (page) => page.getByRole('link', { name: 'View workflow', exact: true }),
    href: () => `/workbench?viewFunction=${s.fn.functionId}&version=${s.fn.version}`,
  },
  {
    control: 'Back to Functions on the page of a missing Function',
    at: () => `/functions/${MISSING_FUNCTION}`,
    link: (page) => page.getByRole('link', { name: 'Back to Functions', exact: true }),
    href: () => '/functions',
  },
]

/** Controls that are anchors already, but take every click for themselves. */
const ANCHORS: LinkCase[] = [
  {
    control: 'the Regression in the breadcrumb of a Suite page',
    at: () => `/suites/${s.suite.id}?regressionId=${s.regression.id}`,
    link: (page) => testId(page, 'detail-breadcrumb-regression').getByRole('link', { name: s.regression.name, exact: true }),
    href: () => `/regressions/${s.regression.id}`,
  },
  {
    control: 'the Suite in the breadcrumb of the Workbench',
    at: () => `/workbench?editTest=${s.inOne.id}&suiteId=${s.suite.id}`,
    link: (page) => testId(page, 'canvas-breadcrumb').getByRole('link', { name: s.suite.name, exact: true }),
    href: () => `/suites/${s.suite.id}`,
  },
  {
    control: 'Executions in the breadcrumb of a past run on the canvas',
    at: () => `/executions/history/${s.testRun}`,
    link: (page) => testId(page, 'canvas-breadcrumb').getByRole('link', { name: 'Executions', exact: true }),
    href: () => '/executions',
  },
]

const landing = (c: LinkCase): RegExp => {
  const lands = c.lands?.() ?? c.href()
  return typeof lands === 'string' ? new RegExp(`^${lands.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : lands
}

/** Ctrl and middle click open the page in a tab of their own, and this one stays. */
async function expectNewTabClicks(page: Page, c: LinkCase): Promise<void> {
  const link = c.link(page)
  const here = pathOf(page)
  for (const click of [{ modifiers: ['ControlOrMeta' as const] }, { button: 'middle' as const }]) {
    if (c.reveal && !(await link.isVisible())) await c.reveal(page)
    const [tab] = await Promise.all([page.context().waitForEvent('page', { timeout: 10_000 }), link.click(click)])
    await expect.poll(() => pathOf(tab), { message: `${c.control} opens its page in the new tab`, timeout: 20_000 }).toMatch(landing(c))
    expect(pathOf(page), 'this tab stays where it was').toBe(here)
    const opened = pathOf(tab)
    await tab.close()
    // Frees the session only of a Workbench tab: this page may be the Workbench that holds it.
    if (opened.startsWith('/workbench')) await resetOwnership(page.request)
  }
}

/** A plain click opens the page in this tab. */
async function expectPlainClick(page: Page, c: LinkCase): Promise<void> {
  const link = c.link(page)
  if (c.reveal && !(await link.isVisible())) await c.reveal(page)
  const tabs = page.context().pages().length
  await link.click()
  await expect.poll(() => pathOf(page), { message: `${c.control} opens its page in this tab`, timeout: 20_000 }).toMatch(landing(c))
  expect(page.context().pages(), 'a plain click opens no tab').toHaveLength(tabs)
}

test.describe('V-PAGE-LINKS: a control that only opens a page', () => {
  test.beforeEach(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  })

  for (const c of CASES) {
    test(`${c.control} opens a new tab on Ctrl and middle click`, async ({ page }) => {
      await page.goto(c.at())
      await c.reveal?.(page)
      await expect(c.link(page), `${c.control} is a link with its address`).toHaveAttribute('href', c.href(), { timeout: 15_000 })
      await expectNewTabClicks(page, c)
      await expectPlainClick(page, c)
    })
  }

  for (const c of ANCHORS) {
    test(`${c.control} opens a new tab on Ctrl and middle click`, async ({ page }) => {
      await page.goto(c.at())
      const link = c.link(page)
      await expect(link).toHaveAttribute('href', c.href(), { timeout: 15_000 })
      const newTab = page.context().waitForEvent('page', { timeout: 10_000 }).then(() => true, () => false)
      await link.click({ modifiers: ['ControlOrMeta'] })
      expect(await newTab, `${c.control} leaves a Ctrl click to the browser`).toBe(true)
      expect(pathOf(page), 'this tab stays where it was').toContain(c.at().split('?')[0])
      await page.context().pages().at(-1)!.close()
      await expectNewTabClicks(page, c)
      await expectPlainClick(page, c)
    })
  }

  test('while a run goes on, View Running, the links of its report page and View execution in a refused delete open new tabs', async ({
    page,
    request,
  }) => {
    test.setTimeout(HOLD_MS + 60_000)
    const run = await startTrackedRun(request, 'suite', s.holdSuite.id, await e2eEnvironmentId(request))
    const cases: LinkCase[] = [
      {
        control: 'View Running',
        at: () => `/executions/${run}`,
        link: (p) => p.getByRole('link', { name: 'View Running', exact: true }),
        href: () => '/workbench',
        lands: () => /^\/workbench(\?.*)?$/,
      },
      {
        control: 'View Execution',
        at: () => `/reports/${run}`,
        link: (p) => p.getByRole('link', { name: 'View Execution', exact: true }),
        href: () => `/executions/${run}`,
      },
      {
        control: 'Back to Reports',
        at: () => `/reports/${run}`,
        link: (p) => p.getByRole('link', { name: 'Back to Reports', exact: true }),
        href: () => '/reports',
      },
      {
        control: 'View execution in the toast of a refused delete',
        at: () => list('suites', s.holdSuite.name),
        reveal: async (p) => {
          await openRowMenu(p, s.holdSuite.id)
          await p.getByRole('menuitem', { name: 'Delete', exact: true }).click()
          await p.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click()
          await expect(toastWith(p, 'Cannot delete suite')).toBeVisible()
        },
        link: (p) => toastWith(p, 'Cannot delete suite').getByRole('link', { name: 'View execution', exact: true }),
        href: () => `/executions/${run}`,
      },
    ]
    for (const c of cases) {
      await test.step(c.control, async () => {
        await page.goto(c.at())
        await c.reveal?.(page)
        await expect(c.link(page), `${c.control} is a link with its address`).toHaveAttribute('href', c.href(), { timeout: 15_000 })
        await expectNewTabClicks(page, c)
      })
    }
    await stopRunsOf(request, [s.holdSuite.id])
  })

  test('See Connection on the banner of a watching tab opens the assistant session in a new tab', async ({ page }) => {
    const sessionId = 'e2e-links-see-connection'
    await stubSessionRecovery(page)
    await mockOwnershipHolder(page, { id: sessionId, label: 'Claude Code (MCP)', kind: 'mcp' })
    await mockMcpSessions(page, sessionId)
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await expect(testId(page, 'mirror-banner')).toBeVisible()
    const seeConnection: LinkCase = {
      control: 'See Connection',
      at: () => '/workbench',
      link: (p) => testId(p, 'mirror-banner').getByRole('link', { name: 'See Connection', exact: true }),
      href: () => `/settings/mcp?session=${sessionId}`,
    }
    await expect(seeConnection.link(page)).toHaveAttribute('href', seeConnection.href())
    await expectNewTabClicks(page, seeConnection)
    await expectPlainClick(page, seeConnection)
  })

  test('a Test name and Edit on the Tests list stay buttons, since they check the open Test first', async ({ page }) => {
    await page.goto(list('tests', s.inOne.name))
    const row = rowOf(page, s.inOne.id)
    const name = row.getByRole('button', { name: s.inOne.name, exact: true })
    await expect(name).toBeVisible()
    await expect(row.getByRole('link', { name: s.inOne.name, exact: true })).toHaveCount(0)
    await row.getByTestId('action-menu-trigger').click()
    await expect(page.getByRole('menuitem', { name: 'Edit', exact: true })).toBeVisible()
    await expect(page.locator('a').filter({ hasText: /^\s*Edit\s*$/ })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await name.click()
    await waitForCanvasLoad(page)
    await expect(testId(page, 'canvas-breadcrumb')).toContainText(s.inOne.name)
  })

  test('the Go back arrow inside a Function stays a button that goes up one level', async ({ page, request }) => {
    const id = await createValidTest(request, {
      name: shortName('drill'),
      nodes: [localFunctionNode('links-fn', 'Links Function', { nodes: [logNode('links-inner', 'Inner', "'in'")], edges: [startEdge('links-inner')] })],
      edges: [startEdge('links-fn')],
    })
    await openTest(page, id)
    await digIn(page, 'links-fn')
    await expect(testId(page, 'workflow-node-links-inner')).toBeVisible()
    await testId(page, 'canvas-breadcrumb').getByRole('button', { name: 'Go back', exact: true }).click()
    await expect(testId(page, 'workflow-node-links-fn')).toBeVisible()
    await expect(testId(page, 'workflow-node-links-inner')).toHaveCount(0)
    await deleteEntities(request, { tests: [id] })
  })

  test('with unsaved Settings a plain click on a menu entry asks, and a Ctrl click opens the page without asking', async ({ page }) => {
    await page.goto('/settings/general/secret-masking')
    const toggle = testId(page, 'masking-test-variables-toggle')
    await toggle.click()
    const entry = testId(page, 'settings-nav-about')
    const question = testId(page, 'leave-unsaved-dialog')

    await entry.click()
    await expect(question, 'a plain click asks').toBeVisible()
    await question.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(question).toHaveCount(0)
    expect(pathOf(page)).toBe('/settings/general/secret-masking')

    const newTab = page.context().waitForEvent('page', { timeout: 10_000 }).then((tab) => tab, () => null)
    await entry.click({ modifiers: ['ControlOrMeta'] })
    const tab = await newTab
    expect(tab, 'a Ctrl click opens the page in a new tab').not.toBeNull()
    await expect(tab!.getByTestId('about-tab')).toBeVisible()
    await expect(question, 'and asks nothing').toHaveCount(0)
    await tab!.close()

    await entry.click()
    await question.getByRole('button', { name: 'Discard', exact: true }).click()
    await expect(testId(page, 'about-tab')).toBeVisible()
  })
})
