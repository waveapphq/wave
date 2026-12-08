/** K8s Get of a large list: 16 ConfigMaps of 900 KB read in under 4 s on WAVE (REQ-5.1.1). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
} from '../../../helpers/fixture-import'
import { expectNodesSuccess, finishRun, startRun } from '../../../helpers/k8s-run'
import {
  BULK,
  bulkBlob,
  bulkConfigMapNames,
  listBulkConfigMaps,
  seedRun,
  type SeededRun,
} from '../../../helpers/k8s-seed'
import { blockDurationMs, recordRuns, runTexts, setRunLogLevel } from '../../../helpers/log-reader'
import { K8S_ADMIN_TOKEN, K8S_CA_PEM } from '../../../helpers/config'
import {
  BULK_DONE_MARKER,
  BULK_GET_NAME,
  BULK_IDS,
  BULK_MARKER,
  BULK_VARS,
  buildBulkGetFixture,
  LOCAL_GET_BOUND_MS,
} from './cases-throughput'

let run: SeededRun

test.describe('K8s Get of a large list', () => {
  test.beforeAll(async ({ request }) => {
    test.setTimeout(120_000)
    run = await seedRun(request, 'minimal')
  })

  test.afterAll(async () => {
    await run?.teardown()
  })

  test('K8s Get of 16 ConfigMaps of 900 KB finishes in under 4 s', async ({ page }) => {
    test.setTimeout(300_000)

    const fixture = buildBulkGetFixture({
      namespace: run.namespace,
      caCert: K8S_CA_PEM,
      adminToken: K8S_ADMIN_TOKEN,
      blob: bulkBlob(),
    })
    await importValidateAndNavigate(page, fixture, { injectHttp: true })
    await recordRuns(page)
    await setRunLogLevel(page, 'DEBUG')

    const status = await startRun(page)
    const logs = await finishRun(page, status, BULK_DONE_MARKER, 240_000)
    const all = logs.join('\n')
    const vars = await getSessionVariables(page, await getActiveSessionId(page))

    await test.step('the Apply wrote 16 ConfigMaps of 900 KB each', async () => {
      expect(sessionValue(vars, BULK_VARS.appliedCount), `the Apply count.\n${all}`).toBe(BULK.count)
      const stored = await listBulkConfigMaps(page.request, run.namespace)
      expect(stored).toEqual(bulkConfigMapNames().map((name) => ({ name, bytes: BULK.blobBytes })))
    })

    await test.step('the Get of the list finishes in under 4 s', async () => {
      const getMs = blockDurationMs(await runTexts(page), BULK_GET_NAME)
      expect(getMs, `the Get took ${getMs} ms.\n${all}`).toBeLessThan(LOCAL_GET_BOUND_MS)
    })

    await test.step('the Get returns the 16 items', async () => {
      expect(sessionValue(vars, BULK_VARS.count)).toBe(BULK.count)
      expect([...(sessionValue(vars, BULK_VARS.names) as string[])].sort()).toEqual(bulkConfigMapNames())
      expect(logs).toContain(`${BULK_MARKER} applied=${BULK.count} got=${BULK.count}`)
      await expectNodesSuccess(page, Object.values(BULK_IDS))
    })
  })
})
