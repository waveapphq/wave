/** V-LAYOUT-PAGES: the detail pages come back as they were left in the tab: sections, sidebars, columns, views, folders, version groups and the run page's Console (REQ-5.2.1.50, REQ-5.2.1.41, ARTIF-7, SHELL-9). */

import { randomUUID } from 'node:crypto'
import fs from 'fs'
import path from 'path'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { addLibraryVersion, publishLibraryFunction, validateTest } from '../../../helpers/fn-seed'
import { dragBy, leaveAndGoBack, reloadPage } from '../../../helpers/layout-kept'
import { pollFor } from '../../../helpers/poll'
import {
  deleteEntities,
  e2eEnvironmentId,
  executionsOf,
  seedQuickTest,
  seedRegression,
  seedSuite,
  startTrackedRun,
  uniqueName,
  waitForRunEnd,
} from '../../../helpers/tracked-run'

const PREFIX = 'zz-layout-pages'
// The artifact fixture writes its two files under this folder.
const FOLDER = 'data'

interface Seeded {
  quickId: string
  failingId: string
  suiteId: string
  otherSuiteId: string
  regressionId: string
  suiteRunId: string
  artifactRunIds: string[]
  functionId: string
}

let seeded: Seeded

test.use({ viewport: { width: 1440, height: 900 } })

async function seedArtifactTest(request: APIRequestContext): Promise<string> {
  const fixture = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../fixtures/artifacts/fixture.json'), 'utf-8'))
  const resp = await request.post(`${BACKEND_URL}/tests`, { data: { ...fixture, name: uniqueName(`${PREFIX} artifacts`) } })
  expect(resp.ok(), `POST /tests failed: ${resp.status()}`).toBeTruthy()
  const id = String((await resp.json()).data.id)
  expect((await validateTest(request, id, 'run')).errors, 'the artifact fixture validates clean').toEqual([])
  return id
}

async function seedReport(request: APIRequestContext, runId: string): Promise<void> {
  const url = `${BACKEND_URL}/executions/${runId}/report?format=html`
  await request.post(url)
  await pollFor(async () => ((await (await request.get(url)).json()).data?.status === 'completed' ? true : undefined), {
    timeout: 20_000,
    intervals: [200],
    message: 'the report is written',
  })
}

test.beforeAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  const environmentId = await e2eEnvironmentId(request)
  const quickId = await seedQuickTest(request, uniqueName(`${PREFIX} quick`))
  const failingId = await seedArtifactTest(request)
  const suiteId = await seedSuite(request, uniqueName(`${PREFIX} suite`), [quickId])
  const otherSuiteId = await seedSuite(request, uniqueName(`${PREFIX} other suite`), [quickId])
  const regressionId = await seedRegression(request, uniqueName(`${PREFIX} regression`), [suiteId])

  const artifactRunIds: string[] = []
  for (let n = 0; n < 2; n++) {
    const runId = await startTrackedRun(request, 'test', failingId, environmentId)
    expect(await waitForRunEnd(request, runId), 'the artifact run fails as its fixture says').toBe('failed')
    await seedReport(request, runId)
    artifactRunIds.push(runId)
  }
  const suiteRunId = await startTrackedRun(request, 'suite', suiteId, environmentId)
  expect(await waitForRunEnd(request, suiteRunId), 'the Suite run passes').toBe('passed')

  const fn = await publishLibraryFunction(request, {
    name: `${PREFIX}-${randomUUID().slice(0, 8)}`,
    inputs: [{ name: 'count', type: 'integer', required: false, default: 1 }],
  })
  await addLibraryVersion(request, fn, { sourceVersion: '1.0.0', targetVersion: '2.0.0' })
  seeded = { quickId, failingId, suiteId, otherSuiteId, regressionId, suiteRunId, artifactRunIds, functionId: fn.functionId }
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  for (const id of [seeded.failingId, seeded.suiteId]) {
    for (const run of await executionsOf(request, id).catch(() => [])) {
      await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
  }
  await deleteEntities(request, {
    regressions: [seeded.regressionId],
    suites: [seeded.suiteId, seeded.otherSuiteId],
    tests: [seeded.quickId, seeded.failingId],
  })
  const gone = await request.delete(`${BACKEND_URL}/functions/${seeded.functionId}?cascade=true`)
  expect(gone.ok(), `DELETE the library Function: ${gone.status()}`).toBeTruthy()
})

/** A section's heading button is open or closed. */
async function expectOpen(button: Locator, open: boolean, what: string): Promise<void> {
  await expect(button, `${what} is ${open ? 'open' : 'closed'}`).toHaveAttribute('aria-expanded', String(open))
}

