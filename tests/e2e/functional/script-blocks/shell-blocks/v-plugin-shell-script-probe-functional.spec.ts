/** SH-PROBE: Shell Script refuses a Shell that is not a POSIX shell before its script starts (REQ-3.4.1.1). */

import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { getActiveSessionId, getSessionVariables, importValidateAndNavigate } from '../../../helpers/fixture-import'
import { expectNodeStatus, expectNodesSuccess } from '../../../helpers/k8s-run'
import { recordRuns } from '../../../helpers/log-reader'
import { runToEnd, selectEnvironment } from '../../../helpers/workbench'
import { deleteTest } from '../../../integration/block-settings/file-picker/picker'
import { newToken, withToken } from './shell-helpers'

const SH_ID = '4178ad9c-750b-421a-933a-c2092b12461f'
const BASH_ID = 'de277324-1e61-4dda-ad14-2a792344bd63'
const PYTHON_ID = '0141760c-8d73-4f7c-8682-6dd3474de0a3'

const NOT_POSIX =
  "Block 'Shell Script' failed: Shell 'python3' is not a POSIX shell. Shell Script supports only sh, bash, dash, zsh, ksh."

const createdTests: string[] = []

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

function loadFixture(token: string): Record<string, unknown> {
  const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-probe.json'), 'utf-8')) as Record<
    string,
    unknown
  >
  return withToken(raw, token)
}

test.describe('SH-PROBE: the Shell must be a POSIX shell', () => {
  test.afterAll(async ({ request }) => {
    while (createdTests.length > 0) await deleteTest(request, createdTests.pop() as string)
  })

  test('python3 as the Shell fails the Block before its script runs; /bin/sh and /bin/bash still run', async ({ page }) => {
    const token = newToken()
    const testId = await importValidateAndNavigate(page, loadFixture(token))
    createdTests.push(testId)
    await selectEnvironment(page)

    const { verdict, entries } = await runToEnd(page)
    const consoleText = entries.map((entry) => `[${entry.level}] ${entry.source}: ${entry.message}`).join('\n')

    await test.step('the Block fails with the POSIX shell message from SYSTEM', async () => {
      const failures = entries.filter((entry) => entry.message.startsWith("Block 'Shell Script' failed"))
      expect(failures, consoleText).toEqual([{ level: 'ERROR', source: 'SYSTEM', message: NOT_POSIX }])
      expect(verdict, consoleText).toBe('failed')
      await expectNodeStatus(page, PYTHON_ID, 'failed')
    })

    await test.step('the script never started: no start line under python3 and no output', async () => {
      expect(
        entries.filter((entry) => entry.message.includes('under python3')),
        `no start line names python3\n${consoleText}`,
      ).toEqual([])
      expect(consoleText, 'the script body never ran').not.toContain(`probe-python-${token}`)
      const variables = await getSessionVariables(page, await getActiveSessionId(page))
      expect(variables.python_out.value, 'nothing was exported from the refused Block').toBe('')
    })

    await test.step('/bin/sh and /bin/bash ran their scripts', async () => {
      await expectNodesSuccess(page, [SH_ID, BASH_ID])
      const variables = await getSessionVariables(page, await getActiveSessionId(page))
      expect(String(variables.sh_out.value).trimEnd()).toBe(`probe-sh-${token}`)
      expect(String(variables.bash_out.value).trimEnd()).toBe(`probe-bash-${token}`)
      const starts = entries.filter((entry) => entry.message.startsWith('Running the script under'))
      expect(starts.map((entry) => entry.message), consoleText).toEqual([
        'Running the script under /bin/sh on the WAVE server',
        'Running the script under /bin/bash on the WAVE server',
      ])
    })
  })
})
