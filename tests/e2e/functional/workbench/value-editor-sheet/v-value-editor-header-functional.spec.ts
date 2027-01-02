/** V-VALUE-EDITOR-HEADER-FUNCTIONAL: the Edit value sheet header puts Maximize just left of close, close in the top right corner (CANVAS-227). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { importFixtureTest } from '../../../helpers/fixture-import'
import { openTest } from '../../../helpers/fn-seed'
import { openBlockSheet } from '../../../helpers/workbench'
import { openStringParamSheet } from '../../../helpers/param-config'
import { closeBlockSheet } from '../../../helpers/entry-editors'

const ROWS = [
  { block: '5aa80a8a-f39e-4698-a697-262980be514e', name: 'Python Script', row: 'script' },
  { block: 'f3e26c8e-5915-4b42-8604-ad447f41580f', name: 'SQL', row: 'sql' },
  { block: '138115a1-ff08-46ee-8333-6e4e6f53883d', name: 'OpenSearch Query', row: 'query' },
] as const

interface Box {
  x: number
  y: number
  width: number
  height: number
}

async function boxOf(target: Locator, what: string): Promise<Box> {
  const box = await target.boundingBox()
  expect(box, `${what} is laid out`).not.toBeNull()
  return box!
}

function loadFixture(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture.json'), 'utf-8'))
}

/** Every button of the header, left to right. */
async function headerButtons(header: Locator): Promise<Array<{ label: string; box: Box }>> {
  const buttons = header.getByRole('button')
  const found: Array<{ label: string; box: Box }> = []
  for (let i = 0; i < (await buttons.count()); i += 1) {
    const button = buttons.nth(i)
    const label = (await button.getAttribute('aria-label')) ?? (await button.innerText()).trim()
    found.push({ label, box: await boxOf(button, label) })
  }
  return found.sort((a, b) => a.box.x - b.box.x)
}

async function expectHeaderOrder(page: Page, sheet: Locator, what: string): Promise<void> {
  const header = sheet.locator('[data-testid="value-editor-sheet-drag-handle"]')
  const maximize = header.getByRole('button', { name: 'Maximize', exact: true })
  const close = header.getByRole('button', { name: 'Close value editor', exact: true })
  await expect(maximize, `${what}: Maximize sits in the header`).toBeVisible()
  await expect(close, `${what}: close sits in the header`).toBeVisible()

  const buttons = await headerButtons(header)
  const labels = buttons.map((button) => button.label)
  expect(labels.slice(-2), `${what}: Maximize just left of close, close last: ${JSON.stringify(labels)}`).toEqual([
    'Maximize',
    'Close value editor',
  ])
  const headerBox = await boxOf(header, `${what} header`)
  const closeBox = await boxOf(close, `${what} close`)
  expect(headerBox.x + headerBox.width - (closeBox.x + closeBox.width), `${what}: close is in the top right corner`).toBeLessThanOrEqual(24)
  expect(closeBox.y - headerBox.y, `${what}: close is at the top`).toBeLessThanOrEqual(24)
  const maximizeBox = await boxOf(maximize, `${what} Maximize`)
  expect(maximizeBox.x + maximizeBox.width, `${what}: Maximize ends before close starts`).toBeLessThanOrEqual(closeBox.x)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
}

test.describe('V-VALUE-EDITOR-HEADER-FUNCTIONAL: Maximize left of close', () => {
  test('Python, SQL and OpenSearch Edit value sheets put Maximize just left of close', async ({ page, request }) => {
    const testId = await importFixtureTest(page, loadFixture())
    try {
      await openTest(page, testId)
      for (const row of ROWS) {
        await test.step(`${row.name}: the header order`, async () => {
          const config = await openBlockSheet(page, row.block)
          const sheet = await openStringParamSheet(config, page, row.row)
          await expectHeaderOrder(page, sheet, row.name)
          // The closed sheet hands focus back to its opener; its hint may show, so Cancel closes the Block sheet.
          await expect(config.locator(`[data-testid="param-expand-${row.row}"]`)).toBeFocused()
          await closeBlockSheet(config)
        })
      }
    } finally {
      await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
      await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
    }
  })
})
