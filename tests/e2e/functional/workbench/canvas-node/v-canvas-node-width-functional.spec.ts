/** V-CANVAS-NODE-WIDTH: a Block placed by hand starts and saves 240 px wide; an unsized saved Block keeps its minimum (REQ-3.1.1.1). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import {
  dragPaletteItemToCanvas,
  dragSourceToCanvas,
  expandPalette,
  readViewport,
  waitForViewportSettled,
  zoomCanvasTo,
  type PaletteDragSpec,
} from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import {
  createValidTest,
  localFunctionNode,
  logNode,
  openTest,
  publishLibraryFunction,
  startEdge,
} from '../../../helpers/fn-seed'
import { deleteLibraryFunction, storedNode } from '../../../helpers/entry-behavior'
import { egressHandle, flowBoxOf, handleCenterX, nodeFlowBox, type FlowBox } from '../../../helpers/flow-geometry'
import { setStringParam } from '../../../helpers/param-config'
import { canvasBlockIds, configSheet, dropBelowStart, dropLibraryFunctionBelow, saveTest } from '../../../helpers/workbench'
import { randomUUID } from 'node:crypto'

const POPOVER = '[data-testid="quick-add-popover"]'
const HELM: ReadonlyArray<{ name: string; spec: PaletteDragSpec }> = [
  { name: 'Helm Upgrade', spec: { term: 'Helm Upgrade', testId: 'palette-item-helm-upgrade' } },
  { name: 'Helm Rollback', spec: { term: 'Helm Rollback', testId: 'palette-item-helm-rollback' } },
  { name: 'Helm Uninstall', spec: { term: 'Helm Uninstall', testId: 'palette-item-helm-uninstall' } },
]

const card = (page: Page, id: string): Locator => page.locator(`[data-testid="workflow-node-${id}"]`)

async function cleanUp(request: APIRequestContext, testId: string): Promise<void> {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
}

/** The Block ids added since `before`; exactly one is expected. */
async function addedBlock(page: Page, before: string[]): Promise<string> {
  const added = (await canvasBlockIds(page)).filter((id) => !before.includes(id))
  expect(added, 'exactly one Block was added').toHaveLength(1)
  return added[0]
}

/** Drop a drag source just below an output dot, so the new Block links from it. */
async function dropSourceBelow(page: Page, source: Locator, dot: Locator): Promise<string> {
  const anchor = await dot.boundingBox()
  const canvas = await page.locator('[data-testid="workflow-canvas"]').boundingBox()
  expect(anchor && canvas, 'the dot and the canvas have boxes').toBeTruthy()
  const before = await canvasBlockIds(page)
  await dragSourceToCanvas(page, source, {
    x: anchor!.x + anchor!.width / 2 - canvas!.x,
    y: anchor!.y + anchor!.height + 24 - canvas!.y,
  })
  return addedBlock(page, before)
}

/** Set a Log's Message through its settings, so the Test saves. */
async function setLogMessage(page: Page, id: string, message: string): Promise<void> {
  await card(page, id).locator('[data-testid="node-configure"]').dispatchEvent('click')
  const sheet = configSheet(page)
  await expect(sheet).toBeVisible({ timeout: 10_000 })
  await setStringParam(sheet, page, 'message', message)
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(sheet).toHaveCount(0, { timeout: 5_000 })
}

/** The name label is shown whole, not cut with an ellipsis. */
async function expectNameWhole(page: Page, id: string, name: string): Promise<void> {
  const label = card(page, id).getByText(name, { exact: true })
  await expect(label).toBeVisible()
  const fits = await label.evaluate((el) => el.scrollWidth <= el.clientWidth)
  expect(fits, `${name} shows whole`).toBe(true)
}

/** The part of the canvas on screen, in flow coordinates. */
async function visibleCanvas(page: Page): Promise<FlowBox> {
  return flowBoxOf(page.locator('[data-testid="workflow-canvas"] .react-flow__pane'))
}

/** Whether `box` lies wholly inside `view`, within 1 px. */
function inside(box: FlowBox, view: FlowBox): boolean {
  return (
    box.x >= view.x - 1 &&
    box.y >= view.y - 1 &&
    box.x + box.width <= view.x + view.width + 1 &&
    box.y + box.height <= view.y + view.height + 1
  )
}

