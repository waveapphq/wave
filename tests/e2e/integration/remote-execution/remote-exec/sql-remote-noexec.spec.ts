/** SQL on a remote host whose temp folder is noexec runs and leaves no worker folder (REQ-3.4.1.6, SQL-15). */

import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionTable,
  sessionValue,
} from '../../../helpers/fixture-import'
import { expectNodesSuccess, finishRun, startRun } from '../../../helpers/k8s-run'
import { withStackPassword } from '../../../helpers/sql-stack'
import { withOracleCa } from '../../sql/oracle-tls'
import { CA_CERT_PEM, SSH_FIXTURE_HOST_SENTINEL, SSH_NOEXEC_PORT } from '../../../helpers/config'
import { newToken, withToken } from '../../../functional/script-blocks/shell-blocks/shell-helpers'

const BOOKEND = 'noexec-done'

const NODE = {
  sshOpen: 'a6661366-a84c-5a7f-8c81-adb697b47881',
  sshMount: '80d2054b-19ac-589d-b7ef-74e218559c65',
  sshHome: 'e5457a5d-262a-5f93-bc21-e8246a1b67e6',
  sshDir: '686f4e83-6515-59ac-94f7-12a3c2473b93',
  container: 'c856548c-01e7-5990-b6cb-18d9ce74053c',
  sqlite: '7528ccec-79a6-593b-a14c-20727c002a4b',
  oracle: 'e66336f8-ef7d-5dbb-9e68-3b173fab2564',
  mssql: 'e7bd0e8c-9c9f-5da0-bbe0-f6b9c49eee67',
  probe: 'dc5301bf-d6ab-5e7e-9c4b-0ace49234eff',
  sshGone: '098c4589-35e0-586c-8792-0134f81ac38f',
  sshLeft: '4aa64834-ffde-52f5-b846-f3b9cbaadb2a',
  sshClean: '136d8122-ebc9-5f95-a28d-db59f38d704d',
  logDone: 'f7a830fe-9299-5beb-8005-dd60fb658e70',
} as const

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

test.describe('SQL Block on a remote host whose temp folder is noexec', () => {
  test('SQLite, Oracle and SQL Server over TLS pass and no worker folder is left', async ({ page }) => {
    test.setTimeout(300_000)
    const token = newToken()
    const fixture = withStackPassword(
      withToken(
        JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-sql-noexec.json'), 'utf-8')),
        token,
      ),
    ) as Record<string, any>
    fixture.variables.ca_pem.value = CA_CERT_PEM
    Object.assign(fixture, withOracleCa(fixture, 'ca_pem'))

    await test.step('the fixture opens its session on the noexec host', () => {
      const open = (fixture.workflow.nodes as Array<Record<string, any>>).find((node) => node.id === NODE.sshOpen)
      expect(open?.data.config.values.host).toBe(SSH_FIXTURE_HOST_SENTINEL)
      expect(String(open?.data.config.values.port)).toBe(SSH_NOEXEC_PORT)
    })

    await importValidateAndNavigate(page, fixture, { injectSsh: true })
    const status = await startRun(page)
    const logs = await finishRun(page, status, BOOKEND, 270_000)
    const vars = await getSessionVariables(page, await getActiveSessionId(page))

    await test.step('the temp folder of the host is mounted noexec', () => {
      expect(String(sessionValue(vars, 'tmp_mount')).trim().split(',')).toContain('noexec')
    })

    await test.step('SQLite, Oracle and SQL Server over TLS passed on the host', async () => {
      await expectNodesSuccess(page, Object.values(NODE))
      expect(sessionValue(vars, 'lite_ok')).toBe(true)
      expect(sessionTable(vars, 'lite_rows').rows).toEqual([[`noexec-${token}`]])
      expect(sessionValue(vars, 'ora_ok')).toBe(true)
      expect(sessionTable(vars, 'ora_rows').rows).toEqual([[`noexec-${token}`]])
      expect(sessionValue(vars, 'ms_ok')).toBe(true)
      expect(sessionTable(vars, 'ms_rows').rows).toEqual([['TRUE']])
    })

    await test.step('the worker ran in a hidden folder in the home folder of the SSH user', () => {
      const home = String(sessionValue(vars, 'host_home'))
      expect(home.length).toBeGreaterThan(1)
      expect(String(sessionValue(vars, 'worker_dir'))).toMatch(
        new RegExp(`^${escape(home)}/\\.wave-worker-[A-Za-z0-9_]+$`),
      )
    })

    await test.step('after the run no worker folder is left in the temp or the home folder', () => {
      expect(String(sessionValue(vars, 'worker_gone')).trim()).toBe('gone')
      expect(String(sessionValue(vars, 'worker_left')).trim()).toBe('0')
      expect(logs).toContain(`noexec lite=True oracle=True mssql=True gone=gone left=0 ${BOOKEND}`)
    })
  })
})
