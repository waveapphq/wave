/** V-RUN-RESTART-FUNCTIONAL: a run that a restart of WAVE cuts off reads Stopped, says so once in the Console, and keeps its row in the Tests list (REQ-3.2.1.1, REQ-5.2.1.35). */

import type { BrowserContext } from '@playwright/test'
import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_PORT, E2E_ENV_NAME } from '../../../helpers/config'
import { ensureConsoleOpen, errorBadge, setShow } from '../../../helpers/console-panel'
import { holdBlock, logLine } from '../../../helpers/console-seed'
import { getLogEntries, waitForLogText, type LogEntry } from '../../../helpers/log-reader'
import { MCP_DEFAULTS, callTool } from '../../../helpers/mcp'
import { SEL } from '../../../helpers/ownership'
import {
  callBackend,
  holdSocket,
  joinBackend,
  leaveBackend,
  pointPageAt,
  releaseSocket,
  seedSuiteOn,
  seedTestOn,
  startRunOn,
} from '../../../helpers/page-backend'
import {
  CLAUDE_CODE,
  FOLLOWED_VARIABLES,
  RESTART_LINE,
  block,
  expectBlock,
  expectNoRunShown,
  expectStatus,
  expectWatcherOfRun,
  followedNodes,
  openTab,
  pressRun,
  runStatus,
  stopButton,
} from '../../../helpers/run-tabs'
import { setRuntimeOption } from '../../../helpers/runtime-options'
import { removeSpawnedBackends, spawnBackend, type SpawnedBackend } from '../../../helpers/spawn-backend'
import { openToasts } from '../../../helpers/toasts'
import { chooseEnvironmentForSetup } from '../../../helpers/workbench'

const TAG = 'restart'
/** The MCP port of the backend a test starts itself; no other spec binds it. */
const OWN_MCP_PORT = Number(BACKEND_PORT) + 812
const HOLD_MS = 120_000
const NEW_LINE: LogEntry = { level: 'ERROR', source: 'SYSTEM', message: RESTART_LINE }

const open: BrowserContext[] = []
const pages: Page[] = []
let backend: SpawnedBackend

interface Row {
  status: string
  last_run: string | null
}

/** A tab on the test's own backend. */
async function tabOn(browser: Parameters<typeof openTab>[0], path: string): Promise<Page> {
  const page = await openTab(browser, (context) => open.push(context), path, (opened) => pointPageAt(opened, backend))
  pages.push(page)
  return page
}

const seedHeld = (request: APIRequestContext, name: string): Promise<string> =>
  seedTestOn(request, backend, name, followedNodes(TAG, [HOLD_MS]).map(placed), FOLLOWED_VARIABLES)

const placed = (node: Record<string, unknown>, index: number): Record<string, unknown> => ({
  ...node,
  position: { x: 400, y: 60 + index * 130 },
})

/** The Test's last result and Last Run, as the Tests list reads them. */
async function rowOf(request: APIRequestContext, testId: string): Promise<Row> {
  const rows = (await callBackend(request, backend, 'GET', '/tests?per_page=100')) as unknown as Array<{ id: string; metadata: Row }>
  const found = rows.find((row) => row.id === testId)
  expect(found, `the Tests list has ${testId}`).toBeTruthy()
  return found!.metadata
}

/** End WAVE, cleanly or at once, and start it again on the same data; returns when the new start began. */
async function restart(killed: boolean, tabs: Page[]): Promise<number> {
  await (killed ? backend.kill() : backend.stop())
  const startedAt = Date.now()
  backend = await spawnBackend({ reuse: backend })
  for (const tab of tabs) joinBackend(tab, backend)
  return startedAt
}

/** The run on screen reads as cut off: Stopped, its Block too, one new Console line and nothing else new. */
async function expectCutOff(page: Page, before: LogEntry[], stoppedBlock: string, what: string): Promise<void> {
  await expectStatus(page, 'stopped', what, 45_000)
  await expectBlock(page, stoppedBlock, 'stopped', what)
  await expect(stopButton(page), `${what}: no Stop`).toHaveCount(0)
  await expect
    .poll(() => getLogEntries(page), { timeout: 15_000, message: `${what}: one new Console line` })
    .toEqual([...before, NEW_LINE])
  await expect(openToasts(page), `${what}: no toast`).toHaveCount(0)
  await expect(page.getByRole('alertdialog'), `${what}: no window`).toHaveCount(0)
  await expect(page, `${what} stays in the Workbench`).toHaveURL(/\/workbench(\?|$)/)
}

