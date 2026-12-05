/** The folder variables are set on WAVE and unset on a remote host (REQ-3.4.1.2, SHRUN-11). */

import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
} from '../../../helpers/fixture-import'
import { expectNodesSuccess, finishRun, startRun } from '../../../helpers/k8s-run'

const BOOKEND = 'folder-vars-done'

const NODE = {
  wave: '7dc4f8ab-41bb-51d8-a94d-52d3042f857e',
  sshOpen: '7ef125eb-8883-5bc3-9f5a-14e49459b8a9',
  container: 'a673cb4e-3401-53ee-919f-7033d86a4383',
  remote: '06dc159c-8875-5a04-88dd-0f3f45be2fdd',
  logDone: 'adf7ff7a-f12e-5e0d-83f9-baa891fd2839',
} as const

test.describe('Python folder variables on a remote host', () => {
  test('os.environ.get reads None for both on the remote host and a value on WAVE', async ({ page }) => {
    test.setTimeout(180_000)
    const fixture = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, 'fixture-remote-folder-vars.json'), 'utf-8'),
    ) as Record<string, any>

    await test.step('the same script reads both variables with os.environ.get on WAVE and on the host', () => {
      const nodes = fixture.workflow.nodes as Array<Record<string, any>>
      const script = (id: string): string => nodes.find((node) => node.id === id)?.data.config.values.script
      expect(script(NODE.remote)).toBe(script(NODE.wave))
      expect(script(NODE.remote)).toContain('os.environ.get("WAVE_TESTDATA_DIR")')
      expect(script(NODE.remote)).toContain('os.environ.get("WAVE_ARTIFACTS_DIR")')
    })

    await importValidateAndNavigate(page, fixture, { injectSsh: true })
    const status = await startRun(page)
    const logs = await finishRun(page, status, BOOKEND, 150_000)
    await expectNodesSuccess(page, Object.values(NODE))

    const vars = await getSessionVariables(page, await getActiveSessionId(page))
    expect(sessionValue(vars, 'w_td_unset'), 'WAVE sets WAVE_TESTDATA_DIR').toBe(false)
    expect(sessionValue(vars, 'w_ad_unset'), 'WAVE sets WAVE_ARTIFACTS_DIR').toBe(false)
    expect(sessionValue(vars, 'r_td_unset'), 'the remote host leaves WAVE_TESTDATA_DIR unset').toBe(true)
    expect(sessionValue(vars, 'r_ad_unset'), 'the remote host leaves WAVE_ARTIFACTS_DIR unset').toBe(true)
    expect(logs).toContain(`folder-vars wave=False/False remote=True/True ${BOOKEND}`)
  })
})
