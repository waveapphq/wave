/** SH-6: Shell Script non-zero exit and the script's own EXIT trap (SHRUN-7, SHRUN-8, SHRUN-9, REQ-3.4.1.1, REQ-3.2.2.6). */

import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
} from '../../../helpers/fixture-import'
import { expectNodeStatus, finishRun, startRun } from '../../../helpers/k8s-run'
import { runEntries, recordRuns } from '../../../helpers/log-reader'
import { deleteTest } from '../../../integration/block-settings/file-picker/picker'
import { newToken, stripOneNewline, withToken } from './shell-helpers'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

const EXIT_3 = 'Script exited with code 3: err'
const RECORDED_EXIT_3 = `Script failed (NonZeroExit): ${EXIT_3}`
const RECORDED_EXIT_4 = 'Script failed (NonZeroExit): Script exited with code 4'
const HOOK_NEVER_RAN = "Variable exports were not read: the script replaced WAVE's exit handler"

const createdTests: string[] = []

function loadFixture(file: string, token: string): Record<string, unknown> {
  const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, file), 'utf-8'))
  return withToken(raw as Record<string, unknown>, token)
}

test.describe('SH-6: Shell Script non-zero exit and EXIT trap', () => {
  test.afterAll(async ({ request }) => {
    while (createdTests.length > 0) {
      await deleteTest(request, createdTests.pop() as string)
    }
  })

  test('SH-6: a non-zero exit fails under Fail, records under Record and continue, and an own EXIT trap leaves the exports unread', async ({
    page,
  }) => {
    const token = newToken()
    const testId = await importValidateAndNavigate(page, loadFixture('fixture-exit.json', token))
    createdTests.push(testId)

    const status = await startRun(page)
    const sid = await getActiveSessionId(page)
    const logs = await finishRun(page, status, `SH-6-done-${token}`, 90_000)
    const variables = await getSessionVariables(page, sid)
    const warns = (await runEntries(page))
      .filter((entry) => entry.level === 'WARN')
      .map((entry) => entry.message)
    const allLogs = logs.join('\n')

    await test.step('Fail inside Try/Catch: the caught message, nothing bound', async () => {
      expect(logs, `the catch branch never ran.\n${allLogs}`).toContain(`SH-6-catch-ran-${token}`)
      const caughtPrefix = `SH-6-caught-${token} msg=`
      const caught = logs.find((text) => text.startsWith(caughtPrefix))
      expect(caught, `no caught-message line.\n${allLogs}`).toBe(`${caughtPrefix}${EXIT_3}`)
      const error = variables.f_error.value as Record<string, unknown>
      expect(error.message).toBe(EXIT_3)
      expect(variables.f_out.value, 'a failed block under Fail binds nothing').toBe('unset')
    })

    await test.step('Record and continue: every output binds', async () => {
      expect(stripOneNewline(String(variables.r_out.value))).toBe('out')
      expect(stripOneNewline(String(variables.r_err.value))).toBe('err')
      expect(variables.r_code.value).toBe(3)
      expect(variables.r_ok.value).toBe(false)
      expect(variables.r_reason.value).toBe('NonZeroExit')
      expect(variables.r_msg.value).toBe(EXIT_3)
      expect(
        warns.filter((message) => message === RECORDED_EXIT_3),
        `only the recorded leg writes the WARN line.\n${warns.join('\n')}`,
      ).toHaveLength(1)
      await expectNodeStatus(page, 'sh-exit-record', 'warning')
    })

    await test.step("the script's own EXIT trap replaces WAVE's hook", async () => {
      expect(variables.t_code.value).toBe(4)
      expect(variables.t_reason.value).toBe('NonZeroExit')
      expect(variables.t_status.value, 'STATUS is not read').toBe('keep-status')
      expect(variables.t_count.value, 'COUNT is not read').toBe(11)
      expect(warns.filter((message) => message === HOOK_NEVER_RAN)).toHaveLength(1)
      expect(warns.filter((message) => message === RECORDED_EXIT_4)).toHaveLength(1)
      await expectNodeStatus(page, 'sh-exit-trap', 'warning')
    })
  })
})
