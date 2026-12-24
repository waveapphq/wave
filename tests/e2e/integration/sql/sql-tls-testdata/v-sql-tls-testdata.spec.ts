/** V-SQL-TLS-TESTDATA: the TLS file rows of a SQL Block read testdata:// and artifact:// files (REQ-4.5.16). */

import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { SQL_TARGET_HOST, SSH_TARGET_HOST } from '../../../helpers/config'
import {
  getActiveSessionId,
  getSessionVariables,
  injectServiceHost,
  sessionTable,
  sessionValue,
} from '../../../helpers/fixture-import'
import { expectNodeStatus, finishRun, startRun } from '../../../helpers/k8s-run'
import { withStackPassword } from '../../../helpers/sql-stack'
import { SQL_CHIP } from '../sql-editor/catalog-chip'
import {
  CLIENT_CN,
  COPY_BLOCKS,
  FILE_CASES,
  MISSING_CASES,
  MISSING_MESSAGE,
  REMOTE_CASES,
  blockNamed,
  cleanUp,
  expectCaseRows,
  expectStoredCa,
  openWithFiles,
  pullFailure,
  remoteRefusal,
  withRemoteClientCertificate,
  type TlsFixture,
} from './tls-files'

const createdTests: string[] = []

function loadFixture(file: string, host: string): TlsFixture {
  const fixture = withStackPassword(JSON.parse(fs.readFileSync(path.resolve(__dirname, file), 'utf-8')) as TlsFixture)
  return injectServiceHost(fixture, host) as TlsFixture
}

test.describe('V-SQL-TLS-TESTDATA: SQL TLS files from Test Data and artifacts', () => {
  test.afterAll(async ({ request }) => {
    await cleanUp(request, createdTests)
  })

  test('Get Tables reads the TLS files from Test Data and names a missing one', async ({ page }) => {
    test.setTimeout(180_000)
    const fixture = loadFixture('fixture.json', SQL_TARGET_HOST)
    expectCaseRows(fixture)
    const testId = await openWithFiles(page, fixture, createdTests)
    await expectStoredCa(page.request, testId, fixture, 'Test Data files')

    const failure = await pullFailure(page, blockNamed(fixture, 'Test Data files').id, 'sql', SQL_CHIP)
    expect(failure, 'Get Tables connects with the Test Data files').toBe('')

    const missing = await pullFailure(page, blockNamed(fixture, 'Missing CA').id, 'sql', SQL_CHIP)
    expect(missing, 'Get Tables names the missing file').toContain(MISSING_MESSAGE)
  })

  test('a run connects with testdata:// and artifact:// files, a missing file fails its Block, and Get Tables reads the artifacts', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    const fixture = loadFixture('fixture.json', SQL_TARGET_HOST)
    expectCaseRows(fixture)
    const testId = await openWithFiles(page, fixture, createdTests)
    await expectStoredCa(page.request, testId, fixture, 'Artifact files')

    const logs = await finishRun(page, await startRun(page), 'tls-files-done', 120_000)
    const variables = await getSessionVariables(page, await getActiveSessionId(page))
    for (const name of COPY_BLOCKS) await expectNodeStatus(page, blockNamed(fixture, name).id, 'success')

    for (const { name, key } of FILE_CASES) {
      await test.step(`${name}: the server saw a TLS session with the client certificate`, async () => {
        expect(sessionValue(variables, `${key}_error`), `the error of "${name}"`).toBe('')
        expect(sessionValue(variables, `${key}_ok`), `Success of "${name}"`).toBe(true)
        const { rows } = sessionTable(variables, `${key}_rows`)
        expect(rows).toHaveLength(1)
        expect(rows[0][0], 'the session is TLS').toBe(true)
        expect(rows[0][1], 'the server verified the client certificate').toContain(`CN=${CLIENT_CN}`)
        await expectNodeStatus(page, blockNamed(fixture, name).id, 'success')
      })
    }
    expect(logs, 'the outputs reach a downstream Log').toContain('sql-tls-files td=True art=True')

    for (const { name, key } of MISSING_CASES) {
      await test.step(`${name}: the Block names the file`, async () => {
        expect(sessionValue(variables, `${key}_ok`), `Success of "${name}"`).toBe(false)
        expect(sessionValue(variables, `${key}_error`), `the error of "${name}"`).toContain(MISSING_MESSAGE)
        await expectNodeStatus(page, blockNamed(fixture, name).id, 'warning')
      })
    }

    await test.step('Get Tables reads the artifacts the run left', async () => {
      const failure = await pullFailure(page, blockNamed(fixture, 'Artifact files').id, 'sql', SQL_CHIP)
      expect(failure, 'Get Tables connects with the artifacts').toBe('')
    })
  })

  test('inside a Remote Execution body each TLS row refuses a file of WAVE', async ({ page }) => {
    test.setTimeout(240_000)
    const fixture = withRemoteClientCertificate(loadFixture('fixture-remote.json', SSH_TARGET_HOST))
    await openWithFiles(page, fixture, createdTests)
    await finishRun(page, await startRun(page), 'tls-files-remote-done', 180_000)
    const variables = await getSessionVariables(page, await getActiveSessionId(page))
    for (const { name, key, scheme } of REMOTE_CASES) {
      expect(sessionValue(variables, `${key}_error`), `the error of "${name}"`).toContain(remoteRefusal(scheme))
      expect(sessionValue(variables, `${key}_ok`), `Success of "${name}"`).toBe(false)
      await expectNodeStatus(page, blockNamed(fixture, name).id, 'warning')
    }
  })
})
