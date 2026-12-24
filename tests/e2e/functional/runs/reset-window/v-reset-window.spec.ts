/** V-RESET-WINDOW: the Reset button and a run with Reset State on Run on ask what to clear, and only what is ticked goes (REQ-5.2.1.23). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { consoleRow, ensureConsoleOpen } from '../../../helpers/console-panel'
import { expectRunStatus, openReady, runEnds, seedChain, seedName, writeFileBlock } from '../../../helpers/console-seed'
import { cleanUp, createFunction, libraryFunction, logBlock, pluginBlock, type Rec } from '../../../helpers/fn-block'
import { openFunctionView } from '../../../helpers/fn-seed'
import { getLogTexts } from '../../../helpers/log-reader'
import { setRuntimeOption } from '../../../helpers/runtime-options'
import { dontAskAgain, filesWindow, resetChoice, resetWindow, sessionFiles, setResetChoices } from '../../../helpers/run-windows'
import { openEditWindow, saveWindow, setWindowValue, variableRow } from '../../../helpers/variable-create'
import { chooseEnvironmentForSetup, clickNodeContextMenuItem } from '../../../helpers/workbench'

const LOG = 'reset-log'
const FILES = ['grow.txt', 'other.txt']

const tests: string[] = []
const functions: string[] = []

const printValue = (id: string, name: string): Rec => logBlock(id, id, `'${name}=' + ${name}`)

/** A Block that adds one letter to grow.txt, so its content counts the runs whose files were kept. */
const growFile = (): Rec =>
  pluginBlock('reset-grow', 'reset-grow', 'file-io', 'system', {
    values: { operation: 'write', path: 'artifact://grow.txt', content: 'x', if_exists: 'append' },
  })

test.afterAll(async ({ request }) => {
  await cleanUp(request, tests, functions)
})

async function openSeeded(page: Page, withFiles = true): Promise<string> {
  const testId = await seedChain(
    page.request,
    seedName('reset'),
    [printValue(LOG, 'given'), ...(withFiles ? [growFile(), writeFileBlock('reset-other', 'other.txt')] : [])],
    { given: { type: 'string', value: 'initial' } },
  )
  tests.push(testId)
  await openReady(page, testId)
  await ensureConsoleOpen(page)
  return testId
}

const run = (page: Page): Promise<void> => page.getByTestId('run-button').click()

const runToPassed = (page: Page): Promise<string> => runEnds(page, () => run(page))

async function typeValue(page: Page, name: string, value: string): Promise<void> {
  const win = await openEditWindow(page, name, { view: 'Current' })
  await setWindowValue(page, win, value)
  await saveWindow(page, win)
}

const shownValue = (page: Page, name: string) => variableRow(page, name).locator('[data-testid^="variable-value-"]')

/** What grow.txt holds: one letter per run since its files were last deleted. */
async function growContent(page: Page): Promise<string> {
  const response = await page.request.get(`${BACKEND_URL}/workbench/session/artifacts/content/grow.txt`)
  return response.ok() ? response.text() : `answered ${response.status()}`
}

const countOf = async (page: Page, text: string): Promise<number> =>
  (await getLogTexts(page)).filter((line) => line === text).length

const reset = (page: Page): Promise<void> => page.getByTestId('breadcrumb-reset-link').click()

const press = (page: Page, name: string): Promise<void> =>
  resetWindow(page).getByRole('button', { name, exact: true }).click()

