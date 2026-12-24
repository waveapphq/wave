/** V-HTTP-TLS-TESTDATA: the TLS file rows of an HTTP Block read testdata:// and artifact:// files (REQ-4.5.16). */

import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { SSH_TARGET_HOST } from '../../../helpers/config'
import {
  getActiveSessionId,
  getSessionVariables,
  injectHttpHost,
  injectServiceHost,
  sessionValue,
  type SessionVariables,
} from '../../../helpers/fixture-import'
import { expectNodeStatus, finishRun, startRun } from '../../../helpers/k8s-run'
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
  remoteRefusal,
  withRemoteClientCertificate,
  type TlsFixture,
} from '../../sql/sql-tls-testdata/tls-files'

const createdTests: string[] = []

function loadFixture(file: string): TlsFixture {
  const fixture = JSON.parse(fs.readFileSync(path.resolve(__dirname, file), 'utf-8')) as TlsFixture
  return injectServiceHost(injectHttpHost(fixture), SSH_TARGET_HOST) as TlsFixture
}

/** The message of the failure the Block's own Try / Catch caught; empty when it caught none. */
function caughtMessage(variables: SessionVariables, key: string): string {
  const error = sessionValue(variables, `${key}_error`) as { message?: string } | null
  return error?.message ?? ''
}

test.describe('V-HTTP-TLS-TESTDATA: HTTP TLS files from Test Data and artifacts', () => {
  test.afterAll(async ({ request }) => {
    await cleanUp(request, createdTests)
  })

  test('a request connects with testdata:// and artifact:// files, and a missing file fails its Block', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    const fixture = loadFixture('fixture.json')
    expectCaseRows(fixture)
    const testId = await openWithFiles(page, fixture, createdTests)
    await expectStoredCa(page.request, testId, fixture, 'Test Data files')

    const logs = await finishRun(page, await startRun(page), 'tls-files-done', 120_000)
    const variables = await getSessionVariables(page, await getActiveSessionId(page))
    for (const name of COPY_BLOCKS) await expectNodeStatus(page, blockNamed(fixture, name).id, 'success')

    for (const { name, key } of FILE_CASES) {
      await test.step(`${name}: the server that requires a client certificate answered`, async () => {
        expect(caughtMessage(variables, key), `the error of "${name}"`).toBe('')
        expect(sessionValue(variables, `${key}_status`), `Status code of "${name}"`).toBe(200)
        expect(String(sessionValue(variables, `${key}_body`)), 'the server names the certificate').toContain(CLIENT_CN)
        await expectNodeStatus(page, blockNamed(fixture, name).id, 'success')
      })
    }
    expect(logs, 'the outputs reach a downstream Log').toContain('http-tls-files td=200 art=200')

    for (const { name, key } of MISSING_CASES) {
      await test.step(`${name}: the Block names the file`, async () => {
        expect(caughtMessage(variables, key), `the error of "${name}"`).toContain(MISSING_MESSAGE)
        expect(sessionValue(variables, `${key}_status`), 'no answer reached the Block').toBe(0)
        await expectNodeStatus(page, blockNamed(fixture, name).id, 'failed')
      })
    }
  })

  test('inside a Remote Execution body each TLS row refuses a file of WAVE', async ({ page }) => {
    test.setTimeout(240_000)
    const fixture = withRemoteClientCertificate(loadFixture('fixture-remote.json'))
    await openWithFiles(page, fixture, createdTests)
    await finishRun(page, await startRun(page), 'tls-files-remote-done', 180_000)
    const variables = await getSessionVariables(page, await getActiveSessionId(page))
    for (const { name, key, scheme } of REMOTE_CASES) {
      expect(caughtMessage(variables, key), `the error of "${name}"`).toContain(remoteRefusal(scheme))
      expect(sessionValue(variables, `${key}_status`), 'no answer reached the Block').toBe(0)
      await expectNodeStatus(page, blockNamed(fixture, name).id, 'failed')
    }
  })
})
