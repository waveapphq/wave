/** V-LAYOUT-WORKBENCH-PANELS: the Console, the Block palette and the Variable Manager come back as they were left in the tab (REQ-5.2.1.50, REQ-3.1.3.11, SHELL-9). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasBoxStable, waitForCanvasLoad } from '../../../helpers/canvas'
import { openTest, releaseWorkbenchOwnership } from '../../../helpers/fn-seed'
import { dragBy, leaveWorkbenchAndReturn, reloadWorkbench } from '../../../helpers/layout-kept'
import { deleteEntities, seedQuickTest, uniqueName } from '../../../helpers/tracked-run'

const CONSOLE_FIRST_HEIGHT = 200
const VAR_MANAGER_DEFAULT_WIDTH = 320
const STRIP_WIDTH = 64
const WIDEST_SHARE = 0.6

let testId = ''

test.use({ viewport: { width: 1440, height: 900 } })

test.beforeAll(async ({ request }) => {
  testId = await seedQuickTest(request, uniqueName('zz-layout-panels'))
})

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { tests: [testId] })
})

const consolePanel = (page: Page): Locator => page.getByTestId('console-panel')
const palette = (page: Page): Locator => page.getByTestId('block-palette')
const varManager = (page: Page): Locator => page.getByTestId('variable-manager')

async function sizeOf(target: Locator, side: 'width' | 'height'): Promise<number> {
  return Math.round((await target.boundingBox())?.[side] ?? 0)
}

/** The part is drawn at `px`, give or take two rounding pixels. */
async function expectSize(target: Locator, side: 'width' | 'height', px: number, what: string): Promise<void> {
  await expect
    .poll(async () => Math.abs((await sizeOf(target, side)) - px), { message: `${what}: ${px} px` })
    .toBeLessThanOrEqual(2)
}

async function toggleConsole(page: Page, to: 'expanded' | 'collapsed'): Promise<void> {
  await consolePanel(page).getByRole('button', { name: 'Toggle console', exact: true }).click()
  await expect(consolePanel(page)).toHaveAttribute('data-state', to)
}

async function togglePalette(page: Page, to: 'expanded' | 'collapsed'): Promise<void> {
  const name = to === 'expanded' ? 'Expand palette' : 'Collapse palette'
  await palette(page).getByRole('button', { name, exact: true }).click()
  await expect(palette(page)).toHaveAttribute('data-state', to)
  await waitForCanvasBoxStable(page)
}

/** Drag a panel's handle; returns the size the panel settles at. */
async function dragTo(page: Page, handleId: string, dx: number, dy: number, panel: Locator, side: 'width' | 'height'): Promise<number> {
  const before = await sizeOf(panel, side)
  await dragBy(page, page.locator(`#${handleId}`), dx, dy)
  await expect.poll(() => sizeOf(panel, side), { message: 'the drag resizes the panel' }).not.toBe(before)
  await waitForCanvasBoxStable(page)
  return sizeOf(panel, side)
}

/** The Workbench on the same Test in a new tab of this browser. */
async function openNewTab(page: Page): Promise<Page> {
  await releaseWorkbenchOwnership(page.request)
  const tab = await page.context().newPage()
  await tab.goto(`/workbench?editTest=${testId}`)
  await waitForCanvasLoad(tab)
  return tab
}

