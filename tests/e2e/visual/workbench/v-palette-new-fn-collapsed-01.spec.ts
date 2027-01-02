/** V-PALETTE-NEW-FN-COLLAPSED-01: the collapsed New Function shares the expanded handle's look and hint (REQ-3.1.1.1). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { expandPalette, waitForCanvasLoad } from '../../helpers/canvas'

const HINT = 'Drag onto the canvas to create a new Function'

type Rgba = [number, number, number, number]

// An element's computed color property, in 0 to 255 RGBA
async function propertyColor(target: Locator, prop: 'color' | 'backgroundColor'): Promise<Rgba> {
  return target.evaluate((el, name) => {
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = getComputedStyle(el)[name]
    ctx.fillRect(0, 0, 1, 1)
    return Array.from(ctx.getImageData(0, 0, 1, 1).data) as [number, number, number, number]
  }, prop)
}

function sameColor(actual: Rgba, expected: Rgba): boolean {
  return actual.every((channel, i) => Math.abs(channel - expected[i]) <= 3)
}

// Hovers the button and waits for its background to settle on a painted color
async function hoveredBackground(page: Page, button: Locator): Promise<Rgba> {
  await button.hover()
  let last: Rgba = [0, 0, 0, 0]
  await expect
    .poll(async () => {
      const now = await propertyColor(button, 'backgroundColor')
      const settled = now[3] > 0 && sameColor(now, last)
      last = now
      return settled
    }, { message: 'the hovered background settles' })
    .toBe(true)
  return last
}

const palette = (page: Page): Locator => page.locator('[data-testid="block-palette"]')

const newFunction = (page: Page): Locator =>
  palette(page).getByRole('button', { name: 'New Function', exact: true })

test.describe('V-PALETTE-NEW-FN-COLLAPSED-01: collapsed New Function', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
    await page.evaluate(() => localStorage.clear())
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
  })

  test('V-PALETTE-NEW-FN-COLLAPSED-01-S1: collapsed "+" has the handle color, hover tint and drag hint', async ({
    page,
  }) => {
    // The expanded handle sets the look the collapsed one shares
    await expandPalette(page)
    const expanded = newFunction(page)
    await expect(expanded).toHaveText('New Function')
    const handleColor = await propertyColor(expanded, 'color')
    const handleHover = await hoveredBackground(page, expanded)
    await page.mouse.move(1, 1)

    await page.locator('[data-testid="palette-collapse-button"]').click()
    await expect(palette(page)).toHaveAttribute('data-state', 'collapsed')
    const collapsed = newFunction(page)
    await expect(collapsed, 'the collapsed rail shows the New Function button').toBeVisible()
    await expect(collapsed).toHaveAttribute('draggable', 'true')

    expect(
      sameColor(await propertyColor(collapsed, 'color'), handleColor),
      'the collapsed "+" has the expanded handle cyan',
    ).toBe(true)

    const collapsedHover = await hoveredBackground(page, collapsed)
    expect(sameColor(collapsedHover, handleHover), 'the collapsed "+" has the handle hover tint').toBe(true)

    await expect(page.getByRole('tooltip')).toHaveText(HINT)
  })
})
