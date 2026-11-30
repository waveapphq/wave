/** V-CANVAS-RB-S1 to S5: rubber-band selection and chain select (REQ-4.2.5). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import {
  dragPaletteItemToCanvas,
  waitForCanvasBoxStable,
  waitForCanvasLoad,
  waitForViewportSettled,
} from '../../helpers/canvas'
import { BACKEND_PORT, BACKEND_URL } from '../../helpers/config'
import { logNode, openTest, startEdge } from '../../helpers/fn-seed'

const A = 'rb-chain-a'
const B = 'rb-chain-b'
const C = 'rb-chain-c'
const D = 'rb-chain-d'
const ALONE = 'rb-alone'

let chainTestId = ''

test.describe('V-CANVAS-RB: Rubber-Band Selection & Chain Select', () => {
  test.beforeAll(async ({ request }) => {
    const resp = await request.post(`${BACKEND_URL}/tests`, {
      data: {
        name: `V-CANVAS-RB chain ${Date.now()}`,
        version: '1.0.0',
        workflow: {
          nodes: [
            logNode(A, 'A', '"a"', { x: -60, y: 140 }),
            logNode(B, 'B', '"b"', { x: -60, y: 280 }),
            logNode(C, 'C', '"c"', { x: -60, y: 420 }),
            logNode(D, 'D', '"d"', { x: -60, y: 560 }),
            logNode(ALONE, 'Alone', '"alone"', { x: 260, y: 280 }),
          ],
          edges: [
            startEdge(A),
            { id: 'rb-a-b', source: A, target: B },
            { id: 'rb-b-c', source: B, target: C },
            { id: 'rb-c-d', source: C, target: D },
          ],
        },
        variables: {},
      },
    })
    expect(resp.ok(), `POST /tests: ${resp.status()} ${await resp.text()}`).toBeTruthy()
    chainTestId = (await resp.json()).data.id
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => {})
    await request.delete(`${BACKEND_URL}/tests/${chainTestId}`).catch(() => {})
  })

  test.beforeEach(async ({ page }) => {
    // Clear workbench session and localStorage for fresh state
    await page.request.delete(`http://localhost:${BACKEND_PORT}/workbench/session`).catch(() => {})
    await page.goto('/')
    await page.evaluate(() => localStorage.clear())
  })

  // Helper to expand palette and search
  async function setupPalette(page: Page) {
    const palette = page.locator('[data-testid="block-palette"]')
    const state = await palette.getAttribute('data-state')
    if (state === 'collapsed') {
      await page.locator('[data-testid="palette-expand-button"]').click()
      await expect(palette).toHaveAttribute('data-state', 'expanded')
    }
  }

  // Helper to add a workflow node at a specific canvas position (relative to workflow-canvas)
  async function addNodeAt(page: Page, searchTerm: string, x: number, y: number) {
    await setupPalette(page)

    const searchInput = page.locator('[data-testid="palette-search-input"]')
    await searchInput.fill(searchTerm)
    await page.waitForTimeout(100)

    const testIdMap: Record<string, string> = {
      'http': 'palette-item-http-client',
      'sql': 'palette-item-sql-client',
      'if': 'palette-item-if-else',
      'shell script': 'palette-item-shell-script',
      'for': 'palette-item-for',
    }

    const testId = testIdMap[searchTerm] ?? `palette-item-${searchTerm}`
    await dragPaletteItemToCanvas(page, { term: searchTerm, testId }, { x, y })
  }

  // Helper to get selected node count
  async function getSelectedNodeCount(page: Page): Promise<number> {
    return page.locator('[data-testid^="workflow-node-"][data-nodetype][data-selected="true"]').count()
  }

  // Helper to click React Flow pane to deselect all
  async function clickPane(page: Page) {
    const pane = page.locator('.react-flow__pane')
    const paneBox = await pane.boundingBox()
    expect(paneBox, 'the canvas pane has a box').not.toBeNull()
    // Click in upper-left area of pane (away from nodes which are typically centered)
    await page.mouse.click(paneBox!.x + 20, paneBox!.y + 20)
    await page.waitForTimeout(100)
  }

  const nodeOf = (page: Page, id: string): Locator => page.locator(`[data-testid="workflow-node-${id}"]`)

  /** Open the seeded chain A to D, with one Block no link reaches beside it. */
  async function openChain(page: Page): Promise<void> {
    await page.setViewportSize({ width: 1280, height: 900 })
    await openTest(page, chainTestId)
    await page.locator('button[aria-label="Collapse Variable Manager"]').click()
    await expect(page.locator('[data-testid="variable-manager"]')).toHaveAttribute('data-state', 'collapsed')
    await waitForCanvasBoxStable(page)
    await page.locator('.react-flow__controls-fitview').click()
    await waitForViewportSettled(page)

    for (const [source, target] of [['start-node', A], [A, B], [B, C], [C, D]]) {
      await expect(
        page.getByRole('group', { name: `Edge from ${source} to ${target}`, exact: true }),
      ).toHaveCount(1)
    }
    await expect(page.locator('.react-flow__edge'), 'Alone has no link').toHaveCount(4)
  }

  /** One real Shift+click on a Block; returns once the canvas has handled it. */
  async function shiftClick(page: Page, id: string): Promise<void> {
    const box = await nodeOf(page, id).boundingBox()
    expect(box, `${id} is on the canvas`).not.toBeNull()
    await page.keyboard.down('Shift')
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
    await page.keyboard.up('Shift')
    // Chain select runs in the frame after the click.
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
  }

  /** Exactly these Blocks are selected. */
  async function expectSelected(page: Page, ids: string[], message: string): Promise<void> {
    for (const id of ids) {
      await expect(nodeOf(page, id), `${message}: ${id}`).toHaveAttribute('data-selected', 'true')
    }
    await expect(
      page.locator('[data-testid^="workflow-node-"][data-nodetype][data-selected="true"]'),
      message,
    ).toHaveCount(ids.length)
  }

  test('V-CANVAS-RB-S1: Shift+drag draws visible selection rectangle', async ({ page }) => {
    // Holding Shift while dragging on canvas background draws a
    // visible selection rectangle. Regular drag (without Shift) pans the canvas.
    await page.goto('/workbench')
    await waitForCanvasLoad(page)

    // Get the React Flow pane (the actual draggable area, not the outer wrapper)
    const pane = page.locator('.react-flow__pane')
    const paneBox = await pane.boundingBox()
    expect(paneBox, 'React Flow pane should have a bounding box').not.toBeNull()

    // Perform Shift+drag within the React Flow pane
    // Start from upper-left area and drag to lower-right
    const startX = paneBox!.x + 50
    const startY = paneBox!.y + 50
    const endX = paneBox!.x + paneBox!.width * 0.7
    const endY = paneBox!.y + paneBox!.height * 0.7

    await page.keyboard.down('Shift')
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    // Move in steps so React Flow can detect the drag and render selection box
    await page.mouse.move(endX, endY, { steps: 20 })

    // While dragging with Shift, React Flow renders the .react-flow__selection element
    const selectionBox = page.locator('.react-flow__selection')
    await expect(selectionBox, 'Selection rectangle should be visible during Shift+drag').toBeVisible({ timeout: 3000 })

    await page.mouse.up()
    await page.keyboard.up('Shift')
    await page.waitForTimeout(100)
  })

  test('V-CANVAS-RB-S2: Shift+drag selects all nodes within rectangle (additive)', async ({ page }) => {
    // Shift+drag selects all nodes whose bounding boxes intersect
    // the selection rectangle. Selection is additive.
    await page.goto('/workbench')
    await waitForCanvasLoad(page)

    const canvas = page.locator('[data-testid="workflow-canvas"]')
    const canvasBox = await canvas.boundingBox()
    expect(canvasBox).not.toBeNull()

    // Add two nodes at positions that will be within the rubber-band rectangle
    await addNodeAt(page, 'http', canvasBox!.width * 0.4, canvasBox!.height * 0.5)
    await addNodeAt(page, 'shell script', canvasBox!.width * 0.6, canvasBox!.height * 0.5)

    const workflowNodes = page.locator('[data-testid^="workflow-node-"][data-nodetype]')
    const nodeCount = await workflowNodes.count()
    expect(nodeCount, 'Should have at least 2 workflow nodes').toBeGreaterThanOrEqual(2)

    // Click pane to deselect all
    await clickPane(page)

    // Verify no nodes selected
    const selectedBefore = await getSelectedNodeCount(page)
    expect(selectedBefore, 'No nodes should be selected initially').toBe(0)

    // Shift+drag a large rectangle covering the entire pane to select all nodes
    const pane = page.locator('.react-flow__pane')
    const paneBox = await pane.boundingBox()
    expect(paneBox).not.toBeNull()

    const startX = paneBox!.x + 10
    const startY = paneBox!.y + 10
    const endX = paneBox!.x + paneBox!.width - 10
    const endY = paneBox!.y + paneBox!.height - 10

    await page.keyboard.down('Shift')
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(endX, endY, { steps: 20 })
    await page.mouse.up()
    await page.keyboard.up('Shift')
    await page.waitForTimeout(300)

    // All workflow nodes should be selected
    const selectedAfter = await getSelectedNodeCount(page)
    expect(selectedAfter, 'All workflow nodes should be selected after rubber-band').toBe(nodeCount)
  })

  test('V-CANVAS-RB-S3: Shift+click on connected node selects shortest chain', async ({ page }) => {
    await openChain(page)
    await nodeOf(page, A).click()
    await expectSelected(page, [A], 'a plain click selects A')

    await shiftClick(page, C)
    await expectSelected(page, [A, B, C], 'Shift+click on C selects the chain from A to C')
  })

  test('V-CANVAS-RB-S4: Shift+click chain select is additive', async ({ page }) => {
    await openChain(page)
    await nodeOf(page, A).click()
    await expectSelected(page, [A], 'a plain click selects A')

    await shiftClick(page, B)
    await expectSelected(page, [A, B], 'Shift+click on B keeps A and adds B')

    await shiftClick(page, D)
    await expectSelected(page, [A, B, C, D], 'Shift+click on D keeps A and B and adds C and D')
  })

  test('V-CANVAS-RB-S5: Shift+click no-op when no selection or unconnected', async ({ page }) => {
    await openChain(page)
    await expectSelected(page, [], 'nothing is selected at first')

    await shiftClick(page, A)
    await expectSelected(page, [], 'Shift+click with no selection selects nothing')

    await nodeOf(page, A).click()
    await expectSelected(page, [A], 'a plain click selects A')

    await shiftClick(page, ALONE)
    await expectSelected(page, [A], 'Shift+click on an unconnected Block changes nothing')
  })
})
