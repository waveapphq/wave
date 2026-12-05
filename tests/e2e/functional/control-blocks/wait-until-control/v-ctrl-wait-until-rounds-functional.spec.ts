/** V-CTRL-WAIT-UNTIL-ROUNDS-FUNCTIONAL: a new Wait Until's defaults, labels and retry note, and its rounds in the run log (REQ-3.5.4.3, REQ-3.5.4.4, FIELD-8, WAIT-10, WAIT-11, WAIT-12). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
} from '../../../helpers/fixture-import'
import { formatEntries, recordRuns, type LogEntry } from '../../../helpers/log-reader'
import { dropBelowStart, openBlockSheet, runToEnd, selectEnvironment } from '../../../helpers/workbench'
import { canvasNodeData } from '../control-block-fields/stored-blocks'
import { quickAddAfter } from '../../workbench/canvas-lanes/lanes-helpers'

const RETRY_NOTE =
  'Two outputs - a retry branch that runs on every round to try to make the condition true, and the exit the flow ' +
  'continues down. A Block that fails in the retry branch ends the wait at once. To keep retrying, set its On error ' +
  'to Record and continue, or put it in a Try/Catch.'
const NOTE_TAIL =
  'A Block that fails in the retry branch ends the wait at once. To keep retrying, set its On error to Record and continue, or put it in a Try/Catch.'

const WAIT_PALETTE = { term: 'wait', testId: 'palette-item-wait-until' }
const WAIT_QUICK = { query: 'wait until', row: 'wait-until' }

const round = (n: number): string => `[WAIT] Round ${n} - condition not met`

function loadFixture(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-rounds.json'), 'utf-8'))
}

/** A clean workbench canvas holding only Start. */
async function openCleanCanvas(page: Page): Promise<void> {
  await page.request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
  await page.goto('/workbench')
  await page.evaluate(() => localStorage.clear())
  await page.goto('/workbench')
  await waitForCanvasLoad(page)
}

/** The values a canvas Block holds under config.values. */
async function canvasValues(page: Page, id: string): Promise<Record<string, unknown>> {
  const data = (await canvasNodeData(page, id)) as { config?: { values?: Record<string, unknown> } }
  return data.config?.values ?? {}
}

async function expectNewWaitSheet(sheet: Locator): Promise<void> {
  await expect(sheet.locator('#wait-fail-current-scope'), 'Fail Current Scope starts on').toHaveAttribute(
    'data-state',
    'checked',
  )
  await expect(sheet.getByLabel('Timeout (ms)', { exact: true })).toBeVisible()
  await expect(sheet.getByLabel('Check Interval (ms)', { exact: true })).toBeVisible()
}

async function expectRetryNote(sheet: Locator, mode: string): Promise<void> {
  await expect(sheet.getByText(NOTE_TAIL), `the Retry note shows in ${mode} mode`).toBeVisible()
  await expect(sheet).toContainText(RETRY_NOTE)
}

/** Every INFO line of the run with exactly `message`. */
function infoLines(entries: readonly LogEntry[], message: string): LogEntry[] {
  return entries.filter((entry) => entry.level === 'INFO' && entry.message === message)
}

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

test.describe('V-CTRL-WAIT-UNTIL-ROUNDS-FUNCTIONAL: Wait Until defaults, note and rounds', () => {
  test('a new Wait Until has Fail Current Scope on, labels in ms and the Retry note in both modes', async ({ page }) => {
    await openCleanCanvas(page)
    const dropped = await dropBelowStart(page, WAIT_PALETTE)

    await test.step('palette drop: the window shows Fail Current Scope on and the labels with (ms)', async () => {
      const sheet = await openBlockSheet(page, dropped)
      await expectNewWaitSheet(sheet)
      await expectRetryNote(sheet, 'Retry')
      await sheet.locator('label[for="wait-mode-watch"]').click()
      await expect(sheet.locator('#wait-mode-watch')).toHaveAttribute('data-state', 'checked')
      await expectRetryNote(sheet, 'Watch')
      await sheet.locator('label[for="wait-mode-retry"]').click()
      await expect(sheet.locator('#wait-mode-retry')).toHaveAttribute('data-state', 'checked')
      await page.keyboard.press('Escape')
      await expect(sheet).toHaveCount(0)
    })

    await test.step('palette drop: the Block holds fail_current_scope true from the moment it is made', async () => {
      expect((await canvasValues(page, dropped)).fail_current_scope).toBe(true)
    })

    await test.step('Quick Add: the new Block holds fail_current_scope true and its window shows it on', async () => {
      const added = await quickAddAfter(page, dropped, WAIT_QUICK)
      expect((await canvasValues(page, added)).fail_current_scope).toBe(true)
      const sheet = await openBlockSheet(page, added)
      await expectNewWaitSheet(sheet)
    })
  })

  test('each round logs at INFO, a recorded failure keeps the wait polling, a failing retry Block ends it', async ({
    page,
  }) => {
    await importValidateAndNavigate(page, loadFixture(), { rejectRepairs: true })
    await selectEnvironment(page)
    const { verdict, entries } = await runToEnd(page)
    const shown = formatEntries(entries)

    expect(infoLines(entries, round(1)), `Round 1 of each wait at INFO.\n${shown}`).toHaveLength(3)
    expect(infoLines(entries, round(2)), `Round 2 of the first two waits.\n${shown}`).toHaveLength(2)
    expect(infoLines(entries, round(3)), `Round 3 of the first two waits.\n${shown}`).toHaveLength(2)
    expect(infoLines(entries, round(4)), shown).toHaveLength(0)
    expect(entries.filter((entry) => entry.message.startsWith('[WAIT] Round')).map((e) => e.source)).toEqual(
      Array(7).fill('SYSTEM'),
    )
    expect(verdict, shown).toBe('failed')
  })

  test('guard: Record and continue keeps the wait polling and a failing retry Block ends the wait and the Test', async ({
    page,
  }) => {
    await importValidateAndNavigate(page, loadFixture(), { rejectRepairs: true })
    await selectEnvironment(page)
    const { verdict, entries } = await runToEnd(page)
    const shown = formatEntries(entries)
    const messages = entries.map((entry) => entry.message)

    expect(messages, `the first wait met its condition.\n${shown}`).toContain('after-rounds')
    expect(messages, `the recorded failures did not end the second wait.\n${shown}`).toContain('after-record')
    expect(
      entries.filter(
        (entry) =>
          entry.level === 'ERROR' && entry.message === "Block 'Fails in lane' failed: Script exited with code 3",
      ),
      `the failing retry Block ran once and ended the third wait.\n${shown}`,
    ).toHaveLength(1)
    expect(messages, shown).not.toContain('after-fails')
    expect(messages.filter((message) => message.startsWith("Block 'Fails recorded' failed")), shown).toEqual([])
    expect(verdict, shown).toBe('failed')

    const variables = await getSessionVariables(page, await getActiveSessionId(page))
    expect(sessionValue(variables, 'n_a'), 'the first wait ran three rounds').toBe(3)
    expect(sessionValue(variables, 'n_b'), 'the second wait ran three rounds past its recorded failures').toBe(3)
  })
})
