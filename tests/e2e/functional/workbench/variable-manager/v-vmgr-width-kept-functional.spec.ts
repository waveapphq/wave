/** V-VMGR-WIDTH-KEPT: the Variable Manager keeps its width and collapsed state in the tab (REQ-5.2.1.50, SHELL-9). */

import { randomUUID } from 'node:crypto'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { createValidTest, logNode, openTest, startEdge, validateTest } from '../../../helpers/fn-seed'
import { clearSettledWorkbenchSession, openRunHistory, runTrackedTest } from '../../../helpers/k8s-run'

const DEFAULT_WIDTH = 320
const WIDEN_BY = 120

const panel = (page: Page): Locator => page.locator('[data-testid="variable-manager"]')

async function panelWidth(page: Page): Promise<number> {
  const box = await panel(page).boundingBox()
  return Math.round(box?.width ?? 0)
}

/** The panel is drawn at `width` px, give or take a rounding pixel. */
async function expectWidth(page: Page, width: number, message: string): Promise<void> {
  await expect.poll(async () => Math.abs((await panelWidth(page)) - width), { message }).toBeLessThanOrEqual(2)
}

/** Drag the resize handle left by WIDEN_BY px; returns the width the panel settles at. */
async function widen(page: Page): Promise<number> {
  const before = await panelWidth(page)
  const handle = await page.locator('[data-testid="variable-manager-resize-handle"]').boundingBox()
  expect(handle, 'the resize handle is drawn').toBeTruthy()
  const x = handle!.x + handle!.width / 2
  const y = handle!.y + handle!.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - WIDEN_BY, y, { steps: 6 })
  await page.mouse.up()
  await expect.poll(() => panelWidth(page), { message: 'the drag widens the panel' }).toBeGreaterThan(before + WIDEN_BY / 2)
  return panelWidth(page)
}

async function collapse(page: Page): Promise<void> {
  await panel(page).locator('button[aria-label="Collapse Variable Manager"]').click()
  await expect(panel(page)).toHaveAttribute('data-state', 'collapsed')
}

async function expand(page: Page): Promise<void> {
  await panel(page).locator('button[aria-label="Expand Variable Manager"]').click()
  await expect(panel(page)).toHaveAttribute('data-state', 'expanded')
}

/** Leave the Workbench for the Dashboard and come back, both from the sidebar, so the app is not loaded again. */
async function leaveAndReturn(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
  await expect(panel(page)).toHaveCount(0)
  await page.getByRole('link', { name: 'Workbench', exact: true }).click()
  await waitForCanvasLoad(page)
}

async function reload(page: Page): Promise<void> {
  await page.reload()
  await waitForCanvasLoad(page)
}

let testId = ''
let executionId = ''

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
  testId = await createValidTest(request, {
    name: `zz-vmgr-width-${randomUUID().slice(0, 8)}`,
    nodes: [logNode('width-log', 'Log', "'width'")],
    edges: [startEdge('width-log')],
  })
  const validation = await validateTest(request, testId, 'run')
  expect(validation.errors, JSON.stringify(validation.errors)).toEqual([])
  const run = await runTrackedTest(request, testId)
  expect(run.verdict, 'the tracked run for the history canvas passes').toBe('passed')
  executionId = run.executionId
  await clearSettledWorkbenchSession(request)
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
  if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
})

test.describe('V-VMGR-WIDTH-KEPT: the Variable Manager layout lasts for the tab', () => {
  test('the width is kept after leaving the Workbench, after a reload and in history mode; a new tab starts at 320 px', async ({
    page,
  }) => {
    await openTest(page, testId)
    await expect(panel(page)).toHaveAttribute('data-state', 'expanded')
    await expectWidth(page, DEFAULT_WIDTH, 'a fresh tab starts at the default width')
    const kept = await widen(page)

    await test.step('leaving the Workbench and coming back keeps the width', async () => {
      await leaveAndReturn(page)
      await expectWidth(page, kept, 'the width after leaving and coming back')
    })

    await test.step('a reload keeps the width', async () => {
      await reload(page)
      await expectWidth(page, kept, 'the width after a reload')
    })

    await test.step('the history Workbench opens at the same width', async () => {
      await openRunHistory(page, executionId)
      await expect(panel(page)).toHaveAttribute('data-state', 'expanded')
      await expectWidth(page, kept, 'the width in history mode')
    })

    await test.step('a new tab starts expanded at the default width', async () => {
      const tab = await page.context().newPage()
      await openRunHistory(tab, executionId)
      await expect(panel(tab)).toHaveAttribute('data-state', 'expanded')
      await expectWidth(tab, DEFAULT_WIDTH, 'a new tab starts at the default width')
      await tab.close()
    })
  })

  test('expanding returns to the kept width; the collapsed state is kept after leaving, after a reload and in history mode', async ({
    page,
  }) => {
    await openTest(page, testId)
    await expect(panel(page)).toHaveAttribute('data-state', 'expanded')
    const kept = await widen(page)

    await test.step('collapse then expand returns to the kept width', async () => {
      await collapse(page)
      await expand(page)
      await expectWidth(page, kept, 'the width after collapse and expand')
    })

    await test.step('a collapsed panel stays collapsed after leaving and coming back', async () => {
      await collapse(page)
      await leaveAndReturn(page)
      await expect(panel(page)).toHaveAttribute('data-state', 'collapsed')
    })

    await test.step('a collapsed panel stays collapsed after a reload', async () => {
      await reload(page)
      await expect(panel(page)).toHaveAttribute('data-state', 'collapsed')
    })

    await test.step('the history Workbench opens collapsed too, and expanding returns to the kept width', async () => {
      await openRunHistory(page, executionId)
      await expect(panel(page)).toHaveAttribute('data-state', 'collapsed')
      await expand(page)
      await expectWidth(page, kept, 'the width after expanding in history mode')
    })
  })
})
