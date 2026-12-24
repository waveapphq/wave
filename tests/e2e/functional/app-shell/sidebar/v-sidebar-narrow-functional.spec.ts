/** V-SIDEBAR-NARROW: the left menu collapses by itself at 1200 pixels, opens there by hand and stays open, and moves with no animation (REQ-5.2.1.29). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'

const NARROW = 1100
const WIDE = 1400
const MOVES = ['width', 'height', 'left', 'right', 'margin', 'padding', 'opacity', 'all']

const sidebar = (page: Page): Locator => page.getByTestId('sidebar')
const toggle = (page: Page, name: 'Expand sidebar' | 'Collapse sidebar'): Locator =>
  sidebar(page).getByRole('button', { name, exact: true })

async function openAt(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 900 })
  await page.goto('/suites')
  await expect(page.getByTestId('suites-page')).toBeVisible()
}

async function expectMenu(page: Page, state: 'expanded' | 'collapsed', message: string): Promise<void> {
  await expect(sidebar(page), message).toHaveAttribute('data-state', state)
}

/** Press a menu button and read, on the next frame, the width of the menu and what still moves in it. */
async function pressAndRead(page: Page, name: 'Expand sidebar' | 'Collapse sidebar'): Promise<{ width: number; moving: string[] }> {
  return toggle(page, name).evaluate(async (button, moves) => {
    const menu = button.closest('[data-testid="sidebar"]') as HTMLElement
    ;(button as HTMLElement).click()
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const moving = menu
      .getAnimations({ subtree: true })
      .map((animation) => (animation as CSSTransition).transitionProperty ?? '')
      .filter((property) => moves.some((move) => property === move || property.startsWith(`${move}-`)))
    return { width: Math.round(menu.querySelector('[data-sidebar="sidebar"]')!.getBoundingClientRect().width), moving: [...new Set(moving)] }
  }, MOVES)
}

const menuWidth = async (page: Page): Promise<number> =>
  Math.round((await sidebar(page).locator('[data-sidebar="sidebar"]').boundingBox())!.width)

test.describe('V-SIDEBAR-NARROW: the left menu in a narrow window', () => {
  test('a menu opened by hand at 1100 pixels stays open on the next page too, until it is closed', async ({ page }) => {
    await openAt(page, NARROW)
    await expectMenu(page, 'collapsed', 'a narrow window starts collapsed')
    await toggle(page, 'Expand sidebar').click()
    await expect(toggle(page, 'Collapse sidebar'), 'the menu opens').toBeVisible({ timeout: 3_000 })
    await expectMenu(page, 'expanded', 'the menu is open')

    await sidebar(page).getByRole('link', { name: 'Tests', exact: true }).click()
    await expect(page.getByTestId('tests-page')).toBeVisible()
    await expectMenu(page, 'expanded', 'it stays open on the next page')

    await page.setViewportSize({ width: NARROW - 50, height: 900 })
    await expectMenu(page, 'expanded', 'and while the window stays narrow')
    await toggle(page, 'Collapse sidebar').click()
    await expectMenu(page, 'collapsed', 'the person closes it')
  })

  test('Ctrl+B opens the menu at 1100 pixels, and it stays open', async ({ page }) => {
    await openAt(page, NARROW)
    await expectMenu(page, 'collapsed', 'a narrow window starts collapsed')
    await page.keyboard.press('ControlOrMeta+b')
    await expect(toggle(page, 'Collapse sidebar'), 'the menu opens').toBeVisible({ timeout: 3_000 })
    await expectMenu(page, 'expanded', 'the menu is open')
  })

  test('a menu opened by hand at 1100 pixels is collapsed after a reload, and open again at 1400', async ({ page }) => {
    await openAt(page, NARROW)
    await toggle(page, 'Expand sidebar').click()
    await expect(toggle(page, 'Collapse sidebar'), 'the menu opens').toBeVisible({ timeout: 3_000 })
    await page.reload()
    await expect(page.getByTestId('suites-page')).toBeVisible()
    await expectMenu(page, 'collapsed', 'a reload in a narrow window starts collapsed')
    await page.setViewportSize({ width: WIDE, height: 900 })
    await expectMenu(page, 'expanded', 'a wide window follows the own choice')
  })

  test('a menu the person closed at 1400 stays closed after a reload at 1100 and back at 1400', async ({ page }) => {
    await openAt(page, WIDE)
    await toggle(page, 'Collapse sidebar').click()
    await expectMenu(page, 'collapsed', 'the person closed it')
    await openAt(page, NARROW)
    await expectMenu(page, 'collapsed', 'collapsed in the narrow window')
    await page.setViewportSize({ width: WIDE, height: 900 })
    // The menu may open for a moment, so the read waits out the resize.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    await expect(toggle(page, 'Expand sidebar'), 'the wide window keeps the own choice').toBeVisible({ timeout: 3_000 })
  })

  test('the collapse WAVE makes in a narrow window is not kept as the choice of the person', async ({ page }) => {
    await openAt(page, WIDE)
    await expectMenu(page, 'expanded', 'open in a wide window')
    await page.setViewportSize({ width: NARROW, height: 900 })
    await expectMenu(page, 'collapsed', 'the window became narrow')
    const tab = await page.context().newPage()
    await openAt(tab, WIDE)
    await expect(sidebar(tab), 'a new wide tab starts open').toHaveAttribute('data-state', 'expanded')
    await tab.close()
  })

  test('the menu collapses at 1200 pixels and not at 1201, on a page load and on a resize', async ({ page }) => {
    await openAt(page, 1200)
    await expectMenu(page, 'collapsed', '1200 on a page load')
    await page.evaluate(() => localStorage.clear())
    await openAt(page, 1201)
    await expectMenu(page, 'expanded', '1201 on a page load')
    await page.setViewportSize({ width: 1200, height: 900 })
    await expectMenu(page, 'collapsed', '1200 after a resize')
    await page.setViewportSize({ width: 1201, height: 900 })
    await expectMenu(page, 'expanded', '1201 after a resize')
  })
})

test.describe('V-SIDEBAR-NARROW: the menu opens and closes at once', () => {
  test('nothing in the menu grows, shrinks or fades when it closes and opens at 1400 pixels', async ({ page }) => {
    await openAt(page, WIDE)
    const open = await menuWidth(page)
    const closing = await pressAndRead(page, 'Collapse sidebar')
    expect(closing.moving, 'nothing moves while it closes').toEqual([])
    await expect(toggle(page, 'Expand sidebar')).toBeVisible()
    expect(closing.width, 'it has its closed width at once').toBe(await menuWidth(page))
    expect(closing.width).toBeLessThan(open)

    const opening = await pressAndRead(page, 'Expand sidebar')
    expect(opening.moving, 'nothing moves while it opens').toEqual([])
    expect(opening.width, 'it has its open width at once').toBe(open)
  })

  test('nothing in the menu grows, shrinks or fades when it opens at 1100 pixels', async ({ page }) => {
    await openAt(page, NARROW)
    const opening = await pressAndRead(page, 'Expand sidebar')
    await expect(toggle(page, 'Collapse sidebar'), 'the menu opens').toBeVisible({ timeout: 3_000 })
    await expectMenu(page, 'expanded', 'the menu is open')
    expect(opening.moving, 'nothing moves while it opens').toEqual([])
    expect(opening.width, 'it has its open width at once').toBe(await menuWidth(page))
  })
})
