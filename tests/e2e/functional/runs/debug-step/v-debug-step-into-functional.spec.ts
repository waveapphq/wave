/** V-DEBUG-STEP-INTO-FUNCTIONAL: Step Into end-to-end across a For-Loop (REQ-3.2.1.3). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { runTexts, runLines, recordRuns } from '../../../helpers/log-reader'
import {
  importAndNavigate,
  selectEnvironment,
  toggleBreakpoint,
  startDebugRun,
  expectPausedAt,
  waitForStatus,
  clickContinue,
  clickStepInto,
} from './helpers'
import fs from 'fs'
import path from 'path'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

function loadFixture(): Record<string, unknown> {
  return JSON.parse(
    fs.readFileSync(path.resolve(__dirname, 'fixture-step-loop.json'), 'utf-8'),
  )
}

test.describe('V-DEBUG-STEP-INTO: Step Into descends into the loop body', () => {
  test('Step Into pauses on the first body node before any iter is logged', async ({
    page,
  }) => {
    await importAndNavigate(page, loadFixture())

    await toggleBreakpoint(page, 'for-loop')

    await selectEnvironment(page)
    await startDebugRun(page)

    await expectPausedAt(page, 'for-loop')

    await clickStepInto(page)

    // Step Into descends into the body and pauses BEFORE the first body
    // node runs - no iter markers in the Console yet.
    await expectPausedAt(page, 'body-log')

    const logsAfterStep = await runTexts(page)
    expect(
      logsAfterStep.some((m) => m.startsWith('iter-')),
      `No iter-N markers should exist after Step Into pauses BEFORE body. Got: ${logsAfterStep.join(' | ')}`,
    ).toBeFalsy()

    // Console pause line for Step Into is reason="step" - the step trigger
    // is consumed by the first non-skipped node visited.
    const lines = await runLines(page)
    expect(
      lines.some((l) => l.includes('⏸') && l.includes('Body Log') && l.includes('(step)')),
      `Expected "⏸ Paused at Body Log (step)". Got: ${lines.join(' | ')}`,
    ).toBeTruthy()

    // Continue lets the loop and after-log run to completion.
    await clickContinue(page)
    await waitForStatus(page, 'passed')

    const finalLogs = await runTexts(page)
    for (const marker of ['iter-0', 'iter-1', 'iter-2', 'after-loop']) {
      expect(
        finalLogs.some((m) => m.includes(marker)),
        `"${marker}" missing from Console after Continue. Got: ${finalLogs.join(' | ')}`,
      ).toBeTruthy()
    }
  })
})
