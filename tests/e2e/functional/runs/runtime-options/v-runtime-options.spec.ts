/** V-RUNTIME-OPTIONS: the one options menu for Run and Debug, and which runs each option acts on (REQ-3.2.1.2, REQ-3.2.1.5). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { failingBlock, holdBlock, logLine, openReady, seedChain, seedName } from '../../../helpers/console-seed'
import {
  chainEdges,
  cleanUp,
  controlBlock,
  createFunction,
  createTest,
  libraryFunction,
  localFunctionBlock,
  openBlockWindow,
  openFieldEditor,
  pluginBlock,
} from '../../../helpers/fn-block'
import { openFunctionView, openTest } from '../../../helpers/fn-seed'
import {
  closeRuntimeOptions,
  expectOptionsButtonBlue,
  expectRuntimeOptions,
  openRuntimeOptions,
  runtimeOption,
  runtimeOptionsButton,
  runtimeOptionsMenu,
  setLogLevel,
  setRuntimeOption,
} from '../../../helpers/runtime-options'
import { resetWindow } from '../../../helpers/run-windows'
import { chooseEnvironmentForSetup, clickNodeContextMenuItem, popToBreadcrumbSegment } from '../../../helpers/workbench'
import { clickContinue, clickStopImmediate, expectPausedAt, toggleBreakpoint, waitForStatus } from '../debug-step/helpers'

const OK = 'opt-ok'
const BAD = 'opt-bad'
const AFTER = 'opt-after'
const FOR = 'opt-for'
const FN = 'opt-fn'
const SCRIPT = 'opt-script'

const tests: string[] = []
const functions: string[] = []
let flat = ''
let slow = ''
let holders = ''

test.beforeAll(async ({ request }) => {
  const line = (holdMs: number) => [logLine(OK, OK), holdBlock('opt-hold', holdMs), failingBlock(BAD), logLine(AFTER, AFTER)]
  flat = await seedChain(request, seedName('options flat'), line(200))
  slow = await seedChain(request, seedName('options slow'), line(8_000))
  holders = await createTest(request, {
    name: seedName('options holders'),
    nodes: [
      controlBlock(FOR, FOR, 'for', 'loop', { values: { mode: 'count', count: 1, start: 0, end: 0 }, position: { x: 400, y: 60 } }),
      { ...failingBlock('opt-in-for'), position: { x: 160, y: 200 } },
      localFunctionBlock(FN, 'Options Function', { nodes: [failingBlock('opt-in-fn')] }, { position: { x: 640, y: 200 } }),
      pluginBlock(SCRIPT, SCRIPT, 'python', 'system', {
        values: { script_type: 'source', script: "raise ValueError('options script')\n" },
        position: { x: 640, y: 340 },
      }),
    ],
    edges: [
      ...chainEdges([FOR]),
      { id: 'e-for-body', source: FOR, sourceHandle: 'body', target: 'opt-in-for' },
      { id: 'e-for-then', source: FOR, sourceHandle: 'then', target: FN },
      { id: 'e-fn-script', source: FN, target: SCRIPT },
    ],
  })
  tests.push(flat, slow, holders)
})

test.afterAll(async ({ request }) => {
  await cleanUp(request, tests, functions)
})

/** The run stands at `blockId`; Continue takes the failure on and ends it, with no second pause. */
async function expectOnePauseAt(page: Page, blockId: string): Promise<void> {
  await expectPausedAt(page, blockId)
  await expect(page.getByTestId('action-skip-block-button'), 'the paused toolbar of Debug').toBeVisible()
  await clickContinue(page)
  await waitForStatus(page, 'failed')
}

/** The run fails without a pause. */
async function expectNoPause(page: Page): Promise<void> {
  const seen = await page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const statuses: string[] = []
        const started = performance.now()
        let ran = false
        const tick = () => {
          const status = document.querySelector('[data-testid="workflow-status"]')?.getAttribute('data-status') ?? ''
          if (statuses.at(-1) !== status) statuses.push(status)
          ran = ran || status === 'running'
          const ended = /^(paused|failed|passed|stopped)$/.test(status) && (ran || performance.now() - started > 5_000)
          if (ended || performance.now() - started > 30_000) resolve(statuses)
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
  )
  expect(seen, 'the statuses of the run').not.toContain('paused')
  await waitForStatus(page, 'failed')
}

async function startFromCaret(page: Page, kind: 'run' | 'debug', scope: 'current' | 'all'): Promise<void> {
  await page.getByTestId(`${kind}-button-dropdown`).click()
  await page.getByTestId(`${kind}-${scope}-option`).click()
}

async function canvasMenu(page: Page) {
  const box = (await page.getByTestId('workflow-canvas').boundingBox())!
  await page.mouse.click(box.x + box.width - 60, box.y + 60, { button: 'right' })
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  return menu
}

