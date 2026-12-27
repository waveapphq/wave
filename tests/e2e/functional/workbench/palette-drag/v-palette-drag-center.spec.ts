/** V-PALETTE-DRAG-CENTER: a Block dragged from the palette has its center at the pointer, in the preview and after the drop (REQ-3.1.1.1). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import {
  canvasPagePoint,
  expandPalette,
  holdDragAt,
  moveHeldDrag,
  releaseHeldDrag,
  waitForCanvasBoxStable,
  zoomCanvasTo,
} from '../../../helpers/canvas'
import { seedName } from '../../../helpers/console-seed'
import { cleanUp } from '../../../helpers/fn-block'
import { createValidTest, openTest } from '../../../helpers/fn-seed'
import { canvasBlockIds } from '../../../helpers/workbench'

/** How far a center may be from the pointer, in screen px. */
const NEAR = 4

const tests: string[] = []

test.afterAll(async ({ request }) => {
  await cleanUp(request, tests)
})

const centerOf = (locator: Locator): Promise<{ x: number; y: number }> =>
  locator.evaluate((el) => {
    const box = el.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  })

async function expectCenterAt(locator: Locator, point: { x: number; y: number }, what: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const center = await centerOf(locator)
        return Math.max(Math.abs(center.x - point.x), Math.abs(center.y - point.y))
      },
      { message: `${what} has its center at the pointer` },
    )
    .toBeLessThanOrEqual(NEAR)
}

/** Open the collapsed strip's flyout of `kind`. */
async function openFlyout(page: Page, kind: 'controls' | 'plugins'): Promise<Locator> {
  await page.getByTestId(`palette-icon-${kind}`).click()
  const flyout = page.getByTestId(`palette-flyout-${kind}`)
  await expect(flyout).toBeVisible()
  return flyout
}

async function collapsePalette(page: Page): Promise<void> {
  await page.getByTestId('palette-collapse-button').click()
  await expect(page.getByTestId('block-palette')).toHaveAttribute('data-state', 'collapsed')
  await waitForCanvasBoxStable(page)
}

interface Source {
  title: string
  open: (page: Page) => Promise<Locator>
}

const SOURCES: Source[] = [
  {
    title: 'the list',
    open: async (page) => {
      await expandPalette(page)
      await page.getByTestId('palette-search-input').fill('log')
      return page.getByTestId('palette-item-log')
    },
  },
  {
    title: 'the grid of the Controls flyout',
    open: async (page) => {
      await collapsePalette(page)
      return (await openFlyout(page, 'controls')).getByTestId('flyout-item-delay')
    },
  },
  {
    title: 'the Plugins flyout',
    open: async (page) => {
      await collapsePalette(page)
      return (await openFlyout(page, 'plugins')).getByTestId('flyout-item-log')
    },
  },
]

for (const zoom of [1, 0.6]) {
  for (const { title, open } of SOURCES) {
    test(`from ${title} at zoom ${zoom}`, async ({ page, request }) => {
      tests.push(await createValidTest(request, { name: seedName('drag center'), nodes: [] }))
      await openTest(page, tests.at(-1)!)
      await expandPalette(page)
      await zoomCanvasTo(page, zoom)
      const item = await open(page)
      const before = await canvasBlockIds(page)
      const box = (await page.getByTestId('workflow-canvas').boundingBox())!
      const first = await canvasPagePoint(page, { x: box.width * 0.65, y: box.height * 0.35 })
      const second = await canvasPagePoint(page, { x: box.width * 0.75, y: box.height * 0.65 })

      await holdDragAt(page, item, first)
      const preview = page.getByTestId('palette-drag-preview')
      await expect(preview).toBeVisible()
      await expectCenterAt(preview, first, 'the preview')
      await moveHeldDrag(page, second)
      await expectCenterAt(preview, second, 'the moved preview')
      await releaseHeldDrag(page)
      await expect(preview).toHaveCount(0)

      await expect.poll(async () => (await canvasBlockIds(page)).length).toBe(before.length + 1)
      const landed = (await canvasBlockIds(page)).find((id) => !before.includes(id))!
      await expectCenterAt(page.getByTestId(`workflow-node-${landed}`), second, 'the landed Block')
    })
  }
}
