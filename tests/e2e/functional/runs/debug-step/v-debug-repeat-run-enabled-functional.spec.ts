/** V-DEBUG-REPEAT-RUN-ENABLED: the script editor's Run turns back on as soon as a repeat at a paused Block ends (REQ-3.2.1.4, PYRUN-21). */

import fs from 'fs'
import path from 'path'
import { randomBytes } from 'node:crypto'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { importValidateAndNavigate } from '../../../helpers/fixture-import'
import { clickNodeContextMenuItem, configSheet, selectEnvironment } from '../../../helpers/workbench'
import { recordRuns, runSessionId, waitForRunText } from '../../../helpers/log-reader'
import { withToken } from '../../script-blocks/shell-blocks/shell-helpers'
import { openScriptSheet, runButton, typeScript, workflowStatus } from '../../script-blocks/python-block/editor-helpers'

/** Run is back within this long after the repeat's own answer; no later pause or end event is needed. */
const RUN_BACK_MS = 2_000

const created: string[] = []

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  for (const id of created) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
})

async function openConfigFromNode(page: Page, nodeId: string): Promise<Locator> {
  await page.locator(`[data-testid="workflow-node-${nodeId}"] [data-testid="node-configure"]`).click()
  const dialog = configSheet(page)
  await expect(dialog, `config sheet for ${nodeId}`).toBeVisible({ timeout: 15_000 })
  return dialog
}

/** Click Run at the paused Block and wait for the server's answer to the repeat. */
async function repeatAndWaitForAnswer(page: Page, sheet: Locator): Promise<void> {
  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && /\/workbench\/[^/]+\/repeat-step$/.test(new URL(response.url()).pathname),
  )
  await runButton(sheet).click()
  const answer = await answered
  expect(answer.ok(), `the repeat comes back (${answer.status()} ${await answer.text()})`).toBe(true)
}

/** Drop the WebSocket pause event a repeat sends once `dropping` is on, so Run must come back from the repeat itself. */
async function dropRepeatPauseEvents(page: Page): Promise<{ start: () => void }> {
  let dropping = false
  await page.routeWebSocket(/\/ws(\?|$)/, (ws) => {
    const server = ws.connectToServer()
    ws.onMessage((message) => server.send(message))
    server.onMessage((message) => {
      if (dropping && typeof message === 'string' && message.includes('debug_breakpoint_hit')) {
        const envelope = JSON.parse(message) as { payload?: { type?: string } }
        if (envelope.payload?.type === 'debug_breakpoint_hit') return
      }
      ws.send(message)
    })
  })
  return { start: () => { dropping = true } }
}

async function expectSessionPaused(page: Page): Promise<void> {
  const url = `${BACKEND_URL}/workbench/${runSessionId(page)}/status`
  await expect
    .poll(async () => ((await (await page.request.get(url)).json()) as { data?: { status?: string } }).data?.status, {
      message: 'the session is paused on the server after the repeat',
    })
    .toBe('paused')
}

test.describe('V-DEBUG-REPEAT-RUN-ENABLED: Run after a repeat at a paused Block', () => {
  test('after each repeat from the script editor ends, Run is enabled again at once', async ({ page }) => {
    const token = `rpt${randomBytes(4).toString('hex')}`
    const fixture = withToken(
      JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-repeat-run.json'), 'utf-8')) as Record<string, unknown>,
      token,
    )
    const pauseEvents = await dropRepeatPauseEvents(page)
    const testId = await importValidateAndNavigate(page, fixture)
    created.push(testId)

    await clickNodeContextMenuItem(page, 'py-main', 'Toggle Breakpoint')
    await selectEnvironment(page)
    const dialog = await openConfigFromNode(page, 'py-main')
    const sheet = await openScriptSheet(page, dialog)

    await page.getByTestId('debug-button').click()
    await expect(page.getByTestId('workflow-node-py-main')).toHaveAttribute('data-paused', 'true', { timeout: 60_000 })
    await expect(workflowStatus(page)).toHaveAttribute('data-status', 'paused')
    await expect(runButton(sheet), 'Run at the paused Block').toBeEnabled({ timeout: 30_000 })
    pauseEvents.start()

    for (const round of [1, 2, 3]) {
      await test.step(`repeat ${round}: Run is enabled again once the repeat ends`, async () => {
        const marker = `rpt-repeat${round}-${token}`
        await typeScript(page, sheet, `print('rpt' + '-repeat${round}-' + '${token}')`)
        await repeatAndWaitForAnswer(page, sheet)
        await waitForRunText(page, marker, 60_000)
        await expectSessionPaused(page)
        await expect(runButton(sheet), `Run is enabled again after repeat ${round}`).toBeEnabled({ timeout: RUN_BACK_MS })
        await expect(workflowStatus(page)).toHaveAttribute('data-status', 'paused')
        await expect(page.getByTestId('workflow-node-py-main')).toHaveAttribute('data-paused', 'true')
      })
    }
  })
})
