/** V-CANVAS-BLOCK-HEIGHT: a Block resizes in width only and its height always follows its text (REQ-3.1.1.1). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { waitForViewportSettled } from '../../../helpers/canvas'
import { createValidTest, logNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { storedNode } from '../../../helpers/entry-behavior'
import { dragNodeBy, saveBtn, saveTest } from '../../../helpers/workbench'
import { dragResizeControl, nodeWrapper, resizeControl, resizeControls, selectBlock } from '../../../helpers/canvas-resize'
import { randomUUID } from 'node:crypto'

const DESCRIPTION = 'Calls the health endpoint and keeps the reply status for later'
const CHECK = 'height-check'

let testId = ''

test.afterEach(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
  testId = ''
})

/** The screen gap above the topmost and below the lowest drawn node, a card counted whole even past its wrapper. */
async function fitMargins(page: Page): Promise<{ top: number; bottom: number }> {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="workflow-canvas"] .react-flow') as HTMLElement
    const box = canvas.getBoundingClientRect()
    let top = Number.POSITIVE_INFINITY
    let bottom = Number.NEGATIVE_INFINITY
    for (const node of Array.from(document.querySelectorAll('[data-testid="workflow-canvas"] .react-flow__node'))) {
      for (const el of [node, ...Array.from(node.children)]) {
        const r = el.getBoundingClientRect()
        if (r.height === 0) continue
        top = Math.min(top, r.top)
        bottom = Math.max(bottom, r.bottom)
      }
    }
    return { top: top - box.top, bottom: box.bottom - bottom }
  })
}

test('a Block offers only its left and right resize edges and a resize saves no height', async ({ page, request }) => {
  const log = logNode(CHECK, 'Log', "'width only'", { x: 200, y: 140 })
  log.width = 200
  testId = await createValidTest(request, {
    name: `V-CANVAS-BLOCK-HEIGHT ${Date.now()}-${randomUUID().slice(0, 4)}`,
    nodes: [log],
    edges: [startEdge(CHECK)],
  })
  expect((await storedNode(request, testId, CHECK)).height, 'the seed stores no height').toBeUndefined()
  await openTest(page, testId)
  await selectBlock(page, CHECK)

  await expect(resizeControls(page, CHECK), 'a Block offers two resize controls').toHaveCount(2)
  await expect(resizeControl(page, CHECK, 'left')).toHaveCount(1)
  await expect(resizeControl(page, CHECK, 'right')).toHaveCount(1)

  await dragResizeControl(page, CHECK, 'right', { dx: 60, dy: 0 })
  await saveTest(page)
  const stored = await storedNode(request, testId, CHECK)
  expect(Math.abs((stored.width as number) - 260), 'the saved width').toBeLessThanOrEqual(2)
  expect(stored.height, 'a Block resize saves no height').toBeUndefined()
})

test('a Block saved with a height loads following its text, unchanged, and Fit View frames it evenly', async ({
  page,
  request,
}) => {
  const logs = ['Fetch token', 'Call service', 'Read status'].map((name, index) =>
    logNode(`height-log-${index}`, name, `'${name}'`, { x: 200, y: 100 + index * 140 }),
  )
  const check = logNode(CHECK, 'Check service', "'check'", { x: 200, y: 520 })
  check.width = 287
  check.height = 73
  ;(check.data as Record<string, unknown>).description = DESCRIPTION
  const nodes = [...logs, check]
  testId = await createValidTest(request, {
    name: `V-CANVAS-BLOCK-HEIGHT stored ${Date.now()}-${randomUUID().slice(0, 4)}`,
    nodes,
    edges: [
      startEdge('height-log-0'),
      ...nodes.slice(1).map((node, index) => ({ id: `e-height-${index}`, source: nodes[index].id, target: node.id })),
    ],
  })
  const seeded = await storedNode(request, testId, CHECK)
  expect([seeded.width, seeded.height], 'the seed stores width 287 and height 73').toEqual([287, 73])

  await openTest(page, testId)
  const card = page.locator(`[data-testid="workflow-node-${CHECK}"]`)
  const cardHeight = await card.evaluate((el) => (el as HTMLElement).offsetHeight)
  expect(cardHeight, 'the two-line description makes the card taller than the stored 73').toBeGreaterThan(73)
  await expect
    .poll(() => nodeWrapper(page, CHECK).evaluate((el) => (el as HTMLElement).offsetHeight), {
      message: 'the Block box follows its card, not the stored height',
    })
    .toBe(cardHeight)
  await expect(saveBtn(page), 'dropping the stored height leaves the Test unchanged').toBeDisabled()

  await page.getByRole('button', { name: 'Fit View', exact: true }).click()
  await waitForViewportSettled(page)
  const margins = await fitMargins(page)
  expect(margins.bottom, 'the lowest Block is shown whole').toBeGreaterThan(0)
  expect(Math.abs(margins.bottom - margins.top), `Fit View leaves the same margin below as above: ${JSON.stringify(margins)}`).toBeLessThanOrEqual(1.5)

  await dragNodeBy(page, CHECK, { dx: 40, dy: 0 })
  await saveTest(page)
  expect((await storedNode(request, testId, CHECK)).height, 'the next save writes no Block height').toBeUndefined()
})
