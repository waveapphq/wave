/** V-EMPTY-HINTS-01: an empty Test and an empty Function show one and the same hint (REQ-5.2.1.21). */

import { randomUUID } from 'node:crypto'
import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { waitForCanvasEmptyState, waitForCanvasLoad } from '../../helpers/canvas'
import { BACKEND_URL } from '../../helpers/config'
import { localFunctionBlock } from '../../helpers/fn-block'
import { createValidTest, openTest } from '../../helpers/fn-seed'
import { deleteEntities } from '../../helpers/tracked-run'
import { digIn } from '../../helpers/workbench'

const HINT = 'Drag a Block from the palette or press Ctrl+Space.'
const EMPTY_FUNCTION = 'empty-function'

let testId = ''

/** The hint's box, once it stands whole inside the dashed box under Start. */
async function hintInDashedBox(page: Page): Promise<Locator> {
  await waitForCanvasEmptyState(page)
  const box = page.getByTestId('onboarding-placeholder')
  await expect(box).toHaveCSS('border-top-style', 'dashed')
  const hint = box.getByTestId('onboarding-hint')
  await expect(hint).toHaveCSS('text-align', 'center')
  const cut = await hint.evaluate((el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight)
  expect(cut, 'the hint is not cut').toBe(false)
  return hint
}

test.beforeAll(async ({ request }) => {
  testId = await createValidTest(request, {
    name: `zz-empty-hints ${randomUUID().slice(0, 8)}`,
    nodes: [localFunctionBlock(EMPTY_FUNCTION, 'Empty steps', { nodes: [] })],
    edges: [{ id: 'e-start-function', source: 'start-node', target: EMPTY_FUNCTION }],
  })
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await deleteEntities(request, { tests: [testId] })
})

test.describe('V-EMPTY-HINTS-01: the hint of an empty canvas', () => {
  test('an empty Test names both ways to add a Block', async ({ page }) => {
    await page.request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
    await page.goto('/workbench?newTest=true')
    await waitForCanvasLoad(page)
    const hint = await hintInDashedBox(page)

    await expect(hint).toHaveText(HINT, { useInnerText: true })
  })

  test('an empty Function shows the same hint', async ({ page }) => {
    await openTest(page, testId)
    await expect(page.getByTestId('onboarding-hint'), 'a Test with a Block shows no hint').toHaveCount(0)
    await digIn(page, EMPTY_FUNCTION)
    const hint = await hintInDashedBox(page)

    await expect(hint).toHaveText(HINT, { useInnerText: true })
  })
})
