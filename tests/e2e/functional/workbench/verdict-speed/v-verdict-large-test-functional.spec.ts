/** V-VERDICT-LARGE-TEST: the Workbench shows the verdict of the 77-Block Test within 1 s of the server's end, best of three runs (REQ-3.2.2.15). */

import fs from 'fs'
import path from 'path'
import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { importValidateAndNavigate } from '../../../helpers/fixture-import'
import { openTest } from '../../../helpers/fn-seed'
import { selectEnvironment } from '../../../helpers/workbench'

/** The 77-Block Test with Break loops; the Break spec runs the same Test through the API. */
const LARGE_TEST = path.resolve(__dirname, '../../control-blocks/break-control/fixture.json')
const VERDICT_WITHIN_MS = 1_000
const RUNS = 3

interface VerdictProbe {
  /** The server's send time of the first execution_completed event, epoch ms. */
  serverEnd: number | null
  /** The verdict the event carried. */
  serverStatus: string | null
  /** When the Workbench status first showed a verdict, epoch ms. */
  shownAt: number | null
  shownStatus: string | null
}

/** Record, in the page, the server's end of the run and the moment the status shows a verdict. */
async function installVerdictProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe = { serverEnd: null, serverStatus: null, shownAt: null, shownStatus: null } as {
      serverEnd: number | null
      serverStatus: string | null
      shownAt: number | null
      shownStatus: string | null
    }
    ;(window as unknown as { __verdictProbe: typeof probe }).__verdictProbe = probe
    const terminal = /^(passed|failed|stopped|skipped)$/
    const check = () => {
      if (probe.shownAt !== null || probe.serverEnd === null) return
      const status = document.querySelector('[data-testid="workflow-status"]')?.getAttribute('data-status') ?? ''
      if (terminal.test(status)) {
        probe.shownAt = Date.now()
        probe.shownStatus = status
      }
    }
    const Native = window.WebSocket
    class ProbedWebSocket extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols)
        this.addEventListener('message', (event: MessageEvent) => {
          if (probe.serverEnd !== null || typeof event.data !== 'string' || !event.data.includes('execution_completed')) return
          try {
            const frame = JSON.parse(event.data) as { payload?: { type?: string; status?: string }; timestamp?: number }
            if (frame.payload?.type !== 'execution_completed') return
            probe.serverEnd = typeof frame.timestamp === 'number' ? frame.timestamp : Date.now()
            probe.serverStatus = frame.payload.status ?? null
            check()
          } catch {
            // A frame that is not JSON carries no verdict.
          }
        })
      }
    }
    window.WebSocket = ProbedWebSocket as typeof WebSocket
    const observe = () => {
      new MutationObserver(check).observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-status'],
      })
    }
    if (document.documentElement) observe()
    else document.addEventListener('DOMContentLoaded', observe)
  })
}

async function readProbe(page: Page): Promise<VerdictProbe> {
  return page.evaluate(() => (window as unknown as { __verdictProbe: VerdictProbe }).__verdictProbe)
}

/** Run the open Test once and return how long after the server's end the Workbench shows passed. */
async function runAndMeasure(page: Page, run: number): Promise<number> {
  await selectEnvironment(page)
  await page.getByTestId('run-button').click()
  await expect
    .poll(async () => (await readProbe(page)).serverEnd !== null, { timeout: 60_000, message: `run ${run}: the server ends the run` })
    .toBe(true)
  await expect
    .poll(async () => (await readProbe(page)).shownAt !== null, { timeout: 30_000, message: `run ${run}: the Workbench shows the verdict` })
    .toBe(true)
  const probe = await readProbe(page)
  expect(probe.serverStatus, `run ${run}: the server ends the run passed`).toBe('passed')
  expect(probe.shownStatus, `run ${run}: the Workbench shows the same verdict`).toBe('passed')
  await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'passed')
  return probe.shownAt! - probe.serverEnd!
}

test.describe('V-VERDICT-LARGE-TEST: verdict on screen soon after the server ends', () => {
  const created: string[] = []

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
    for (const id of created) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
  })

  test('a Workbench Run of the 77-Block Test shows passed within 1 s of the server\'s execution_completed, best of three runs', async ({ page }) => {
    test.setTimeout(300_000)
    await ensureEnvironment(page.request)
    const fixture = JSON.parse(fs.readFileSync(LARGE_TEST, 'utf-8')) as Record<string, unknown>
    fixture.name = `${String(fixture.name)} verdict ${Date.now()}-${randomUUID().slice(0, 4)}`
    expect((fixture.workflow as { nodes: unknown[] }).nodes, 'the Test holds 77 Blocks').toHaveLength(77)

    await installVerdictProbe(page)
    const testId = await importValidateAndNavigate(page, fixture)
    created.push(testId)
    const readings = [await runAndMeasure(page, 1)]
    while (readings.length < RUNS) {
      // A page load starts the probe over, and the Test opens with no run of its own.
      await openTest(page, testId)
      readings.push(await runAndMeasure(page, readings.length + 1))
    }
    expect(
      Math.min(...readings),
      `the verdict shows ${readings.join(', ')} ms after the server's end`,
    ).toBeLessThanOrEqual(VERDICT_WITHIN_MS)
  })
})
