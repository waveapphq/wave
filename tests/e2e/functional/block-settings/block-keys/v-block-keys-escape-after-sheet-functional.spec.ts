/** V-BLOCK-KEYS-ESCAPE-AFTER-SHEET: focus a closing window hands back shows no hint, so the next Escape closes the window behind (SHELL-7b, REQ-3.1.1.5). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { createValidTest, logNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { valueEditorSheet } from '../../../helpers/param-config'
import { openEditWindow, openValueEditor, valueField } from '../../../helpers/variable-create'
import { holdsFor } from '../../../helpers/workbench'
import { randomUUID } from 'node:crypto'

const BLOCK = 'escape-log'
const VARIABLE = 'greeting'
const OPEN_TOOLTIP = '[data-slot="tooltip-content"]:not([data-state="closed"])'

let testId = ''

test.beforeEach(async ({ page, request }) => {
  const log = logNode(BLOCK, 'Say Hello', 'hello', { x: 300, y: 200 })
  // A literal Message, so its row opens the Edit value window.
  ;(log.data as Record<string, unknown>).expressionFields = []
  testId = await createValidTest(request, {
    name: `V-BLOCK-KEYS-ESCAPE ${Date.now()}-${randomUUID().slice(0, 4)}`,
    nodes: [log],
    edges: [startEdge(BLOCK)],
    variables: { [VARIABLE]: { type: 'string', value: 'hello' } },
  })
  await openTest(page, testId)
})

test.afterEach(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
  testId = ''
})

/** Open the Log's Block settings with the mouse, then Edit value from its Message row. */
async function openMessageEditor(page: Page): Promise<{ settings: Locator; expand: Locator; sheet: Locator }> {
  await page
    .locator(`[data-testid="workflow-node-${BLOCK}"]`)
    .getByRole('button', { name: 'Configure', exact: true })
    .click()
  const settings = page.getByTestId('element-config-sheet')
  await expect(settings, 'Configure opens Block settings').toBeVisible()
  const expand = settings.locator('[data-testid="param-expand-message"]')
  await expand.click()
  const sheet = valueEditorSheet(page)
  await expect(sheet, 'the Message row opens Edit value').toBeVisible()
  return { settings, expand, sheet }
}

/** Focus is back on `control` and, past the hover delay, no hint is open. */
async function expectFocusBackWithNoHint(page: Page, control: Locator, what: string): Promise<void> {
  await expect(control, `${what}: focus returns to the button that opened the window`).toBeFocused()
  await holdsFor(page, 1_500, async () => {
    await expect(page.locator(OPEN_TOOLTIP), `${what}: no hint on the returned focus`).toHaveCount(0)
  })
}

test('Escape closes Edit value with no hint on the returned focus, and the next Escape closes Block settings', async ({
  page,
}) => {
  const { settings, expand, sheet } = await openMessageEditor(page)
  await page.keyboard.press('Escape')
  await expect(sheet, 'the first Escape closes Edit value').toBeHidden()
  await expect(settings, 'Block settings stay open').toBeVisible()
  await expectFocusBackWithNoHint(page, expand, 'Escape')

  await page.keyboard.press('Escape')
  await expect(settings, 'the second Escape closes Block settings').toHaveCount(0)
})

test('guard: a mouse close of Edit value leaves no hint, and Escape then closes Block settings', async ({ page }) => {
  const { settings, expand, sheet } = await openMessageEditor(page)
  await sheet.locator('[data-testid="value-editor-cancel-button"]').click()
  await expect(sheet, 'Cancel closes Edit value').toBeHidden()
  await expect(settings).toBeVisible()
  await expectFocusBackWithNoHint(page, expand, 'Cancel')

  await page.keyboard.press('Escape')
  await expect(settings, 'Escape closes Block settings').toHaveCount(0)
})

test("Escape closes Edit value over the Variable Manager's edit window with no hint, and the next Escape closes the edit window", async ({
  page,
}) => {
  const win = await openEditWindow(page, VARIABLE)
  const openEditor = valueField(win).getByRole('button', { name: 'Open editor', exact: true })
  const sheet = await openValueEditor(page, win)
  await page.keyboard.press('Escape')
  await expect(sheet, 'the first Escape closes Edit value').toBeHidden()
  await expect(win, 'the edit window stays open').toBeVisible()
  await expectFocusBackWithNoHint(page, openEditor, 'Escape')

  await page.keyboard.press('Escape')
  await expect(win, 'the second Escape closes the edit window').toBeHidden()
})