test('the Reset button: the window as it opens, Cancel, and everything ticked goes', async ({ page }) => {
  await openSeeded(page)
  await runToPassed(page)
  await typeValue(page, 'given', 'typed')
  await expect(shownValue(page, 'given')).toHaveText('typed')

  await reset(page)
  const win = resetWindow(page)
  await expect(win).toBeVisible()
  await test.step('its choices and texts', async () => {
    await expect(win.getByRole('checkbox')).toHaveCount(4)
    for (const choice of ['Run State', 'Console Logs', 'Variable Values', 'Files'] as const) {
      await expect(resetChoice(page, choice), choice).toBeChecked()
    }
    await expect(resetChoice(page, 'Run State'), 'the run state always goes').toBeDisabled()
    for (const text of [
      'Block results, statuses and runtime values.',
      'All lines in the console.',
      'Values set in the Variable Manager go back to Initial.',
      '2 files in artifact:// will be permanently deleted.',
      'testdata:// remains intact.',
    ]) {
      await expect(win).toContainText(text)
    }
    await expect(dontAskAgain(win)).toHaveCount(0)
  })

  await test.step('Cancel clears nothing', async () => {
    await press(page, 'Cancel')
    await expect(win).toHaveCount(0)
    await expectRunStatus(page, 'passed')
    expect(await sessionFiles(page)).toEqual(FILES)
    await expect(shownValue(page, 'given')).toHaveText('typed')
    await expect(consoleRow(page, 'given=initial')).toBeVisible()
  })

  await test.step('Reset clears all of it', async () => {
    await reset(page)
    await press(page, 'Reset')
    await expectRunStatus(page, 'idle')
    await expect(page.getByText('No logs to display', { exact: true })).toBeVisible()
    await expect(shownValue(page, 'given')).toHaveText('initial')
    expect(await sessionFiles(page)).toEqual([])
    await expect(page.getByTestId(`workflow-node-${LOG}`)).not.toHaveAttribute('data-execution-status')
  })
})

test('what is unticked stays: the lines, the typed value and the files, all there for the next run', async ({ page }) => {
  await openSeeded(page)
  await runToPassed(page)
  await typeValue(page, 'given', 'typed')
  await reset(page)
  await expect(resetWindow(page)).toBeVisible()
  await setResetChoices(page, { 'Console Logs': false, 'Variable Values': false, Files: false })
  await press(page, 'Reset')
  await expectRunStatus(page, 'idle')

  await expect(consoleRow(page, 'given=initial'), 'the lines stay').toBeVisible()
  await expect(shownValue(page, 'given'), 'the value stays').toHaveText('typed')
  expect(await sessionFiles(page), 'the files stay').toEqual(FILES)
  await expect(page.getByTestId('breadcrumb-artifacts-chip')).toContainText('2')

  await runToPassed(page)
  await expect(consoleRow(page, 'given=typed'), 'the next run uses the value and asks nothing').toBeVisible()
  await expect(filesWindow(page)).toHaveCount(0)
  expect(await countOf(page, 'given=initial'), 'the line of the first run is still there').toBe(1)
  expect(await growContent(page), 'the second run found the file of the first').toBe('xx')
})

test('one choice alone unticked: the others still go', async ({ page }) => {
  await openSeeded(page)
  await runToPassed(page)
  await typeValue(page, 'given', 'typed')
  await reset(page)
  await expect(resetWindow(page)).toBeVisible()
  await setResetChoices(page, { 'Console Logs': false })
  await press(page, 'Reset')
  await expectRunStatus(page, 'idle')
  await expect(consoleRow(page, 'given=initial')).toBeVisible()
  await expect(shownValue(page, 'given')).toHaveText('initial')
  expect(await sessionFiles(page)).toEqual([])
})

test('Reset State on Run: no window on the first run and after a manual reset, else the window with Reset and Run', async ({
  page,
}) => {
  await openSeeded(page)
  await setRuntimeOption(page, 'Reset State on Run', true)
  await test.step('the first run starts at once', async () => {
    await runToPassed(page)
    await expect(resetWindow(page)).toHaveCount(0)
  })

  await test.step('the second run asks; Cancel starts nothing', async () => {
    await run(page)
    const win = resetWindow(page)
    await expect(win).toBeVisible()
    await expect(dontAskAgain(win)).not.toBeChecked()
    await expect(win.getByRole('button', { name: 'Reset and Run', exact: true })).toBeVisible()
    await press(page, 'Cancel')
    await expect(win).toHaveCount(0)
    await expectRunStatus(page, 'passed')
    expect(await countOf(page, 'given=initial')).toBe(1)
  })

  await test.step('Reset and Run clears and runs', async () => {
    await run(page)
    await runEnds(page, () => press(page, 'Reset and Run'))
    await expect(filesWindow(page), 'one question, not two').toHaveCount(0)
    expect(await growContent(page), 'the run wrote a new file').toBe('x')
    await expect.poll(() => countOf(page, 'given=initial'), { message: 'only the lines of this run' }).toBe(1)
  })

  await test.step('after a manual reset the run starts at once', async () => {
    await reset(page)
    await press(page, 'Reset')
    await expectRunStatus(page, 'idle')
    await runToPassed(page)
    await expect(resetWindow(page)).toHaveCount(0)
  })

  await test.step('Debug asks with Reset and Debug, and a right-click run asks nothing', async () => {
    await page.getByTestId('debug-button').click()
    await runEnds(page, () => press(page, 'Reset and Debug'))
    await runEnds(page, () => clickNodeContextMenuItem(page, LOG, 'Run Current'))
    await expect.poll(() => countOf(page, 'given=initial')).toBe(2)
    await expect(resetWindow(page)).toHaveCount(0)
  })
})

