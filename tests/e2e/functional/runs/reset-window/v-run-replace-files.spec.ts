/** V-RUN-REPLACE-FILES: a run a person starts asks before it deletes the last run's files, in the Workbench and outside it, but not for the files of a stored run (REQ-5.2.1.23). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL, E2E_ENV_NAME } from '../../../helpers/config'
import { holdBlock, logLine, openReady, runEnds, seedChain, seedName, writeFileBlock } from '../../../helpers/console-seed'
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
import {
  deleteEntities,
  e2eEnvironmentId,
  executionsOf,
  seedRegression,
  seedSuite,
  startTrackedRun,
  waitForRunEnd,
} from '../../../helpers/tracked-run'
import { chooseEnvironmentForSetup, clickNodeContextMenuItem } from '../../../helpers/workbench'
import { MCP_PORT, callMcp } from '../../mcp/mcp-lists/list-client'
import { openExecutionRerunDialog, openListRunDialog } from '../environment-picker/picker-helpers'

const FILES = ['one.txt', 'two.txt']
const LOG = 'replace-log'

const names = {
  files: seedName('replace files'),
  other: seedName('replace other'),
  suite: seedName('replace suite'),
  regression: seedName('replace regression'),
}
const tests: string[] = []
const functions: string[] = []
let withFiles = ''
let other = ''
let suite = ''
let regression = ''

test.beforeAll(async ({ request }) => {
  withFiles = await seedChain(request, names.files, [
    logLine(LOG, LOG),
    writeFileBlock('replace-one', 'one.txt'),
    writeFileBlock('replace-two', 'two.txt'),
  ])
  other = await seedChain(request, names.other, [logLine('replace-other', 'replace-other')])
  suite = await seedSuite(request, names.suite, [other])
  regression = await seedRegression(request, names.regression, [suite])
  tests.push(withFiles, other)
})

test.beforeEach(async ({ request }) => {
  await clearSettledWorkbenchSession(request)
})

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { regressions: [regression], suites: [suite] })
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
        const search = page.locator('[data-testid="search-input"] input')
        await expect(search, 'the link opens the list with no search').toHaveValue('')
        await search.fill(names.other)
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

test.describe('a run started after a run that is stored in Executions', () => {
  interface After {
    title: string
    entity: () => string
    open: (page: Page, storedRun: string) => Promise<Locator>
  }
  const PLACES: After[] = [
    {
      title: 'Run on the Tests page',
      entity: () => withFiles,
      open: (page) => openListRunDialog(page, 'tests', withFiles, names.files),
    },
    {
      title: 'Run on the Suites page',
      entity: () => suite,
      open: (page) => openListRunDialog(page, 'suites', suite, names.suite),
    },
    {
      title: 'Run on the Regressions page',
      entity: () => regression,
      open: (page) => openListRunDialog(page, 'regressions', regression, names.regression),
    },
    {
      title: 'Re-run on the Executions page',
      entity: () => withFiles,
      open: (page, storedRun) => openExecutionRerunDialog(page, storedRun, names.files),
    },
  ]

  /** Press Run in the open Run window and say what comes next: the file question or the run. */
  async function afterRun(page: Page): Promise<string> {
    const started = page.waitForRequest(
      (request) => request.method() === 'POST' && /\/executions\/?$/.test(new URL(request.url()).pathname),
    )
    await runInRunWindow(page)
    return Promise.race([
      filesWindow(page)
        .waitFor({ state: 'visible' })
        .then(() => 'the file question'),
      started.then(() => 'the run'),
    ])
  }

  /** One more run of the entity is stored, and it passes. */
  async function expectOneMoreRun(request: APIRequestContext, entityId: string, before: number): Promise<void> {
    await expect.poll(async () => (await executionsOf(request, entityId)).length).toBe(before + 1)
    for (const execution of await executionsOf(request, entityId)) {
      expect(await waitForRunEnd(request, String(execution.id))).toBe('passed')
    }
  }

  for (const { title, entity, open } of PLACES) {
    test(`${title} starts with no question after a tracked run ended`, async ({ page, request }) => {
      const { executionId, verdict } = await runTrackedTest(request, withFiles)
      expect(verdict).toBe('passed')
      expect(await sessionFiles(page), 'the stored run left its files').toEqual(expect.arrayContaining(FILES))
      const before = (await executionsOf(request, entity())).length

      await open(page, executionId)
      const next = await afterRun(page)
      expect(next, 'Run starts the run and asks nothing').toBe('the run')
      await expectOneMoreRun(request, entity(), before)
      await expect(filesWindow(page)).toHaveCount(0)
    })
  }

  test('Run on the Tests page starts with no question after a tracked run was stopped', async ({ page, request }) => {
    const held = await seedChain(request, seedName('replace stopped'), [
      writeFileBlock('replace-stopped-one', 'one.txt'),
      holdBlock('replace-stopped-hold', 60_000),
    ])
    tests.push(held)
    const storedRun = await startTrackedRun(request, 'test', held, await e2eEnvironmentId(request))
    await expect.poll(() => sessionFiles(page), { message: 'the run wrote its file' }).toContain('one.txt')
    const stopped = await request.put(`${BACKEND_URL}/executions/${storedRun}/stop`)
    expect(stopped.ok(), `PUT /executions/${storedRun}/stop: ${stopped.status()}`).toBeTruthy()
    expect(await waitForRunEnd(request, storedRun)).toBe('stopped')
    expect(await sessionFiles(page), 'the stopped run left its file').toContain('one.txt')
    const before = (await executionsOf(request, other)).length

    await openListRunDialog(page, 'tests', other, names.other)
    const next = await afterRun(page)
    expect(next, 'Run starts the run and asks nothing').toBe('the run')
    await expectOneMoreRun(request, other, before)
    await expect(filesWindow(page)).toHaveCount(0)
  })
})