/** The run holds at its long Block and the Console has its last line before the cut. */
async function linesOfHeldRun(page: Page): Promise<LogEntry[]> {
  await expectBlock(page, `${TAG}-hold-1`, 'running', 'the run holds')
  await waitForLogText(page, `Delay: waiting ${HOLD_MS} ms`)
  return getLogEntries(page)
}

test.describe.configure({ timeout: 240_000 })

test.beforeEach(async ({ request }) => {
  backend = await spawnBackend()
  await callBackend(request, backend, 'POST', '/environments/', { name: E2E_ENV_NAME, description: '' })
})

test.afterEach(async () => {
  for (const page of pages.splice(0)) await leaveBackend(page).catch(() => undefined)
  for (const context of open.splice(0)) await context.close().catch(() => undefined)
  await removeSpawnedBackends()
})

for (const killed of [false, true]) {
  const how = killed ? 'killed' : 'stopped cleanly'

  test(`WAVE ${how} during a person's run: the holder and a watching tab read Stopped with one line, and the Tests list keeps the results`, async ({
    browser,
    request,
  }) => {
    const done = await seedTestOn(request, backend, 'Restart done', [logLine('done-log', 'done-line')])
    const cut = await seedHeld(request, 'Restart cut off')
    const holder = await tabOn(browser, `/workbench?editTest=${done}`)
    await chooseEnvironmentForSetup(holder)
    await holder.locator(SEL.runButton).click()
    await expectStatus(holder, 'passed', 'the earlier Test')
    const doneRow = await rowOf(request, done)
    expect(doneRow.status).toBe('passed')
    expect(doneRow.last_run).toBeTruthy()
    await callBackend(request, backend, 'DELETE', '/workbench/session')

    await holder.goto(`/workbench?editTest=${cut}`)
    const watcher = await tabOn(browser, '/workbench')
    await expect(watcher.locator(SEL.bannerPerson)).toBeVisible()
    await pressRun(holder)
    await expectWatcherOfRun(watcher, 'the watcher')
    const before = [await linesOfHeldRun(holder), await linesOfHeldRun(watcher)]

    const startedAt = await restart(killed, [holder, watcher])
    await test.step('both tabs show the cut', async () => {
      await expectCutOff(holder, before[0], `${TAG}-hold-1`, 'the holder')
      await expectCutOff(watcher, before[1], `${TAG}-hold-1`, 'the watcher')
      await expectBlock(holder, `${TAG}-log-0`, 'success', 'a finished Block keeps its state')
      await expect(holder.locator(SEL.runButton)).toBeEnabled()
      await expect(holder.getByTestId('breadcrumb-reset-link')).toBeEnabled()
    })
    await test.step('the line counts as an error and passes Show at ERROR', async () => {
      await ensureConsoleOpen(holder)
      await expect(errorBadge(holder)).toContainText('1')
      await setShow(holder, 'ERROR')
      expect(await getLogEntries(holder)).toEqual([NEW_LINE])
    })
    await test.step('the Tests list keeps the earlier result and reads the cut run as Stopped at the new start', async () => {
      expect(await rowOf(request, done)).toMatchObject({ status: 'passed', last_run: doneRow.last_run })
      const row = await rowOf(request, cut)
      expect(row.status).toBe('stopped')
      expect(Date.parse(String(row.last_run)), 'Last Run is the time WAVE started again').toBeGreaterThanOrEqual(startedAt)
      expect(Date.parse(String(row.last_run))).toBeLessThanOrEqual(Date.now())
    })
    await test.step('after a reload there is no run', async () => {
      await holder.reload()
      await expect(block(holder, `${TAG}-log-0`)).toBeVisible()
      await expectNoRunShown(holder, 'the reloaded tab')
    })
    await test.step('the row on the page says Stopped', async () => {
      await holder.goto('/tests')
      const row = holder.locator(`[data-testid="test-row"][data-row-id="${cut}"]`)
      await expect(row.getByTestId('status-badge-stopped')).toBeVisible()
      await expect(holder.locator(`[data-testid="test-row"][data-row-id="${done}"]`).getByTestId('status-badge-passed')).toBeVisible()
    })
  })

  test(`WAVE ${how} during an assistant's run: the tab that watches reads Stopped with one line, and Executions agrees`, async ({
    browser,
    request,
  }) => {
    const cut = await seedHeld(request, 'Restart assistant')
    await callBackend(request, backend, 'PUT', '/mcp/settings', { ...MCP_DEFAULTS, until_restart: true, port: OWN_MCP_PORT })
    await expect.poll(async () => (await callBackend(request, backend, 'GET', '/mcp/status')).running).toBe(true)
    const tab = await tabOn(browser, `/workbench?editTest=${cut}`)
    await expect(tab.locator(SEL.runButton)).toBeEnabled()
    const started = callTool(
      OWN_MCP_PORT,
      'start_execution',
      { entity_type: 'test', ref: cut, environment: E2E_ENV_NAME },
      CLAUDE_CODE,
    )
    expect(started.payload.mirrored, JSON.stringify(started.payload)).toBe(true)
    await expect(tab.locator(SEL.bannerMcp)).toBeVisible({ timeout: 15_000 })
    const before = await linesOfHeldRun(tab)

    await restart(killed, [tab])
    await expectCutOff(tab, before, `${TAG}-hold-1`, 'the tab')
    const execution = await callBackend(request, backend, 'GET', `/executions/${String(started.payload.execution_id)}`)
    expect(execution.status).toBe('stopped')
    expect((await rowOf(request, cut)).status).toBe('stopped')
  })

  test(`WAVE ${how} while a debug run is paused: the paused Block reads Stopped with one line`, async ({ browser, request }) => {
    const cut = await seedHeld(request, 'Restart paused')
    const tab = await tabOn(browser, `/workbench?editTest=${cut}`)
    await chooseEnvironmentForSetup(tab)
    await setRuntimeOption(tab, 'Pause on First Block', true)
    await tab.locator(SEL.debugButton).click()
    await expect(block(tab, `${TAG}-log-0`)).toHaveAttribute('data-paused', 'true', { timeout: 15_000 })
    const before = await getLogEntries(tab)

    await restart(killed, [tab])
    await expectCutOff(tab, before, `${TAG}-log-0`, 'the tab')
    await expect(tab.getByTestId('action-continue-button')).toHaveCount(0)
    expect((await rowOf(request, cut)).status).toBe('stopped')
  })
}

