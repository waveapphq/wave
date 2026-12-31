/** V-DELETED-PICKS-FUNCTIONAL: Run pressed with an Environment, Tests or Suites that are gone names all of them in one window, starts nothing and deletes no file (REQ-5.2.1.28, LISTRUN-18, LISTRUN-19, LISTRUN-20). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, E2E_ENV_NAME } from '../../../helpers/config'
import { logLine, openReady, runEnds, seedChain, writeFileBlock } from '../../../helpers/console-seed'
import { freeWorkbench } from '../../../helpers/run-tabs'
import {
  NOTHING_PICKED,
  NO_ENVIRONMENT,
  expectCanStart,
  expectGone,
  expectMissingPick,
  filesWindow,
  goneWindow,
  sessionFiles,
  startButton,
} from '../../../helpers/run-windows'
import { seedFinishedRun } from '../../../helpers/seed-execution'
import {
  deleteEntities,
  e2eEnvironmentId,
  executionsOf,
  seedQuickTest,
  seedRegression,
  seedSuite,
  uniqueName,
} from '../../../helpers/tracked-run'
import {
  environmentRow,
  openExecutionRerunDialog,
  openListRunDialog,
  pickEnvironmentRow,
  seedEnvironment,
} from '../environment-picker/picker-helpers'

const PREFIX = 'zz-deleted-picks'
const PICKS_GONE = ['Cancel', 'Select New']

interface Entity {
  id: string
  name: string
}

/** Two Suites that share the Test `shared`, in one Regression, and an Environment of their own. */
interface World {
  environment: Entity
  alpha: Entity
  shared: Entity
  gamma: Entity
  delta: Entity
  one: Entity
  two: Entity
  regression: Entity
}

let world: World
const runs: string[] = []

async function named(what: string, make: (name: string) => Promise<string>): Promise<Entity> {
  const name = uniqueName(`${PREFIX} ${what}`)
  return { id: await make(name), name }
}

test.beforeEach(async ({ request }) => {
  await e2eEnvironmentId(request)
  await freeWorkbench(request)
  const quick = (what: string): Promise<Entity> => named(what, (name) => seedQuickTest(request, name))
  const environment = await named('environment', (name) => seedEnvironment(request, name))
  const [alpha, shared, gamma, delta] = [await quick('alpha'), await quick('shared'), await quick('gamma'), await quick('delta')]
  const one = await named('suite one', (name) => seedSuite(request, name, [alpha.id, shared.id, gamma.id]))
  const two = await named('suite two', (name) => seedSuite(request, name, [shared.id, delta.id]))
  const regression = await named('regression', (name) => seedRegression(request, name, [one.id, two.id]))
  world = { environment, alpha, shared, gamma, delta, one, two, regression }
})

test.afterEach(async ({ request }) => {
  await freeWorkbench(request)
  for (const id of runs.splice(0)) await request.delete(`${BACKEND_URL}/executions/${id}`).catch(() => undefined)
  await deleteEntities(request, {
    regressions: [world.regression.id],
    suites: [world.one.id, world.two.id],
    tests: [world.alpha.id, world.shared.id, world.gamma.id, world.delta.id],
  })
  await request.delete(`${BACKEND_URL}/environments/${world.environment.id}`).catch(() => undefined)
})

type Kind = 'tests' | 'suites' | 'regressions' | 'environments'

async function remove(request: APIRequestContext, kind: Kind, ...entities: Entity[]): Promise<void> {
  for (const { id } of entities) {
    const resp = await request.delete(`${BACKEND_URL}/${kind}/${id}`)
    expect(resp.ok(), `DELETE /${kind}/${id}: ${resp.status()}`).toBeTruthy()
  }
}

/** Save what a Suite or Regression holds now. */
async function keepOnly(request: APIRequestContext, kind: 'suites' | 'regressions', entity: Entity, ids: string[]): Promise<void> {
  const resp = await request.put(`${BACKEND_URL}/${kind}/${entity.id}`, { data: { [kind === 'suites' ? 'tests' : 'suites']: ids } })
  expect(resp.ok(), `PUT /${kind}/${entity.id}: ${resp.status()} ${await resp.text()}`).toBeTruthy()
}

