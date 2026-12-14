/** Moves a person makes between two looks at a layout choice (SHELL-9): leave the page and come back, load it again, open a new tab. */

import { expect, type Locator, type Page } from './playwright-fixtures'
import { waitForCanvasLoad } from './canvas'

const sidebarLink = (page: Page, name: string): Locator =>
  page.getByTestId('sidebar').getByRole('link', { name, exact: true })

/** Leave through the sidebar for the Dashboard, with no page load. */
export async function leaveForDashboard(page: Page): Promise<void> {
  await sidebarLink(page, 'Dashboard').click()
  await expect(page).toHaveURL(/\/dashboard(\?|$)/)
  // The address changes first: the page left stays on the screen until the Dashboard is drawn.
  await expect(page.getByTestId('dashboard-page')).toBeVisible({ timeout: 15_000 })
}

/** Leave the Workbench for the Dashboard and come back, both through the sidebar. */
export async function leaveWorkbenchAndReturn(page: Page): Promise<void> {
  await leaveForDashboard(page)
  await sidebarLink(page, 'Workbench').click()
  await waitForCanvasLoad(page)
}

/** Load the Workbench again in the same tab. */
export async function reloadWorkbench(page: Page): Promise<void> {
  await page.reload()
  await waitForCanvasLoad(page)
}

/** Leave a page for the Dashboard and come back with the Back button, with no page load; `ready` shows the page is drawn again. */
export async function leaveAndGoBack(page: Page, ready: Locator): Promise<void> {
  await leaveForDashboard(page)
  await page.goBack()
  await expect(ready).toBeVisible({ timeout: 15_000 })
}

/** Load a page again in the same tab; `ready` shows it is drawn again. */
export async function reloadPage(page: Page, ready: Locator): Promise<void> {
  await page.reload()
  await expect(ready).toBeVisible({ timeout: 15_000 })
}

/** Drag the middle of a handle by this many px. */
export async function dragBy(page: Page, handle: Locator, dx: number, dy: number): Promise<void> {
  const box = await handle.boundingBox()
  expect(box, 'the handle to drag is on the screen').toBeTruthy()
  const x = box!.x + box!.width / 2
  const y = box!.y + box!.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 12 })
  await page.mouse.up()
}
