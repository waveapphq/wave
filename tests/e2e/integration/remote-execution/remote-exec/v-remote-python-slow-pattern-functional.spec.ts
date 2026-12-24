/** V-REMOTE-PYTHON-SLOW-PATTERN-FUNCTIONAL: a slow pattern on a remote host ends at the Block's Timeout or a Stop (REQ-3.4.1.2, REQ-3.4.1.10, REQ-3.2.2.4). */

import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, SSH_TARGET_HOST } from '../../../helpers/config'
import { importValidateAndNavigate } from '../../../helpers/fixture-import'
import { expectNodeStatus, finishRun, startRun } from '../../../helpers/k8s-run'
import {
  elapsedMs,
  escapeRegExp,
  expectConsoleLine,
  formatEntries,
  recordRuns,
  runEntries,
  runRows,
  waitForRunText,
  type LogRow,
} from '../../../helpers/log-reader'
import { deleteTest } from '../../block-settings/file-picker/picker'
import { stopRunFromToolbar } from '../../../functional/script-blocks/python-block/editor-helpers'
import { newToken, withToken } from '../../../functional/script-blocks/shell-blocks/shell-helpers'

const SLOW_LINE = `${'a'.repeat(32)}!`
const REMOTE_START = 'Running the script under python3 on the remote host'
const TIMED_OUT = 'Script timed out after 2 seconds'
const HOST_FAILED = `Remote Execution failed on host '${SSH_TARGET_HOST}': `
const STOPPED = 'Stopped by user'

const createdTests: string[] = []

function loadFixture(file: string, token: string): Record<string, unknown> {
  const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, file), 'utf-8')) as Record<string, unknown>
  return withToken(raw, token)
}

async function openFixture(page: Page, fixture: Record<string, unknown>): Promise<void> {
  createdTests.push(await importValidateAndNavigate(page, fixture, { injectSsh: true, rejectRepairs: true }))
}

/** End a run a failed check left going, so no match keeps the shared host busy. */
async function stopLiveRun(request: APIRequestContext): Promise<void> {
  const response = await request.get(`${BACKEND_URL}/workbench/session`)
  const session = ((await response.json())?.data ?? null) as { session_id: string; status: string } | null
  if (session === null || !['running', 'paused'].includes(session.status)) return
  const stopped = await request.post(`${BACKEND_URL}/workbench/${session.session_id}/stop`)
  expect(stopped.ok(), `stopping the run answered ${stopped.status()}`).toBeTruthy()
}

/** How long after its remote start line a Block's run logged `message`. */
function msFromStart(rows: readonly LogRow[], blockName: string, level: string, message: string): number {
  const dump = formatEntries(rows)
  const start = rows.findIndex((row) => row.source === `Python : ${blockName}` && row.message === REMOTE_START)
  expect(start, `'${blockName}' started on the remote host.\n${dump}`).toBeGreaterThanOrEqual(0)
  const end = rows.slice(start).find((row) => row.level === level && row.message.includes(message))
  expect(end, `[${level}] "${message}" follows the start of '${blockName}'.\n${dump}`).toBeDefined()
  return elapsedMs(rows[start], end as LogRow)
}

/** Stop the run while the host is matching, then prove the run and the process on the host both ended. */
async function expectStopEndsMatch(page: Page, file: string, source: string): Promise<void> {
  const token = newToken()
  const matching = new RegExp(`^slowpat-matching-${escapeRegExp(token)} (\\d+)$`)
  await openFixture(page, loadFixture(file, token))
  const status = await startRun(page)

  const pid = await test.step('a process on the host is busy with the match', async () => {
    const texts = await waitForRunText(page, `slowpat-matching-${token}`, 60_000)
    const found = texts.map((text) => matching.exec(text)?.[1]).find((value) => value !== undefined)
    expect(found, `the watching lane read a pid.\n${texts.join('\n')}`).toBeDefined()
    await expect(status).toHaveAttribute('data-status', 'running')
    await expectNodeStatus(page, 'slow-block', 'running')
    return found as string
  })

  await test.step('Stop ends the run at once', async () => {
    const clicked = Date.now()
    await stopRunFromToolbar(page)
    expect(Date.now() - clicked, 'Stop does not wait for the match').toBeLessThan(10_000)
    await expectNodeStatus(page, 'slow-block', 'stopped')
    await waitForRunText(page, STOPPED)
    const entries = await runEntries(page)
    expect(
      entries.filter((entry) => entry.source === source && entry.message === STOPPED),
      formatEntries(entries),
    ).toEqual([{ level: 'WARN', source, message: STOPPED }])
    expect(entries.some((entry) => entry.message.includes(`slowpat-after-${token}`)), formatEntries(entries)).toBe(false)
  })

  await test.step('the process that matched is gone from the host', async () => {
    const probe = JSON.parse(
      JSON.stringify(loadFixture('fixture-slow-pattern-gone.json', token)).split('__PID__').join(pid),
    ) as Record<string, unknown>
    await openFixture(page, probe)
    const logs = await finishRun(page, await startRun(page), `slowpat-state-${token}`, 60_000)
    expect(logs, logs.join('\n')).toContain(`slowpat-state-${token} gone`)
  })
}

