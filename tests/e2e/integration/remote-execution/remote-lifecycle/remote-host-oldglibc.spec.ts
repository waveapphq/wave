/** A SQL Block whose carried build needs a newer glibc fails before the build is sent (REQ-3.4.1.6, SQL-15). */

import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
  sessionTable,
} from '../../../helpers/fixture-import'
import { expectNodeStatus, finishRun, startRun } from '../../../helpers/k8s-run'
import { withStackPassword } from '../../../helpers/sql-stack'
import { withOracleCa } from '../../sql/oracle-tls'
import { SSH_FIXTURE_HOST_SENTINEL, SSH_OLDGLIBC_PORT, SSH_TARGET_HOST } from '../../../helpers/config'

const BOOKEND = 'oldglibc-done'
const OLD_GLIBC_TEXT = `${SSH_TARGET_HOST} cannot run SQLite: it has glibc 2.17; WAVE's build needs glibc 2.28 or newer`

const NODE = {
  sshOpen: '5185ee10-7d70-5fe2-b1e6-52f8133ca36b',
  container: '037a0ab5-75a2-51de-8853-f555bc4bb03c',
  sqlite: 'bda3f9f4-bf00-52af-abf1-d7115c1e450e',
  probe: '6905227a-8173-5eb5-8959-3185c2569e5c',
  oracle: 'be4f2a2d-ba16-5411-85a3-43563a594239',
} as const

test.describe('SQL Block on a host whose glibc is older than its build needs', () => {
  test('SQLite fails with reason Unsupported before its build is sent; Oracle still runs', async ({ page }) => {
    test.setTimeout(240_000)
    const fixture = withOracleCa(
      withStackPassword(
        JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-host-oldglibc.json'), 'utf-8')),
      ),
    ) as Record<string, any>

    await test.step('the fixture opens its session on the host that reports glibc 2.17', () => {
      const nodes = fixture.workflow.nodes as Array<Record<string, any>>
      const open = nodes.find((node) => node.id === NODE.sshOpen)
      expect(open?.data.config.values.host).toBe(SSH_FIXTURE_HOST_SENTINEL)
      expect(String(open?.data.config.values.port)).toBe(SSH_OLDGLIBC_PORT)
      const sqlite = nodes.find((node) => node.id === NODE.sqlite)
      expect(sqlite?.data.config.values).toMatchObject({ database_type: 'sqlite', on_error: 'record' })
    })

    await importValidateAndNavigate(page, fixture, { injectSsh: true })
    const status = await startRun(page)
    const logs = await finishRun(page, status, BOOKEND, 200_000)
    const vars = await getSessionVariables(page, await getActiveSessionId(page))

    await test.step('SQLite fails with reason Unsupported and the text naming both glibc versions', () => {
      expect(sessionValue(vars, 'lite_ok')).toBe(false)
      expect(sessionValue(vars, 'lite_reason')).toBe('Unsupported')
      expect(sessionValue(vars, 'lite_err')).toBe(OLD_GLIBC_TEXT)
      expect(logs.some((text) => text.includes(OLD_GLIBC_TEXT)), logs.join('\n')).toBe(true)
    })

    await test.step('the worker holds no build after the refused SQLite Block', () => {
      expect(sessionValue(vars, 'lite_carried')).toEqual([])
    })

    await test.step('Oracle, whose builds need glibc 2.17, runs on the same host', async () => {
      expect(sessionValue(vars, 'ora_ok')).toBe(true)
      expect(sessionTable(vars, 'ora_rows').rows).toEqual([['ok']])
      await expectNodeStatus(page, NODE.container, 'success')
      await expectNodeStatus(page, NODE.probe, 'success')
      await expectNodeStatus(page, NODE.oracle, 'success')
      expect(logs).toContain(`oldglibc lite=Unsupported oracle=True ${BOOKEND}`)
    })
  })
})
