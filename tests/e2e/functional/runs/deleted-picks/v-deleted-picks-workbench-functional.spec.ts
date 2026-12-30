/** V-DELETED-PICKS-WORKBENCH-FUNCTIONAL: a Workbench start with a deleted Environment opens the warning window, starts nothing and offers a new pick (REQ-5.2.1.28). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, E2E_ENV_NAME } from '../../../helpers/config'
import { logLine, openReady, runEnds, seedChain, seedName, writeFileBlock } from '../../../helpers/console-seed'
import { cleanUp, createFunction, libraryFunction, type PinnedFunction } from '../../../helpers/fn-block'
import { openFunctionView, openTest } from '../../../helpers/fn-seed'
import { clearSettledWorkbenchSession } from '../../../helpers/k8s-run'
import { expectGone, filesWindow, goneWindow, sessionFiles } from '../../../helpers/run-windows'
import { setRuntimeOption } from '../../../helpers/runtime-options'
import { openToasts } from '../../../helpers/toasts'
import { clickNodeContextMenuItem, selectEnvironment } from '../../../helpers/workbench'
import { environmentRow, seedEnvironment } from '../environment-picker/picker-helpers'

const LOG = 'gone-env-log'
const tests: string[] = []
const functions: string[] = []
const environments: string[] = []
let testId = ''
let fn: PinnedFunction

test.beforeAll(async ({ request }) => {
  testId = await seedChain(request, seedName('gone env'), [logLine(LOG, LOG), writeFileBlock('gone-env-file', 'kept.txt')])
  tests.push(testId)
  fn = await createFunction(request, libraryFunction(seedName('gone-env-fn'), { nodes: [logLine('gone-env-fn-log', 'fn')] }))
  functions.push(fn.functionId)
})

test.beforeEach(async ({ request }) => {
  await clearSettledWorkbenchSession(request)
})

test.afterAll(async ({ request }) => {
  for (const id of environments) await request.delete(`${BACKEND_URL}/environments/${id}`).catch(() => undefined)
  await cleanUp(request, tests, functions)
})

const chosen = (page: Page): Locator => page.getByTestId('environment-selector')
const environmentWindow = (page: Page): Locator => page.getByTestId('run-dialog-content')

interface SeededEnvironment {
  id: string
  name: string
}

/** Make two Environments for a page to be opened, so that its list holds them. */
async function seedTwo(request: APIRequestContext): Promise<[SeededEnvironment, SeededEnvironment]> {
  const seedOne = async (): Promise<SeededEnvironment> => {
    const name = seedName('gone-environment')
    const id = await seedEnvironment(request, name)
    environments.push(id)
    return { id, name }
  }
  return [await seedOne(), await seedOne()]
}

/** Choose an Environment, then delete it behind the page. */
async function chooseThenDelete(page: Page, { id, name }: SeededEnvironment): Promise<string> {
  await selectEnvironment(page, name)
  const gone = await page.request.delete(`${BACKEND_URL}/environments/${id}`)
  expect(gone.ok(), `DELETE /environments/${id}: ${gone.status()}`).toBeTruthy()
  return name
}

async function expectNothingRan(page: Page): Promise<void> {
  await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'idle')
  const session = (await (await page.request.get(`${BACKEND_URL}/workbench/session`)).json()).data ?? null
  expect(session, 'no run started').toBeNull()
  await expect(openToasts(page), 'no toast beside the window').toHaveCount(0)
}

const STARTS: Array<{ title: string; open: (page: Page) => Promise<void>; start: (page: Page) => Promise<void> }> = [
  { title: 'Run', open: (page) => openTest(page, testId), start: (page) => page.getByTestId('run-button').click() },
  { title: 'Debug', open: (page) => openTest(page, testId), start: (page) => page.getByTestId('debug-button').click() },
  { title: 'Run Current', open: (page) => openTest(page, testId), start: (page) => clickNodeContextMenuItem(page, LOG, 'Run Current') },
  {
    title: 'Run of a Function on its own',
    open: (page) => openFunctionView(page, fn.functionId, fn.version),
    start: (page) => page.getByTestId('run-button').click(),
  },
]

for (const { title, open, start } of STARTS) {
  test(`${title} with a deleted Environment: Cancel drops the choice, Select New opens the Environment window without it`, async ({ page }) => {
    const [one, two] = await seedTwo(page.request)
    await open(page)
    const first = await chooseThenDelete(page, one)
    await start(page)
    const win = await expectGone(page, `Environment "${first}" was deleted.`, ['Cancel', 'Select New'])
    await expectNothingRan(page)
    await win.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(win).toHaveCount(0)
    await expect(chosen(page), 'the deleted Environment is no longer chosen').toHaveText('Select Environment')

    const second = await chooseThenDelete(page, two)
    await start(page)
    await expectGone(page, `Environment "${second}" was deleted.`, ['Cancel', 'Select New'])
    await win.getByRole('button', { name: 'Select New', exact: true }).click()
    await expect(win).toHaveCount(0)
    const picker = environmentWindow(page)
    await expect(picker).toBeVisible()
    await expect(environmentRow(picker, E2E_ENV_NAME)).toBeVisible()
    await expect(environmentRow(picker, second), 'the list has no deleted Environment').toHaveCount(0)
    await environmentRow(picker, E2E_ENV_NAME).click()
    await expect(picker).toHaveCount(0)
    await expect(chosen(page)).toHaveText(E2E_ENV_NAME)
    await expectNothingRan(page)
  })
}

test('the warning comes before the question about the files of the last run, which all stay', async ({ page }) => {
  const [one, two] = await seedTwo(page.request)
  await openReady(page, testId)
  await runEnds(page, () => page.getByTestId('run-button').click())
  const files = await sessionFiles(page)
  expect(files).toContain('kept.txt')
  const before = (await (await page.request.get(`${BACKEND_URL}/workbench/session`)).json()).data.session_id as string

  for (const [reset, environment] of [[false, one], [true, two]] as const) {
    await test.step(`with Reset State on Run ${reset ? 'on' : 'off'}`, async () => {
      await setRuntimeOption(page, 'Reset State on Run', reset)
      const name = await chooseThenDelete(page, environment)
      await page.getByTestId('run-button').click()
      await expectGone(page, `Environment "${name}" was deleted.`, ['Cancel', 'Select New'])
      await expect(filesWindow(page)).toHaveCount(0)
      await expect(page.getByRole('alertdialog', { name: 'Reset Session?', exact: true })).toHaveCount(0)
      await goneWindow(page).getByRole('button', { name: 'Cancel', exact: true }).click()
      expect(await sessionFiles(page), 'no file went').toEqual(files)
      const session = (await (await page.request.get(`${BACKEND_URL}/workbench/session`)).json()).data
      expect(session.session_id, 'the last run is still the one shown').toBe(before)
    })
  }
})
