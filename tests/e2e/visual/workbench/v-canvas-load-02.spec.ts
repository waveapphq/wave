/**
 * V-CANVAS-LOAD-02: Viewport Centered on Start Node for Blank/Draft Workflows
 *
 * Design Decisions: REQ-3.1.1.12.2, CANVAS-29 to CANVAS-34
 * REQ: REQ-3.1.1.12 (Workbench Loading Experience)
 *
 * Pass Criteria:
 * 1. Viewport centered on Start node + onboarding for blank canvas
 * 2. Start node visible in center area of canvas viewport
 * 3. Onboarding placeholder visible below start node
 * 4. No panned-away canvas on initial load
 * 5. Draft restoration opens at the stored view: same zoom and pan, no refit (REQ-3.1.1.12.2)
 */

import { test, expect, type Page } from '../../helpers/playwright-fixtures'
import {
  dragPaletteItemToCanvas,
  readViewport,
  waitForCanvasEmptyState,
  waitForCanvasLoad,
  waitForCanvasReady,
  zoomCanvasTo,
} from '../../helpers/canvas'

const DRAFT_STORAGE_KEY = 'wave-workbench-draft'

/**
 * Helper to ensure a clean workbench state by clearing all localStorage
 * from a non-workbench page and intercepting session recovery to prevent
 * stale sessions from interfering with canvas readiness.
 */
async function ensureCleanState(page: Page): Promise<void> {
  await page.goto('/tests')
  await page.evaluate(() => localStorage.clear())
  // Intercept session recovery API to prevent stale sessions from triggering
  // a failed test load that blocks canvas readiness
  await page.route('**/workbench/session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: null }) })
  )
}

