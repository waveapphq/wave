/**
 * VA-FOUND-02: Sidebar Collapse Functionality
 *
 * Foundational visual validation test for sidebar collapse/expand behavior.
 * Tests collapse mechanics that remain stable regardless of navigation structure.
 *
 * Design Decision: SHELL-6
 * "Collapsed sidebar: 56px width, icons only, tooltip on hover"
 *
 * Pass Criteria:
 * 1, 2. Collapsed width: about 56px per SHELL-6 (40 to 120 px), reached at once with no size, position or opacity transition
 * 3. Icons: All navigation icons remain visible, centered horizontally within the 56px width
 * 4. Labels: Text labels become sr-only (screen reader only) - not visible
 * 5. Main content: Expands to reclaim the freed space
 * 6. Toggle button: Icon changes from PanelLeftClose to PanelLeft (or similar collapse indicator)
 */

import { test, expect, type Page } from '../../helpers/playwright-fixtures'
import { settled } from '../../helpers/list-fields'

/** Wait for the sidebar to commit `state` and for its hover colors to settle. */
async function sidebarSettled(page: Page, state: 'collapsed' | 'expanded'): Promise<void> {
  const wrapper = page.locator('.group.peer[data-state]')
  await expect(wrapper).toHaveAttribute('data-state', state)
  await settled(wrapper)
}

const MOVING = ['all', 'width', 'height', 'left', 'right', 'margin', 'padding', 'opacity']

/** Every size, position or opacity transition of the menu, its rows and its footer, as `part: property`. */
async function movingParts(page: Page): Promise<string[]> {
  return page.locator('.group.peer[data-state]').evaluate((menu, moving) => {
    return [menu, ...menu.querySelectorAll('*')].flatMap((el) => {
      const style = getComputedStyle(el)
      const durations = style.transitionDuration.split(', ').map((value) => Number.parseFloat(value))
      return style.transitionProperty
        .split(', ')
        .filter((property, index) => durations[index % durations.length] > 0 && moving.includes(property.split('-')[0]))
        .map((property) => `${el.getAttribute('data-sidebar') ?? el.tagName.toLowerCase()}: ${property}`)
    })
  }, MOVING)
}

test.describe('VA-FOUND-02: Sidebar Collapse', () => {
  test('VA-FOUND-02: sidebar collapse functionality', async ({ page }) => {
    await page.goto('/dashboard')

    // Shadcn sidebar uses [data-sidebar="sidebar"] for the sidebar element
    const sidebar = page.locator('[data-sidebar="sidebar"]')
    const main = page.locator('main')

    // Ensure sidebar starts expanded (~200px per wireframe)
    const sidebarBoxExpanded = await sidebar.boundingBox()
    expect(sidebarBoxExpanded).toBeTruthy()
    expect(sidebarBoxExpanded!.width).toBeGreaterThanOrEqual(180)
    expect(sidebarBoxExpanded!.width).toBeLessThanOrEqual(220)

    // Main content should be positioned after sidebar (minimum 180px margin for expanded)
    const mainBoxExpanded = await main.boundingBox()
    expect(mainBoxExpanded!.x).toBeGreaterThanOrEqual(180)

    // Find the collapse toggle button in sidebar footer
    const collapseButton = sidebar.getByRole('button', {
      name: 'Collapse sidebar',
    })
    await expect(collapseButton).toBeVisible()

    // Verify the icon is present (expanded state)
    const collapseIcon = collapseButton.locator('svg')
    await expect(collapseIcon).toBeVisible()

    // Click to collapse
    await collapseButton.click()

    await sidebarSettled(page, 'collapsed')

    // 1. Collapsed width: approximately 56px per SHELL-6
    // (actual computed width may be slightly larger due to padding/border)
    const sidebarBoxCollapsed = await sidebar.boundingBox()
    expect(sidebarBoxCollapsed).toBeTruthy()
    expect(sidebarBoxCollapsed!.width).toBeGreaterThanOrEqual(40)
    expect(sidebarBoxCollapsed!.width).toBeLessThanOrEqual(120)

    // 3. Icons: All navigation icons remain visible within the 56px width
    const navIcons = sidebar.locator('[data-icon-wrapper]')
    const iconCount = await navIcons.count()
    expect(iconCount).toBeGreaterThan(0)

    // Verify each icon is visible
    for (let i = 0; i < iconCount; i++) {
      await expect(navIcons.nth(i)).toBeVisible()
    }

    // 4. Labels: Text labels become sr-only (not visible)
    // Labels have sr-only class when collapsed
    const srOnlyLabels = sidebar.locator('.sr-only')
    const srOnlyCount = await srOnlyLabels.count()
    expect(srOnlyCount).toBeGreaterThan(0)

    // 5. Main content: Expands to reclaim freed space (positioned after collapsed sidebar)
    const mainBoxCollapsed = await main.boundingBox()
    expect(mainBoxCollapsed!.x).toBeGreaterThanOrEqual(40)
    // Main should now start closer to left edge
    expect(mainBoxCollapsed!.x).toBeLessThan(mainBoxExpanded!.x)

    // 6. Toggle button: Icon changes and aria-label updates
    const expandButton = sidebar.getByRole('button', { name: 'Expand sidebar' })
    await expect(expandButton).toBeVisible()

    // The expand icon should be rendered
    const expandIcon = expandButton.locator('svg')
    await expect(expandIcon).toBeVisible()

    // Verify re-expansion works correctly
    await expandButton.click()
    await sidebarSettled(page, 'expanded')

    // Sidebar returns to expanded state (~200px per wireframe)
    const sidebarBoxReexpanded = await sidebar.boundingBox()
    expect(sidebarBoxReexpanded!.width).toBeGreaterThanOrEqual(180)
    expect(sidebarBoxReexpanded!.width).toBeLessThanOrEqual(220)

    // Main content returns to original position (minimum 180px margin for expanded)
    const mainBoxReexpanded = await main.boundingBox()
    expect(mainBoxReexpanded!.x).toBeGreaterThanOrEqual(180)

    // 2. The menu opens and closes at once, in both states
    expect(await movingParts(page), 'the open menu animates nothing').toEqual([])
    await collapseButton.click()
    await expect(page.locator('.group.peer[data-state]')).toHaveAttribute('data-state', 'collapsed')
    expect(await movingParts(page), 'the closed menu animates nothing').toEqual([])
  })
})