test.describe('V-LAYOUT-WORKBENCH-PANELS: the panels come back as they were left', () => {
  test('the Console keeps its height through a collapse, a leave and a reload, and its open state; a new tab starts closed at 200 px', async ({
    page,
  }) => {
    await openTest(page, testId)
    await expect(consolePanel(page), 'a new tab starts with the Console closed').toHaveAttribute('data-state', 'collapsed')
    await toggleConsole(page, 'expanded')
    await expectSize(consolePanel(page), 'height', CONSOLE_FIRST_HEIGHT, 'the first opening')
    const kept = await dragTo(page, 'console-resize-handle', 0, -150, consolePanel(page), 'height')
    expect(kept, 'the drag made it taller').toBeGreaterThan(CONSOLE_FIRST_HEIGHT + 100)

    await toggleConsole(page, 'collapsed')
    await toggleConsole(page, 'expanded')
    await expectSize(consolePanel(page), 'height', kept, 'opened again in the same visit')

    await leaveWorkbenchAndReturn(page)
    await expect(consolePanel(page), 'open after leaving').toHaveAttribute('data-state', 'expanded')
    await expectSize(consolePanel(page), 'height', kept, 'after leaving')

    await reloadWorkbench(page)
    await expect(consolePanel(page), 'open after a reload').toHaveAttribute('data-state', 'expanded')
    await expectSize(consolePanel(page), 'height', kept, 'after a reload')

    await toggleConsole(page, 'collapsed')
    await reloadWorkbench(page)
    await expect(consolePanel(page), 'closed stays closed').toHaveAttribute('data-state', 'collapsed')
    await toggleConsole(page, 'expanded')
    await expectSize(consolePanel(page), 'height', kept, 'opened after a reload')

    const tab = await openNewTab(page)
    await expect(consolePanel(tab), 'a new tab starts from the default').toHaveAttribute('data-state', 'collapsed')
    await toggleConsole(tab, 'expanded')
    await expectSize(consolePanel(tab), 'height', CONSOLE_FIRST_HEIGHT, 'the first opening in a new tab')
    await tab.close()
  })

  test('the palette stays open or closed after a leave and a reload; a new tab starts with the closed strip', async ({ page }) => {
    await openTest(page, testId)
    await expect(palette(page)).toHaveAttribute('data-state', 'collapsed')
    await togglePalette(page, 'expanded')

    await leaveWorkbenchAndReturn(page)
    await expect(palette(page), 'open after leaving').toHaveAttribute('data-state', 'expanded')
    await reloadWorkbench(page)
    await expect(palette(page), 'open after a reload').toHaveAttribute('data-state', 'expanded')

    await togglePalette(page, 'collapsed')
    await leaveWorkbenchAndReturn(page)
    await expect(palette(page), 'closed after leaving').toHaveAttribute('data-state', 'collapsed')

    // The new tab takes the Workbench session, so it comes last, with the palette open in the first tab.
    await togglePalette(page, 'expanded')
    const tab = await openNewTab(page)
    await expect(palette(tab), 'a new tab starts from the default').toHaveAttribute('data-state', 'collapsed')
    await tab.close()
  })

  test('opening the palette or a smaller window narrows the Variable Manager on screen only: the dragged width comes back', async ({
    page,
  }) => {
    await openTest(page, testId)
    await expectSize(varManager(page), 'width', VAR_MANAGER_DEFAULT_WIDTH, 'a new tab')
    const kept = await dragTo(page, 'variable-manager-resize-handle', -300, 0, varManager(page), 'width')

    await test.step('the palette opens and closes', async () => {
      await togglePalette(page, 'expanded')
      await togglePalette(page, 'collapsed')
      await expectSize(varManager(page), 'width', kept, 'the palette closed again')
    })

    await test.step('a reload with the palette open, then the palette closes', async () => {
      await togglePalette(page, 'expanded')
      await reloadWorkbench(page)
      await togglePalette(page, 'collapsed')
      await expectSize(varManager(page), 'width', kept, 'the palette closed after the reload')
    })

    await test.step('a smaller browser window, then the first one', async () => {
      await page.setViewportSize({ width: 1000, height: 900 })
      await expect.poll(() => sizeOf(varManager(page), 'width'), { message: 'the smaller window narrows it' }).toBeLessThan(kept)
      await page.setViewportSize({ width: 1440, height: 900 })
      await expectSize(varManager(page), 'width', kept, 'the window is wide again')
    })
  })

  test('the Variable Manager is at most 60% of the area beside the palette, in a narrow and in a wide window', async ({ page }) => {
    await openTest(page, testId)
    for (const width of [1280, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      await waitForCanvasBoxStable(page)
      await dragBy(page, page.locator('#variable-manager-resize-handle'), -width, 0)
      const area = (await sizeOf(page.getByTestId('canvas-main-content'), 'width')) - STRIP_WIDTH
      await expect
        .poll(async () => Math.abs((await sizeOf(varManager(page), 'width')) / area - WIDEST_SHARE), {
          message: `the widest Variable Manager in a ${width} px window is 60% of ${area} px`,
        })
        .toBeLessThan(0.005)
    }
  })
})
