/** V-FN-VIEW-DELETED: the View of a deleted Function is read-only as a whole, and a Test that uses it names it plainly (VIEW-5, REQ-5.2.1.6, REQ-5.2.1.22). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_PORT, BACKEND_URL } from '../../../helpers/config'
import {
  VALIDATION,
  createValidTest,
  logNode,
  openTest,
  publishLibraryFunction,
  releaseWorkbenchOwnership,
  sharedNode,
  startEdge,
  validateTest,
  type SeededLibraryFunction,
} from '../../../helpers/fn-seed'
import { callTool, enableMcpUntilRestart, resetMcpSettings } from '../../../helpers/mcp'
import { QUICK_ADD_POPOVER } from '../../../helpers/quick-add'
import { deleteEntities, uniqueName } from '../../../helpers/tracked-run'
import { holdsFor, readNodeTransform } from '../../../helpers/workbench'

const ROOT = 'view-shared-root'
const GONE = 'This Function is no longer in the library.'
const MCP_PORT = Number(BACKEND_PORT) + 765

async function publish(request: APIRequestContext): Promise<SeededLibraryFunction> {
  return publishLibraryFunction(request, {
    name: uniqueName('View Gone'),
    workflow: { nodes: [logNode('gone-log', 'Log', "'gone'")], edges: [startEdge('gone-log')] },
  })
}

async function removeFunction(request: APIRequestContext, fn: SeededLibraryFunction): Promise<void> {
  const resp = await request.delete(`${BACKEND_URL}/functions/${fn.functionId}?cascade=true`)
  expect(resp.ok(), `DELETE /functions: ${resp.status()}`).toBeTruthy()
}

/** Open the View of a Function that is gone; its missing Block stands on the canvas. */
async function openDeletedView(page: Page, request: APIRequestContext): Promise<Locator> {
  const fn = await publish(request)
  await removeFunction(request, fn)
  await releaseWorkbenchOwnership(request)
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await page.goto(`/workbench?viewFunction=${fn.functionId}&version=${fn.version}`)
  await waitForCanvasLoad(page)
  const root = page.getByTestId(`workflow-node-${ROOT}`)
  await expect(root).toBeVisible({ timeout: 15_000 })
  return root
}

test.describe('V-FN-VIEW-DELETED: the View of a deleted Function', () => {
  test('its missing Block stays put on a drag', async ({ page, request }) => {
    const root = await openDeletedView(page, request)
    const before = await readNodeTransform(page, ROOT)
    const box = (await root.boundingBox())!
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 4 }
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x - 120, start.y - 80, { steps: 8 })
    await page.mouse.up()
    await holdsFor(page, 500, async () => {
      expect(await readNodeTransform(page, ROOT), 'the Block did not move').toBe(before)
    })
  })

  test('nothing can be added or run, and no options button stands beside them', async ({ page, request }) => {
    const root = await openDeletedView(page, request)
    for (const control of ['run-button', 'debug-button', 'debug-options-gear', 'block-palette', 'add-variable-button', 'add-variable-dropdown-trigger']) {
      await expect(page.getByTestId(control), `${control} is not there`).toHaveCount(0)
    }
    await root.click({ position: { x: 10, y: 10 } })
    await page.keyboard.press('Control+Space')
    await page.keyboard.press('Delete')
    await holdsFor(page, 500, async () => {
      expect(await page.locator(QUICK_ADD_POPOVER).count(), 'Ctrl+Space adds nothing').toBe(0)
      expect(await root.count(), 'Delete removes nothing').toBe(1)
    })
    await expect(page.getByTestId('toolbar-close-button'), 'the View can still be closed').toBeEnabled()
  })
})

test.describe('V-FN-VIEW-DELETED: a Test that uses the deleted Function', () => {
  const label = 'Send the report'
  let testId = ''
  let fn: SeededLibraryFunction

  test.beforeAll(async ({ request }) => {
    fn = await publish(request)
    testId = await createValidTest(request, {
      name: uniqueName('Uses a deleted Function'),
      nodes: [sharedNode('uses-gone', { functionId: fn.functionId, functionVersion: fn.version, label })],
      edges: [startEdge('uses-gone')],
    })
    expect((await validateTest(request, testId)).errors, 'the Test is clean while the Function is there').toEqual([])
    await removeFunction(request, fn)
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
    await deleteEntities(request, { tests: [testId] })
  })

  test("the Test Issues window says so in one line after the Block's name, with no id", async ({ page }) => {
    await openTest(page, testId)
    const list = page.locator(VALIDATION.list)
    await expect(list).toBeVisible({ timeout: 15_000 })
    const row = list.locator('tbody tr')
    await expect(row).toHaveCount(1)
    await expect(row).toContainText(label)
    await expect(row.getByText(GONE, { exact: true }), 'the row says it plainly').toBeVisible()
    await expect(row).not.toContainText(fn.functionId)
    await expect(row).not.toContainText(fn.name)
  })

  test('get_test over MCP answers the same text beside the name of the Block', async ({ page }) => {
    await enableMcpUntilRestart(page, MCP_PORT)
    const answer = callTool(MCP_PORT, 'get_test', { test_ref: testId })
    await resetMcpSettings(page)
    expect(answer.isError, JSON.stringify(answer.payload)).toBe(false)
    const errors = (answer.payload.validation as { errors: Array<Record<string, unknown>> }).errors
    expect(errors, 'one finding').toHaveLength(1)
    expect(errors[0]).toMatchObject({ code: 'MISSING_FUNCTION_ID', message: GONE, node_label: label })
  })
})
