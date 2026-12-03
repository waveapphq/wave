/** V-CONTROL-PARALLEL-DEBUG: debugging a Parallel section end-to-end (PARALLEL-8, REQ-3.2.3.9). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { runTexts, waitForRunText, recordRuns } from '../../../helpers/log-reader'
import { getActiveSessionId, getSessionVariables } from '../../../helpers/fixture-import'
import {
  importAndNavigate,
  selectEnvironment,
  toggleBreakpoint,
  setDebugOption,
  startDebugRun,
  expectPausedAt,
  waitForStatus,
  clickContinue,
  clickStepOver,
  clickStepInto,
  clickSkipBlock,
  getNodeExecStatus,
} from '../../runs/debug-step/helpers'
import fs from 'fs'
import path from 'path'
import { holdsFor } from '../../../helpers/workbench'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

/** Long enough that an unparked sibling would finish its whole four-block chain. */
const PARK_SETTLE_MS = 800

function loadFixture(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, 'debug-fixture.json'), 'utf-8'))
}

async function readCounter(page: Page): Promise<number> {
  const sessionId = await getActiveSessionId(page)
  const vars = await getSessionVariables(page, sessionId)
  return Number(vars.b_count?.value ?? -1)
}

/** Open the fixture, arm the debugger and pause on the first block of branch 1. */
async function pauseInsideBranchOne(page: Page): Promise<void> {
  await importAndNavigate(page, loadFixture())
  await toggleBreakpoint(page, 'delay-b1')
  // An armed pause-on-first would park on the Parallel itself, not in a branch.
  await setDebugOption(page, 'first', false)
  await selectEnvironment(page)
  await startDebugRun(page)
  await expectPausedAt(page, 'delay-b1')
}

/** The paused block's node id, read off the canvas. */
async function pausedNodeId(page: Page): Promise<string> {
  const testId = await page
    .locator('[data-testid^="workflow-node-"][data-paused="true"]')
    .first()
    .getAttribute('data-testid')
  return (testId ?? '').replace('workflow-node-', '')
}

/** The sibling's counter once it stops moving: two reads PARK_SETTLE_MS apart agree. */
async function parkedCounter(page: Page): Promise<number> {
  let last = await readCounter(page)
  await expect
    .poll(
      async () => {
        const now = await readCounter(page)
        const still = now === last
        last = now
        return still
      },
      { intervals: [PARK_SETTLE_MS], message: 'the parked sibling stops moving' },
    )
    .toBe(true)
  return last
}