/** What the window lists between its line and its buttons, from top to bottom. */
async function listed(win: Locator, line: string): Promise<string[]> {
  const shown = (await win.innerText()).split('\n').map((text) => text.trim()).filter(Boolean)
  return shown.slice(shown.indexOf(line) + 1, shown.indexOf('Cancel'))
}

async function pickAndExpectReady(dialog: Locator, environment: string): Promise<void> {
  await pickEnvironmentRow(dialog, environment)
  await expectCanStart(dialog, 'with everything picked')
}

/** Press Run and read the warning: its exact line, its list and its two buttons. */
async function runAndExpectGone(page: Page, dialog: Locator, line: string, list: string[]): Promise<Locator> {
  await startButton(dialog).click()
  const win = await expectGone(page, line, PICKS_GONE)
  expect(await listed(win, line), 'the list').toEqual(list)
  await expect(dialog, 'the Run window stays under it').toBeVisible()
  return win
}

const press = (win: Locator, name: string): Promise<void> => win.getByRole('button', { name, exact: true }).click()
const testRows = (dialog: Locator): Locator => dialog.getByTestId('run-dialog-test-item')
const testBox = (dialog: Locator, { name }: Entity): Locator => dialog.getByRole('checkbox', { name, exact: true })
const openSuite = (page: Page): Promise<Locator> => openListRunDialog(page, 'suites', world.one.id, world.one.name)
const openRegression = (page: Page): Promise<Locator> =>
  openListRunDialog(page, 'regressions', world.regression.id, world.regression.name)

async function expectNothingStarted(request: APIRequestContext, ...entities: Entity[]): Promise<void> {
  for (const { id } of entities) {
    expect((await executionsOf(request, id)).map((run) => String(run.id)).filter((run) => !runs.includes(run)), 'nothing started').toEqual([])
  }
}

