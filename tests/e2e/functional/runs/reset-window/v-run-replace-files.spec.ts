/** V-RUN-REPLACE-FILES: a run a person starts asks before it deletes the last run's files, in the Workbench and outside it (REQ-5.2.1.23). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { E2E_ENV_NAME } from '../../../helpers/config'
import { logLine, openReady, runEnds, seedChain, seedName, writeFileBlock } from '../../../helpers/console-seed'
import { cleanUp, createFunction, libraryFunction } from '../../../helpers/fn-block'
import { openFunctionView } from '../../../helpers/fn-seed'
import { clearSettledWorkbenchSession, runTrackedTest } from '../../../helpers/k8s-run'
import { enableMcpUntilRestart, resetMcpSettings } from '../../../helpers/mcp'
import { setRuntimeOption } from '../../../helpers/runtime-options'
import {
  dontAskAgain,
  expectFileRows,
  filesWindow,
  resetWindow,
  runInRunWindow,
  sessionFiles,
} from '../../../helpers/run-windows'
import { deleteEntities, executionsOf, seedSuite, waitForRunEnd } from '../../../helpers/tracked-run'
import { chooseEnvironmentForSetup, clickNodeContextMenuItem } from '../../../helpers/workbench'
import { MCP_PORT, callMcp } from '../../mcp/mcp-lists/list-client'

const FILES = ['one.txt', 'two.txt']
const LOG = 'replace-log'

const names = { files: seedName('replace files'), other: seedName('replace other'), suite: seedName('replace suite') }
const tests: string[] = []
const functions: string[] = []
let withFiles = ''
let other = ''
let suite = ''

test.beforeAll(async ({ request }) => {
  withFiles = await seedChain(request, names.files, [
    logLine(LOG, LOG),
    writeFileBlock('replace-one', 'one.txt'),
    writeFileBlock('replace-two', 'two.txt'),
  ])
  other = await seedChain(request, names.other, [logLine('replace-other', 'replace-other')])
  suite = await seedSuite(request, names.suite, [other])
  tests.push(withFiles, other)
})

test.beforeEach(async ({ request }) => {
  await clearSettledWorkbenchSession(request)
})

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { suites: [suite] })
  await cleanUp(request, tests, functions)
})

const run = (page: Page): Promise<void> => page.getByTestId('run-button').click()
const debug = (page: Page): Promise<void> => page.getByTestId('debug-button').click()
const press = (win: Locator, name: string): Promise<void> => win.getByRole('button', { name, exact: true }).click()

/** Open the Test with files and run it once: two files are there. */
async function openWithFiles(page: Page): Promise<void> {
  await openReady(page, withFiles)
  await runEnds(page, () => run(page))
  await expect(filesWindow(page), 'the first run asks nothing').toHaveCount(0)
  expect(await sessionFiles(page)).toEqual(FILES)
}

test('Run and Debug ask with the two file rows; Cancel keeps the files, Run and Debug replace them', async ({ page }) => {
  await openWithFiles(page)
  const win = filesWindow(page)

  await test.step('Run: the window, and Cancel starts nothing', async () => {
    await run(page)
    await expect(win).toBeVisible()
    await expectFileRows(win, 2)
    await expect(dontAskAgain(win)).not.toBeChecked()
    await press(win, 'Cancel')
    await expect(win).toHaveCount(0)
    expect(await sessionFiles(page)).toEqual(FILES)
  })
  await test.step('Run goes on', async () => {
    await run(page)
    await runEnds(page, () => press(win, 'Run'))
    expect(await sessionFiles(page), 'the new run wrote its own').toEqual(FILES)
  })
  await test.step('Debug says Debug', async () => {
    await debug(page)
    await expect(win.getByRole('button', { name: 'Run', exact: true })).toHaveCount(0)
    await runEnds(page, () => press(win, 'Debug'))
  })
  await test.step('a right-click run keeps the files, so it asks nothing', async () => {
    await runEnds(page, () => clickNodeContextMenuItem(page, LOG, 'Run Current'))
    await expect(win).toHaveCount(0)
    expect(await sessionFiles(page)).toEqual(FILES)
  })
})

test("Don't ask again holds until the Test is closed and not for the Reset window", async ({ page }) => {
  await openWithFiles(page)
  await run(page)
  const win = filesWindow(page)
  await expect(win).toBeVisible()
  await dontAskAgain(win).click()
  await runEnds(page, () => press(win, 'Run'))
  await runEnds(page, () => run(page))
  await expect(win).toHaveCount(0)

  await setRuntimeOption(page, 'Reset State on Run', true)
  await run(page)
  await expect(resetWindow(page), 'the Reset window was never told not to ask').toBeVisible()
  await press(resetWindow(page), 'Cancel')
  await setRuntimeOption(page, 'Reset State on Run', false)

  await page.getByTestId('toolbar-close-button').click()
  await press(page.getByRole('dialog', { name: 'Active Execution State', exact: true }), 'Reset and Close')
  await openWithFiles(page)
  await run(page)
  await expect(win, 'opened again, it asks again').toBeVisible()
})

