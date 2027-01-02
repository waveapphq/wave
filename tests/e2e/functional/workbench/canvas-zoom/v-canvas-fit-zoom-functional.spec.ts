/** V-CANVAS-FIT-ZOOM: every Fit View gives the one framing, and Zoom Out stops at 25 percent (REQ-3.1.1.1). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { readViewport, waitForViewportSettled, type CanvasViewport } from '../../../helpers/canvas'
import { createValidTest, logNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { randomUUID } from 'node:crypto'

const IDS = ['fit-1', 'fit-2', 'fit-3', 'fit-4', 'fit-5', 'fit-6']
let testId = ''

test.beforeAll(async ({ request }) => {
  const nodes = IDS.map((id, index) =>
    logNode(id, `Step ${index + 1}`, `'step ${index + 1}'`, { x: 120 + (index % 2) * 320, y: 100 + Math.floor(index / 2) * 160 }),
  )
  testId = await createValidTest(request, {
    name: `V-CANVAS-FIT-ZOOM ${Date.now()}-${randomUUID().slice(0, 4)}`,
    nodes,
    edges: [
      startEdge(IDS[0]),
      ...IDS.slice(1).map((id, index) => ({ id: `e-fit-${index}`, source: IDS[index], target: id })),
    ],
  })
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
})

function isSameView(actual: CanvasViewport, expected: CanvasViewport): boolean {
  return (
    Math.abs(actual.x - expected.x) <= 1 &&
    Math.abs(actual.y - expected.y) <= 1 &&
    Math.abs(actual.zoom - expected.zoom) <= 0.002
  )
}

function expectSameView(actual: CanvasViewport, expected: CanvasViewport, what: string): void {
  const same = isSameView(actual, expected)
  expect(same, `${what} gives the view of a load: ${JSON.stringify({ actual, expected })}`).toBe(true)
}

/** Pan the canvas by dragging an empty spot of the pane, so a fit has something to undo. */
async function panAway(page: Page): Promise<void> {
  const pane = await page.locator('[data-testid="workflow-canvas"] .react-flow__pane').boundingBox()
  expect(pane, 'the pane has a box').toBeTruthy()
  const x = pane!.x + pane!.width - 40
  const y = pane!.y + 40
  const before = await readViewport(page)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 120, y + 90, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => (await readViewport(page)).x, { message: 'the pane drag pans the canvas' }).not.toBe(before.x)
}

/** The menu Fit View is a store request that starts frames later and then animates, so wait for its view to land. */
async function menuFitView(page: Page, expected: CanvasViewport): Promise<void> {
  const pane = await page.locator('[data-testid="workflow-canvas"] .react-flow__pane').boundingBox()
  await page.mouse.click(pane!.x + pane!.width - 40, pane!.y + 40, { button: 'right' })
  const menu = page.locator('[role="menu"]')
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Fit View' }).click()
  await expect(menu).toHaveCount(0)
  await expect
    .poll(async () => isSameView(await readViewport(page), expected), {
      message: 'the canvas menu Fit View gives the view of a load',
    })
    .toBe(true)
  await waitForViewportSettled(page)
}

test('the zoom controls Fit View and the canvas menu Fit View give the view of a load; Zoom Out stops at 25 percent', async ({
  page,
}) => {
  await openTest(page, testId)
  const loaded = await readViewport(page)

  await panAway(page)
  await page.getByRole('button', { name: 'Fit View', exact: true }).click()
  await waitForViewportSettled(page)
  expectSameView(await readViewport(page), loaded, 'the zoom controls Fit View')

  await panAway(page)
  await menuFitView(page, loaded)
  expectSameView(await readViewport(page), loaded, 'the canvas menu Fit View')

  const zoomOut = page.getByRole('button', { name: 'Zoom Out', exact: true })
  for (let press = 0; press < 12 && (await zoomOut.isEnabled()); press += 1) {
    await zoomOut.click()
    await waitForViewportSettled(page)
  }
  await expect(zoomOut, 'Zoom Out disables at its floor').toBeDisabled()
  expect((await readViewport(page)).zoom, 'the floor is 25 percent').toBeCloseTo(0.25, 3)
})