test.describe('V-CONTROL-PARALLEL-DEBUG: a paused branch parks its section', () => {
  test('D1, D9, D3, D4, D2: park, step within the branch, then release', async ({ page }) => {
    await pauseInsideBranchOne(page)

    await test.step('D1: the sibling advances at most one block while the section is parked', async () => {
      // Measuring "nothing happened" needs real time to pass.
      await holdsFor(page, PARK_SETTLE_MS, async () => {
        expect(await readCounter(page), 'a parked sibling stops at its next block boundary').toBeLessThanOrEqual(1)
      })
    })

    await test.step('D9: the Parallel itself keeps its running treatment', async () => {
      expect(await getNodeExecStatus(page, 'par-dbg')).toBe('running')
    })

    const beforeStep = await readCounter(page)

    await test.step('D3: Step Over re-pauses on the branch next block', async () => {
      await clickStepOver(page)
      await expectPausedAt(page, 'log-b1')
      // The pause is BEFORE the block, so its marker has not been logged yet.
      const logs = await runTexts(page)
      expect(
        logs.some((t) => t === 'B1'),
        `"B1" must not be logged while paused on it. Got: ${logs.join(' | ')}`,
      ).toBeFalsy()
    })

    await test.step('D4: the step did not release the parked sibling', async () => {
      await holdsFor(page, PARK_SETTLE_MS, async () => {
        expect(
          await readCounter(page),
          'Step is not Continue - the sibling holds where it was',
        ).toBe(beforeStep)
      })
    })

    await test.step('D2: Continue releases every parked branch', async () => {
      await clickContinue(page)
      await waitForStatus(page, 'passed', 30_000)
      await waitForRunText(page, 'EXIT')
      const logs = await runTexts(page)
      expect(
        logs.filter((t) => t === 'EXIT').length,
        `The exit lane runs once. Got: ${logs.join(' | ')}`,
      ).toBe(1)
      expect(await readCounter(page), 'every parked block runs after Continue').toBe(4)
    })
  })

  test('D5, D10: stepping off the last block of a branch releases the section', async ({
    page,
  }) => {
    await pauseInsideBranchOne(page)

    await clickStepOver(page)
    await expectPausedAt(page, 'log-b1')

    // log-b1 is the last block of branch 1. Stepping off it ends that branch's
    // walk while the step is still armed - the section has to carry on anyway.
    await clickStepOver(page)

    await test.step('D5: the cursor moves to the sibling instead of hanging', async () => {
      await waitForStatus(page, 'paused', 30_000)
      const landed = await pausedNodeId(page)
      expect(
        landed.startsWith('vs-b2-'),
        `The released section must surface the sibling branch, got "${landed}"`,
      ).toBeTruthy()
    })

    await test.step('D10: continuing to the end matches a plain run of the same graph', async () => {
      await clickContinue(page)
      await waitForStatus(page, 'passed', 30_000)
      await waitForRunText(page, 'EXIT')
      const logs = await runTexts(page)
      expect(
        logs.filter((t) => t === 'EXIT').length,
        `The exit lane runs once. Got: ${logs.join(' | ')}`,
      ).toBe(1)
      expect(
        logs.filter((t) => t === 'B1').length,
        `Branch 1 logs once. Got: ${logs.join(' | ')}`,
      ).toBe(1)
      expect(await readCounter(page), 'a stepped run ends where a plain run ends').toBe(4)
    })
  })

  test('D6: Step Into advances the paused branch and leaves the sibling parked', async ({
    page,
  }) => {
    await pauseInsideBranchOne(page)
    const beforeStep = await parkedCounter(page)

    await clickStepInto(page)
    await expectPausedAt(page, 'log-b1')

    await holdsFor(page, PARK_SETTLE_MS, async () => {
      expect(await readCounter(page), 'Step Into is not Continue either').toBe(beforeStep)
    })

    await clickContinue(page)
    await waitForStatus(page, 'passed', 30_000)
    expect(await readCounter(page)).toBe(4)
  })

  test('D7: Skip Block skips the block, re-pauses in the branch, and holds the sibling', async ({
    page,
  }) => {
    await pauseInsideBranchOne(page)
    const beforeSkip = await parkedCounter(page)

    await clickSkipBlock(page)
    await expectPausedAt(page, 'log-b1')

    await test.step('The skipped block reports itself skipped', async () => {
      expect(await getNodeExecStatus(page, 'delay-b1')).toBe('skipped')
    })

    await test.step('The sibling is still parked', async () => {
      await holdsFor(page, PARK_SETTLE_MS, async () => {
        expect(await readCounter(page)).toBe(beforeSkip)
      })
    })

    await test.step('The rest of the run is unaffected', async () => {
      await clickContinue(page)
      await waitForStatus(page, 'passed', 30_000)
      await waitForRunText(page, 'EXIT')
      const logs = await runTexts(page)
      expect(logs.filter((t) => t === 'EXIT').length).toBe(1)
      expect(await readCounter(page)).toBe(4)
    })
  })

  test('D8: two breakpoints in different branches surface one after another', async ({ page }) => {
    await importAndNavigate(page, loadFixture())
    await toggleBreakpoint(page, 'delay-b1')
    await toggleBreakpoint(page, 'vs-b2-3')
    await setDebugOption(page, 'first', false)
    await selectEnvironment(page)
    await startDebugRun(page)

    await test.step('The first cursor is in branch 1, and it is the only paused block', async () => {
      await expectPausedAt(page, 'delay-b1')
      await expect(page.locator('[data-testid^="workflow-node-"][data-paused="true"]')).toHaveCount(
        1,
      )
    })

    await test.step('The held sibling becomes the paused block once the section is released', async () => {
      await clickContinue(page)
      await expectPausedAt(page, 'vs-b2-3', 30_000)
      await expect(page.locator('[data-testid^="workflow-node-"][data-paused="true"]')).toHaveCount(
        1,
      )
    })

    await test.step('The run finishes normally after the second Continue', async () => {
      await clickContinue(page)
      await waitForStatus(page, 'passed', 30_000)
      await waitForRunText(page, 'EXIT')
      expect(await readCounter(page)).toBe(4)
    })
  })
})
