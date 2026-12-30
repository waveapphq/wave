/** V-ENV-LIST-FRESH: every Environment list is read again each time it opens, so one added elsewhere shows and one deleted elsewhere is gone, with no reload (REQ-5.2.1.28). */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher, failApiRoute } from '../../../helpers/api-route'
import { BACKEND_URL } from '../../../helpers/config'
import { seedChain } from '../../../helpers/console-seed'
import { pluginBlock } from '../../../helpers/fn-block'
import { freeWorkbench } from '../../../helpers/run-tabs'
import { NO_ENVIRONMENT, amberStrip, startButton } from '../../../helpers/run-windows'
import { valueEditorSheet } from '../../../helpers/param-config'
import { openProfileCreateDialog } from '../../../helpers/profiles'
import { withAdmin } from '../../../helpers/seed-execution'
import {
  deleteEntities,
  e2eEnvironmentId,
  seedQuickTest,
  seedRegression,
  seedSuite,
  uniqueName,
} from '../../../helpers/tracked-run'
import { openBlockSheet, openEnvironmentWindow, selectEnvironment } from '../../../helpers/workbench'
import { openScriptSheet, runButton } from '../../script-blocks/python-block/editor-helpers'
import { environmentRow, pickEnvironmentRow, seedEnvironment } from './picker-helpers'

const PREFIX = 'zz-env-fresh'

interface Entity {
  id: string
  name: string
}

let testOne: Entity
let suite: Entity
let regression: Entity
let script = ''
const environments: string[] = []

async function named(what: string, make: (name: string) => Promise<string>): Promise<Entity> {
  const name = uniqueName(`${PREFIX} ${what}`)
  return { id: await make(name), name }
}

const newEnvironment = async (request: APIRequestContext, what: string): Promise<Entity> => {
  const made = await named(what, (name) => seedEnvironment(request, name))
  environments.push(made.id)
  return made
}

async function deleteEnvironment(request: APIRequestContext, { id }: Entity): Promise<void> {
  const resp = await request.delete(`${BACKEND_URL}/environments/${id}`)
  expect(resp.ok(), `DELETE /environments/${id}: ${resp.status()}`).toBeTruthy()
}

test.beforeAll(async ({ request }) => {
  await e2eEnvironmentId(request)
  testOne = await named('test', (name) => seedQuickTest(request, name))
  suite = await named('suite', (name) => seedSuite(request, name, [testOne.id]))
  regression = await named('regression', (name) => seedRegression(request, name, [suite.id]))
  script = await seedChain(request, uniqueName(`${PREFIX} script`), [
    pluginBlock('fresh-python', 'fresh-python', 'python', 'system', { values: { script_type: 'source', script: "print('fresh')\n" } }),
  ])
})

test.beforeEach(async ({ request }) => {
  await freeWorkbench(request)
})

test.afterAll(async ({ request }) => {
  for (const id of environments) await request.delete(`${BACKEND_URL}/environments/${id}`).catch(() => undefined)
  await deleteEntities(request, { regressions: [regression.id], suites: [suite.id], tests: [testOne.id, script] })
})

const runWindow = (page: Page): Locator => page.getByTestId('run-dialog-content')
const row = (page: Page, testId: string, { id }: Entity): Locator => page.locator(`[data-testid="${testId}"][data-row-id="${id}"]`)

async function closeRunWindow(page: Page): Promise<void> {
  await runWindow(page).getByRole('button', { name: 'Close', exact: true }).click()
  await expect(runWindow(page)).toHaveCount(0)
}

interface Place {
  title: string
  /** Go to the page that holds the window; the list is read here for the first time. */
  visit: (page: Page) => Promise<void>
  open: (page: Page) => Promise<void>
}

const fromList = (title: string, list: string, rowTestId: string, button: string, entity: () => Entity): Place => ({
  title,
  visit: async (page) => {
    await page.goto(`/${list}?search=${encodeURIComponent(entity().name)}`)
    await expect(row(page, rowTestId, entity())).toBeVisible({ timeout: 15_000 })
  },
  open: (page) => row(page, rowTestId, entity()).getByTestId(button).click(),
})

const PLACES: Place[] = [
  {
    title: 'the Workbench',
    visit: async (page) => {
      await page.goto(`/workbench?editTest=${testOne.id}`)
      await expect(page.getByTestId('workflow-node-quick-log')).toBeVisible({ timeout: 15_000 })
    },
    open: async (page) => {
      await openEnvironmentWindow(page)
    },
  },
  fromList('the Tests list', 'tests', 'test-row', 'action-run', () => testOne),
  fromList('the Suites list', 'suites', 'suite-row', 'row-action-run', () => suite),
  fromList('the Regressions list', 'regressions', 'regression-row', 'row-action-run', () => regression),
  {
    title: "a Suite's page",
    visit: async (page) => {
      await page.goto(`/suites/${suite.id}`)
      await expect(page.getByTestId('suite-run-btn')).toBeEnabled({ timeout: 15_000 })
    },
    open: (page) => page.getByTestId('suite-run-btn').click(),
  },
  {
    title: "a Regression's page",
    visit: async (page) => {
      await page.goto(`/regressions/${regression.id}`)
      await expect(page.getByTestId('regression-run-btn')).toBeEnabled({ timeout: 15_000 })
    },
    open: (page) => page.getByTestId('regression-run-btn').click(),
  },
  {
    title: 'the script editor',
    visit: async (page) => {
      await page.goto(`/workbench?editTest=${script}`)
      await expect(page.getByTestId('workflow-node-fresh-python')).toBeVisible({ timeout: 15_000 })
      await openScriptSheet(page, await openBlockSheet(page, 'fresh-python'))
    },
    open: (page) => runButton(valueEditorSheet(page)).click(),
  },
]