test('Stop pressed on a run the restart cut off, before the tab heard of it, ends it the same way with no toast', async ({ browser, request }) => {
  const cut = await seedHeld(request, 'Restart then Stop')
  const tab = await tabOn(browser, `/workbench?editTest=${cut}`)
  await pressRun(tab)
  const before = await linesOfHeldRun(tab)
  holdSocket(tab)
  await restart(true, [tab])
  await expect(runStatus(tab), 'the tab has not heard of the restart').toHaveAttribute('data-status', 'running')

  await stopButton(tab).click()
  await tab.getByTestId('stop-confirm-immediate').click()
  await expectCutOff(tab, before, `${TAG}-hold-1`, 'the tab')
  releaseSocket(tab)
  await expect.poll(async () => ((await callBackend(request, backend, 'GET', '/workbench/ownership')).holder as { kind?: string } | null)?.kind).toBe('person')
  await expectCutOff(tab, before, `${TAG}-hold-1`, 'the tab, connected again')
})

test('Continue pressed on a paused run the restart cut off ends it the same way with no toast', async ({ browser, request }) => {
  const cut = await seedHeld(request, 'Restart then Continue')
  const tab = await tabOn(browser, `/workbench?editTest=${cut}`)
  await chooseEnvironmentForSetup(tab)
  await setRuntimeOption(tab, 'Pause on First Block', true)
  await tab.locator(SEL.debugButton).click()
  await expect(block(tab, `${TAG}-log-0`)).toHaveAttribute('data-paused', 'true', { timeout: 15_000 })
  const before = await getLogEntries(tab)
  holdSocket(tab)
  await restart(true, [tab])

  await tab.getByTestId('action-continue-button').click()
  await expectCutOff(tab, before, `${TAG}-log-0`, 'the tab')
  releaseSocket(tab)
})

test('WAVE killed during a Suite run: the Test that passed keeps Passed and the one cut off reads Stopped', async ({ request }) => {
  const first = await seedTestOn(request, backend, 'Restart suite first', [logLine('first-log', 'first-line')])
  const second = await seedTestOn(request, backend, 'Restart suite second', [holdBlock('second-hold', HOLD_MS)])
  const suite = await seedSuiteOn(request, backend, 'Restart suite', [first, second])
  const run = await startRunOn(request, backend, 'suite', suite)
  await expect
    .poll(async () => (await callBackend(request, backend, 'GET', '/workbench/session')).test_id, { timeout: 30_000, message: 'the second Test runs' })
    .toBe(second)

  const startedAt = await restart(true, [])
  expect((await rowOf(request, first)).status).toBe('passed')
  const row = await rowOf(request, second)
  expect(row.status).toBe('stopped')
  expect(Date.parse(String(row.last_run))).toBeGreaterThanOrEqual(startedAt)
  expect((await callBackend(request, backend, 'GET', `/executions/${run}`)).status).toBe('stopped')
})
