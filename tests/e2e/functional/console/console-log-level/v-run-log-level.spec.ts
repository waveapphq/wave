/** V-RUN-LOG-LEVEL: Log Level decides what the open Test writes, Show only filters it, and a tracked run keeps the Run Log Level it started with (REQ-4.7.18, REQ-3.7.2.6). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { consoleRow, ensureConsoleOpen, setShow, showLevels, showSelect } from '../../../helpers/console-panel'
import {
  expectRunStatus,
  holdBlock,
  logLine,
  openReady,
  seedChain,
  seedName,
  sessionLogs,
} from '../../../helpers/console-seed'
import { cleanUp, type Rec } from '../../../helpers/fn-block'
import { fetchSessionReport } from '../../../helpers/k8s-run'
import { getLogEntries, getLogTexts } from '../../../helpers/log-reader'
import {
  callBackend,
  runLinesOn,
  seedSuiteOn,
  seedTestOn,
  startRunOn,
  waitForRunOn,
} from '../../../helpers/page-backend'
import { expectRuntimeOptions, setLogLevel } from '../../../helpers/runtime-options'
import { resetWindow } from '../../../helpers/run-windows'
import { removeSpawnedBackends, spawnBackend } from '../../../helpers/spawn-backend'

const EARLY_DEBUG = 'level-debug-early'
const LATE_DEBUG = 'level-debug-late'
const INFO_LINE = 'level-info'
const WARN_LINE = 'level-warn'
const FROM_INFO = ['INFO', 'WARN', 'ERROR', 'FATAL']
const EVERY_LEVEL = ['DEBUG', ...FROM_INFO]

const tests: string[] = []

const blocks = (holdMs: number): Rec[] => [
  logLine('level-first', EARLY_DEBUG, 'DEBUG'),
  logLine('level-second', INFO_LINE),
  holdBlock('level-hold', holdMs),
  logLine('level-third', LATE_DEBUG, 'DEBUG'),
  logLine('level-fourth', WARN_LINE, 'WARN'),
]

test.afterEach(async () => {
  await removeSpawnedBackends()
})

test.afterAll(async ({ request }) => {
  await cleanUp(request, tests)
})

async function runToPassed(page: Page): Promise<void> {
  await page.getByTestId('run-button').click()
  await expectRunStatus(page, 'running')
  await expectRunStatus(page, 'passed')
}

test('at INFO a run writes no DEBUG line anywhere, and Show lists INFO and higher', async ({ page, request }) => {
  tests.push(await seedChain(request, seedName('level info'), blocks(1_500)))
  await openReady(page, tests.at(-1)!)
  await ensureConsoleOpen(page)
  expect(await showLevels(page), 'before a run').toEqual(FROM_INFO)
  await expectRuntimeOptions(page, { level: 'INFO' })

  await runToPassed(page)
  await expect(consoleRow(page, WARN_LINE)).toBeVisible()
  expect(await showLevels(page), 'after it').toEqual(FROM_INFO)
  await expect(showSelect(page)).toHaveText('INFO')

  await test.step('neither the log read nor the report holds one', async () => {
    const logs = await sessionLogs(request, { level: 'DEBUG' })
    expect(logs.lowest_level).toBe('INFO')
    expect(logs.lines.filter((line) => line.level === 'DEBUG')).toEqual([])
    expect(logs.lines.map((line) => line.message)).toEqual(expect.arrayContaining([INFO_LINE, WARN_LINE]))
    expect(logs.all).toBe(logs.lines.length)
    const report = await fetchSessionReport(page)
    expect(report).toContain(WARN_LINE)
    expect(report).not.toContain('data-level="DEBUG"')
  })
})

test('DEBUG chosen during a run counts from the next line on, and INFO chosen again stops it', async ({ page, request }) => {
  tests.push(await seedChain(request, seedName('level midrun'), blocks(8_000)))
  await openReady(page, tests.at(-1)!)
  await ensureConsoleOpen(page)
  await expectRuntimeOptions(page, { level: 'INFO' })

  await test.step('switched to DEBUG during the Delay: Show follows at once, and only later DEBUG lines are there', async () => {
    await page.getByTestId('run-button').click()
    await expect(consoleRow(page, INFO_LINE)).toBeVisible({ timeout: 15_000 })
    await setLogLevel(page, 'DEBUG')
    await expect(showSelect(page)).toHaveText('DEBUG')
    expect(await showLevels(page)).toEqual(EVERY_LEVEL)
    await expectRunStatus(page, 'passed')
    await expect(consoleRow(page, LATE_DEBUG).first()).toBeVisible()
    const texts = await getLogTexts(page)
    expect(texts.filter((text) => text === LATE_DEBUG)).toHaveLength(1)
    expect(texts.filter((text) => text === EARLY_DEBUG), 'a line not written cannot come back').toEqual([])
  })

  await test.step('Show filters past lines and changes nothing that is written', async () => {
    await setShow(page, 'WARN')
    expect((await getLogEntries(page)).map((entry) => entry.message)).toEqual([WARN_LINE])
    await setShow(page, 'DEBUG')
    expect(await getLogTexts(page)).toContain(LATE_DEBUG)
    expect((await sessionLogs(request)).lowest_level).toBe('DEBUG')
  })

  await test.step('back at INFO the next run writes no DEBUG line, and the earlier ones stay in the list', async () => {
    await setLogLevel(page, 'INFO')
    const before = await sessionLogs(request, { level: 'DEBUG' })
    await runToPassed(page)
    const after = await sessionLogs(request, { level: 'DEBUG' })
    const debugOf = (lines: typeof after.lines) => lines.filter((line) => line.level === 'DEBUG').length
    expect(after.all).toBeGreaterThan(before.all)
    expect(debugOf(after.lines)).toBe(debugOf(before.lines))
    expect(await showLevels(page)).toEqual(EVERY_LEVEL)
  })
})

test('Log Level above Run Log Level writes less, a reset keeps it and closing the Test drops it', async ({ page, request }) => {
  const testId = await seedChain(request, seedName('level warn'), blocks(1_500))
  tests.push(testId)
  await openReady(page, testId)
  await ensureConsoleOpen(page)
  await setLogLevel(page, 'WARN')
  expect(await showLevels(page)).toEqual(['WARN', 'ERROR', 'FATAL'])
  await runToPassed(page)
  await expect(consoleRow(page, WARN_LINE)).toBeVisible()
  expect(await getLogTexts(page)).toEqual([WARN_LINE])
  expect((await sessionLogs(request, { level: 'DEBUG' })).all, 'one line was written').toBe(1)

  await page.getByTestId('breadcrumb-reset-link').click()
  await resetWindow(page).getByRole('button', { name: 'Reset', exact: true }).click()
  await expectRunStatus(page, 'idle')
  await expectRuntimeOptions(page, { level: 'WARN' })

  await page.getByTestId('toolbar-close-button').click()
  await expect(page.getByTestId('onboarding-placeholder')).toBeVisible()
  await page.goto(`/workbench?editTest=${testId}`)
  await waitForCanvasLoad(page)
  await expectRuntimeOptions(page, { level: 'INFO' })
})

test("a tracked Suite keeps the Run Log Level it started with, and WAVE's own log holds only what the runs wrote", async ({
  request,
}) => {
  test.setTimeout(180_000)
  const backend = await spawnBackend()
  const testId = await seedTestOn(request, backend, 'Level Suite Test', blocks(4_000))
  const suiteId = await seedSuiteOn(request, backend, 'Level Suite', [testId])
  // WAVE's own log is at DEBUG, so only the run level can keep a run's DEBUG line out of it.
  await callBackend(request, backend, 'PUT', '/settings/log-level', { level: 'DEBUG' })
  expect(await callBackend(request, backend, 'GET', '/settings/log-level')).toMatchObject({ level: 'DEBUG', run_level: 'INFO' })

  await test.step('Run Log Level goes to DEBUG while the Suite runs: that run still writes none', async () => {
    const run = await startRunOn(request, backend, 'suite', suiteId)
    await expect
      .poll(async () => (await runLinesOn(request, backend, run)).some((line) => line.message === INFO_LINE), { timeout: 30_000 })
      .toBe(true)
    await callBackend(request, backend, 'PUT', '/settings/log-level', { run_level: 'DEBUG' })
    expect(await waitForRunOn(request, backend, run)).toBe('passed')
    const lines = await runLinesOn(request, backend, run)
    expect(lines.map((line) => line.message)).toEqual(expect.arrayContaining([INFO_LINE, WARN_LINE]))
    expect(lines.filter((line) => line.level === 'DEBUG')).toEqual([])
    expect(backend.output()).toContain(WARN_LINE)
    expect(backend.output(), "WAVE's own log").not.toContain(EARLY_DEBUG)
    expect(backend.output()).not.toContain(LATE_DEBUG)
  })

  await test.step('the next run starts at DEBUG', async () => {
    const run = await startRunOn(request, backend, 'suite', suiteId)
    expect(await waitForRunOn(request, backend, run)).toBe('passed')
    const messages = (await runLinesOn(request, backend, run)).map((line) => line.message)
    expect(messages).toEqual(expect.arrayContaining([EARLY_DEBUG, LATE_DEBUG]))
    await expect.poll(() => backend.output()).toContain(LATE_DEBUG)
  })
})