test.describe('a Suite', () => {
  test('one Test gone: its name in the line, no list; Select New keeps every other pick, Cancel closes both windows', async ({ page, request }) => {
    const dialog = await openSuite(page)
    await testBox(dialog, world.gamma).click()
    await pickAndExpectReady(dialog, E2E_ENV_NAME)
    await remove(request, 'tests', world.alpha)

    const line = `Test "${world.alpha.name}" was deleted.`
    const win = await runAndExpectGone(page, dialog, line, [])
    await page.keyboard.press('Escape')
    await expect(win, 'Escape does nothing').toBeVisible()
    await press(win, 'Select New')
    await expect(win).toHaveCount(0)
    await expect(testRows(dialog)).toHaveText([world.shared.name, world.gamma.name])
    await expect(testBox(dialog, world.shared), 'a pick stays').toBeChecked()
    await expect(testBox(dialog, world.gamma), 'a Test left out stays out').not.toBeChecked()
    await expect(environmentRow(dialog, E2E_ENV_NAME)).toHaveAttribute('aria-current', 'true')
    await expectCanStart(dialog, 'without the deleted Test')

    await remove(request, 'tests', world.shared)
    await runAndExpectGone(page, dialog, `Test "${world.shared.name}" was deleted.`, [])
    await press(goneWindow(page), 'Cancel')
    await expect(goneWindow(page)).toHaveCount(0)
    await expect(dialog, 'Cancel closes the Run window too').toHaveCount(0)
    await expectNothingStarted(request, world.one)
  })

  test('the Environment gone, alone, with one Test and with several', async ({ page, request }) => {
    const { environment, alpha, shared, gamma } = world
    const dialog = await openSuite(page)
    await pickAndExpectReady(dialog, environment.name)
    await remove(request, 'environments', environment)
    await runAndExpectGone(page, dialog, `Environment "${environment.name}" was deleted.`, [])
    await press(goneWindow(page), 'Cancel')

    const second = await named('second environment', (name) => seedEnvironment(request, name))
    const again = await openSuite(page)
    await pickAndExpectReady(again, second.name)
    await remove(request, 'environments', second)
    await remove(request, 'tests', alpha)
    await runAndExpectGone(page, again, `Environment "${second.name}" and Test "${alpha.name}" were deleted.`, [])
    await press(goneWindow(page), 'Select New')
    await expect(environmentRow(again, second.name), 'the deleted Environment left the list').toHaveCount(0)
    await expectMissingPick(again, NO_ENVIRONMENT, 'without the deleted Environment')
    await expect(testRows(again)).toHaveText([shared.name, gamma.name])
    await press(again, 'Cancel')

    const third = await named('third environment', (name) => seedEnvironment(request, name))
    const last = await openSuite(page)
    await pickAndExpectReady(last, third.name)
    await remove(request, 'environments', third)
    await remove(request, 'tests', shared, gamma)
    await runAndExpectGone(page, last, `Environment "${third.name}" and 2 Tests were deleted.`, [shared.name, gamma.name])
    await press(goneWindow(page), 'Select New')
    await expect(testRows(last)).toHaveCount(0)
    await expect(last.getByText('No tests in this suite', { exact: true })).toBeVisible()
    await expectMissingPick(last, NOTHING_PICKED, 'with nothing left')
    await expectNothingStarted(request, world.one)
  })

  test("a Suite's only Test gone reads as any deleted Test", async ({ page, request }) => {
    const single = await named('suite single', (name) => seedSuite(request, name, [world.delta.id]))
    const dialog = await openListRunDialog(page, 'suites', single.id, single.name)
    await pickAndExpectReady(dialog, E2E_ENV_NAME)
    await remove(request, 'tests', world.delta)
    await runAndExpectGone(page, dialog, `Test "${world.delta.name}" was deleted.`, [])
    await expectNothingStarted(request, single)
    await deleteEntities(request, { suites: [single.id] })
  })

  test('more deleted Tests than the window shows: the last name is reached by scrolling, a long one whole on hover', async ({ page, request }) => {
    const names = Array.from({ length: 16 }, (_, index) => `many ${String(index + 1).padStart(2, '0')}`)
    const many: Entity[] = []
    for (const name of names) many.push(await named(name, (full) => seedQuickTest(request, full)))
    const long = await named(`many long ${'x'.repeat(120)}`, (full) => seedQuickTest(request, full))
    many.push(long)
    const suite = await named('suite many', (name) => seedSuite(request, name, many.map(({ id }) => id)))
    const dialog = await openListRunDialog(page, 'suites', suite.id, suite.name)
    await pickAndExpectReady(dialog, E2E_ENV_NAME)
    await remove(request, 'tests', ...many)
    const win = await runAndExpectGone(page, dialog, `${many.length} Tests were deleted.`, many.map(({ name }) => name))

    const last = win.getByText(long.name, { exact: true })
    const buttonsTop = (await win.getByRole('button', { name: 'Cancel', exact: true }).boundingBox())!.y
    await last.scrollIntoViewIfNeeded()
    const box = (await last.boundingBox())!
    expect(box.y + box.height, 'the last name stands whole above the buttons').toBeLessThanOrEqual(buttonsTop)
    const windowBox = (await win.boundingBox())!
    expect(box.x + box.width, 'the long name ends inside the window').toBeLessThanOrEqual(windowBox.x + windowBox.width)
    await last.hover()
    await expect(page.getByRole('tooltip').first()).toContainText(long.name)
    await deleteEntities(request, { suites: [suite.id] })
  })

  test('Tests taken out of the Suite are said to be taken out, beside a deleted Environment', async ({ page, request }) => {
    const { environment, alpha, shared, gamma, one } = world
    const dialog = await openSuite(page)
    await pickAndExpectReady(dialog, E2E_ENV_NAME)
    await keepOnly(request, 'suites', one, [shared.id, gamma.id])
    await runAndExpectGone(page, dialog, `Test "${alpha.name}" is no longer in Suite "${one.name}".`, [])
    await press(goneWindow(page), 'Cancel')

    await keepOnly(request, 'suites', one, [alpha.id, shared.id, gamma.id])
    const again = await openSuite(page)
    await pickAndExpectReady(again, environment.name)
    await keepOnly(request, 'suites', one, [gamma.id])
    await runAndExpectGone(page, again, '2 Tests are no longer in their Suites.', [alpha.name, shared.name])
    await press(goneWindow(page), 'Cancel')

    await keepOnly(request, 'suites', one, [alpha.id, shared.id, gamma.id])
    const last = await openSuite(page)
    await pickAndExpectReady(last, environment.name)
    await keepOnly(request, 'suites', one, [gamma.id])
    await remove(request, 'environments', environment)
    await runAndExpectGone(
      page,
      last,
      `Environment "${environment.name}" was deleted. 2 Tests are no longer in their Suites.`,
      [alpha.name, shared.name],
    )
    await expectNothingStarted(request, one)
  })
})

