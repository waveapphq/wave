/** V-PLUGIN-FILEIO-SLOW-PATTERN-FUNCTIONAL: a slow File I/O List pattern holds up only its own run (REQ-3.4.1.10, REQ-3.2.2.4). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { getActiveSessionId, getSessionVariables, sessionTable, sessionValue } from '../../../helpers/fixture-import'
import { expectNodesSuccess, finishRun, startRun } from '../../../helpers/k8s-run'
import { blockDurationMs, clearRunLog, recordRuns, runTexts, setRunLogLevel } from '../../../helpers/log-reader'
import {
  answersWhile,
  FINISHING_LETTERS,
  OUTLASTING_LETTERS,
  SLOW_MATCH_MS,
  slowText,
} from '../../../helpers/slow-pattern'
import { readTestDataListing } from '../../../helpers/testdata'
import { holdsFor } from '../../../helpers/workbench'
import { deleteTest, importWithTestData } from '../../../integration/block-settings/file-picker/picker'
import { stopRunFromToolbar } from '../../script-blocks/python-block/editor-helpers'

const FOLDER = 'slow'
const MATCHING_NAME = 'aaa'
const BOOKEND = 'slow-list-done'

const created: string[] = []

/** Open the Test with two files in its folder: one the pattern matches, one it matches slowly and refuses. */
async function openWithFiles(page: Page, letters: number): Promise<void> {
  const fixture = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'slow-pattern.fixture.json'), 'utf-8'))
  const names = [MATCHING_NAME, slowText(letters)]
  const testId = await importWithTestData(
    page,
    fixture,
    names.map((name) => ({ folder: FOLDER, name, body: Buffer.from('x') })),
    { rejectRepairs: true },
  )
  created.push(testId)
  const listing = await readTestDataListing(page.request, testId)
  expect(listing.entries.filter((entry) => entry.kind === 'file').map((entry) => entry.path).sort()).toEqual(
    names.map((name) => `${FOLDER}/${name}`).sort(),
  )
  await setRunLogLevel(page, 'DEBUG')
  await clearRunLog(page)
}

async function runPassed(page: Page): Promise<string[]> {
  const status = await startRun(page)
  await finishRun(page, status, BOOKEND, 60_000)
  return runTexts(page)
}

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

test.afterEach(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
  for (const id of created.splice(0)) await deleteTest(request, id)
})

test.describe('V-PLUGIN-FILEIO-SLOW-PATTERN-FUNCTIONAL: a slow List pattern', () => {
  test('other requests are answered while a List matches slowly, and the List gives its result', async ({ page }) => {
    await openWithFiles(page, FINISHING_LETTERS)

    const texts = await answersWhile(() => runPassed(page))

    expect(blockDurationMs(texts, 'Slow list'), 'the List matched slowly').toBeGreaterThan(SLOW_MATCH_MS)
    expect(texts).toContain(`${BOOKEND} count=1`)
    const variables = await getSessionVariables(page, await getActiveSessionId(page))
    expect(sessionValue(variables, 'slow_count')).toBe(1)
    const entries = sessionTable(variables, 'slow_entries')
    const name = entries.columns.findIndex((column) => column.name === 'name')
    expect(entries.rows.map((row) => row[name])).toEqual([MATCHING_NAME])
    await expectNodesSuccess(page, ['slow-list', 'list-done'])
  })

  test('Stop during a slow match of a List ends the run at once', async ({ page }) => {
    await openWithFiles(page, FINISHING_LETTERS)
    await answersWhile(() => runPassed(page))

    await openWithFiles(page, OUTLASTING_LETTERS)
    const status = await startRun(page)
    const block = page.getByTestId('workflow-node-slow-list')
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
    expect((await runTexts(page)).filter((text) => text.startsWith(BOOKEND)), 'the next Block never ran').toEqual([])
  })
})