/** Pan the canvas by (dx, dy) screen px, dragging from a spot of the pane that no node or control covers. */
async function panCanvasBy(page: Page, dx: number, dy: number): Promise<void> {
  if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return
  const pane = await page.locator('[data-testid="workflow-canvas"] .react-flow__pane').boundingBox()
  expect(pane, 'the pane has a box').toBeTruthy()
  const from = await page.evaluate((box) => {
    for (let fy = 0.15; fy < 0.95; fy += 0.1) {
      for (let fx = 0.05; fx < 0.95; fx += 0.05) {
        const x = box.x + box.width * fx
        const y = box.y + box.height * fy
        if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y }
      }
    }
    return null
  }, pane!)
  expect(from, 'the pane has an empty spot to drag').toBeTruthy()
  const before = await readViewport(page)
  await page.mouse.move(from!.x, from!.y)
  await page.mouse.down()
  await page.mouse.move(from!.x + dx, from!.y + dy, { steps: 12 })
  await page.mouse.up()
  await expect
    .poll(async () => {
      const now = await readViewport(page)
      return now.x !== before.x || now.y !== before.y
    }, { message: 'the pane drag pans the canvas' })
    .toBe(true)
  await waitForViewportSettled(page)
}

test.describe('V-CANVAS-NODE-WIDTH: creation width', () => {
  let testId = ''
  let functionId = ''

  test.afterEach(async ({ request }) => {
    await cleanUp(request, testId)
    if (functionId) await deleteLibraryFunction(request, functionId)
    testId = ''
    functionId = ''
  })

  test('palette drop, Quick Insert, a new Local Function and a Function Library drop draw and save 240 px', async ({
    page,
    request,
  }) => {
    const fn = await publishLibraryFunction(request, {
      name: `width_lib_${randomUUID().slice(0, 6)}`,
      workflow: { nodes: [logNode('lib-log', 'Lib Log', "'lib'")], edges: [startEdge('lib-log')] },
    })
    functionId = fn.functionId
    testId = await createValidTest(request, { name: `V-CANVAS-NODE-WIDTH ${Date.now()}-${randomUUID().slice(0, 4)}`, nodes: [] })
    await openTest(page, testId)
    await expandPalette(page)
    // Zoomed out so the chain of four Blocks below Start stays on screen; widths are read in canvas px.
    await zoomCanvasTo(page, 0.6)

    const dropped = await dropBelowStart(page, 'log')
    await expect(card(page, dropped), 'a palette drop draws 240 px').toHaveCSS('width', '240px')

    const beforeQuick = await canvasBlockIds(page)
    await card(page, dropped).locator(`[data-testid="workflow-node-body-${dropped}"]`).dispatchEvent('click')
    await page.keyboard.press('Control+Space')
    await expect(page.locator(POPOVER)).toBeVisible({ timeout: 5_000 })
    await page.locator(`${POPOVER} input`).fill('log')
    await page.keyboard.press('Enter')
    await expect(page.locator(POPOVER)).toHaveCount(0)
    const quick = await addedBlock(page, beforeQuick)
    await expect(card(page, quick), 'a Quick Insert Block draws 240 px').toHaveCSS('width', '240px')

    const library = await dropLibraryFunctionBelow(
      page,
      fn.name,
      card(page, quick).locator('[data-testid="handle-output"]'),
    )
    await expect(card(page, library), 'a Function Library drop draws 240 px').toHaveCSS('width', '240px')

    const local = await dropSourceBelow(
      page,
      page.locator('[data-testid="palette-new-block-button"]'),
      card(page, library).locator('[data-testid="handle-output"]'),
    )
    await expect(card(page, local), 'a new Local Function draws 240 px').toHaveCSS('width', '240px')

    await setLogMessage(page, dropped, 'dropped')
    await setLogMessage(page, quick, 'quick')
    await saveTest(page)
    for (const [what, id] of [
      ['palette drop', dropped],
      ['Quick Insert', quick],
      ['Function Library drop', library],
      ['new Local Function', local],
    ] as const) {
      expect((await storedNode(request, testId, id)).width, `the ${what} saves width 240`).toBe(240)
    }
  })

  test('Quick Insert under a Block near the right edge brings the whole 240 px Block into view', async ({
    page,
    request,
  }) => {
    testId = await createValidTest(request, {
      name: `V-CANVAS-NODE-WIDTH edge ${Date.now()}-${randomUUID().slice(0, 4)}`,
      nodes: [logNode('edge-anchor', 'Anchor', "'anchor'", { x: 0, y: 140 })],
      edges: [startEdge('edge-anchor')],
    })
    await openTest(page, testId)
    await zoomCanvasTo(page, 1)

    // Output 100 px from the right edge: a centered 240 px Block overflows by 20 px, a 200 px one fits.
    const view = await visibleCanvas(page)
    const handleX = await handleCenterX(egressHandle(page, 'edge-anchor'))
    const anchorBox = await nodeFlowBox(page, 'edge-anchor')
    await panCanvasBy(page, view.x + view.width - handleX - 100, 120 - (anchorBox.y - view.y))
    const panned = await visibleCanvas(page)
    const gap = panned.x + panned.width - (await handleCenterX(egressHandle(page, 'edge-anchor')))
    expect(Math.abs(gap - 100), `the anchor's output sits 100 px left of the right edge: ${gap}`).toBeLessThanOrEqual(10)
    expect(inside(await nodeFlowBox(page, 'edge-anchor'), panned), 'the anchor is wholly on screen').toBe(true)

    const before = await canvasBlockIds(page)
    await card(page, 'edge-anchor').locator('[data-testid="workflow-node-body-edge-anchor"]').dispatchEvent('click')
    await page.keyboard.press('Control+Space')
    await expect(page.locator(POPOVER)).toBeVisible({ timeout: 5_000 })
    await page.locator(`${POPOVER} input`).fill('log')
    await page.keyboard.press('Enter')
    await expect(page.locator(POPOVER)).toHaveCount(0)
    const added = await addedBlock(page, before)
    await expect(card(page, added), 'the Quick Insert Block draws 240 px').toHaveCSS('width', '240px')
    await expect
      .poll(async () => inside(await nodeFlowBox(page, added), await visibleCanvas(page)), {
        message: 'the canvas moves so the whole new Block is on screen',
        timeout: 3_000,
      })
      .toBe(true)
  })

  test('Helm Upgrade, Helm Rollback and Helm Uninstall drop with their names whole', async ({ page, request }) => {
    testId = await createValidTest(request, { name: `V-CANVAS-NODE-WIDTH helm ${Date.now()}-${randomUUID().slice(0, 4)}`, nodes: [] })
    await openTest(page, testId)
    await expandPalette(page)
    await zoomCanvasTo(page, 1)
    const canvas = await page.locator('[data-testid="workflow-canvas"]').boundingBox()
    expect(canvas, 'the canvas has a box').toBeTruthy()

    for (const [index, helm] of HELM.entries()) {
      const before = await canvasBlockIds(page)
      await dragPaletteItemToCanvas(page, helm.spec, { x: canvas!.width - 300, y: 60 + index * 140 })
      const id = await addedBlock(page, before)
      await expect(card(page, id), `${helm.name} draws 240 px`).toHaveCSS('width', '240px')
      await expectNameWhole(page, id, helm.name)
    }
  })
})

