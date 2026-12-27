/** V-TRACKED-RUN-NEVER-PAUSES: a run started outside the Workbench runs through whatever the defaults say, and nothing can make it pause (REQ-3.2.1.2). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { failingBlock, holdBlock, logLine, openReady, seedChain, seedName } from '../../../helpers/console-seed'
import { BACKEND_URL } from '../../../helpers/config'
import { cleanUp } from '../../../helpers/fn-block'
import { clearSettledWorkbenchSession } from '../../../helpers/k8s-run'
import {
  callBackend,
  runLinesOn,
  seedSuiteOn,
  seedTestOn,
  startRunOn,
  waitForRunOn,
} from '../../../helpers/page-backend'
import { setRuntimeOption } from '../../../helpers/runtime-options'
import { removeSpawnedBackends, spawnBackend } from '../../../helpers/spawn-backend'
import { e2eEnvironmentId, startTrackedRun, stopRunsOf, waitForRunEnd } from '../../../helpers/tracked-run'

const REFUSED = 'This run was started outside the Workbench, so it cannot be paused'
const AFTER = 'never-after'

const tests: string[] = []

test.afterEach(async () => {
  await removeSpawnedBackends()
})

test.afterAll(async ({ request }) => {
  await stopRunsOf(request, tests)
  await cleanUp(request, tests)
})

test('with every pause on in the defaults, a Suite with a failing Test runs through', async ({ request }) => {
  test.setTimeout(150_000)
  const backend = await spawnBackend()
  await callBackend(request, backend, 'PUT', '/settings/workbench-defaults', {
    runtime_options: { reset_state_on_run: true, pause_on_errors: true, pause_on_first_block: true },
  })
  const failing = await seedTestOn(request, backend, 'Never pauses failing', [failingBlock('never-bad')])
  const passing = await seedTestOn(request, backend, 'Never pauses passing', [logLine('never-log', AFTER)])
  const suite = await seedSuiteOn(request, backend, 'Never pauses', [failing, passing])
  const run = await startRunOn(request, backend, 'suite', suite)
  expect(await waitForRunOn(request, backend, run)).toBe('failed')
  expect((await runLinesOn(request, backend, run)).map((line) => line.message), 'the Test after the failure ran').toContain(AFTER)
})

test('neither the canvas menu nor the API can make a tracked run pause', async ({ page, request }) => {
  const testId = await seedChain(request, seedName('never pauses'), [
    logLine('never-first', 'never-first'),
    holdBlock('never-hold', 10_000),
    failingBlock('never-late-bad'),
  ])
  tests.push(testId)
  await clearSettledWorkbenchSession(request)
  await openReady(page, testId)
  const run = await startTrackedRun(request, 'test', testId, await e2eEnvironmentId(request))

  await test.step('the API refuses options, breakpoints and the log level with its reason', async () => {
    for (const [route, data] of [
      ['debug-options', { pause_on_errors: true }],
      ['breakpoints', { breakpoints: ['never-late-bad'] }],
    ] as const) {
      const answer = await request.patch(`${BACKEND_URL}/workbench/${run}/${route}`, { data })
      expect(answer.status(), `PATCH ${route}: ${await answer.text()}`).toBe(409)
      expect(await answer.text()).toContain(REFUSED)
    }
    const level = await request.patch(`${BACKEND_URL}/workbench/${run}/log-level`, { data: { level: 'DEBUG' } })
    expect(level.status(), `PATCH log-level: ${await level.text()}`).toBe(409)
  })

  await test.step('the tab that shows the run turns Pause on Errors on: the run fails without a pause', async () => {
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'running')
    await setRuntimeOption(page, 'Pause on Errors', true)
    expect(await waitForRunEnd(request, run, 30_000)).toBe('failed')
  })
})