test('the menu sits between Debug and Run, turns blue with an option on, and Restore Defaults puts everything back', async ({
  page,
}) => {
  await openReady(page, flat)
  const box = async (id: string) => (await page.getByTestId(id).boundingBox())!
  await expect(runtimeOptionsButton(page)).toBeVisible()
  const options = (await runtimeOptionsButton(page).boundingBox())!
  expect(options.x, 'after Debug').toBeGreaterThan((await box('debug-button')).x)
  expect(options.x + options.width, 'before Run').toBeLessThanOrEqual((await box('run-button')).x)
  await expectOptionsButtonBlue(page, false)

  const menu = await openRuntimeOptions(page)
  await expect(menu.getByText('Runtime Options', { exact: true })).toBeVisible()
  await expect(menu.getByText('Debug', { exact: true }), 'Pause on First Block has its own heading').toBeVisible()
  await expect(menu.getByRole('button', { name: 'Manage Defaults', exact: true })).toBeVisible()
  await expect(menu.getByRole('button', { name: 'Restore Defaults', exact: true }), 'nothing to restore').toHaveCount(0)
  await closeRuntimeOptions(page)

  for (const option of ['Reset State on Run', 'Pause on Errors', 'Pause on First Block'] as const) {
    await setRuntimeOption(page, option, true)
    await expectOptionsButtonBlue(page, true)
    await setRuntimeOption(page, option, false)
    await expectOptionsButtonBlue(page, false)
  }
  await setLogLevel(page, 'WARN')
  await expectOptionsButtonBlue(page, true)
  await setRuntimeOption(page, 'Pause on Errors', true)

  await openRuntimeOptions(page)
  await runtimeOptionsMenu(page).getByRole('button', { name: 'Restore Defaults', exact: true }).click()
  await expect(runtimeOption(page, 'Pause on Errors')).not.toBeChecked()
  await expect(runtimeOptionsMenu(page).getByRole('button', { name: 'Restore Defaults', exact: true })).toHaveCount(0)
  await closeRuntimeOptions(page)
  await expectRuntimeOptions(page, {
    level: 'INFO',
    'Reset State on Run': false,
    'Pause on Errors': false,
    'Pause on First Block': false,
  })
  await expectOptionsButtonBlue(page, false)
})

test('the canvas menu and Runtime Options mirror each other', async ({ page }) => {
  await openReady(page, flat)
  await setRuntimeOption(page, 'Pause on Errors', true)
  const menu = await canvasMenu(page)
  const errors = menu.getByRole('menuitemcheckbox', { name: 'Pause on Errors', exact: true })
  const first = menu.getByRole('menuitemcheckbox', { name: 'Pause on First Block', exact: true })
  await expect(errors).toHaveAttribute('aria-checked', 'true')
  await expect(first).toHaveAttribute('aria-checked', 'false')
  await first.click()
  await expect(menu).toHaveCount(0)
  await expectRuntimeOptions(page, { 'Pause on Errors': true, 'Pause on First Block': true })
})

