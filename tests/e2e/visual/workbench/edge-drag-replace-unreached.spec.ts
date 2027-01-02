/** Edge drag onto an occupied input: the replaced edge looks the same whether or not Start reaches its Blocks (REQ-3.1.1.2). */

import { randomUUID } from 'node:crypto'
import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../helpers/config'
import { createValidTest, logNode, openTest, startEdge } from '../../helpers/fn-seed'
import { handleCenter, waitForConnectionEndAt } from '../../helpers/edge-drag'

// Reached pair: Start -> A2 -> B2. Unreached pair: A -> B, with no link from Start. C is the free drag source.
const A2 = 'rep-reached-a'
const B2 = 'rep-reached-b'
const A = 'rep-unreached-a'
const B = 'rep-unreached-b'
const C = 'rep-source-c'
const RED = 'rgb(239, 68, 68)'

const REPLACE_LOOK = { dash: '6 4', width: 2, opacity: 0.4, mark: '✕', markColor: RED }
const DIMMED_LOOK = { dash: 'none', width: 1, opacity: 0.3, mark: '', markColor: '' }

let testId = ''

interface EdgeLook {
  dash: string
  width: number
  opacity: number
  mark: string
  markColor: string
}

function edgeBetween(page: Page, source: string, target: string): Locator {
  return page.locator(`.react-flow__edge[aria-label="Edge from ${source} to ${target}"]`)
}

function block(page: Page, id: string): Locator {
  return page.locator(`[data-testid="workflow-node-${id}"][data-nodetype]`)
}

/** The drawn line and replace mark of one edge, as the browser computes them. */
async function edgeLook(edge: Locator): Promise<EdgeLook> {
  return edge.evaluate((el) => {
    const path = el.querySelector('path.react-flow__edge-path')
    const mark = el.querySelector('.react-flow__edge-text')
    const style = path ? getComputedStyle(path) : null
    const dash = style?.strokeDasharray ?? 'none'
    return {
      dash: dash === 'none' ? 'none' : dash.replace(/px/g, '').split(/[\s,]+/).filter(Boolean).join(' '),
      width: style ? Number.parseFloat(style.strokeWidth) : 0,
      opacity: style ? Number(style.opacity) : 0,
      mark: mark?.textContent ?? '',
      markColor: mark ? getComputedStyle(mark).fill : '',
    }
  })
}

/** Press on C's free output and hold the drag line on the default input of `target`, after its handles settle. */
async function holdNewLinkOn(page: Page, target: string): Promise<void> {
  const from = await handleCenter(block(page, C).locator('[data-testid="handle-output"]'))
  const input = block(page, target).locator('[data-testid="handle-input"]')
  const first = await handleCenter(input)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x, from.y + 20, { steps: 4 })
  await page.mouse.move(first.x, first.y, { steps: 15 })
  // The proximity "+" handle shifts the default input sideways; wait until it holds still.
  let last = ''
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await input.boundingBox())
        const still = now === last && now !== 'null'
        last = now
        return still
      },
      { message: `the input of ${target} holds still under the drag` },
    )
    .toBe(true)
  const settled = await handleCenter(input)
  await page.mouse.move(settled.x, settled.y, { steps: 6 })
  await waitForConnectionEndAt(page, settled)
}

/** Let go on empty canvas so nothing is linked. */
async function letGoOnEmptyCanvas(page: Page): Promise<void> {
  const pane = await page.locator('.react-flow__pane').boundingBox()
  expect(pane, 'the canvas pane is drawn').not.toBeNull()
  await page.mouse.move(pane!.x + pane!.width - 40, pane!.y + 40, { steps: 10 })
  await page.mouse.up()
}

test.describe('Edge Drag: replaced edge on Blocks Start does not reach', () => {
  test.beforeAll(async ({ request }) => {
    testId = await createValidTest(request, {
      name: `zz-edge-replace-unreached-${randomUUID().slice(0, 8)}`,
      nodes: [
        logNode(A2, 'A2', "'a2'", { x: 0, y: 100 }),
        logNode(B2, 'B2', "'b2'", { x: 0, y: 340 }),
        logNode(C, 'C', "'c'", { x: 260, y: 200 }),
        logNode(A, 'A', "'a'", { x: 520, y: 100 }),
        logNode(B, 'B', "'b'", { x: 520, y: 340 }),
      ],
      edges: [
        startEdge(A2),
        { id: 'rep-e-a2-b2', source: A2, target: B2 },
        { id: 'rep-e-a-b', source: A, target: B },
      ],
    })
    const stored = await request.get(`${BACKEND_URL}/tests/${testId}`)
    const links = ((await stored.json()).data.workflow.edges as Array<{ source: string; target: string }>).map(
      (edge) => `${edge.source}>${edge.target}`,
    )
    expect(links.sort(), 'the seed holds one reached pair and one unreached pair').toEqual(
      [`${A2}>${B2}`, `${A}>${B}`, `start-node>${A2}`].sort(),
    )
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
    await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
  })

  test('mid-drag on an unreached pair the replaced edge is dashed with the red x and the Blocks stay dimmed', async ({ page }) => {
    await openTest(page, testId)
    const replaced = edgeBetween(page, A, B)
    await expect(replaced, 'the unreached A to B edge is drawn').toHaveCount(1)
    expect(await edgeLook(replaced), 'at rest the unreached edge is dimmed').toEqual(DIMMED_LOOK)
    for (const id of [A, B]) {
      await expect(block(page, id).locator('[data-testid="node-status-bar"]'), `${id} is dimmed at rest`).toHaveAttribute(
        'data-muted',
        'true',
      )
    }

    await holdNewLinkOn(page, B)
    await expect.poll(() => edgeLook(replaced), { message: 'the replaced edge mid-drag' }).toEqual(REPLACE_LOOK)
    await expect(
      page.locator('.react-flow__edge-text').filter({ hasText: '✕' }),
      'only the replaced edge shows the x',
    ).toHaveCount(1)
    for (const id of [A, B]) {
      await expect(
        block(page, id).locator('[data-testid="node-status-bar"]'),
        `${id} stays dimmed mid-drag`,
      ).toHaveAttribute('data-muted', 'true')
    }
    await letGoOnEmptyCanvas(page)
  })

  test('mid-drag on a reached pair the replaced edge is dashed with the red x', async ({ page }) => {
    await openTest(page, testId)
    const replaced = edgeBetween(page, A2, B2)
    await expect(replaced, 'the reached A2 to B2 edge is drawn').toHaveCount(1)
    await holdNewLinkOn(page, B2)
    await expect.poll(() => edgeLook(replaced), { message: 'the replaced edge mid-drag' }).toEqual(REPLACE_LOOK)
    await letGoOnEmptyCanvas(page)
  })
})
