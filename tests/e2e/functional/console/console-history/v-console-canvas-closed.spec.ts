/** V-CONSOLE-CANVAS-CLOSED: every way out of a Test or Function leaves an empty console and no status, and the Execution page shows only its own lines (REQ-3.4.2.7, REQ-5.2.1.23). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { consoleRow, ensureConsoleOpen, errorBadge } from '../../../helpers/console-panel'
import {
  expectRunStatus,
  logLine,
  openReady,
  seedChain,
  seedName,
  sessionLogs,
  writeFileBlock,
} from '../../../helpers/console-seed'
import { cleanUp, createFunction, libraryFunction, type PinnedFunction } from '../../../helpers/fn-block'
import { openFunctionView } from '../../../helpers/fn-seed'
import { getLogTexts } from '../../../helpers/log-reader'
import { sessionFiles } from '../../../helpers/run-windows'
import { expectRuntimeOptions, setLogLevel, setRuntimeOption } from '../../../helpers/runtime-options'
import { deleteEntities, e2eEnvironmentId, seedSuite, startTrackedRun, waitForRunEnd } from '../../../helpers/tracked-run'
import { chooseEnvironmentForSetup } from '../../../helpers/workbench'
import { clearSettledWorkbenchSession } from '../../../helpers/k8s-run'

const FN_LINE = 'closed-function-line'
const FIRST_LINE = 'closed-first-test-line'
const SECOND_LINE = 'closed-second-test-line'

const names = { first: seedName('closed first'), second: seedName('closed second') }
const tests: string[] = []
const functions: string[] = []
let fn: PinnedFunction
let firstTest = ''
let secondTest = ''

test.beforeAll(async ({ request }) => {
  fn = await createFunction(
    request,
    libraryFunction(seedName('closed-fn'), {
      inputs: [{ name: 'unused', type: 'string', required: false, default: 'nobody reads it' }],
      nodes: [logLine('closed-fn-log', FN_LINE, 'ERROR'), writeFileBlock('closed-fn-file', 'function.txt')],
    }),
  )
  functions.push(fn.functionId)
  firstTest = await seedChain(request, names.first, [
    logLine('closed-first-log', FIRST_LINE, 'ERROR'),
    writeFileBlock('closed-first-file', 'first.txt'),
  ])
  secondTest = await seedChain(request, names.second, [logLine('closed-second-log', SECOND_LINE)])
  tests.push(firstTest, secondTest)
})

test.afterAll(async ({ request }) => {
  await cleanUp(request, tests, functions)
})

/** Nothing of an earlier canvas is on screen. */
async function expectCleanScreen(page: Page): Promise<void> {
  await ensureConsoleOpen(page)
  await expect(page.getByText('No logs to display', { exact: true })).toBeVisible()
  await expect(errorBadge(page)).toHaveCount(0)
  await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'idle')
  await expect(page.getByTestId('breadcrumb-artifacts-chip')).toHaveText('Artifacts')
}

/** Nothing of an earlier canvas is left: on screen, in the log read, or as files. */
async function expectClean(page: Page): Promise<void> {
  await expectCleanScreen(page)
  expect(await sessionFiles(page), 'the files are gone').toEqual([])
  expect((await sessionLogs(page.request)).all, 'the lines are gone').toBe(0)
}

async function openFromList(page: Page, name: string, testId: string): Promise<void> {
  await page.getByTestId('sidebar').getByRole('link', { name: 'Tests', exact: true }).click()
  await page.locator('[data-testid="search-input"] input').fill(name)
  await page.locator(`[data-testid="test-row"][data-row-id="${testId}"] [data-testid="test-name"]`).click()
}

/** Open the first Test and run it: one ERROR line and one file. */
async function runFirstTest(page: Page): Promise<void> {
  await openReady(page, firstTest)
  await ensureConsoleOpen(page)
  await page.getByTestId('run-button').click()
  await expectRunStatus(page, 'passed')
  await expect(consoleRow(page, FIRST_LINE)).toBeVisible()
  expect(await sessionFiles(page)).toEqual(['first.txt'])
}

test('a Function opened on its own, closed, then a Test: nothing of the Function is left', async ({ page }) => {
  await openFunctionView(page, fn.functionId, fn.version)
  await chooseEnvironmentForSetup(page)
  await ensureConsoleOpen(page)
  await page.getByTestId('run-button').click()
  await expectRunStatus(page, 'passed')
  await expect(consoleRow(page, FN_LINE)).toBeVisible()
  expect((await getLogTexts(page)).filter((text) => text.includes('unused')), 'the unused input warns').not.toEqual([])
  expect(await sessionFiles(page)).toEqual(['function.txt'])

  await page.getByTestId('toolbar-close-button').click()
  const win = page.getByRole('dialog', { name: 'Active Execution State', exact: true })
  await expect(win).toBeVisible()
  await win.getByRole('button', { name: 'Reset and Close', exact: true }).click()
  await expect(page.getByTestId('onboarding-placeholder')).toBeVisible()
  await expectClean(page)

  await openFromList(page, names.second, secondTest)
  await waitForCanvasLoad(page)
  await expect(page.getByTestId('workflow-node-closed-second-log')).toBeVisible()
  await expectClean(page)
})