for (const { title, visit, open } of PLACES) {
  test(`${title}: the window lists what exists when it opens`, async ({ page, request }) => {
    const old = await newEnvironment(request, 'old')
    await visit(page)
    await open(page)
    await expect(environmentRow(runWindow(page), old.name)).toBeVisible()
    await closeRunWindow(page)

    const added = await newEnvironment(request, 'added')
    await deleteEnvironment(request, old)
    await open(page)
    await expect(environmentRow(runWindow(page), added.name), 'the one added elsewhere').toBeVisible({ timeout: 5_000 })
    await expect(environmentRow(runWindow(page), old.name), 'the one deleted elsewhere').toHaveCount(0)
  })
}

test('the Workbench drops its chosen Environment once a window lists that it was deleted', async ({ page, request }) => {
  const chosen = await newEnvironment(request, 'chosen')
  const selector = page.getByTestId('environment-selector')
  await page.goto(`/workbench?editTest=${testOne.id}`)
  await expect(page.getByTestId('workflow-node-quick-log')).toBeVisible({ timeout: 15_000 })
  await selectEnvironment(page, chosen.name)
  await deleteEnvironment(request, chosen)
  await expect(selector, 'nothing has read the list again yet').toHaveText(chosen.name)

  const win = await openEnvironmentWindow(page)
  await expect(environmentRow(win, chosen.name), 'the deleted one left the list').toHaveCount(0)
  await expect(selector, 'and is no longer chosen').toHaveText('Select Environment')
  await closeRunWindow(page)
  await expect(selector).toHaveText('Select Environment')
})

test('a Profile window: its Environment menu lists what exists when the window opens', async ({ page, request }) => {
  const old = await newEnvironment(request, 'old profile')
  const menu = page.getByRole('listbox')
  const choice = ({ name }: Entity): Locator => menu.getByRole('button', { name, exact: true })
  const dialog = await openProfileCreateDialog(page)
  await dialog.getByTestId('env-selector').click()
  await expect(choice(old)).toBeVisible()
  await dialog.getByTestId('env-selector').click()
  await expect(menu).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toHaveCount(0)

  const added = await newEnvironment(request, 'added profile')
  await deleteEnvironment(request, old)
  await page.getByTestId('new-profile-button').click()
  await expect(dialog).toBeVisible()
  await dialog.getByTestId('env-selector').click()
  await expect(choice(added), 'the one added elsewhere').toBeVisible({ timeout: 5_000 })
  await expect(choice(old), 'the one deleted elsewhere').toHaveCount(0)
})

/** Store one ended run of the Suite that ran with this Environment. */
async function seedRunWith(request: APIRequestContext, environment: Entity): Promise<string> {
  const id = randomUUID()
  const now = Date.now()
  const at = (minutesAgo: number): string => new Date(now - minutesAgo * 60_000).toISOString()
  await withAdmin(request, async () => {
    const entity = {
      id,
      name: suite.name,
      entity_type: 'suite',
      entity_id: suite.id,
      environment_id: environment.id,
      status: 'passed',
      progress: 100,
      started_at: at(20),
      updated_at: at(10),
      ended_at: at(10),
      duration: 600,
      triggered_by: 'dev',
      tests_total: 1,
      tests_selected: 1,
    }
    const resp = await request.post(`${BACKEND_URL}/admin/bulk/executions`, { data: { operations: [{ op: 'add', entity }] } })
    expect(resp.ok(), `POST /admin/bulk/executions: ${resp.status()} ${await resp.text()}`).toBeTruthy()
  })
  return id
}

for (const where of ['the Executions list', "the run's page"]) {
  test(`Re-run from ${where}: the Environment of the run was deleted, so none is picked and the window asks for one`, async ({ page, request }) => {
    const used = await newEnvironment(request, 'used')
    const run = await seedRunWith(request, used)
    const onList = where === 'the Executions list'
    await page.goto(onList ? `/executions?search=${encodeURIComponent(suite.name)}` : `/executions/${run}`)
    const rerun = onList
      ? row(page, 'execution-row', { id: run, name: suite.name }).getByTestId('row-action-rerun')
      : page.getByRole('button', { name: 'Re-run', exact: true })
    await expect(rerun).toBeVisible({ timeout: 15_000 })
    const added = await newEnvironment(request, 'added for re-run')
    await deleteEnvironment(request, used)

    await rerun.click()
    const dialog = runWindow(page)
    await expect(amberStrip(dialog)).toHaveText(NO_ENVIRONMENT)
    await expect(startButton(dialog)).toBeDisabled()
    await expect(environmentRow(dialog, used.name)).toHaveCount(0)
    await expect(dialog.getByText(used.id), 'no raw id stands in for its name').toHaveCount(0)
    await pickEnvironmentRow(dialog, added.name)
    await expect(startButton(dialog)).toBeEnabled()
    await request.delete(`${BACKEND_URL}/executions/${run}`)
  })
}

test('a list that cannot be read again keeps the one it had', async ({ page, request }) => {
  const kept = await newEnvironment(request, 'kept')
  const place = PLACES[2]
  await place.visit(page)
  await place.open(page)
  await expect(environmentRow(runWindow(page), kept.name)).toBeVisible()
  await closeRunWindow(page)
  let refused = 0
  await failApiRoute(page, apiPathMatcher('/environments/names'), () => {
    refused += 1
    return { status: 500, detail: 'The list cannot be read' }
  })
  await place.open(page)
  await expect.poll(() => refused, { message: 'the window reads the list again' }).toBeGreaterThan(0)
  await expect(environmentRow(runWindow(page), kept.name)).toBeVisible()
  await expect(page.locator('[data-toast]'), 'and says nothing').toHaveCount(0)
})