test('once the files are deleted by hand a run starts at once', async ({ page }) => {
  await openWithFiles(page)
  await run(page)
  await expect(filesWindow(page)).toBeVisible()
  await press(filesWindow(page), 'Cancel')

  await page.getByTestId('breadcrumb-artifacts-chip').click()
  const sheet = page.getByTestId('session-artifacts-sheet')
  for (const file of FILES) {
    await sheet.getByRole('button', { name: `Delete ${file}`, exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(sheet.getByRole('button', { name: `Delete ${file}`, exact: true })).toHaveCount(0)
  }
  await sheet.getByRole('button', { name: 'Close' }).click()
  expect(await sessionFiles(page)).toEqual([])

  await runEnds(page, () => run(page))
  await expect(filesWindow(page)).toHaveCount(0)
})

test('one file reads in the singular, and a Function names itself in the box', async ({ page, request }) => {
  const fn = await createFunction(
    request,
    libraryFunction(seedName('replace-fn'), { nodes: [writeFileBlock('replace-fn-one', 'one.txt')] }),
  )
  functions.push(fn.functionId)
  await openFunctionView(page, fn.functionId, fn.version)
  await chooseEnvironmentForSetup(page)
  await runEnds(page, () => run(page))
  await run(page)
  const win = filesWindow(page)
  await expect(win.getByText('1 file will be permanently deleted', { exact: true })).toBeVisible()
  await expect(dontAskAgain(win, 'Function')).toBeVisible()
  await runEnds(page, () => press(win, 'Run'))
})

test.describe('a run started outside the Workbench while the open Test has files', () => {
  interface Outside {
    title: string
    entity: () => string
    start: (page: Page) => Promise<void>
  }
  const PLACES: Outside[] = [
    {
      title: 'Run on the Tests page',
      entity: () => other,
      start: async (page) => {
        await page.getByTestId('sidebar').getByRole('link', { name: 'Tests', exact: true }).click()
        await page.locator('[data-testid="search-input"] input').fill(names.other)
        await page.getByRole('button', { name: `Run ${names.other}`, exact: true }).click()
      },
    },
    {
      title: "Run on a Suite's page",
      entity: () => suite,
      start: async (page) => {
        await page.goto(`/suites/${suite}`)
        await page.getByTestId('suite-run-btn').click()
      },
    },
    {
      title: 'Re-run on the Executions page',
      entity: () => other,
      start: async (page) => {
        await page.goto('/executions')
        await page.getByRole('button', { name: `Re-run ${names.other}`, exact: true }).first().click()
      },
    },
  ]

  for (const [index, { title, entity, start }] of PLACES.entries()) {
    // The option of the open Test makes no difference here, so each place has it one way.
    const resetOnRun = index % 2 === 1
    test(`${title} asks after Run in the Run window, with Reset State on Run ${resetOnRun ? 'on' : 'off'}`, async ({
      page,
      request,
    }) => {
      await runTrackedTest(request, other)
      await clearSettledWorkbenchSession(request)
      await openWithFiles(page)
      await setRuntimeOption(page, 'Reset State on Run', resetOnRun)
      const before = (await executionsOf(request, entity())).length

      await start(page)
      await runInRunWindow(page)
      const win = filesWindow(page)
      await expect(win).toBeVisible()
      await expectFileRows(win, 2)
      await expect(dontAskAgain(win), 'the box speaks of the open Test').toBeVisible()
      await press(win, 'Cancel')
      await expect(win).toHaveCount(0)
      expect((await executionsOf(request, entity())).length, 'Cancel starts nothing').toBe(before)
      expect(await sessionFiles(page)).toEqual(FILES)
      // The Run window may still be open under the question, and covers the page.
      const runWindow = page.getByTestId('run-dialog-content')
      if (await runWindow.isVisible()) await page.getByTestId('run-dialog-cancel').click()
      await expect(runWindow).toHaveCount(0)

      await start(page)
      await runInRunWindow(page)
      await press(win, 'Run')
      await expect.poll(async () => (await executionsOf(request, entity())).length).toBe(before + 1)
      for (const execution of await executionsOf(request, entity())) {
        expect(await waitForRunEnd(request, String(execution.id))).toBe('passed')
      }
      // The new run's own log file may be listed.
      const left = (await sessionFiles(page)).filter((file) => FILES.includes(file))
      expect(left, 'the files of the open Test are gone').toEqual([])
    })
  }

  test('a run an assistant starts over MCP goes on without a question', async ({ page, request }) => {
    await enableMcpUntilRestart(page, MCP_PORT)
    try {
      await openWithFiles(page)
      await run(page)
      await expect(filesWindow(page), 'a person is asked').toBeVisible()
      await press(filesWindow(page), 'Cancel')

      const answer = callMcp('start_execution', { entity_type: 'test', ref: other, environment: E2E_ENV_NAME })
      expect(answer.isError, answer.texts.join('\n')).toBe(false)
      await expect.poll(async () => (await executionsOf(request, other)).length).toBeGreaterThan(0)
      for (const execution of await executionsOf(request, other)) {
        expect(await waitForRunEnd(request, String(execution.id))).toBe('passed')
      }
      await expect(filesWindow(page)).toHaveCount(0)
      await page.goto('/workbench')
      await waitForCanvasLoad(page)
      await expect(filesWindow(page)).toHaveCount(0)
    } finally {
      await resetMcpSettings(page)
    }
  })
})
