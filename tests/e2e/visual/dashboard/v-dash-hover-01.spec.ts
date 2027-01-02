/** V-DASH-HOVER-01: hover tints on Dashboard cards and menu items (REQ-5.2.1.9). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { exec } from '../../helpers/exec'
import { waitForDashboardLoad } from '../../helpers/dashboard'

type Rgba = [number, number, number, number]

// A CSS color as the browser paints it, in 0 to 255 RGBA
async function paintedColor(page: Page, cssColor: string): Promise<Rgba> {
  return page.evaluate((color) => {
    const probe = document.createElement('span')
    probe.style.backgroundColor = color
    document.body.appendChild(probe)
    const computed = getComputedStyle(probe).backgroundColor
    probe.remove()
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = computed
    ctx.fillRect(0, 0, 1, 1)
    return Array.from(ctx.getImageData(0, 0, 1, 1).data) as [number, number, number, number]
  }, cssColor)
}

// An element's computed background, in 0 to 255 RGBA
async function backgroundOf(target: Locator): Promise<Rgba> {
  return target.evaluate((el) => {
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = getComputedStyle(el).backgroundColor
    ctx.fillRect(0, 0, 1, 1)
    return Array.from(ctx.getImageData(0, 0, 1, 1).data) as [number, number, number, number]
  })
}

function sameColor(actual: Rgba, expected: Rgba): boolean {
  return actual.every((channel, i) => Math.abs(channel - expected[i]) <= 3)
}

async function moveMouseAway(page: Page): Promise<void> {
  await page.mouse.move(1, 1)
}

test.beforeAll(() => {
  exec('./tests/e2e/fixtures/dashboard/v-dash-04/01-seed.sh')
})

test.describe('V-DASH-HOVER-01: Hover tints', () => {
  test('V-DASH-HOVER-01-S1: Recent Executions card takes the subtle background and a shadow on hover', async ({
    page,
  }) => {
    await page.goto('/dashboard')
    await waitForDashboardLoad(page)
    const subtle = await paintedColor(page, 'var(--color-bg-subtle)')

    const card = page.locator('[data-testid="execution-card"]').nth(1)
    await expect(card, 'the seeded executions show as cards').toBeVisible()
    await moveMouseAway(page)
    expect(sameColor(await backgroundOf(card), subtle), 'at rest the card has no subtle background').toBe(false)
    await expect(card).toHaveCSS('box-shadow', 'none')

    await card.hover()
    await expect
      .poll(async () => sameColor(await backgroundOf(card), subtle), {
        message: 'the hovered card takes --color-bg-subtle',
      })
      .toBe(true)
    await expect(card, 'the hovered card has a shadow').not.toHaveCSS('box-shadow', 'none')

    await moveMouseAway(page)
    await expect
      .poll(async () => sameColor(await backgroundOf(card), subtle), { message: 'the tint leaves with the pointer' })
      .toBe(false)
  })

  test('V-DASH-HOVER-01-S2: row action menu item takes the subtle background on hover', async ({ page }) => {
    await page.goto('/tests')
    const menuTrigger = page.locator('[data-testid="action-menu-trigger"]').first()
    await expect(menuTrigger, 'the seeded tests list').toBeVisible({ timeout: 15_000 })
    const subtle = await paintedColor(page, 'var(--color-bg-subtle)')

    await menuTrigger.click()
    const duplicate = page.getByRole('menuitem', { name: 'Duplicate' })
    await expect(duplicate, 'the row action menu is open').toBeVisible()
    const edit = page.getByRole('menuitem', { name: 'Edit' })
    await expect(edit).toBeVisible()

    // Pointer on Edit, so Duplicate is neither hovered nor focused
    await edit.hover()
    expect(sameColor(await backgroundOf(duplicate), subtle), 'at rest the item has no subtle background').toBe(false)

    await duplicate.hover()
    await expect
      .poll(async () => sameColor(await backgroundOf(duplicate), subtle), {
        message: 'the hovered menu item takes --color-bg-subtle',
      })
      .toBe(true)
  })
})