test.describe('V-CANVAS-NODE-WIDTH: a saved Block with no stored width', () => {
  let testId = ''

  test.beforeAll(async ({ request }) => {
    testId = await createValidTest(request, {
      name: `V-CANVAS-NODE-WIDTH unsized ${Date.now()}-${randomUUID().slice(0, 4)}`,
      nodes: [
        logNode('unsized-log', 'Log', "'unsized'", { x: 200, y: 120 }),
        localFunctionNode(
          'unsized-fn',
          'Function',
          { nodes: [logNode('unsized-inner', 'Inner', "'inner'")], edges: [startEdge('unsized-inner')] },
          { x: 200, y: 280 },
        ),
      ],
      edges: [startEdge('unsized-log'), { id: 'e-unsized', source: 'unsized-log', target: 'unsized-fn' }],
    })
  })

  test.afterAll(async ({ request }) => {
    await cleanUp(request, testId)
  })

  test('guard: draws at its minimum, 160 px for a Block and 192 px for a Function', async ({ page, request }) => {
    expect((await storedNode(request, testId, 'unsized-log')).width, 'the Log stores no width').toBeUndefined()
    expect((await storedNode(request, testId, 'unsized-fn')).width, 'the Function stores no width').toBeUndefined()
    await openTest(page, testId)
    await expect(card(page, 'unsized-log')).toHaveCSS('width', '160px')
    await expect(card(page, 'unsized-fn')).toHaveCSS('width', '192px')
  })
})
