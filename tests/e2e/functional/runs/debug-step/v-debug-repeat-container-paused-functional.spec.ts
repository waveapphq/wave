/** V-DEBUG-REPEAT-CONTAINER-PAUSED: a failed Repeat Step on a paused container leaves the run paused, also after a reload (REQ-3.2.1.4, REQ-5.2.5.2). */

import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { controlBlock, logBlock } from '../../../helpers/fn-block'
import { createValidTest, openTest, startEdge, validateTest } from '../../../helpers/fn-seed'
import { reloadWorkbench } from '../../../helpers/layout-kept'
import { recordRuns, waitForRunText } from '../../../helpers/log-reader'
import { deleteEntities, uniqueName } from '../../../helpers/tracked-run'
import { chooseEnvironmentForSetup } from '../../../helpers/workbench'
import { clickContinue, clickRepeatStep, expectPausedAt, setDebugOption, startDebugRun, toggleBreakpoint, waitForStatus } from './helpers'

const FOR_ID = 'tries-for'
const FOR_NAME = 'Three tries'
const PAUSED_BUTTONS = ['step-over', 'step-into', 'repeat-step', 'continue', 'skip-block', 'stop']

let testId = ''

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
  testId = await createValidTest(request, {
    name: uniqueName('zz-repeat-for'),
    nodes: [
      controlBlock(FOR_ID, FOR_NAME, 'for', 'loop', {
        description: FOR_NAME,
        values: { mode: 'count', count: 3, start: 0, end: 0 },
        position: { x: 400, y: 120 },
      }),
      logBlock('tries-fail', 'Charge card', '1/0', { position: { x: 250, y: 280 } }),
    ],
    edges: [startEdge(FOR_ID), { id: 'e-for-body', source: FOR_ID, sourceHandle: 'body', target: 'tries-fail', type: 'default' }],
  })
  expect((await validateTest(request, testId, 'run')).errors, 'the Test validates clean').toEqual([])
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await deleteEntities(request, { tests: [testId] })
})

async function sessionOf(request: APIRequestContext): Promise<{ session_id: string; status: string }> {
  const resp = await request.get(`${BACKEND_URL}/workbench/session`)
  expect(resp.ok(), `GET /workbench/session: ${resp.status()}`).toBeTruthy()
  return (await resp.json()).data
}

async function expectPausedToolbar(page: Page, what: string): Promise<void> {
  await expectPausedAt(page, FOR_ID)
  for (const name of PAUSED_BUTTONS) {
    await expect(page.getByTestId(`action-${name}-button`), `${what}: ${name}`).toBeEnabled()
  }
  await expect(page.getByTestId('run-button'), `${what}: no Run`).toHaveCount(0)
}

test.describe('V-DEBUG-REPEAT-CONTAINER-PAUSED: a failed repeat of a container', () => {
  test('Repeat Step on a For whose body fails leaves the run paused, and a reload shows it paused with its buttons', async ({ page, request }) => {
    await recordRuns(page)
    await openTest(page, testId)
    await toggleBreakpoint(page, FOR_ID)
    await setDebugOption(page, 'errors', false)
    await chooseEnvironmentForSetup(page)
    await startDebugRun(page)
    await expectPausedToolbar(page, 'at the breakpoint')
    const held = await sessionOf(request)
    expect(held.status).toBe('paused')

    await clickRepeatStep(page)
    await waitForRunText(page, `Repeated '${FOR_NAME}' - failed`, 15_000)
    expect((await sessionOf(request)).status, 'the session is still paused').toBe('paused')
    await expectPausedToolbar(page, 'after the failed repeat')

    await reloadWorkbench(page)
    await expectPausedToolbar(page, 'after a reload')
    expect((await sessionOf(request)).session_id, 'the same run is still held').toBe(held.session_id)

    await clickContinue(page)
    await waitForStatus(page, 'failed')
  })
})
