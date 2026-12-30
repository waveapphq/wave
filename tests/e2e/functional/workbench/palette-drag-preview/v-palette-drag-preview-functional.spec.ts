/** V-PALETTE-DRAG-PREVIEW: a palette drag shows the Block card at half opacity and 1.02 scale under the pointer (REQ-3.1.1.1). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import {
  canvasPagePoint,
  expandPalette,
  holdDragAt,
  moveHeldDrag,
  releaseHeldDrag,
  waitForCanvasBoxStable,
  zoomCanvasTo,
} from '../../../helpers/canvas'
import { createValidTest, openTest } from '../../../helpers/fn-seed'
import { canvasBlockIds } from '../../../helpers/workbench'
import { randomUUID } from 'node:crypto'

const PREVIEW = '[data-testid="palette-drag-preview"]'
const BLOCKS = '[data-testid^="workflow-node-"][data-nodetype]'

let testId = ''

test.beforeEach(async ({ page, request }) => {
  testId = await createValidTest(request, {
    name: `V-PALETTE-DRAG-PREVIEW ${Date.now()}-${randomUUID().slice(0, 4)}`,
    nodes: [],
  })
  await openTest(page, testId)
  await expandPalette(page)
  await zoomCanvasTo(page, 1)
})

test.afterEach(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
  testId = ''
})

/** The preview's opacity, layout width, drawn width and center, or null with no preview. */
async function previewAt(page: Page): Promise<{ opacity: string; width: number; scaledWidth: number; x: number; y: number } | null> {
  return page.evaluate((selector) => {
    const el = document.querySelector(selector) as HTMLElement | null
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { opacity: getComputedStyle(el).opacity, width: el.offsetWidth, scaledWidth: r.width, x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }, PREVIEW)
}

/** Canvas points a drag rests on, from the canvas top left. */
type DragPoints = { first: { x: number; y: number }; second: { x: number; y: number } }

const OPEN_CANVAS: DragPoints = { first: { x: 120, y: 120 }, second: { x: 300, y: 260 } }
/** An open rail flyout covers the canvas left part, so a flyout drag rests right of it. */
const BESIDE_FLYOUT: DragPoints = { first: { x: 480, y: 120 }, second: { x: 600, y: 260 } }

/** Mid-drag over the canvas, the preview follows the pointer as the Block card at 50% and 1.02x, 240 px at zoom 1. */
async function expectPreviewFollows(page: Page, source: Locator, name: string, points: DragPoints = OPEN_CANVAS): Promise<void> {
  await expect(page.locator(PREVIEW), `no preview before the ${name} drag`).toHaveCount(0)
  const first = await canvasPagePoint(page, points.first)
  await holdDragAt(page, source, first)
  const preview = page.locator(PREVIEW)
  await expect(preview, `the ${name} drag shows a Block card preview`).toBeVisible()
  await expect(preview, 'the preview is decorative').toHaveAttribute('aria-hidden', 'true')
  const atFirst = await previewAt(page)
  expect(atFirst, 'the preview has a box').not.toBeNull()
  expect(atFirst!.opacity, 'the preview is half transparent').toBe('0.5')
  expect(atFirst!.width, 'the preview is the 240 px card at zoom 1').toBe(240)
  expect(atFirst!.scaledWidth / atFirst!.width, 'the preview is scaled 1.02').toBeCloseTo(1.02, 2)
  expect(Math.abs(atFirst!.x - first.x), 'its center is at the pointer, across').toBeLessThanOrEqual(4)
  expect(Math.abs(atFirst!.y - first.y), 'its center is at the pointer, down').toBeLessThanOrEqual(4)

  const second = await canvasPagePoint(page, points.second)
  await moveHeldDrag(page, second)
  await expect
    .poll(async () => {
      const now = await previewAt(page)
      return now !== null && Math.abs(now.x - second.x) <= 4 && Math.abs(now.y - second.y) <= 4
    }, { message: `the ${name} preview follows the pointer` })
    .toBe(true)
}

/** Drop where the pointer rests: one Block more and no preview left. */
async function dropAndExpectNoPreview(page: Page, name: string): Promise<void> {
  const before = await canvasBlockIds(page)
  await releaseHeldDrag(page)
  await expect(page.locator(BLOCKS), `the ${name} drop adds one Block`).toHaveCount(before.length + 1)
  await expect(page.locator(PREVIEW), `the ${name} preview is gone after the drop`).toHaveCount(0)
}

/** Release outside the canvas: nothing is added and no preview is left. */
async function cancelAndExpectNoPreview(page: Page, name: string): Promise<void> {
  const before = await canvasBlockIds(page)
  const toolbar = await page.locator('[data-testid="canvas-toolbar"]').boundingBox()
  expect(toolbar, 'the toolbar has a box').toBeTruthy()
  await moveHeldDrag(page, { x: toolbar!.x + toolbar!.width / 2, y: toolbar!.y + toolbar!.height / 2 })
  await releaseHeldDrag(page)
  await expect(page.locator(PREVIEW), `the ${name} preview is gone after a canceled drag`).toHaveCount(0)
  expect(await canvasBlockIds(page), 'a canceled drag adds no Block').toEqual(before)
}

async function collapsePalette(page: Page): Promise<void> {
  const palette = page.locator('[data-testid="block-palette"]')
  await page.locator('[data-testid="palette-collapse-button"]').click()
  await expect(palette).toHaveAttribute('data-state', 'collapsed')
  await waitForCanvasBoxStable(page)
}

async function openFlyout(page: Page, which: 'controls' | 'plugins'): Promise<Locator> {
  await page.locator(`[data-testid="palette-icon-${which}"]`).click()
  const flyout = page.locator(`[data-testid="palette-flyout-${which}"]`)
  await expect(flyout).toBeVisible()
  return flyout
}

test('a palette list item drag shows the preview, gone after the drop and after a canceled drag', async ({ page }) => {
  await page.locator('[data-testid="palette-search-input"]').fill('log')
  const item = page.locator('[data-testid="palette-item-log"]')
  await expect(item).toBeVisible()
  await expectPreviewFollows(page, item, 'list item')
  await dropAndExpectNoPreview(page, 'list item')

  await expectPreviewFollows(page, item, 'list item')
  await cancelAndExpectNoPreview(page, 'list item')
})

test('the New Function drag shows the preview, gone after the drop and after a canceled drag', async ({ page }) => {
  const handle = page.locator('[data-testid="palette-new-block-button"]')
  await expectPreviewFollows(page, handle, 'New Function')
  await dropAndExpectNoPreview(page, 'New Function')

  await expectPreviewFollows(page, handle, 'New Function')
  await cancelAndExpectNoPreview(page, 'New Function')
})

test('grid items of the collapsed rail flyouts show the preview, gone after the drop and after a canceled drag', async ({
  page,
}) => {
  await collapsePalette(page)
  const control = (await openFlyout(page, 'controls')).locator('[data-testid="flyout-item-delay"]')
  await expectPreviewFollows(page, control, 'Controls grid item', BESIDE_FLYOUT)
  await dropAndExpectNoPreview(page, 'Controls grid item')

  const plugin = (await openFlyout(page, 'plugins')).locator('[data-testid^="flyout-item-"]').first()
  await expectPreviewFollows(page, plugin, 'Plugins grid item', BESIDE_FLYOUT)
  await cancelAndExpectNoPreview(page, 'Plugins grid item')
})

test('the collapsed rail New Function drag shows the preview, gone after the drop and after a canceled drag', async ({
  page,
}) => {
  await collapsePalette(page)
  const add = page.locator('[data-testid="palette-icon-add"]')
  await expectPreviewFollows(page, add, 'rail New Function')
  await dropAndExpectNoPreview(page, 'rail New Function')

  await expectPreviewFollows(page, add, 'rail New Function')
  await cancelAndExpectNoPreview(page, 'rail New Function')
})
