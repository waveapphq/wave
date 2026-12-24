/** V-PLUGIN-PYTHON-SLOW-PATTERN-FUNCTIONAL: a Python Block ends at its Timeout during a slow pattern match (REQ-3.4.1.2, REQ-3.4.1.18). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
} from '../../../helpers/fixture-import'
import { expectNodeStatus } from '../../../helpers/k8s-run'
import { blockDurationMs, clearRunLog, formatEntries, recordRuns, setRunLogLevel } from '../../../helpers/log-reader'
import { answersWhile, FINISHING_LETTERS, OUTLASTING_LETTERS } from '../../../helpers/slow-pattern'
import { runToEnd, selectEnvironment } from '../../../helpers/workbench'
import { deleteTest } from '../../../integration/block-settings/file-picker/picker'
import { newToken, withToken } from '../shell-blocks/shell-helpers'

const TIMEOUT_MS = 2_000
const TIMED_OUT = 'Script timed out after 2 seconds'

const created: string[] = []

/** Import and open the two Blocks; each prints one line the fail pattern matches slowly. */
async function openPrinting(page: Page, letters: number): Promise<string> {
  const token = newToken()
  const raw = fs.readFileSync(path.resolve(__dirname, 'fixture-slow-pattern.json'), 'utf-8')
  const fixture = JSON.parse(raw.replaceAll('__LETTERS__', String(letters))) as Record<string, unknown>
  created.push(await importValidateAndNavigate(page, withToken(fixture, token), { rejectRepairs: true }))
  await setRunLogLevel(page, 'DEBUG')
  await clearRunLog(page)
  await selectEnvironment(page)
  return token
}

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

test.afterEach(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
  for (const id of created.splice(0)) await deleteTest(request, id)
})

test.describe('V-PLUGIN-PYTHON-SLOW-PATTERN-FUNCTIONAL: Timeout during a slow match', () => {
  test('a slow fail pattern ends at the Timeout with its text and reason, and other requests are answered meanwhile', async ({
    page,
  }) => {
    for (const letters of [FINISHING_LETTERS, OUTLASTING_LETTERS]) {
      await test.step(`a line of ${letters} letters`, async () => {
        const token = await openPrinting(page, letters)

        const { verdict, entries } = await answersWhile(() => runToEnd(page))

        const shown = formatEntries(entries)
        const texts = entries.map((entry) => entry.message)
        const waited = blockDurationMs(texts, 'Slow record')
        expect(waited).toBeGreaterThanOrEqual(TIMEOUT_MS)
        expect(waited, 'the Block does not sit out the match').toBeLessThan(TIMEOUT_MS + 1_500)
        const variables = await getSessionVariables(page, await getActiveSessionId(page))
        expect(sessionValue(variables, 'slow_ok')).toBe(false)
        expect(sessionValue(variables, 'slow_error')).toBe(TIMED_OUT)
        expect(sessionValue(variables, 'slow_reason')).toBe('Timeout')
        expect(texts, shown).toContain(`pyslow-between-${token}`)

        expect(
          entries.filter((entry) => entry.level === 'ERROR' && entry.message === `Block 'Slow fail' failed: ${TIMED_OUT}`),
          shown,
        ).toHaveLength(1)
        expect(verdict, shown).toBe('failed')
        await expectNodeStatus(page, 'py-fail', 'failed')
        expect(texts, 'the run ended at the failed Block').not.toContain(`pyslow-after-${token}`)
      })
    }
  })
})