/** Run `check` after the page was left for the Dashboard and after a reload in the same tab. */
async function afterLeaveAndReload(page: Page, ready: Locator, check: (when: string) => Promise<void>): Promise<void> {
  await test.step('after leaving and coming back', async () => {
    await leaveAndGoBack(page, ready)
    await check('after leaving')
  })
  await test.step('after a reload', async () => {
    await reloadPage(page, ready)
    await check('after a reload')
  })
}

/** Hide one column through the Columns menu. */
async function hideColumn(page: Page, label: string): Promise<void> {
  await page.getByTestId('columns-button').click()
  const item = page.getByRole('menuitemcheckbox', { name: label, exact: true })
  await item.click()
  await expect(item).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Escape')
  await expect(item).toHaveCount(0)
}

const column = (page: Page, label: string): Locator => page.getByRole('columnheader', { name: label, exact: true })

test.describe('V-LAYOUT-PAGES: the detail pages come back as they were left', () => {
  for (const kind of [
    { word: 'Suite', path: () => `/suites/${seeded.suiteId}`, page: 'suite-detail-page', sidebar: 'suite-sidebar' },
    { word: 'Regression', path: () => `/regressions/${seeded.regressionId}`, page: 'regression-detail-page', sidebar: 'regression-sidebar' },
  ]) {
    test(`the ${kind.word} page keeps its sidebar, Details, Variables and columns`, async ({ page }) => {
      const ready = page.getByTestId(kind.page)
      const section = (name: string) => page.getByTestId(kind.sidebar).getByRole('button', { name, exact: true })
      await page.goto(kind.path())
      await expect(ready).toBeVisible()
      await expectOpen(section('Details'), true, 'Details')
      await expectOpen(section('Variables'), true, 'Variables')
      await expect(column(page, 'Last Run')).toBeVisible()

      await section('Details').click()
      await hideColumn(page, 'Last Run')
      await afterLeaveAndReload(page, ready, async (when) => {
        await expectOpen(section('Details'), false, `${when}, Details`)
        await expectOpen(section('Variables'), true, `${when}, Variables`)
        await expect(column(page, 'Last Run'), `${when}, the hidden column`).toHaveCount(0)
        await expect(column(page, 'Status'), `${when}, the other columns`).toBeVisible()
      })

      // The app's own sidebar has a button of the same name.
      const sidebar = page.getByTestId(kind.sidebar)
      await sidebar.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
      const expand = sidebar.getByRole('button', { name: 'Expand sidebar', exact: true })
      await afterLeaveAndReload(page, ready, async (when) => {
        await expect(expand, `${when}, the sidebar is closed`).toBeVisible()
      })
      await expand.click()
      await expectOpen(section('Details'), false, 'Details in the opened sidebar')
    })
  }

  test('a choice on one Suite holds for every Suite, and a new tab starts from the defaults', async ({ page }) => {
    const details = (tab: Page) => tab.getByTestId('suite-sidebar').getByRole('button', { name: 'Details', exact: true })
    await page.goto(`/suites/${seeded.suiteId}`)
    await details(page).click()
    await page.goto(`/suites/${seeded.otherSuiteId}`)
    await expectOpen(details(page), false, 'Details of the other Suite')

    const tab = await page.context().newPage()
    await tab.goto(`/suites/${seeded.suiteId}`)
    await expectOpen(details(tab), true, 'Details in a new tab')
    await tab.close()
  })

  test('the run page keeps its sections, its columns and its Console, apart from the Workbench Console', async ({ page }) => {
    const ready = page.getByTestId('execution-detail-page')
    const consolePanel = page.getByTestId('console-panel')
    const height = async () => Math.round((await page.getByTestId('execution-console').boundingBox())?.height ?? 0)
    const toggle = page.getByRole('button', { name: 'Toggle console', exact: true })
    const info = page.getByRole('button', { name: 'Execution Info', exact: true })
    const tags = page.getByRole('button', { name: 'Tags & Description', exact: true })

    await page.goto(`/executions/${seeded.suiteRunId}`)
    await expect(ready).toBeVisible()
    await expect(consolePanel).toHaveAttribute('data-state', 'expanded')
    const first = await height()
    await dragBy(page, page.locator('#execution-console-resize-handle'), 0, -150)
    await expect.poll(height, { message: 'the drag makes the Console taller' }).toBeGreaterThan(first + 100)
    const kept = await height()
    const expectKeptHeight = (when: string) =>
      expect.poll(async () => Math.abs((await height()) - kept), { message: `${when}, the Console is ${kept} px high` }).toBeLessThanOrEqual(2)

    await toggle.click()
    await expect(consolePanel).toHaveAttribute('data-state', 'collapsed')
    await toggle.click()
    await expectKeptHeight('opened again')

    await info.click()
    await hideColumn(page, 'Duration')
    await afterLeaveAndReload(page, ready, async (when) => {
      await expectOpen(info, false, `${when}, Execution Info`)
      await expectOpen(tags, true, `${when}, Tags & Description`)
      await expect(column(page, 'Duration'), `${when}, the hidden column`).toHaveCount(0)
      await expect(consolePanel, `${when}, the Console is open`).toHaveAttribute('data-state', 'expanded')
      await expectKeptHeight(when)
    })

    await toggle.click()
    await reloadPage(page, ready)
    await expect(consolePanel, 'a closed Console stays closed').toHaveAttribute('data-state', 'collapsed')
    await toggle.click()
    await expectKeptHeight('opened after the reload')

    await page.goto(`/workbench?editTest=${seeded.quickId}`)
    await waitForCanvasLoad(page)
    await expect(page.getByTestId('console-panel'), 'the Workbench Console keeps its own state').toHaveAttribute('data-state', 'collapsed')
  })

  test('the Artifact page opens Files as Flat and Logs as Tree, and keeps its sections and views; a folder belongs to its run', async ({ page }) => {
    const ready = page.getByTestId('artifact-drill-page')
    const [runId, otherRunId] = seeded.artifactRunIds
    const section = (name: string) => page.getByRole('button', { name, exact: true })
    const view = (name: 'Logs' | 'Files', option: 'Tree' | 'Flat') =>
      page.getByRole('group', { name: `${name} view`, exact: true }).getByRole('button', { name: option, exact: true })
    const expectView = (name: 'Logs' | 'Files', option: 'Tree' | 'Flat', when: string) =>
      expect(view(name, option), `${when}, ${name} as ${option}`).toHaveAttribute('aria-pressed', 'true')

    await page.goto(`/artifacts/${runId}`)
    await expect(ready).toBeVisible()
    await expectView('Logs', 'Tree', 'at first')
    await expectView('Files', 'Flat', 'at first')
    for (const name of ['Failure summary', 'Reports', 'Logs', 'Files']) await expectOpen(section(name), true, name)

    await view('Files', 'Tree').click()
    await section(`Collapse ${FOLDER}`).click()
    await view('Logs', 'Flat').click()
    await section('Failure summary').click()
    await section('Reports').click()
    await afterLeaveAndReload(page, ready, async (when) => {
      await expectView('Files', 'Tree', when)
      await expectView('Logs', 'Flat', when)
      await expect(section(`Expand ${FOLDER}`), `${when}, the closed folder`).toBeVisible()
      await expectOpen(section('Failure summary'), false, `${when}, Failure summary`)
      await expectOpen(section('Reports'), false, `${when}, Reports`)
      await expectOpen(section('Files'), true, `${when}, Files`)
    })

    await page.goto(`/artifacts/${otherRunId}`)
    await expect(ready).toBeVisible()
    await expectView('Files', 'Tree', 'on another run')
    await expect(section(`Collapse ${FOLDER}`), 'the same folder of another run is open').toBeVisible()
  })

  test('the Report page keeps its Timeline Chart closed', async ({ page }) => {
    const chart = page.getByTestId('report-timeline').locator('details')
    const isOpen = () => chart.evaluate((el) => (el as HTMLDetailsElement).open)
    await page.goto(`/reports/${seeded.suiteRunId}`)
    await expect(chart).toBeVisible({ timeout: 15_000 })
    expect(await isOpen(), 'open at first').toBe(true)
    await chart.locator('summary').click()
    await expect.poll(isOpen).toBe(false)
    await afterLeaveAndReload(page, chart, async (when) => {
      expect(await isOpen(), `${when}, the Timeline Chart is closed`).toBe(false)
    })
  })

  test('the Function page keeps its sections and its version groups', async ({ page }) => {
    const section = (name: string) => page.getByTestId(`section-toggle-${name}`)
    const major = (n: number) => page.getByTestId(`version-major-${n}`)
    await page.goto(`/functions/${seeded.functionId}`)
    await expectOpen(section('changelog'), true, 'Changelog')
    await expectOpen(section('inputs'), false, 'Inputs')
    await expectOpen(major(2), true, 'the newest version group')
    await expectOpen(major(1), false, 'the older version group')

    await section('changelog').click()
    await section('inputs').click()
    await major(2).click()
    await major(1).click()
    await afterLeaveAndReload(page, major(2), async (when) => {
      await expectOpen(section('changelog'), false, `${when}, Changelog`)
      await expectOpen(section('inputs'), true, `${when}, Inputs`)
      await expectOpen(section('outputs'), false, `${when}, Outputs`)
      await expectOpen(major(2), false, `${when}, version group 2.x`)
      await expectOpen(major(1), true, `${when}, version group 1.x`)
    })
  })
})