test('a Test opened over a finished run from the Tests page starts with a clean console', async ({ page }) => {
  await runFirstTest(page)
  await openFromList(page, names.second, secondTest)
  await page.getByTestId('switch-test-dialog').getByRole('button', { name: 'Reset & Open New', exact: true }).click()
  await waitForCanvasLoad(page)
  await expect(page.getByTestId('workflow-node-closed-second-log')).toBeVisible()
  await expectClean(page)

  await chooseEnvironmentForSetup(page)
  await page.getByTestId('run-button').click()
  await expect(consoleRow(page, `Test '${names.second}' completed successfully`)).toBeVisible()
  const texts = await getLogTexts(page)
  expect(texts).toContain(SECOND_LINE)
  expect(texts).not.toContain(FIRST_LINE)
})

test('New Test over a finished run opens on a clean console', async ({ page }) => {
  await runFirstTest(page)
  await page.getByTestId('sidebar').getByRole('link', { name: 'Tests', exact: true }).click()
  await page.getByRole('button', { name: 'New Test' }).click()
  await page.getByTestId('switch-test-dialog').getByRole('button', { name: 'Reset & Create Test', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'New Test', exact: true })
  const name = seedName('closed new')
  await form.locator('#test-name').fill(name)
  const created = page.waitForResponse((response) => response.request().method() === 'POST' && /\/tests$/.test(new URL(response.url()).pathname))
  await form.getByRole('button', { name: 'Create Test', exact: true }).click()
  tests.push(String((await (await created).json()).data.id))
  await waitForCanvasLoad(page)
  await expect(page.getByTestId('canvas-breadcrumb')).toContainText(name)
  await expectClean(page)
})

/** Load the Function's Workbench address in the same tab, over whatever is open there. */
async function loadFunctionAddress(page: Page): Promise<void> {
  await page.goto(`/workbench?viewFunction=${fn.functionId}&version=${fn.version}`)
}

async function expectFunctionOpen(page: Page): Promise<void> {
  await expect(page.getByTestId('action-bar-edit-function-button')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('workflow-node-closed-fn-log')).toBeVisible()
}

test('a Function loaded by its address over an open Test starts on the default options', async ({ page }) => {
  await openReady(page, firstTest)
  await setRuntimeOption(page, 'Reset State on Run', true)
  await setLogLevel(page, 'DEBUG')

  await loadFunctionAddress(page)
  await expectFunctionOpen(page)
  await expectRuntimeOptions(page, { 'Reset State on Run': false, level: 'INFO' })
})

/** The run the server holds. */
async function heldRun(page: Page): Promise<{ session_id: string; test_id: string; status: string } | null> {
  const response = await page.request.get(`${BACKEND_URL}/workbench/session`)
  expect(response.ok(), `GET /workbench/session: ${response.status()}`).toBeTruthy()
  return (await response.json()).data ?? null
}

test('a Function loaded by its address over a finished run opens clean and leaves the run alone', async ({ page }) => {
  await runFirstTest(page)
  await setRuntimeOption(page, 'Reset State on Run', true)
  const finished = await heldRun(page)
  expect(finished).toMatchObject({ test_id: firstTest, status: 'passed' })

  await loadFunctionAddress(page)
  await expectFunctionOpen(page)
  await expect(page.getByTestId('switch-test-dialog'), 'nothing to ask about').toHaveCount(0)
  await expectCleanScreen(page)
  await expectRuntimeOptions(page, { 'Reset State on Run': false })
  expect((await heldRun(page))?.session_id, 'the server keeps the run of the Test').toBe(finished?.session_id)
  expect(await sessionFiles(page), 'the run keeps its files').toEqual(['first.txt'])
})

test('the Execution page shows only its run, and back in the Workbench only the open Test', async ({ page, request }) => {
  await clearSettledWorkbenchSession(request)
  const suiteName = seedName('closed suite')
  const suiteId = await seedSuite(request, suiteName, [secondTest])
  try {
    const run = await startTrackedRun(request, 'suite', suiteId, await e2eEnvironmentId(request))
    expect(await waitForRunEnd(request, run)).toBe('passed')
    await runFirstTest(page)

    await page.getByTestId('sidebar').getByRole('link', { name: 'Executions', exact: true }).click()
    await page.getByTestId('execution-name').filter({ hasText: suiteName }).click()
    await expect(page).toHaveURL(new RegExp(`/executions/${run}$`))
    await expect(page.getByTestId('execution-detail-page')).toBeVisible()
    await ensureConsoleOpen(page)
    await expect(consoleRow(page, SECOND_LINE)).toBeVisible()
    expect(await getLogTexts(page), 'no line of the open Test').not.toContain(FIRST_LINE)
    await expect(errorBadge(page), "the open Test's error is not counted here").toHaveCount(0)

    await page.getByTestId('sidebar').getByRole('link', { name: 'Workbench', exact: true }).click()
    await waitForCanvasLoad(page)
    await ensureConsoleOpen(page)
    await expect(consoleRow(page, FIRST_LINE)).toBeVisible()
    expect(await getLogTexts(page), 'no line of the Suite').not.toContain(SECOND_LINE)
    expect(await sessionFiles(page), 'the open Test keeps its files').toEqual(['first.txt'])
  } finally {
    await deleteEntities(request, { suites: [suiteId] })
  }
})
