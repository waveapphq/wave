/** V-MCP-START-EXECUTION-BUSY: start_execution refuses a second run and a deleted Test or Environment, each in one sentence (REQ-5.2.7.10). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, E2E_ENV_NAME } from '../../../helpers/config'
import { enableMcpUntilRestart, resetMcpSettings } from '../../../helpers/mcp'
import { resetOwnership } from '../../../helpers/ownership'
import {
  RUN_IN_PROGRESS,
  deleteEntities,
  e2eEnvironmentId,
  executionStatus,
  executionsOf,
  seedHoldTest,
  seedQuickTest,
  seedSuite,
  startTrackedRun,
  stopRunsOf,
  uniqueName,
  waitForRunEnd,
} from '../../../helpers/tracked-run'
import { MCP_PORT, callMcp, expectRaised } from '../mcp-lists/list-client'

const PREFIX = 'zz-mcp-start_execution-busy'
const HOLD_MS = 15_000

test.describe('V-MCP-START-EXECUTION-BUSY: start_execution while a run is in progress', () => {
  const tests: string[] = []
  const suites: string[] = []

  test.beforeEach(async ({ page, request }) => {
    await resetOwnership(request)
    await enableMcpUntilRestart(page, MCP_PORT)
  })

  test.afterEach(async ({ page, request }) => {
    await stopRunsOf(request, [...tests, ...suites])
    await deleteEntities(request, { suites: suites.splice(0), tests: tests.splice(0) })
    await resetOwnership(request)
    await resetMcpSettings(page)
  })

  test('a Test and a Suite start are refused with the sentence, nothing is created and the first run passes', async ({
    request,
  }) => {
    const environmentId = await e2eEnvironmentId(request)
    const holdId = await seedHoldTest(request, uniqueName(`${PREFIX} hold`), HOLD_MS)
    const otherId = await seedQuickTest(request, uniqueName(`${PREFIX} other`))
    const suiteId = await seedSuite(request, uniqueName(`${PREFIX} suite`), [otherId])
    tests.push(holdId, otherId)
    suites.push(suiteId)

    const firstRun = await startTrackedRun(request, 'test', holdId, environmentId)
    expect(await executionStatus(request, firstRun), 'the first run is in progress').toBe('running')

    expectRaised(
      callMcp('start_execution', { entity_type: 'test', ref: otherId, environment: E2E_ENV_NAME }),
      'start_execution',
      RUN_IN_PROGRESS,
    )
    expectRaised(
      callMcp('start_execution', { entity_type: 'suite', ref: suiteId, environment: E2E_ENV_NAME }),
      'start_execution',
      RUN_IN_PROGRESS,
    )

    expect(await executionsOf(request, otherId), 'the refused Test start stored no run').toEqual([])
    expect(await executionsOf(request, suiteId), 'the refused Suite start stored no run').toEqual([])
    expect(await waitForRunEnd(request, firstRun), 'the first run goes on and passes').toBe('passed')
  })

  test('a deleted Test and a deleted Environment are refused by their reference, and nothing is created', async ({ request }) => {
    const goneId = await seedQuickTest(request, uniqueName(`${PREFIX} gone`))
    const otherId = await seedQuickTest(request, uniqueName(`${PREFIX} kept`))
    tests.push(otherId)
    const environment = await request.post(`${BACKEND_URL}/environments/`, {
      data: { name: uniqueName(`${PREFIX} environment`), description: '' },
    })
    expect(environment.ok(), `POST /environments: ${environment.status()}`).toBeTruthy()
    const environmentId = String((await environment.json()).data.id)
    for (const path of [`/tests/${goneId}`, `/environments/${environmentId}`]) {
      expect((await request.delete(`${BACKEND_URL}${path}`)).ok(), `DELETE ${path}`).toBeTruthy()
    }

    expectRaised(
      callMcp('start_execution', { entity_type: 'test', ref: goneId, environment: E2E_ENV_NAME }),
      'start_execution',
      `Test '${goneId}' not found`,
    )
    expectRaised(
      callMcp('start_execution', { entity_type: 'test', ref: otherId, environment: environmentId }),
      'start_execution',
      `Environment '${environmentId}' not found`,
    )
    expect(await executionsOf(request, otherId), 'the refused start stored no run').toEqual([])
  })
})
