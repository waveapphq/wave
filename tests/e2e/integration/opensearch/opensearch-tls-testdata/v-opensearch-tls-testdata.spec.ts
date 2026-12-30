/** V-OPENSEARCH-TLS-TESTDATA: the TLS file rows of an OpenSearch Block read testdata:// and artifact:// files (REQ-4.5.16). */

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
} from '../../../helpers/fixture-import'
import { expectNodeStatus, finishRun, startRun } from '../../../helpers/k8s-run'
import {
  F_LOGS,
  MAP_LOGS,
  createOpenSearchIndex,
  deleteOpenSearchIndexes,
  openSearchIndexName,
  openSearchOracle,
  seedOpenSearch,
} from '../../../helpers/opensearch-stack'
import { newToken, withToken } from '../../../functional/script-blocks/shell-blocks/shell-helpers'
import { OPENSEARCH_CHIP } from '../../sql/sql-editor/catalog-chip'
import {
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
} from '../../sql/sql-tls-testdata/tls-files'

const TOKEN = newToken()
const INDEX = openSearchIndexName(TOKEN, 'tls-files')
const ERROR_COUNT = F_LOGS.filter((doc) => (doc.log as { level: string }).level === 'ERROR').length

const createdTests: string[] = []

function loadFixture(file: string): TlsFixture {
  const fixture = withToken(JSON.parse(fs.readFileSync(path.resolve(__dirname, file), 'utf-8')) as TlsFixture, TOKEN)
  for (const node of fixture.workflow.nodes.filter((each) => each.data.elementType === 'opensearch')) {
    const values = node.data.config.values
    expect(values.index, `"${node.data.label}" reads the run's own index`).toBe(INDEX)
    expect([values.username, values.password], `"${node.data.label}" logs in by its certificate alone`).toEqual(['', ''])
  }
  return injectServiceHost(injectHttpHost(fixture), SSH_TARGET_HOST) as TlsFixture
}

test.describe('V-OPENSEARCH-TLS-TESTDATA: OpenSearch TLS files from Test Data and artifacts', () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000)
    await createOpenSearchIndex(INDEX, MAP_LOGS)
    await seedOpenSearch(INDEX, F_LOGS)
    const seeded = await openSearchOracle(INDEX, {
      size: 0,
      track_total_hits: true,
      query: { term: { 'log.level': 'ERROR' } },
    })
    expect(seeded.hits.total.value, 'the index holds the ERROR documents').toBe(ERROR_COUNT)
  })

  test.afterAll(async ({ request }) => {
    try {
      await deleteOpenSearchIndexes(TOKEN)
    } finally {
      await cleanUp(request, createdTests)
    }
  })

  test('Get fields reads the TLS files from Test Data and names a missing one', async ({ page }) => {
    test.setTimeout(180_000)
    const fixture = loadFixture('fixture.json')
    expectCaseRows(fixture)
    const testId = await openWithFiles(page, fixture, createdTests)
    await expectStoredCa(page.request, testId, fixture, 'Test Data files')

    const failure = await pullFailure(page, blockNamed(fixture, 'Test Data files').id, 'query', OPENSEARCH_CHIP)
    expect(failure, 'Get fields connects with the Test Data files').toBe('')

    const missing = await pullFailure(page, blockNamed(fixture, 'Missing CA').id, 'query', OPENSEARCH_CHIP)
    expect(missing, 'Get fields names the missing file').toContain(MISSING_MESSAGE)
  })

  test('a run connects with testdata:// and artifact:// files, a missing file fails its Block, and Get fields reads the artifacts', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    const fixture = loadFixture('fixture.json')
    expectCaseRows(fixture)
    const testId = await openWithFiles(page, fixture, createdTests)
    await expectStoredCa(page.request, testId, fixture, 'Artifact files')

    const logs = await finishRun(page, await startRun(page), 'tls-files-done', 120_000)
    const variables = await getSessionVariables(page, await getActiveSessionId(page))
    for (const name of COPY_BLOCKS) await expectNodeStatus(page, blockNamed(fixture, name).id, 'success')

    for (const { name, key } of FILE_CASES) {
      await test.step(`${name}: the cluster let the client certificate in`, async () => {
        expect(sessionValue(variables, `${key}_error`), `the error of "${name}"`).toBe('')
        expect(sessionValue(variables, `${key}_ok`), `Success of "${name}"`).toBe(true)
        expect(sessionValue(variables, `${key}_total`), `Total results of "${name}"`).toBe(ERROR_COUNT)
        await expectNodeStatus(page, blockNamed(fixture, name).id, 'success')
      })
    }
    expect(logs, 'the outputs reach a downstream Log').toContain(`os-tls-files td=${ERROR_COUNT} art=${ERROR_COUNT}`)

    for (const { name, key } of MISSING_CASES) {
      await test.step(`${name}: the Block names the file`, async () => {
        expect(sessionValue(variables, `${key}_ok`), `Success of "${name}"`).toBe(false)
        expect(sessionValue(variables, `${key}_error`), `the error of "${name}"`).toContain(MISSING_MESSAGE)
        await expectNodeStatus(page, blockNamed(fixture, name).id, 'warning')
      })
    }

    await test.step('Get fields reads the artifacts the run left', async () => {
      const failure = await pullFailure(page, blockNamed(fixture, 'Artifact files').id, 'query', OPENSEARCH_CHIP)
      expect(failure, 'Get fields connects with the artifacts').toBe('')
    })
  })

  test('inside a Remote Execution body each TLS row refuses a file of WAVE', async ({ page }) => {
    test.setTimeout(240_000)
    const fixture = withRemoteClientCertificate(loadFixture('fixture-remote.json'))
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