test.describe('A slow pattern inside Remote Execution', () => {
  test.beforeEach(async ({ page }) => {
    await recordRuns(page)
  })

  test.afterEach(async ({ request }) => {
    await stopLiveRun(request)
    for (const testId of createdTests.splice(0)) await deleteTest(request, testId)
  })

  test('a Python Block ends at its Timeout during a slow match', async ({ page }) => {
    test.setTimeout(150_000)
    const token = newToken()
    await openFixture(page, loadFixture('fixture-slow-pattern-timeout.json', token))
    const status = await startRun(page)
    const node = (id: string) => page.getByTestId(`workflow-node-${id}`)

    await test.step('the same pattern stops a script on the host when a line matches at once', async () => {
      await expect(node('py-quick')).toHaveAttribute('data-execution-status', 'success', { timeout: 60_000 })
      await waitForRunText(page, 'Output matched the pass pattern: aaa')
    })

    await test.step('Record and continue binds the Timeout while the script still runs', async () => {
      await expect(node('py-record')).toHaveAttribute('data-execution-status', 'warning', { timeout: 12_000 })
      const recorded = `slowpat-recorded-${token} exit=137 reason=Timeout error=${TIMED_OUT} stdout=${SLOW_LINE}`
      await waitForRunText(page, `slowpat-recorded-${token}`)
      const entries = await runEntries(page)
      expectConsoleLine(entries, 'INFO', recorded)
      expectConsoleLine(entries, 'WARN', `Script failed (Timeout): ${TIMED_OUT}`)
    })

    await test.step('a Block whose script already ended fails at its Timeout, and so does the run', async () => {
      await expect(node('py-fail')).toHaveAttribute('data-execution-status', 'failed', { timeout: 12_000 })
      await expect(status).toHaveAttribute('data-status', 'failed', { timeout: 15_000 })
      await waitForRunText(page, HOST_FAILED + TIMED_OUT)
      const entries = await runEntries(page)
      expect(entries.some((entry) => entry.message.includes(`slowpat-after-${token}`)), formatEntries(entries)).toBe(false)
    })

    await test.step('both ended at about 2 seconds', async () => {
      const rows = await runRows(page)
      const durations = [
        msFromStart(rows, 'Records the timeout', 'WARN', TIMED_OUT),
        msFromStart(rows, 'Fails at the timeout', 'ERROR', TIMED_OUT),
      ]
      for (const duration of durations) {
        expect(duration, `the Timeout is 2 s, measured ${durations.join(' and ')} ms`).toBeGreaterThanOrEqual(1_900)
        expect(duration, `the Timeout is 2 s, measured ${durations.join(' and ')} ms`).toBeLessThan(6_000)
      }
    })
  })

  test('Stop during a slow match of a Python Block ends the run and the match', async ({ page }) => {
    test.setTimeout(180_000)
    await expectStopEndsMatch(page, 'fixture-slow-pattern-stop-python.json', 'Python : Slow Python')
  })

  test('Stop during a slow match of a File I/O List ends the run and the match', async ({ page }) => {
    test.setTimeout(180_000)
    await expectStopEndsMatch(page, 'fixture-slow-pattern-stop-list.json', 'File I/O : Slow List')
  })
})
