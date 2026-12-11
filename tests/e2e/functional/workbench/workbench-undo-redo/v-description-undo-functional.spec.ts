/** V-DESCRIPTION-UNDO-FUNCTIONAL: expanding and collapsing a description are undo steps, also inside a Local Function (REQ-5.2.1.24). */

import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { createValidTest, localFunctionNode, logNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { undoToast } from '../../../helpers/canvas-resize'
import { clickRedo, clickUndo, digIn, redoBtn, saveBtn, undoBtn } from '../../../helpers/workbench'

const ROOT_LOG = 'desc-undo-root-log'
const FN_ID = 'desc-undo-fn'
const INNER_LOG = 'desc-undo-inner-log'
const LONG_DESCRIPTION =
  'This description is long enough to wrap past the lines a Block card shows, so the card offers its chevron to expand and collapse it again.'

let testId = ''

function describedLog(id: string, label: string, position?: { x: number; y: number }): Record<string, unknown> {
  const node = logNode(id, label, "'description-undo'", position) as { data: Record<string, unknown> }
  return { ...node, data: { ...node.data, description: LONG_DESCRIPTION } }
}

const chevron = (page: Page, nodeId: string) =>
  page.locator(`[data-testid="workflow-node-${nodeId}"] [data-testid="node-description-chevron"]`)

/** Expand, Undo, Redo, then Collapse, Undo, Redo on one Block, checking the card and the toast each time. */
async function expectToggleUndoSteps(page: Page, nodeId: string): Promise<void> {
  const toggle = chevron(page, nodeId)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(undoBtn(page), 'nothing to undo before the toggle').toBeDisabled()

  await toggle.click()
  await expect(toggle, 'the chevron expands the description').toHaveAttribute('aria-expanded', 'true')
  await expect(undoBtn(page), 'Expand description is an undo step').toBeEnabled()

  await clickUndo(page)
  await expect(undoToast(page, 'Undone: Expand description')).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(saveBtn(page), 'undo back to the saved state leaves nothing to save').toBeDisabled()

  await clickRedo(page)
  await expect(undoToast(page, 'Redone: Expand description')).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(saveBtn(page)).toBeEnabled()

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await clickUndo(page)
  await expect(undoToast(page, 'Undone: Collapse description')).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')

  await clickRedo(page)
  await expect(undoToast(page, 'Redone: Collapse description')).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(redoBtn(page)).toBeDisabled()
}

test.describe('V-DESCRIPTION-UNDO-FUNCTIONAL: description chevron undo and redo', () => {
  test.beforeAll(async ({ request }) => {
    testId = await createValidTest(request, {
      name: `Description undo ${randomUUID().slice(0, 8)}`,
      nodes: [
        describedLog(ROOT_LOG, 'Log'),
        localFunctionNode(
          FN_ID,
          'Described Function',
          { nodes: [describedLog(INNER_LOG, 'Inner Log')], edges: [startEdge(INNER_LOG)] },
          { x: 200, y: 400 },
        ),
      ],
      edges: [startEdge(ROOT_LOG), { id: 'e-root-fn', source: ROOT_LOG, target: FN_ID, type: 'default' }],
    })
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
    if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
  })

  test('the chevron on a top-level Block is undone and redone with its own toast labels', async ({ page }) => {
    await openTest(page, testId)
    await expectToggleUndoSteps(page, ROOT_LOG)
  })

  test('the chevron on a Block inside a Local Function is undone and redone with its own toast labels', async ({
    page,
  }) => {
    await openTest(page, testId)
    await digIn(page, FN_ID)
    await expect(page.locator(`[data-testid="workflow-node-${INNER_LOG}"]`)).toBeVisible()
    await expectToggleUndoSteps(page, INNER_LOG)
  })

  test('a redone Expand description saves the Block expanded', async ({ page, request }) => {
    const ownId = await createValidTest(request, {
      name: `Description undo save ${randomUUID().slice(0, 8)}`,
      nodes: [describedLog(ROOT_LOG, 'Log')],
      edges: [startEdge(ROOT_LOG)],
    })
    await openTest(page, ownId)
    const toggle = chevron(page, ROOT_LOG)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(undoBtn(page), 'Expand description is an undo step').toBeEnabled()
    await clickUndo(page)
    await expect(undoToast(page, 'Undone: Expand description')).toBeVisible()
    await clickRedo(page)
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')

    await saveBtn(page).click()
    await expect(saveBtn(page)).toBeDisabled({ timeout: 15_000 })
    const workflow = await request.get(`${BACKEND_URL}/tests/${ownId}/workflow`)
    const nodes = (((await workflow.json()).data ?? {}).nodes ?? []) as Array<{ id: string; data: Record<string, unknown> }>
    await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
    await request.delete(`${BACKEND_URL}/tests/${ownId}`)
    expect(nodes.find((node) => node.id === ROOT_LOG)?.data.descriptionExpanded).toBe(true)
  })
})