test.describe('a Regression', () => {
  test('a Test of two Suites counts once and stands under each', async ({ page, request }) => {
    const { shared, delta, alpha, gamma, one, two, regression } = world
    const dialog = await openRegression(page)
    await pickAndExpectReady(dialog, E2E_ENV_NAME)
    await remove(request, 'tests', shared)
    await runAndExpectGone(page, dialog, `Test "${shared.name}" was deleted.`, [])
    await press(goneWindow(page), 'Select New')
    await expect(testBox(dialog, shared)).toHaveCount(0)
    await expectCanStart(dialog, 'without the deleted Test')
    await press(dialog, 'Cancel')
    await expect(dialog).toHaveCount(0)

    // A second Test in both Suites, so two Tests are gone in three places.
    const both = await named('both', (name) => seedQuickTest(request, name))
    await keepOnly(request, 'suites', one, [alpha.id, both.id, gamma.id])
    await keepOnly(request, 'suites', two, [both.id, delta.id])
    const again = await openRegression(page)
    await pickAndExpectReady(again, E2E_ENV_NAME)
    await remove(request, 'tests', both, delta)
    await runAndExpectGone(page, again, '2 Tests were deleted.', [one.name, both.name, two.name, both.name, delta.name])
    await expectNothingStarted(request, regression)
  })

  test('Suites gone: a deleted one, several, one taken out and several', async ({ page, request }) => {
    const { one, two, regression, alpha, gamma } = world
    const three = await named('suite three', (name) => seedSuite(request, name, [gamma.id]))
    await keepOnly(request, 'regressions', regression, [one.id, two.id, three.id])
    const dialog = await openRegression(page)
    await pickAndExpectReady(dialog, E2E_ENV_NAME)
    await keepOnly(request, 'regressions', regression, [one.id, three.id])
    await runAndExpectGone(page, dialog, `Suite "${two.name}" is no longer in this Regression.`, [])
    await press(goneWindow(page), 'Select New')
    await expect(dialog.getByTestId(`suite-group-${two.id}`)).toHaveCount(0)
    await expect(dialog.getByTestId(`suite-group-${one.id}`)).toBeVisible()

    await keepOnly(request, 'regressions', regression, [one.id])
    await runAndExpectGone(page, dialog, `Suite "${three.name}" is no longer in this Regression.`, [])
    await press(goneWindow(page), 'Cancel')

    await keepOnly(request, 'regressions', regression, [one.id, two.id, three.id])
    const again = await openRegression(page)
    await pickAndExpectReady(again, E2E_ENV_NAME)
    await keepOnly(request, 'regressions', regression, [one.id])
    await runAndExpectGone(page, again, '2 Suites are no longer in this Regression.', [two.name, three.name])
    await press(goneWindow(page), 'Cancel')

    await keepOnly(request, 'regressions', regression, [one.id, two.id, three.id])
    const third = await openRegression(page)
    await pickAndExpectReady(third, E2E_ENV_NAME)
    await remove(request, 'suites', two)
    await runAndExpectGone(page, third, `Suite "${two.name}" was deleted.`, [])
    await press(goneWindow(page), 'Cancel')

    const four = await named('suite four', (name) => seedSuite(request, name, [alpha.id]))
    await keepOnly(request, 'regressions', regression, [one.id, three.id, four.id])
    const last = await openRegression(page)
    await pickAndExpectReady(last, E2E_ENV_NAME)
    await remove(request, 'suites', three, four)
    await runAndExpectGone(page, last, '2 Suites were deleted.', [three.name, four.name])
    await expectNothingStarted(request, regression)
  })

  test('a Test taken out of one of its Suites is named with that Suite', async ({ page, request }) => {
    const { shared, delta, two, regression } = world
    const dialog = await openRegression(page)
    await pickAndExpectReady(dialog, E2E_ENV_NAME)
    await keepOnly(request, 'suites', two, [delta.id])
    await runAndExpectGone(page, dialog, `Test "${shared.name}" is no longer in Suite "${two.name}".`, [])
    await expectNothingStarted(request, regression)
  })
})

