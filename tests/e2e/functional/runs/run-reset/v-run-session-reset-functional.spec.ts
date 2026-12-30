/** V-RUN-SESSION-RESET-FUNCTIONAL: a session cleared under a run stops it with two WARN lines of its own, in every tab that shows it (REQ-3.2.1.1). */

import type { BrowserContext } from '@playwright/test'
import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { holdBlock, logLine, seedName } from '../../../helpers/console-seed'
import { cleanUp, createFunction, libraryFunction } from '../../../helpers/fn-block'
import { openFunctionView } from '../../../helpers/fn-seed'
import { getLogCopyTexts, getLogTexts, type LogEntry } from '../../../helpers/log-reader'
import { SEL } from '../../../helpers/ownership'
import { expectBlock, expectStatus, expectWatcherOfRun, freeWorkbench, openTab, pressRun, seedFollowed } from '../../../helpers/run-tabs'
import { chooseEnvironmentForSetup, clickNodeContextMenuItem } from '../../../helpers/workbench'
import { blockSource, consoleEntriesFromCopy } from '../../script-blocks/shell-blocks/shell-helpers'

// No name or line of the seeds holds a word endLines looks for.
const TAG = 'cleared'
const BLOCK_LINE = 'Stopped because the session was reset'
const endLine = (kind: 'Test' | 'Function', name: string): string => `${kind} '${name}' stopped because the session was reset`

const open: BrowserContext[] = []
const track = (context: BrowserContext) => open.push(context)
const testIds: string[] = []
const functionIds: string[] = []

async function clearSession(request: APIRequestContext): Promise<void> {
  const cleared = await request.delete(`${BACKEND_URL}/workbench/session`)
  expect(cleared.ok(), `DELETE /workbench/session: ${cleared.status()}`).toBeTruthy()
}

/** The lines that say why the run ended, in order, with their level and source. */
async function endLines(page: Page): Promise<LogEntry[]> {
  return consoleEntriesFromCopy(await getLogCopyTexts(page)).filter((entry) => /reset|shutdown|stopped by/i.test(entry.message))
}

async function expectEnd(page: Page, expected: LogEntry[], what: string): Promise<void> {
  await expect.poll(() => endLines(page), { timeout: 15_000, message: `${what}: the lines of the end` }).toEqual(expected)
  expect((await getLogTexts(page)).filter((text) => /shutdown/i.test(text)), `${what}: WAVE did not shut down`).toEqual([])
}

test.beforeEach(async ({ request }) => {
  await freeWorkbench(request)
})

test.afterEach(async ({ request }) => {
  for (const context of open.splice(0)) await context.close().catch(() => {})
  await freeWorkbench(request)
  await cleanUp(request, testIds.splice(0), functionIds.splice(0))
})

test("a Test's run: the Block's line and the Test's line at WARN, Stopped, in the holder and in a watching tab", async ({ browser, page, request }) => {
  const run = await seedFollowed(request, seedName('session cleared'), TAG, [60_000])
  testIds.push(run.id)
  const holder = await openTab(browser, track, `/workbench?editTest=${run.id}`)
  const watcher = await openTab(browser, track, '/workbench')
  await expect(watcher.locator(SEL.bannerPerson)).toBeVisible()
  await pressRun(holder)
  await expectWatcherOfRun(watcher, 'the watcher')
  await expectBlock(watcher, `${TAG}-hold-1`, 'running', 'the watcher')
  await expectBlock(holder, `${TAG}-hold-1`, 'running', 'the holder')

  await clearSession(request)
  for (const [tab, what] of [[holder, 'the holder'], [watcher, 'the watcher']] as const) {
    await expectEnd(
      tab,
      [
        { level: 'WARN', source: blockSource('Delay', `${TAG}-hold-1`), message: BLOCK_LINE },
        { level: 'WARN', source: 'SYSTEM', message: endLine('Test', run.name) },
      ],
      what,
    )
    await expectStatus(tab, 'stopped', what)
    await expectBlock(tab, `${TAG}-hold-1`, 'stopped', what)
    await expectBlock(tab, `${TAG}-log-0`, 'success', what)
  }
  await page.goto(`/tests?search=${encodeURIComponent(run.name)}`)
  await expect(
    page.locator(`[data-testid="test-row"][data-row-id="${run.id}"]`).getByTestId('status-badge-stopped'),
    'the Tests list agrees',
  ).toBeVisible()
})

test('a run of one Block writes the line of that Block alone', async ({ browser, request }) => {
  const run = await seedFollowed(request, seedName('session cleared part'), TAG, [60_000])
  testIds.push(run.id)
  const holder = await openTab(browser, track, `/workbench?editTest=${run.id}`)
  await chooseEnvironmentForSetup(holder)
  await clickNodeContextMenuItem(holder, `${TAG}-hold-1`, 'Run Current')
  await expectBlock(holder, `${TAG}-hold-1`, 'running', 'the holder')

  await clearSession(request)
  await expectEnd(holder, [{ level: 'WARN', source: blockSource('Delay', `${TAG}-hold-1`), message: BLOCK_LINE }], 'the holder')
  await expectStatus(holder, 'stopped', 'the holder')
})

test("a Function's own run names the Function", async ({ page, request }) => {
  const name = seedName('session-cleared-fn')
  const fn = await createFunction(
    request,
    libraryFunction(name, { nodes: [logLine('cleared-fn-log', 'cleared-fn-line'), holdBlock('cleared-fn-hold', 60_000)] }),
  )
  functionIds.push(fn.functionId)
  await openFunctionView(page, fn.functionId, fn.version)
  await chooseEnvironmentForSetup(page)
  await page.locator(SEL.runButton).click()
  await expectBlock(page, 'cleared-fn-hold', 'running', 'the tab')

  await clearSession(request)
  await expectEnd(
    page,
    [
      { level: 'WARN', source: expect.stringContaining('cleared-fn-hold') as unknown as string, message: BLOCK_LINE },
      { level: 'WARN', source: 'SYSTEM', message: endLine('Function', name) },
    ],
    'the tab',
  )
  await expectStatus(page, 'stopped', 'the tab')
  await expectBlock(page, 'cleared-fn-hold', 'stopped', 'the tab')
})