test.describe('V-CANVAS-LOAD-02: Viewport Centering', () => {
  test.beforeEach(async ({ page }) => {
    await ensureCleanState(page)
  })

  // ==========================================================================
  // Blank Canvas Centering
  // ==========================================================================

  test('V-CANVAS-LOAD-02-S1: start node visible and centered on blank canvas', async ({ page }) => {
    // Per REQ-3.1.1.12.2: Viewport centers on Start node area for fresh workbench
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasReady(page)
    await waitForCanvasEmptyState(page)

    const canvas = page.locator('[data-testid="workflow-canvas"]')
    const startNode = page.locator('[data-testid="start-node"]')

    const canvasBox = await canvas.boundingBox()
    const startBox = await startNode.boundingBox()

    expect(canvasBox, 'Canvas should have bounding box').not.toBeNull()
    expect(startBox, 'Start node should have bounding box').not.toBeNull()

    // Start node should be horizontally near center of canvas
    const canvasCenterX = canvasBox!.x + canvasBox!.width / 2
    const startCenterX = startBox!.x + startBox!.width / 2
    const horizontalOffset = Math.abs(canvasCenterX - startCenterX)

    expect(
      horizontalOffset,
      'Start node should be horizontally centered (within 100px tolerance)'
    ).toBeLessThan(100)
  })

  test('V-CANVAS-LOAD-02-S2: onboarding placeholder visible below start node', async ({ page }) => {
    // Per REQ-3.1.1.12.2: Onboarding placeholder visible within viewport
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasReady(page)
    await waitForCanvasEmptyState(page)

    const startNode = page.locator('[data-testid="start-node"]')
    const placeholder = page.locator('[data-testid="onboarding-placeholder"]')

    await expect(startNode, 'Start node should be visible').toBeVisible()
    await expect(placeholder, 'Onboarding placeholder should be visible').toBeVisible()

    // Placeholder should be below start node
    const startBox = await startNode.boundingBox()
    const placeholderBox = await placeholder.boundingBox()

    expect(startBox, 'Start node should have bounding box').not.toBeNull()
    expect(placeholderBox, 'Placeholder should have bounding box').not.toBeNull()

    expect(
      placeholderBox!.y,
      'Placeholder should be below start node'
    ).toBeGreaterThan(startBox!.y)
  })

  test('V-CANVAS-LOAD-02-S3: ghost connector visible between start and placeholder', async ({ page }) => {
    // Per CANVAS-31: Dashed ghost connector between Start node and onboarding
    // The ghost connector is a React Flow edge (smoothstep with dashed stroke),
    // not a standalone component - use React Flow's edge selector
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasReady(page)
    await waitForCanvasEmptyState(page)

    const ghostEdge = page.locator('.react-flow__edge[data-id="ghost-edge"]')
    // Per CANVAS-248: Start and the placeholder share center x 0, so the edge is a vertical line with a 0 px wide box.
    const path = ghostEdge.locator('path.react-flow__edge-path')
    await expect(path, 'Ghost edge path should be drawn').toHaveCount(1)
    const d = (await path.getAttribute('d')) ?? ''
    const numbers = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)
    expect(numbers.length, `Ghost edge path should have points: ${d}`).toBeGreaterThanOrEqual(4)
    const startX = numbers[0]
    const endX = numbers[numbers.length - 2]
    expect(Math.abs(endX - startX), `Ghost edge should be vertical: ${d}`).toBeLessThanOrEqual(1)
    expect(numbers[numbers.length - 1] - numbers[1], `Ghost edge should run down to the placeholder: ${d}`).toBeGreaterThan(0)
  })

  test('V-CANVAS-LOAD-02-S4: start node in upper portion of canvas viewport', async ({ page }) => {
    // Per REQ-3.1.1.12.2: Users see workflow entry point without needing to pan
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasReady(page)
    await waitForCanvasEmptyState(page)

    const canvas = page.locator('[data-testid="workflow-canvas"]')
    const startNode = page.locator('[data-testid="start-node"]')

    const canvasBox = await canvas.boundingBox()
    const startBox = await startNode.boundingBox()

    expect(canvasBox, 'Canvas should have bounding box').not.toBeNull()
    expect(startBox, 'Start node should have bounding box').not.toBeNull()

    // Start node should be in upper half of canvas (not bottom)
    const canvasMidY = canvasBox!.y + canvasBox!.height / 2
    expect(
      startBox!.y,
      'Start node should be in upper half of canvas'
    ).toBeLessThan(canvasMidY)
  })

  test('V-CANVAS-LOAD-02-S5: entire onboarding group visible without scrolling', async ({ page }) => {
    // Per REQ-3.1.1.12.2: Viewport encompasses start node, ghost connector,
    // and placeholder block within visible area with comfortable padding
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasReady(page)
    await waitForCanvasEmptyState(page)

    const canvas = page.locator('[data-testid="workflow-canvas"]')
    const startNode = page.locator('[data-testid="start-node"]')
    const placeholder = page.locator('[data-testid="onboarding-placeholder"]')

    const canvasBox = await canvas.boundingBox()
    const startBox = await startNode.boundingBox()
    const placeholderBox = await placeholder.boundingBox()

    expect(canvasBox).not.toBeNull()
    expect(startBox).not.toBeNull()
    expect(placeholderBox).not.toBeNull()

    // Start node should be within canvas bounds
    expect(startBox!.x, 'Start node left within canvas').toBeGreaterThanOrEqual(canvasBox!.x)
    expect(startBox!.y, 'Start node top within canvas').toBeGreaterThanOrEqual(canvasBox!.y)

    // Placeholder bottom should be within canvas bounds
    const placeholderBottom = placeholderBox!.y + placeholderBox!.height
    const canvasBottom = canvasBox!.y + canvasBox!.height
    expect(
      placeholderBottom,
      'Placeholder bottom should be within canvas viewport'
    ).toBeLessThanOrEqual(canvasBottom)
  })

  // ==========================================================================
  // Draft Viewport Restoration
  // ==========================================================================

  test('V-CANVAS-LOAD-02-S6: draft restoration preserves saved viewport position', async ({ page }) => {
    // Per REQ-3.1.1.12.2: For draft restoration, saved viewport position is restored exactly

    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasReady(page)
    await waitForCanvasEmptyState(page)

    // Expand palette and add a block to create a dirty draft
    const palette = page.locator('[data-testid="block-palette"]')
    const state = await palette.getAttribute('data-state')
    if (state === 'collapsed') {
      await page.locator('[data-testid="palette-expand-button"]').click()
    }
    await expect(palette).toHaveAttribute('data-state', 'expanded')

    const searchInput = page.locator('[data-testid="palette-search-input"]')
    await searchInput.fill('http')

    const canvas = page.locator('[data-testid="workflow-canvas"]')
    const canvasBox = await canvas.boundingBox()
    await dragPaletteItemToCanvas(page, 'http', { x: canvasBox!.width / 2, y: canvasBox!.height / 2 })

    // Wait for draft auto-save
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key), DRAFT_STORAGE_KEY), {
        message: 'the draft write landed',
      })
      .not.toBeNull()

    // Verify draft exists
    const draft = await page.evaluate(
      (key) => localStorage.getItem(key),
      DRAFT_STORAGE_KEY
    )
    expect(draft, 'Draft should exist after adding block').not.toBeNull()

    // Leave the canvas at a view a fit would not choose, and let the draft store it
    await zoomCanvasTo(page, 0.6)
    const viewBefore = await readViewport(page)
    await expect
      .poll(
        async () => {
          const stored = await page.evaluate((key) => localStorage.getItem(key), DRAFT_STORAGE_KEY)
          return stored ? (JSON.parse(stored).viewport?.zoom as number | undefined) : undefined
        },
        { message: 'the draft stores the zoomed view' },
      )
      .toBeCloseTo(0.6, 2)

    // Get a workflow node position for comparison, and the canvas box it sits in
    const canvasBefore = await canvas.boundingBox()
    const nodeLocator = page.locator('[data-testid^="workflow-node-"][data-nodetype]').first()
    const nodeBefore = await nodeLocator.boundingBox()
    expect(nodeBefore, 'Node should have bounding box').not.toBeNull()

    // Navigate away and return
    await page.goto('/tests')
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await waitForCanvasReady(page)

    // The restore opens at the stored view, with no refit
    const viewAfter = await readViewport(page)
    expect(viewAfter.zoom, 'zoom is the stored one').toBeCloseTo(viewBefore.zoom, 2)
    expect(Math.abs(viewAfter.x - viewBefore.x), 'pan X is the stored one').toBeLessThanOrEqual(2)
    expect(Math.abs(viewAfter.y - viewBefore.y), 'pan Y is the stored one').toBeLessThanOrEqual(2)

    const nodeAfter = await nodeLocator.boundingBox()
    expect(nodeAfter, 'Node should have bounding box after restoration').not.toBeNull()
    // Measured inside the canvas: the Tools Palette may be expanded before and collapsed after.
    const canvasAfter = await canvas.boundingBox()
    const shiftX = nodeAfter!.x - canvasAfter!.x - (nodeBefore!.x - canvasBefore!.x)
    const shiftY = nodeAfter!.y - canvasAfter!.y - (nodeBefore!.y - canvasBefore!.y)
    expect(Math.abs(shiftX), 'Node X is where it was left').toBeLessThanOrEqual(4)
    expect(Math.abs(shiftY), 'Node Y is where it was left').toBeLessThanOrEqual(4)
  })
})