/** Store one ended run of an entity, for Re-run. */
async function finishedRun(request: APIRequestContext, entityType: 'test' | 'suite' | 'regression', entity: Entity): Promise<string> {
  const run = await seedFinishedRun(request, { entityType, entityId: entity.id, name: entity.name, startedHoursAgo: 2, endedHoursAgo: 1 })
  runs.push(run.id)
  return run.id
}

test('a Test: its Environment gone offers Select New, the Test itself gone only the way back', async ({ page, request }) => {
  const { alpha, environment } = world
  const dialog = await openListRunDialog(page, 'tests', alpha.id, alpha.name)
  await pickAndExpectReady(dialog, environment.name)
  await remove(request, 'environments', environment)
  await runAndExpectGone(page, dialog, `Environment "${environment.name}" was deleted.`, [])
  await press(goneWindow(page), 'Select New')
  await expectMissingPick(dialog, NO_ENVIRONMENT, 'without the deleted Environment')
  await pickEnvironmentRow(dialog, E2E_ENV_NAME)
  await remove(request, 'tests', alpha)
  await startButton(dialog).click()
  await expectGone(page, `Test "${alpha.name}" was deleted.`, ['Back to Tests'])
  await expectNothingStarted(request, alpha)
})

test('Re-run names the deleted Tests and the deleted Environment as any Run window does', async ({ page, request }) => {
  const { one, alpha, shared, environment } = world
  const run = await finishedRun(request, 'suite', one)
  const dialog = await openExecutionRerunDialog(page, run, one.name)
  await pickEnvironmentRow(dialog, environment.name)
  await expectCanStart(dialog, 'the Re-run window')
  await remove(request, 'tests', alpha, shared)
  await remove(request, 'environments', environment)
  await runAndExpectGone(page, dialog, `Environment "${environment.name}" and 2 Tests were deleted.`, [alpha.name, shared.name])
  await expectNothingStarted(request, one)
})

interface Origin {
  title: string
  kind: 'tests' | 'suites' | 'regressions'
  noun: 'Test' | 'Suite' | 'Regression'
  entity: () => Entity
  /** Comes to the place, before the deletion. */
  visit: (page: Page, request: APIRequestContext) => Promise<void>
  /** Presses the control that starts the run. */
  start: (page: Page) => Promise<void>
  /** The Run window opens before the deletion is found, as it does for a Test. */
  opensWindow: boolean
}

const listRow = (page: Page, rowTestId: string, id: string): Locator => page.locator(`[data-testid="${rowTestId}"][data-row-id="${id}"]`)

function origins(noun: 'Test' | 'Suite' | 'Regression', kind: Origin['kind'], entity: () => Entity): Origin[] {
  const type = noun.toLowerCase() as 'test' | 'suite' | 'regression'
  const opensWindow = noun === 'Test'
  const all: Origin[] = [
    {
      title: `Run on the ${noun}s list`,
      kind,
      noun,
      entity,
      opensWindow,
      visit: async (page) => {
        await page.goto(`/${kind}?search=${encodeURIComponent(entity().name)}`)
        await expect(listRow(page, `${type}-row`, entity().id)).toBeVisible({ timeout: 15_000 })
      },
      start: (page) => listRow(page, `${type}-row`, entity().id).getByTestId(noun === 'Test' ? 'action-run' : 'row-action-run').click(),
    },
    {
      title: `Re-run of a ${noun} run`,
      kind,
      noun,
      entity,
      opensWindow,
      visit: async (page, request) => {
        const run = await finishedRun(request, type, entity())
        await page.goto(`/executions?search=${encodeURIComponent(entity().name)}`)
        await expect(listRow(page, 'execution-row', run)).toBeVisible({ timeout: 15_000 })
      },
      start: (page) => listRow(page, 'execution-row', runs.at(-1)!).getByTestId('row-action-rerun').click(),
    },
  ]
  if (noun === 'Test') return all
  const detail: Origin = {
    title: `Run on the ${noun}'s page`,
    kind,
    noun,
    entity,
    opensWindow,
    visit: async (page) => {
      await page.goto(`/${kind}/${entity().id}`)
      await expect(page.getByTestId(`${type}-run-btn`)).toBeEnabled({ timeout: 15_000 })
    },
    start: (page) => page.getByTestId(`${type}-run-btn`).click(),
  }
  return [...all, detail]
}

