/** Block and Note resizing on the canvas (REQ-3.1.1.1): the resize controls, one drag of a control, sizes in canvas px. */

import { expect, type Locator, type Page } from './playwright-fixtures'
import { readViewport } from './canvas'

/** A resize control's place: an edge line or a corner handle. */
export type ResizeSide = 'left' | 'right' | 'top' | 'bottom' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

/** React Flow's wrapper of a canvas node (a Block or a Note). */
export function nodeWrapper(page: Page, nodeId: string): Locator {
  return page.locator(`.react-flow__node[data-id="${nodeId}"]`)
}

/** Every resize control a selected node offers. */
export function resizeControls(page: Page, nodeId: string): Locator {
  return nodeWrapper(page, nodeId).locator('.react-flow__resize-control')
}

/** One resize control: an edge line for a side, a corner handle for a corner. */
export function resizeControl(page: Page, nodeId: string, side: ResizeSide): Locator {
  const kind = side.includes('-') ? 'handle' : 'line'
  const classes = side.split('-').map((part) => `.${part}`).join('')
  return nodeWrapper(page, nodeId).locator(`.react-flow__resize-control.${kind}${classes}`)
}

/** Select a Block by a click on its body, so its resize controls show. */
export async function selectBlock(page: Page, blockId: string): Promise<void> {
  const card = page.locator(`[data-testid="workflow-node-${blockId}"]`)
  await card.locator(`[data-testid="workflow-node-body-${blockId}"]`).click()
  await expect(card).toHaveAttribute('data-selected', 'true')
}

/** Select a Note by a click near its top left, so its resize controls show. */
export async function selectNote(page: Page, noteId: string): Promise<void> {
  await page.locator(`[data-testid="note-node-${noteId}"]`).click({ position: { x: 40, y: 16 }, force: true })
  await expect(nodeWrapper(page, noteId)).toHaveClass(/selected/)
}

/** The drawn size of a node in canvas px: a Block's card, a Note's wrapper. */
export async function nodeSize(page: Page, nodeId: string): Promise<{ width: number; height: number }> {
  const card = page.locator(`[data-testid="workflow-node-${nodeId}"]`)
  const target = (await card.count()) > 0 ? card : nodeWrapper(page, nodeId)
  return target.evaluate((el) => ({ width: (el as HTMLElement).offsetWidth, height: (el as HTMLElement).offsetHeight }))
}

/** Hold until the node's drawn size stops changing, and return it. */
export async function settledSize(page: Page, nodeId: string): Promise<{ width: number; height: number }> {
  let last = await nodeSize(page, nodeId)
  await expect
    .poll(async () => {
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
      const now = await nodeSize(page, nodeId)
      const still = now.width === last.width && now.height === last.height
      last = now
      return still
    }, { message: `node ${nodeId} holds its size` })
    .toBe(true)
  return last
}

/** Drag one resize control by (dx, dy) canvas px in a single press, move and release. */
export async function dragResizeControl(
  page: Page,
  nodeId: string,
  side: ResizeSide,
  delta: { dx: number; dy: number },
): Promise<{ width: number; height: number }> {
  const control = resizeControl(page, nodeId, side)
  await expect(control, `the ${side} resize control shows`).toHaveCount(1)
  const box = await control.boundingBox()
  expect(box, `the ${side} resize control has a box`).not.toBeNull()
  const { zoom } = await readViewport(page)
  const x = box!.x + box!.width / 2
  const y = box!.y + box!.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + delta.dx * zoom, y + delta.dy * zoom, { steps: 10 })
  await page.mouse.up()
  return settledSize(page, nodeId)
}

/** Press a resize control and release it where it was pressed. */
export async function pressResizeControl(page: Page, nodeId: string, side: ResizeSide): Promise<void> {
  const control = resizeControl(page, nodeId, side)
  await expect(control, `the ${side} resize control shows`).toHaveCount(1)
  const box = await control.boundingBox()
  expect(box, `the ${side} resize control has a box`).not.toBeNull()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await page.mouse.down()
  await page.mouse.up()
}

/** The undo toast with exactly `message`. */
export function undoToast(page: Page, message: string): Locator {
  return page.getByText(message, { exact: true }).first()
}
