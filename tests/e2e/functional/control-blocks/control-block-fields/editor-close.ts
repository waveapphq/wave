/** Closes the full value editor and clicks elsewhere before the editor gives the cursor back to its row. */

import { expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'

// The editor gives the cursor back 250 ms after it closes.
const CURSOR_RETURN_MS = 400

const pageClock = (page: Page): Promise<number> => page.evaluate(() => performance.now())

/** Press Escape in the open full editor, click `target` at once, then wait until the cursor's return is past. */
export async function closeEditorAndClick(page: Page, editor: Locator, target: Locator): Promise<void> {
  await expect
    .poll(() => editor.evaluate((element) => element.contains(document.activeElement)), { message: 'the editor has the focus' })
    .toBe(true)
  // The place is read first: a locator click would wait out the time this is about.
  const box = await target.boundingBox()
  expect(box, 'the next click has a target on screen').not.toBeNull()
  await page.keyboard.press('Escape')
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
  const clickedAt = await pageClock(page)
  await expect
    .poll(async () => (await pageClock(page)) - clickedAt, { intervals: [100], message: "the cursor's return is past" })
    .toBeGreaterThan(CURSOR_RETURN_MS)
  await expect(editor, 'Escape closed the editor').toHaveCount(0)
}
