/** V-LIST-ROW-HOVER-01: a row under the pointer has one even subtle tint, its sticky cells too (REQ-5.2.1.6). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { exec } from '../../helpers/exec'
import { settled } from '../../helpers/list-fields'
import { toggleTheme } from '../../helpers/theme'
import { seedQuickTest, seedSuite } from '../../helpers/tracked-run'

const SUITES = ['Account sign-in', 'Back office reports', 'Checkout and payments']
const TINT = { dark: [26, 26, 30], light: [244, 244, 245] } as const

let suiteIds: string[] = []
let testIds: string[] = []

const rowOf = (page: Page, id: string): Locator => page.locator(`tr[data-row-id="${id}"]`)

/** The fill of each cell as painted over the row and the page, and which cells are sticky. */
function readCells(row: Locator): Promise<{ fills: number[][]; sticky: number[] }> {
  return row.evaluate((tr) => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const cells = Array.from((tr as HTMLTableRowElement).cells)
    const fills = cells.map((cell) => {
      const layers: string[] = []
      for (let at: Element | null = cell; at; at = at.parentElement) layers.unshift(getComputedStyle(at).backgroundColor)
      for (const color of layers) {
        ctx.fillStyle = color
        ctx.fillRect(0, 0, 1, 1)
      }
      return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3)
    })
    const sticky = cells.flatMap((cell, at) => (getComputedStyle(cell).position === 'sticky' ? [at] : []))
    return { fills, sticky }
  })
}

/** Points at the row: every cell takes the tint, and the row beside it does not. */
async function expectTint(page: Page, row: Locator, beside: Locator, theme: 'dark' | 'light', what: string): Promise<void> {
  await page.mouse.move(0, 0)
  await settled(row)
  await settled(beside)
  const rest = await readCells(row)
  expect(rest.sticky.length, `${what}: cells stay in place at both ends`).toBeGreaterThanOrEqual(2)
  expect(rest.sticky, `${what}: the last cell stays in place`).toContain(rest.fills.length - 1)
  const other = await readCells(beside)

  const tinted = rest.fills.map(() => [...TINT[theme]])
  const fillsNow = async (): Promise<number[][]> => (await readCells(row)).fills
  await row.hover()
  await expect.poll(fillsNow, { message: `${what}: every cell has the subtle tint` }).toEqual(tinted)
  expect((await readCells(beside)).fills, `${what}: the row beside it stays as it was`).toEqual(other.fills)
}

test.beforeAll(async ({ request }) => {
  exec('./tests/e2e/scripts/reset.sh')
  testIds = [await seedQuickTest(request, 'Customer sign-in'), await seedQuickTest(request, 'Pay by card')]
  suiteIds = []
  for (const name of SUITES) suiteIds.push(await seedSuite(request, name, testIds))
})

test.describe('V-LIST-ROW-HOVER-01: the row under the pointer', () => {
  test('the Suites list, in both themes', async ({ page }) => {
    await page.goto('/suites')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(rowOf(page, suiteIds[1])).toBeVisible()
    await expectTint(page, rowOf(page, suiteIds[1]), rowOf(page, suiteIds[0]), 'dark', 'the dark theme')
    expect(await toggleTheme(page)).toBe('light')
    await expectTint(page, rowOf(page, suiteIds[1]), rowOf(page, suiteIds[0]), 'light', 'the light theme')
  })

  test('the Tests list, and with the boxes of Mass Action', async ({ page }) => {
    await page.goto('/tests')
    await expect(rowOf(page, testIds[1])).toBeVisible()
    await expectTint(page, rowOf(page, testIds[1]), rowOf(page, testIds[0]), 'dark', 'the Tests list')
    await page.getByRole('button', { name: /^Mass Action/ }).click()
    await expect(rowOf(page, testIds[1]).getByTestId('row-checkbox')).toBeVisible()
    await expectTint(page, rowOf(page, testIds[1]), rowOf(page, testIds[0]), 'dark', 'the Tests list with boxes')
  })

  test('the Tests of a Suite, also with rows a person can drag', async ({ page }) => {
    await page.goto(`/suites/${suiteIds[0]}`)
    const rows = page.locator('tr[data-row-id]')
    await expect(rows).toHaveCount(2)
    await expectTint(page, rows.nth(1), rows.nth(0), 'dark', 'the Tests of a Suite')
    await page.getByTestId('edit-tests-btn').click()
    await expect(rows.first().getByTestId('dnd-grip-handle')).toBeVisible()
    await expectTint(page, rows.nth(1), rows.nth(0), 'dark', 'the Tests of a Suite while edited')
  })
})
