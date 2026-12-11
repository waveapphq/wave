/** V-DEBUG-SKIP-PAUSED: Skip Block at a pause and a Skip toggle on a later Block paint Skipped at once and match a reload (REQ-3.2.2.2). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { logNode, startEdge } from '../../../helpers/fn-seed'
import { clickNodeContextMenuItem, holdsFor, selectEnvironment } from '../../../helpers/workbench'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { recordRuns, runTexts, waitForRunText } from '../../../helpers/log-reader'
import {
  clickContinue,
  expectPausedAt,
  importAndNavigate,
  startDebugRun,
  toggleBreakpoint,
  waitForStatus,
} from './helpers'

const A = 'skp-a'
const B = 'skp-b'
const C = 'skp-c'
const D = 'skp-d'
const SKIP_ERROR = 'Skip Update Error'

const block = (page: Page, id: string) => page.getByTestId(`workflow-node-${id}`)

// The canvas hides run status on a Block the user toggled Skip; its skipped flag shows instead.
const TOGGLED = new Set([D])

/** The Block reads Skipped on the live canvas: a toggled one its Skip flag and SKIP badge, another its skipped status with no badge, as a reload shows. */
async function expectSkipped(page: Page, id: string, what: string, timeout: number): Promise<void> {
  if (TOGGLED.has(id)) {
    await expect(block(page, id), `${what}: the run marks it skipped`).toHaveAttribute('data-skipped', 'true', { timeout })
    await expect(block(page, id).getByTestId('node-status-bar-left'), `${what}: it shows SKIP`).toContainText('SKIP')
  } else {
    await expect(block(page, id), `${what}: the run marks it skipped`).toHaveAttribute('data-execution-status', 'skipped', { timeout })
    await holdsFor(page, 1_000, async () => {
      expect(await block(page, id).getByText('SKIP', { exact: true }).count(), `${what}: it shows no SKIP badge, as a reload shows`).toBe(0)
    })
  }
}

async function expectNoSkipError(page: Page): Promise<void> {
  await holdsFor(page, 1_000, async () => {
    expect(await page.locator('[data-toast]').filter({ hasText: SKIP_ERROR }).count(), 'no Skip error toast').toBe(0)
  })
}

test.describe('V-DEBUG-SKIP-PAUSED: skips while paused paint at once', () => {
  test('a Skip toggle on a later Block and Skip Block at the pause paint Skipped at once, with no error, and a reload shows the same', async ({
    page,
  }) => {
    await importAndNavigate(page, {
      name: 'zz-debug-skip-paused',
      version: '1.0.0',
      description: 'Four Logs in a chain for skips while paused',
      workflow: {
        nodes: [
          logNode(A, 'Log A', "'skp-ran-a'", { x: 300, y: 100 }),
          logNode(B, 'Log B', "'skp-ran-b'", { x: 300, y: 220 }),
          logNode(C, 'Log C', "'skp-ran-c'", { x: 300, y: 340 }),
          logNode(D, 'Log D', "'skp-ran-d'", { x: 300, y: 460 }),
        ],
        edges: [
          startEdge(A),
          { id: 'e-skp-a-b', source: A, target: B },
          { id: 'e-skp-b-c', source: B, target: C },
          { id: 'e-skp-c-d', source: C, target: D },
        ],
      },
      variables: {},
      metadata: {},
    })
    await toggleBreakpoint(page, A)
    await toggleBreakpoint(page, B)
    await selectEnvironment(page)
    await recordRuns(page)
    await startDebugRun(page)
    await expectPausedAt(page, A, 30_000)

    await test.step('a Skip toggle on a later Block while paused paints Skipped at once, with no error toast', async () => {
      await clickNodeContextMenuItem(page, D, /^Skip$/)
      await expectNoSkipError(page)
      await expectSkipped(page, D, 'the toggled later Block', 2_000)
    })

    await test.step('a reload while paused shows the same', async () => {
      await page.reload()
      await waitForCanvasLoad(page)
      await waitForStatus(page, 'paused', 15_000)
      await expectSkipped(page, D, 'the toggled later Block after a reload', 10_000)
    })

    await test.step('Skip Block at the pause paints Skipped at once and the run moves on to the next pause', async () => {
      const answered = page.waitForResponse((response) => response.url().includes('/skip-block') && response.request().method() === 'POST')
      await page.getByTestId('action-skip-block-button').click()
      await answered
      await expectSkipped(page, A, 'the skipped paused Block', 2_000)
      await expectPausedAt(page, B, 15_000)
      await expectNoSkipError(page)
    })

    await test.step('the run ends passed with the skipped Blocks never run', async () => {
      await clickContinue(page)
      await waitForStatus(page, 'passed', 30_000)
      await expectSkipped(page, A, 'Skip Block at the end of the run', 2_000)
      // A run's end clears every Skip mark; the toggled Block keeps the run's skipped status.
      await expect(block(page, D), 'the toggled Block at the end of the run: the run passed it by').toHaveAttribute('data-execution-status', 'skipped')
      await expect(block(page, B)).toHaveAttribute('data-execution-status', 'success')
      await expect(block(page, C)).toHaveAttribute('data-execution-status', 'success')
      await waitForRunText(page, 'skp-ran-c')
      const texts = await runTexts(page)
      expect(texts.some((text) => text.includes('skp-ran-b')), `B ran: ${JSON.stringify(texts)}`).toBe(true)
      expect(texts.some((text) => text.includes('skp-ran-c')), `C ran: ${JSON.stringify(texts)}`).toBe(true)
      expect(texts.some((text) => text.includes('skp-ran-a')), 'A never ran').toBe(false)
      expect(texts.some((text) => text.includes('skp-ran-d')), 'D never ran').toBe(false)
    })
  })
})
