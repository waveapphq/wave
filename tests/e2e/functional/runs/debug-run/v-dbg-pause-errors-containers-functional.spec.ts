/** V-DBG-PAUSE-ERRORS-CONTAINERS: with Pause on Errors a container that fails for its own reason on the main flow pauses the run once, at the container (REQ-3.2.1.2). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { controlBlock, logBlock } from '../../../helpers/fn-block'
import { createValidTest, openTest, startEdge, validateTest } from '../../../helpers/fn-seed'
import { recordRuns, runTexts } from '../../../helpers/log-reader'
import { deleteEntities, uniqueName } from '../../../helpers/tracked-run'
import { chooseEnvironmentForSetup } from '../../../helpers/workbench'
import { clickContinue, expectPausedAt, setDebugOption, startDebugRun, waitForStatus } from '../debug-step/helpers'

const WHILE_ID = 'queue-while'
const WHILE_NAME = 'Drain queue'
const PAUSED_LINE = `⏸ Paused on error at ${WHILE_NAME}`

let testId = ''

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
  testId = await createValidTest(request, {
    name: uniqueName('zz-pause-while'),
    nodes: [
      logBlock('queue-before', 'Log before', "'queue-before'", { position: { x: 400, y: 80 } }),
      controlBlock(WHILE_ID, WHILE_NAME, 'while', 'loop', {
        values: {
          mode: 'while-do',
          conditions: [{ id: 'queue-row', type: 'expression', expression: 'pending > 0' }],
          max_iterations: 1,
        },
        description: WHILE_NAME,
        position: { x: 400, y: 200 },
      }),
      logBlock('queue-body', 'Log wait', "'queue-waiting'", { position: { x: 200, y: 340 } }),
      logBlock('queue-after', 'Log after', "'queue-after'", { position: { x: 600, y: 340 } }),
    ],
    edges: [
      startEdge('queue-before'),
      { id: 'e-before-while', source: 'queue-before', target: WHILE_ID, type: 'default' },
      { id: 'e-while-body', source: WHILE_ID, sourceHandle: 'body', target: 'queue-body', type: 'default' },
      { id: 'e-while-then', source: WHILE_ID, sourceHandle: 'then', target: 'queue-after', type: 'default' },
    ],
    variables: { pending: { type: 'integer', value: 5 } },
  })
  expect((await validateTest(request, testId, 'run')).errors, 'the Test validates clean').toEqual([])
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await deleteEntities(request, { tests: [testId] })
})

test.describe('V-DBG-PAUSE-ERRORS-CONTAINERS: a container that fails on the main flow', () => {
  test('a While at its maximum pauses the run once at the While, and Continue takes the failure on', async ({ page }) => {
    await recordRuns(page)
    await openTest(page, testId)
    await chooseEnvironmentForSetup(page)
    await setDebugOption(page, 'errors', true)
    await startDebugRun(page)

    const status = page.getByTestId('workflow-status')
    await expect(status, 'the run stops or ends').toHaveAttribute('data-status', /paused|passed|failed|stopped/, { timeout: 15_000 })
    await expect(status, 'the run pauses').toHaveAttribute('data-status', 'paused', { timeout: 1_000 })
    await expectPausedAt(page, WHILE_ID)
    await expect(page.locator('[data-nodetype][data-paused="true"]'), 'only the While is paused').toHaveCount(1)
    await expect(page.getByTestId('action-continue-button')).toBeEnabled()
    const before = await runTexts(page)
    expect(before.filter((text) => text.includes('queue-waiting')), 'the body ran once').toHaveLength(1)
    expect(before.filter((text) => text.includes(PAUSED_LINE)), before.join(' | ')).toHaveLength(1)

    await clickContinue(page)
    await waitForStatus(page, 'failed')
    const texts = await runTexts(page)
    expect(texts.filter((text) => text.includes(PAUSED_LINE)), 'one pause for the one failure').toHaveLength(1)
    expect(texts.filter((text) => text.includes('queue-after')), 'the failure is taken on: the next Block does not run').toEqual([])
  })
})