test('the options hold for the open Test over a trip to another page, and not for the next Test', async ({ page }) => {
  await openReady(page, flat)
  await setRuntimeOption(page, 'Pause on Errors', true)
  await page.getByTestId('sidebar').getByRole('link', { name: 'Dashboard', exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.getByTestId('sidebar').getByRole('link', { name: 'Workbench', exact: true }).click()
  await waitForCanvasLoad(page)
  await expectRuntimeOptions(page, { 'Pause on Errors': true })
  await page.getByTestId('toolbar-close-button').click()
  await expect(page.getByTestId('onboarding-placeholder')).toBeVisible()
  await openTest(page, slow)
  await expectRuntimeOptions(page, { 'Pause on Errors': false })
})

test.describe('Pause on Errors', () => {
  const PATHS: Array<{ title: string; start: (page: Page) => Promise<void> }> = [
    { title: 'Run', start: (page) => page.getByTestId('run-button').click() },
    { title: 'Run Scope', start: (page) => startFromCaret(page, 'run', 'current') },
    { title: 'Run All', start: (page) => startFromCaret(page, 'run', 'all') },
    { title: 'Debug', start: (page) => page.getByTestId('debug-button').click() },
    { title: 'Debug Scope', start: (page) => startFromCaret(page, 'debug', 'current') },
    { title: 'Debug All', start: (page) => startFromCaret(page, 'debug', 'all') },
    { title: 'Run from Here', start: (page) => clickNodeContextMenuItem(page, BAD, 'Run from Here') },
    { title: 'Debug from Here', start: (page) => clickNodeContextMenuItem(page, BAD, 'Debug from Here') },
    { title: 'Debug Current', start: (page) => clickNodeContextMenuItem(page, BAD, 'Debug Current') },
  ]

  test('every run path of the toolbar and the menu of a Block pauses once at the failed Block', async ({ page }) => {
    test.setTimeout(240_000)
    await openReady(page, flat)
    await setRuntimeOption(page, 'Pause on Errors', true)
    for (const { title, start } of PATHS) {
      await test.step(title, async () => {
        await start(page)
        await expectOnePauseAt(page, BAD)
      })
    }
  })

  test('Run Current pauses for a Block that holds others, not for a plain one, and Run in an editor never pauses', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    await openReady(page, holders)
    await setRuntimeOption(page, 'Pause on Errors', true)
    await test.step('a For', async () => {
      await clickNodeContextMenuItem(page, FOR, 'Run Current')
      await expectOnePauseAt(page, 'opt-in-for')
    })
    await test.step('a Function', async () => {
      await clickNodeContextMenuItem(page, FN, 'Run Current')
      await waitForStatus(page, 'paused')
      await clickContinue(page)
      await waitForStatus(page, 'failed')
      // The pause opened the Function's own canvas.
      await popToBreadcrumbSegment(page, /options holders/)
    })
    await test.step('a plain Block', async () => {
      await clickNodeContextMenuItem(page, SCRIPT, 'Run Current')
      await expectNoPause(page)
    })
    await test.step("Run in the Block's editor", async () => {
      const sheet = await openBlockWindow(page, SCRIPT)
      const editor = await openFieldEditor(page, sheet, 'script')
      await editor.getByTestId('value-editor-run-button').click()
      await expectNoPause(page)
    })
  })

  test('switched on during a run it stops that run at the next failure; the other two count from the next run', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    await openReady(page, slow)
    await expect(runtimeOptionsButton(page)).toBeVisible()
    await page.getByTestId('run-button').click()
    await waitForStatus(page, 'running')
    for (const option of ['Pause on Errors', 'Pause on First Block', 'Reset State on Run'] as const) {
      await setRuntimeOption(page, option, true)
    }
    await waitForStatus(page, 'running')
    await expectOnePauseAt(page, BAD)

    await test.step('the next Debug resets first and pauses at the first Block', async () => {
      await page.getByTestId('debug-button').click()
      await resetWindow(page).getByRole('button', { name: 'Reset and Debug', exact: true }).click()
      await expectPausedAt(page, OK)
      await clickStopImmediate(page)
      await waitForStatus(page, 'stopped')
    })
  })

  test('switched on while a run is paused, and off again, it counts at once', async ({ page }) => {
    await openReady(page, flat)
    await setRuntimeOption(page, 'Pause on First Block', true)
    await page.getByTestId('debug-button').click()
    await expectPausedAt(page, OK)
    await setRuntimeOption(page, 'Pause on Errors', true)
    await clickContinue(page)
    await expectOnePauseAt(page, BAD)

    await page.getByTestId('debug-button').click()
    await expectPausedAt(page, OK)
    await setRuntimeOption(page, 'Pause on Errors', false)
    await clickContinue(page)
    await expectNoPause(page)
  })
})

test('Pause on First Block and breakpoints act on Debug only, a breakpoint added during a Run too', async ({ page }) => {
  test.setTimeout(180_000)
  await openReady(page, slow)
  await setRuntimeOption(page, 'Pause on First Block', true)
  await toggleBreakpoint(page, OK)

  await test.step('Run passes both, and the breakpoint added on the way', async () => {
    await page.getByTestId('run-button').click()
    await waitForStatus(page, 'running')
    await toggleBreakpoint(page, BAD)
    await expectNoPause(page)
  })

  await test.step('Debug stops at the first Block and at the breakpoint', async () => {
    await page.getByTestId('debug-button').click()
    await expectPausedAt(page, OK)
    await clickContinue(page)
    await expectPausedAt(page, BAD)
    await clickContinue(page)
    await waitForStatus(page, 'failed')
  })
})

test('a Function opened on its own: Debug pauses on the first Block, Run and Debug on errors', async ({ page, request }) => {
  const fn = await createFunction(
    request,
    libraryFunction(seedName('options-fn'), { nodes: [logLine(OK, OK), failingBlock(BAD)] }),
  )
  functions.push(fn.functionId)
  await openFunctionView(page, fn.functionId, fn.version)
  await chooseEnvironmentForSetup(page)
  await setRuntimeOption(page, 'Pause on Errors', true)
  await page.getByTestId('run-button').click()
  await expectOnePauseAt(page, BAD)

  await setRuntimeOption(page, 'Pause on First Block', true)
  await page.getByTestId('debug-button').click()
  await expectPausedAt(page, OK)
  await clickContinue(page)
  await expectOnePauseAt(page, BAD)
})