test("Don't ask again holds the choices made until the Test is closed; the Reset button still asks", async ({ page }) => {
  const testId = await openSeeded(page)
  await setRuntimeOption(page, 'Reset State on Run', true)
  await runToPassed(page)
  await run(page)
  await expect(resetWindow(page)).toBeVisible()
  await setResetChoices(page, { 'Console Logs': false, Files: false })
  await dontAskAgain(resetWindow(page)).click()
  await runEnds(page, () => press(page, 'Reset and Run'))
  await expect.poll(() => countOf(page, 'given=initial')).toBe(2)

  await runToPassed(page)
  await expect.poll(() => countOf(page, 'given=initial'), { message: 'the third run kept the lines, unasked' }).toBe(3)
  await expect(resetWindow(page)).toHaveCount(0)
  expect(await growContent(page), 'and the files').toBe('xxx')

  await reset(page)
  await expect(resetWindow(page), 'the Reset button always asks').toBeVisible()
  await press(page, 'Cancel')

  await page.getByTestId('toolbar-close-button').click()
  await page
    .getByRole('dialog', { name: 'Active Execution State', exact: true })
    .getByRole('button', { name: 'Reset and Close', exact: true })
    .click()
  await expect(page.getByTestId('onboarding-placeholder')).toBeVisible()
  await page.goto(`/workbench?editTest=${testId}`)
  await waitForCanvasLoad(page)
  await chooseEnvironmentForSetup(page)
  await setRuntimeOption(page, 'Reset State on Run', true)
  await runToPassed(page)
  await run(page)
  await expect(resetWindow(page), 'opened again, it asks again').toBeVisible()
  await expect(resetChoice(page, 'Console Logs')).toBeChecked()
})

test('a Function opened on its own has Input Values, off as it opens: kept unticked, dropped ticked', async ({
  page,
  request,
}) => {
  const fn = await createFunction(
    request,
    libraryFunction(seedName('reset-fn'), {
      inputs: [{ name: 'who', type: 'string', required: false, default: 'nobody' }],
      nodes: [printValue(LOG, 'who')],
    }),
  )
  functions.push(fn.functionId)
  await openFunctionView(page, fn.functionId, fn.version)
  await chooseEnvironmentForSetup(page)
  await ensureConsoleOpen(page)
  await setRuntimeOption(page, 'Reset State on Run', true)
  await typeValue(page, 'who', 'typed')
  await runToPassed(page)
  await expect(consoleRow(page, 'who=typed')).toBeVisible()

  await test.step('unticked: the next run still has the input', async () => {
    await run(page)
    const win = resetWindow(page)
    await expect(win).toContainText("Values typed for this Function's inputs.")
    await expect(resetChoice(page, 'Input Values')).not.toBeChecked()
    await expect(resetChoice(page, 'Files'), 'the run left no file').toHaveCount(0)
    await expect(dontAskAgain(win, 'Function')).toBeVisible()
    await setResetChoices(page, { 'Console Logs': false })
    await runEnds(page, () => press(page, 'Reset and Run'))
    await expect(consoleRow(page, 'who=typed')).toHaveCount(2)
  })

  await test.step('ticked: the run is that of a freshly opened Function', async () => {
    await run(page)
    await expect(resetWindow(page)).toBeVisible()
    await setResetChoices(page, { 'Input Values': true })
    await runEnds(page, () => press(page, 'Reset and Run'))
    await expect(consoleRow(page, 'who=nobody')).toBeVisible()
    expect(await countOf(page, 'who=typed')).toBe(0)
  })
})
