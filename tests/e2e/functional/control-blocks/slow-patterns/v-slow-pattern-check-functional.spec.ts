/** V-SLOW-PATTERN-CHECK-FUNCTIONAL: a slow pattern in a check or a table filter holds up only its own run (REQ-3.3.1.2, REQ-3.4.1.18, REQ-3.5.4.3, REQ-3.2.2.4). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { importValidateAndNavigate } from '../../../helpers/fixture-import'
import { expectNodesSuccess, expectNodeStatus, finishRun, startRun } from '../../../helpers/k8s-run'
import { blockDurationMs, clearRunLog, recordRuns, runEntries, runTexts, setRunLogLevel } from '../../../helpers/log-reader'
import {
  answersWhile,
  FINISHING_LETTERS,
  OUTLASTING_LETTERS,
  SLOW_MATCH_MS,
  SLOW_PATTERN,
  slowText,
} from '../../../helpers/slow-pattern'
import { holdsFor } from '../../../helpers/workbench'
import { stopRunFromToolbar } from '../../script-blocks/python-block/editor-helpers'

const QUICK_TEXT = slowText(3)
const WAIT_TIMEOUT_MS = 2_000
const GAVE_UP = /^\[WAIT\] Gave up after (\d+) ms: slow wait gave up$/

const created: string[] = []

interface Texts {
  body?: string
  cell?: string
}

/** Import the fixture with its texts filled in, check that they were stored, and open it. */
async function openFixture(page: Page, file: string, texts: Texts): Promise<void> {
  const raw = fs.readFileSync(path.resolve(__dirname, file), 'utf-8')
  const filled = raw.replace('__BODY__', texts.body ?? QUICK_TEXT).replace('__CELL__', texts.cell ?? QUICK_TEXT)
  const testId = await importValidateAndNavigate(page, JSON.parse(filled), { rejectRepairs: true })
  created.push(testId)
  const stored = JSON.stringify(await (await page.request.get(`${BACKEND_URL}/tests/${testId}`)).json())
  expect(stored).toContain(SLOW_PATTERN)
  for (const text of Object.values(texts)) expect(stored, 'the Test holds the text to match').toContain(text)
  await setRunLogLevel(page, 'DEBUG')
  await clearRunLog(page)
}

/** Run the open Test to its bookend Log; it must pass. */
async function runPassed(page: Page, bookend: string): Promise<string[]> {
  const status = await startRun(page)
  await finishRun(page, status, bookend, 60_000)
  return runTexts(page)
}

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

test.afterEach(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
  for (const id of created.splice(0)) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
})

test.describe('V-SLOW-PATTERN-CHECK-FUNCTIONAL: slow patterns in checks and filters', () => {
  test('other requests are answered while an Assert and a table filter match slowly, and the run ends with its result', async ({
    page,
  }) => {
    const text = slowText(FINISHING_LETTERS)
    await openFixture(page, 'fixture-checks.json', { body: text, cell: text })

    const texts = await answersWhile(() => runPassed(page, 'slow-checks-done'))

    expect(blockDurationMs(texts, 'Slow check'), 'the check matched slowly').toBeGreaterThan(SLOW_MATCH_MS)
    expect(blockDurationMs(texts, 'Slow filter'), 'the filter matched slowly').toBeGreaterThan(SLOW_MATCH_MS)
    const entries = await runEntries(page)
    expect(
      entries.filter((entry) => entry.level === 'WARN' && entry.message === 'Assertion failed: 1 of 1 assertions failed'),
      'the text does not match the pattern',
    ).toHaveLength(1)
    expect(
      entries.filter((entry) => entry.message === 'All assertions passed'),
      'the filter keeps no row',
    ).toHaveLength(1)
    await expectNodeStatus(page, 'slow-check', 'warning')
    await expectNodesSuccess(page, ['slow-filter', 'checks-done'])
  })

  for (const stopped of [
    { title: 'an Assert check', block: 'slow-check', texts: { body: slowText(OUTLASTING_LETTERS) } },
    { title: 'a table filter', block: 'slow-filter', texts: { cell: slowText(OUTLASTING_LETTERS) } },
  ]) {
    test(`Stop during a slow match of ${stopped.title} ends the run at once`, async ({ page }) => {
      const finishing = slowText(FINISHING_LETTERS)
      await openFixture(page, 'fixture-checks.json', stopped.texts.body ? { body: finishing } : { cell: finishing })
      await answersWhile(() => runPassed(page, 'slow-checks-done'))

      await openFixture(page, 'fixture-checks.json', stopped.texts)
      const status = await startRun(page)
      const block = page.getByTestId(`workflow-node-${stopped.block}`)
      await expect(block).toHaveAttribute('data-execution-status', 'running')
      await answersWhile(() =>
        holdsFor(page, SLOW_MATCH_MS, async () => {
          expect(await block.getAttribute('data-execution-status'), 'the match still runs').toBe('running')
        }),
      )
      const pressed = Date.now()
      await stopRunFromToolbar(page)
      expect(Date.now() - pressed, 'Stop does not wait for the match').toBeLessThan(10_000)
      await expect(status).toHaveAttribute('data-status', 'stopped')
      await expect(block).toHaveAttribute('data-execution-status', 'stopped')
      expect(await runTexts(page), 'nothing after the stopped Block ran').not.toContain('slow-checks-done')
    })
  }

  test('a Wait Until gives up at its Timeout during a match', async ({ page }) => {
    for (const letters of [FINISHING_LETTERS, OUTLASTING_LETTERS]) {
      await test.step(`a match of ${letters} letters`, async () => {
        await openFixture(page, 'fixture-wait.json', { body: slowText(letters) })
        const texts = await answersWhile(() => runPassed(page, 'slow-wait-done'))
        const waited = texts.flatMap((text) => GAVE_UP.exec(text)?.[1] ?? []).map(Number)
        expect(waited, `one give-up line.\n${texts.join('\n')}`).toHaveLength(1)
        expect(waited[0]).toBeGreaterThanOrEqual(WAIT_TIMEOUT_MS)
        expect(waited[0], 'the wait does not sit out the match').toBeLessThan(WAIT_TIMEOUT_MS + 1_500)
        await expectNodeStatus(page, 'slow-wait', 'warning')
        await expectNodesSuccess(page, ['wait-done'])
      })
    }
  })

  test('two Parallel lanes that read one expression variable with a slow filter both pass', async ({ page }) => {
    await openFixture(page, 'fixture-lanes.json', { cell: slowText(FINISHING_LETTERS) })

    const texts = await answersWhile(() => runPassed(page, 'slow-lanes-done'))

    expect(texts).toContain('lane one count=0')
    expect(texts).toContain('lane two count=0')
    expect(
      Math.max(...['Check one', 'Check two'].map((name) => blockDurationMs(texts, name))),
      'the shared variable matched slowly',
    ).toBeGreaterThan(SLOW_MATCH_MS)
    await expectNodesSuccess(page, ['lanes', 'check-one', 'log-one', 'check-two', 'log-two', 'lanes-done'])
  })
})
