/** Draws the page in the approved pictures' font, for checks of what fits at a window size: the test container's default font is wider. */

import type { Page } from '@playwright/test'

/** Call it on the open page, before the state whose widths count; a page load drops it. */
export async function drawInPictureFont(page: Page): Promise<void> {
  await page.addStyleTag({ content: "body { font-family: 'Liberation Sans', sans-serif !important; }" })
}