const ORIGINS: Origin[] = [
  ...origins('Test', 'tests', () => world.alpha),
  ...origins('Suite', 'suites', () => world.one),
  ...origins('Regression', 'regressions', () => world.regression),
]

for (const origin of ORIGINS) {
  test(`${origin.title}, deleted meanwhile, says only that and goes back to the list`, async ({ page, request }) => {
    const entity = origin.entity()
    await origin.visit(page, request)
    await remove(request, origin.kind, entity)
    await origin.start(page)
    const dialog = page.getByTestId('run-dialog-content')
    const runFromWindow = async (): Promise<void> => {
      await expect(dialog).toBeVisible()
      await pickEnvironmentRow(dialog, E2E_ENV_NAME)
      await startButton(dialog).click()
    }
    await (origin.opensWindow ? runFromWindow() : Promise.resolve())

    const line = `${origin.noun} "${entity.name}" was deleted.`
    const win = await expectGone(page, line, [`Back to ${origin.noun}s`])
    await expect(page.locator('[data-toast]'), 'no toast beside it').toHaveCount(0)
    await win.getByRole('button').click()
    await expect(win).toHaveCount(0)
    await expect(dialog, 'the Run window goes with it').toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`/${origin.kind}(\\?|$)`))
    await expect(page.getByTestId(`${origin.kind}-page`)).toBeVisible()
    await expect(page.getByText(entity.name, { exact: true }), 'the list was read again').toHaveCount(0)
    await expectNothingStarted(request, entity)
  })
}

for (const [noun, kind, entity] of [
  ['Suite', 'suites', () => world.one],
  ['Regression', 'regressions', () => world.regression],
] as const) {
  test(`a ${noun} deleted while its Run window is open: Run says only that, whatever else is gone`, async ({ page, request }) => {
    const dialog = await openListRunDialog(page, kind, entity().id, entity().name)
    await pickAndExpectReady(dialog, world.environment.name)
    await remove(request, kind, entity())
    await remove(request, 'environments', world.environment)
    await startButton(dialog).click()
    const win = await expectGone(page, `${noun} "${entity().name}" was deleted.`, [`Back to ${noun}s`])
    await win.getByRole('button').click()
    await expect(dialog).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`/${kind}(\\?|$)`))
  })
}

test("the warning comes before the question about the open Test's files, which all stay", async ({ page, request }) => {
  const withFiles = await named('with files', (name) =>
    seedChain(request, name, [logLine('picks-log', 'picks-log'), writeFileBlock('picks-file', 'kept.txt')]),
  )
  await openReady(page, withFiles.id)
  await runEnds(page, () => page.getByTestId('run-button').click())
  const files = await sessionFiles(page)
  expect(files).toContain('kept.txt')

  const dialog = await openSuite(page)
  await pickAndExpectReady(dialog, E2E_ENV_NAME)
  await remove(request, 'tests', world.alpha)
  await runAndExpectGone(page, dialog, `Test "${world.alpha.name}" was deleted.`, [])
  await expect(filesWindow(page), 'no question about files yet').toHaveCount(0)
  expect(await sessionFiles(page)).toEqual(files)

  await press(goneWindow(page), 'Select New')
  await startButton(dialog).click()
  await expect(filesWindow(page), 'with nothing gone the question comes').toBeVisible()
  await press(filesWindow(page), 'Cancel')
  expect(await sessionFiles(page)).toEqual(files)
  await expectNothingStarted(request, world.one)
  await freeWorkbench(request)
  await deleteEntities(request, { tests: [withFiles.id] })
})
