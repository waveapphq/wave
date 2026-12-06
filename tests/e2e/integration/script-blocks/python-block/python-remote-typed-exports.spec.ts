/** A remote typed export is judged by the rule WAVE uses (REQ-3.4.1.2, REQ-3.4.1.3, PYRUN-6, PYRUN-7). */

import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
} from '../../../helpers/fixture-import'
import { finishRun, startRun } from '../../../helpers/k8s-run'
import { SSH_FIXTURE_HOST_SENTINEL, SSH_MAIN_PORT } from '../../../helpers/config'

const BOOKEND = 'typed-exports-done'
const INT_MESSAGE = "Script variable 'count' is not a valid integer"
const FLOAT_MESSAGE = "Script variable 'ratio' is not a valid float"

const NODE = {
  sshOpen: '94067115-8ef4-5b39-9d5e-67c6d654f99d',
  waveInt: '965fb803-4b96-5d9c-b56b-290b1ea1b124',
  remoteInt: '22fddd0b-2600-53d9-951e-b9dacae25f05',
} as const

function loadFixture(): Record<string, any> {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-remote-typed-exports.json'), 'utf-8'))
}

test.describe('Python typed exports on a remote host', () => {
  test('text into a number variable fails naming the variable, on the remote host as on WAVE', async ({ page }) => {
    test.setTimeout(180_000)
    const fixture = loadFixture()

    await test.step('the fixture targets the stack sshd and binds number-typed variables', () => {
      const nodes = fixture.workflow.nodes as Array<Record<string, any>>
      const open = nodes.find((node) => node.id === NODE.sshOpen)
      expect(open?.data.config.values.host).toBe(SSH_FIXTURE_HOST_SENTINEL)
      expect(String(open?.data.config.values.port)).toBe(SSH_MAIN_PORT)
      const remote = nodes.find((node) => node.id === NODE.remoteInt)
      const wave = nodes.find((node) => node.id === NODE.waveInt)
      expect(remote?.data.config.values.script).toBe(wave?.data.config.values.script)
      expect(fixture.variables.r_count.type).toBe('integer')
      expect(fixture.variables.r_ratio.type).toBe('float')
    })

    await importValidateAndNavigate(page, fixture, { injectSsh: true })
    const status = await startRun(page)
    const logs = await finishRun(page, status, BOOKEND, 150_000)
    const vars = await getSessionVariables(page, await getActiveSessionId(page))

    await test.step('on WAVE both exports fail with the variable named, reason OutputVariable', () => {
      expect(sessionValue(vars, 'w_int_ok')).toBe(false)
      expect(sessionValue(vars, 'w_int_err')).toBe(INT_MESSAGE)
      expect(sessionValue(vars, 'w_int_reason')).toBe('OutputVariable')
      expect(sessionValue(vars, 'w_float_ok')).toBe(false)
      expect(sessionValue(vars, 'w_float_err')).toBe(FLOAT_MESSAGE)
      expect(sessionValue(vars, 'w_float_reason')).toBe('OutputVariable')
    })

    await test.step('on the remote host both exports fail the same way and keep the bound value', () => {
      expect(sessionValue(vars, 'r_int_ok')).toBe(false)
      expect(sessionValue(vars, 'r_int_err')).toBe(INT_MESSAGE)
      expect(sessionValue(vars, 'r_int_reason')).toBe('OutputVariable')
      expect(sessionValue(vars, 'r_float_ok')).toBe(false)
      expect(sessionValue(vars, 'r_float_err')).toBe(FLOAT_MESSAGE)
      expect(sessionValue(vars, 'r_float_reason')).toBe('OutputVariable')
      expect(sessionValue(vars, 'r_count')).toBe(0)
      expect(logs).toContain(`typed-exports int=OutputVariable float=OutputVariable ${BOOKEND}`)
    })
  })
})
