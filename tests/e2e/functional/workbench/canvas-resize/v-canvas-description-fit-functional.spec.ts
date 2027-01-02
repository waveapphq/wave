/** V-CANVAS-DESCRIPTION-FIT: a widened Block shows its whole description at the first width that fits it, as a fresh load does (REQ-3.1.1.1). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { createValidTest, logNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { storedNode } from '../../../helpers/entry-behavior'
import { dragResizeControl, selectBlock, settledSize } from '../../../helpers/canvas-resize'
import { randomUUID } from 'node:crypto'

const DESCRIPTION = 'Checks every service health endpoint and keeps each reply status'
const STEP = 6
/** The widest a Block draws (NODE_MAX_WIDTH): widening stops there. */
const MAX_WIDTH = 360
const testIds: string[] = []

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  for (const id of testIds) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
})

/** A described Log stored as a Save writes it: its width, and no measured size. */
function describedLog(id: string, width: number, position: { x: number; y: number }): Record<string, unknown> {
  const log = logNode(id, 'Log', "'fit'", position)
  delete log.measured
  log.width = width
  ;(log.data as Record<string, unknown>).description = DESCRIPTION
  return log
}

async function seedTest(request: Parameters<typeof createValidTest>[0], nodes: Array<Record<string, unknown>>): Promise<string> {
  const id = await createValidTest(request, {
    name: `V-CANVAS-DESCRIPTION-FIT ${Date.now()}-${randomUUID().slice(0, 4)}`,
    nodes,
    edges: [startEdge(nodes[0].id as string)],
  })
  testIds.push(id)
  return id
}

/** Whether the Block shows its description cut (the chevron shows or the text is clamped). */
async function descriptionState(page: Page, id: string): Promise<{ chevron: boolean; clamped: boolean }> {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  const card = page.locator(`[data-testid="workflow-node-${id}"]`)
  const chevron = (await card.locator('[data-testid="node-description-chevron"]').count()) > 0
  const clamped = await card
    .locator('[data-testid="node-description"]')
    .evaluate((el) => el.scrollHeight > el.clientHeight + 1)
  return { chevron, clamped }
}

test('widening shows the whole description at the first width a fresh load shows it whole', async ({ page, request }) => {
  // Left of Start, so Start holds the fitted view's right edge and the widened Block stays on the canvas.
  const start = await seedTest(request, [describedLog('fit-log', 250, { x: -460, y: 160 })])
  const seeded = await storedNode(request, start, 'fit-log')
  expect(seeded.width, 'the seed stores width 250').toBe(250)
  expect(seeded.measured, 'the seed stores no measured size').toBeUndefined()
  await openTest(page, start)
  expect(await descriptionState(page, 'fit-log'), 'at 250 px the description is cut').toEqual({ chevron: true, clamped: true })

  const seen: Array<{ width: number; chevron: boolean; clamped: boolean }> = []
  let whole: { width: number; chevron: boolean; clamped: boolean } | undefined
  // Widen in small steps up to the widest Block, so the fit is found whatever width the browser's font needs.
  let width = 250
  while (whole === undefined && width < MAX_WIDTH) {
    await selectBlock(page, 'fit-log')
    const next = (await dragResizeControl(page, 'fit-log', 'right', { dx: STEP, dy: 0 })).width
    expect(next, `each drag widens the Block: ${JSON.stringify(seen)}`).toBeGreaterThan(width)
    width = next
    const state = { width, ...(await descriptionState(page, 'fit-log')) }
    seen.push(state)
    if (!state.chevron) whole = state
  }
  expect(whole, `the chevron leaves while widening: ${JSON.stringify(seen)}`).toBeDefined()
  expect(whole!.clamped, 'with no chevron the whole description shows').toBe(false)
  const lastCut = seen[seen.length - 2]
  expect(lastCut, `the description was still cut one step before: ${JSON.stringify(seen)}`).toBeDefined()

  // A fresh load at the last cut width and at the first whole width.
  const fresh = await seedTest(request, [
    describedLog('fresh-cut', lastCut.width, { x: 200, y: 160 }),
    describedLog('fresh-whole', whole!.width, { x: 200, y: 360 }),
  ])
  for (const id of ['fresh-cut', 'fresh-whole']) {
    expect((await storedNode(request, fresh, id)).measured, `${id} is stored with no measured size, as a Save writes it`).toBeUndefined()
  }
  await openTest(page, fresh)
  expect((await settledSize(page, 'fresh-cut')).width).toBe(lastCut.width)
  expect(
    await descriptionState(page, 'fresh-cut'),
    `a fresh load at ${lastCut.width} px cuts the description as the widened Block did: ${JSON.stringify(seen)}`,
  ).toEqual({ chevron: true, clamped: true })
  expect(
    await descriptionState(page, 'fresh-whole'),
    `a fresh load at ${whole!.width} px shows it whole as the widened Block did`,
  ).toEqual({ chevron: false, clamped: false })
})
