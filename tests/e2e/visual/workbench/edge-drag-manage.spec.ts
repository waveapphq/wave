/** T7-T9: unlink, three ingress links, deleting links by position, dropping a link on its X (REQ-3.1.1.2). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { waitForCanvasBoxStable, waitForViewportSettled } from '../../helpers/canvas'
import { BACKEND_URL } from '../../helpers/config'
import { handleCenter } from '../../helpers/edge-drag'
import { logNode, openTest, startEdge } from '../../helpers/fn-seed'

const START = 'start-node'
const A = 'drag-manage-a'
const B = 'drag-manage-b'
const C = 'drag-manage-c'

type Link = [source: string, target: string]

let testId = ''

const nodeOf = (page: Page, id: string): Locator =>
  page.locator(id === START ? '[data-testid="start-node"]' : `[data-testid="workflow-node-${id}"]`)

const outputOf = (page: Page, id: string): Locator =>
  nodeOf(page, id).locator(id === START ? '.react-flow__handle' : '[data-testid="handle-output"]')

const linkOf = (page: Page, [source, target]: Link): Locator =>
  page.getByRole('group', { name: `Edge from ${source} to ${target}`, exact: true })

/** Exactly these links are on the canvas, and A has one ingress handle for each (one when it has none). */
async function expectLinks(page: Page, links: Link[], step: string): Promise<void> {
  for (const link of links) {
    await expect(linkOf(page, link), `${step}: ${link[0]} -> ${link[1]}`).toHaveCount(1)
  }
  await expect(page.locator('.react-flow__edge'), `${step}: no other link`).toHaveCount(links.length)
  await expect(
    nodeOf(page, A).locator('.react-flow__handle-top'),
    `${step}: A has one ingress handle per link`,
  ).toHaveCount(Math.max(links.length, 1))
}

/** Press on `source`'s output and pull the line out. */
async function pickUp(page: Page, source: string): Promise<void> {
  const from = await handleCenter(outputOf(page, source))
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x, from.y + 15, { steps: 5 })
}

/** Link `source` to A's only, empty input. */
async function linkToEmptyInput(page: Page, source: string): Promise<void> {
  const to = await handleCenter(nodeOf(page, A).locator('[data-testid="handle-input"]'))
  await pickUp(page, source)
  await page.mouse.move(to.x, to.y, { steps: 10 })
  await page.mouse.up()
  await expect(linkOf(page, [source, A]), `${source} -> A lands on the empty input`).toHaveCount(1)
}

/** Link `source` to A through the "+" input that shows while the drag is near A. */
async function linkThroughAdd(page: Page, source: string): Promise<void> {
  const box = await nodeOf(page, A).boundingBox()
  expect(box, 'A is on the canvas').not.toBeNull()
  await pickUp(page, source)
  const near = { x: box!.x + box!.width * 0.3, y: box!.y - 10 }
  await page.mouse.move(near.x, near.y, { steps: 15 })

  const add = nodeOf(page, A).locator('[data-testid="handle-input-add"]')
  // The canvas can skip the last step (one read per 32 ms), so keep the pointer moving until it reads one.
  await expect(async () => {
    await page.mouse.move(near.x + 2, near.y)
    await page.mouse.move(near.x, near.y)
    await expect(add).toBeVisible({ timeout: 500 })
  }, `the "+" input shows on A while the pointer moves near it`).toPass({ timeout: 5000 })
  await expect(add, `the "+" input shows on A while ${source} is dragged near it`).toBeVisible()
  const to = await handleCenter(add)
  await page.mouse.move(to.x, to.y, { steps: 5 })
  await page.mouse.up()
  await expect(linkOf(page, [source, A]), `${source} -> A lands on the "+" input`).toHaveCount(1)
}

/** Select one named link by its middle, then press `key`. */
async function removeLink(page: Page, link: Link, key: 'Backspace' | 'Delete'): Promise<void> {
  const middle = await linkOf(page, link)
    .locator('path.react-flow__edge-path')
    .evaluate((el) => {
      const path = el as SVGPathElement
      const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM()!)
      return { x: point.x, y: point.y }
    })
  await page.mouse.click(middle.x, middle.y)
  await page.keyboard.press(key)
  await expect(linkOf(page, link), `${key} removes ${link[0]} -> ${link[1]}`).toHaveCount(0)
}

async function storedLinks(page: Page): Promise<string[]> {
  const resp = await page.request.get(`${BACKEND_URL}/tests/${testId}`)
  expect(resp.ok(), `GET /tests/${testId}: ${resp.status()}`).toBeTruthy()
  const body = (await resp.json()) as { data: { workflow: { edges: { source: string; target: string }[] } } }
  return body.data.workflow.edges.map(({ source, target }) => `${source} -> ${target}`).sort()
}

test.describe('Edge Drag: Multi-Ingress & Deletion', () => {
  test.beforeAll(async ({ request }) => {
    const resp = await request.post(`${BACKEND_URL}/tests`, {
      data: {
        name: `Edge Drag Manage ${Date.now()}`,
        version: '1.0.0',
        workflow: {
          nodes: [
            logNode(B, 'B', '"b"', { x: -320, y: 160 }),
            logNode(C, 'C', '"c"', { x: 200, y: 160 }),
            logNode(A, 'A', '"a"', { x: -60, y: 400 }),
          ],
          edges: [startEdge(A)],
        },
        variables: {},
      },
    })
    expect(resp.ok(), `POST /tests: ${resp.status()} ${await resp.text()}`).toBeTruthy()
    testId = (await resp.json()).data.id
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => {})
    await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => {})
  })

  test('T7-T9: unlink, 3 ingress, delete edges, drop-on-X deletion', async ({ page }) => {
    test.setTimeout(90000)
    await page.setViewportSize({ width: 1280, height: 900 })
    await openTest(page, testId)

    await page.locator('button[aria-label="Collapse Variable Manager"]').click()
    await expect(page.locator('[data-testid="variable-manager"]')).toHaveAttribute('data-state', 'collapsed')
    await waitForCanvasBoxStable(page)
    await page.locator('.react-flow__controls-fitview').click()
    await waitForViewportSettled(page)

    await expectLinks(page, [[START, A]], 'seed')

    // T7: unlink A, build three ingress links, delete one, add it back
    await nodeOf(page, A).click({ button: 'right' })
    await page.locator('[role="menuitem"]').filter({ hasText: 'Unlink' }).click()
    await expectLinks(page, [], 'T7 unlink')

    await linkToEmptyInput(page, START)
    await expectLinks(page, [[START, A]], 'T7 first link')

    await linkThroughAdd(page, B)
    await expectLinks(page, [[START, A], [B, A]], 'T7 second link')

    await linkThroughAdd(page, C)
    await expectLinks(page, [[START, A], [B, A], [C, A]], 'T7 third link')

    await removeLink(page, [START, A], 'Backspace')
    await expectLinks(page, [[B, A], [C, A]], 'T7 delete the first link')

    await linkThroughAdd(page, START)
    await expectLinks(page, [[B, A], [C, A], [START, A]], 'T7 add it back')

    const save = page.locator('[data-testid="toolbar-save-button"]')
    await expect(save).toBeEnabled()
    await save.click()
    await expect(save).toBeDisabled()
    expect(await storedLinks(page), 'the saved Test holds the three links').toEqual(
      [`${B} -> ${A}`, `${C} -> ${A}`, `${START} -> ${A}`].sort(),
    )

    // T8: delete the first, a middle and the last ingress link
    await removeLink(page, [B, A], 'Delete')
    await expectLinks(page, [[C, A], [START, A]], 'T8 delete the first ingress')

    await linkThroughAdd(page, B)
    await expectLinks(page, [[C, A], [START, A], [B, A]], 'T8 add B back')

    await removeLink(page, [START, A], 'Delete')
    await expectLinks(page, [[C, A], [B, A]], 'T8 delete the middle ingress')

    await removeLink(page, [B, A], 'Delete')
    await expectLinks(page, [[C, A]], 'T8 delete the last ingress')

    await removeLink(page, [C, A], 'Delete')
    await expectLinks(page, [], 'T8 delete the only ingress')

    // T9: drag the link off A and drop it on its X
    await linkToEmptyInput(page, START)
    await expectLinks(page, [[START, A]], 'T9 link to drop')

    const input = await handleCenter(nodeOf(page, A).locator('[data-testid="handle-input"]'))
    await page.mouse.move(input.x, input.y)
    await page.mouse.down()
    await page.mouse.move(input.x, input.y - 40, { steps: 5 })

    const x = page.locator('.react-flow__edge-text').filter({ hasText: '✕' })
    await expect(x, 'T9: the dragged link shows its X').toHaveCount(1)
    // The X turns red only once the canvas knows the pointer is over it, so drop only then.
    await expect(async () => {
      const at = await handleCenter(x)
      await page.mouse.move(at.x, at.y, { steps: 5 })
      await expect(x).toHaveCSS('fill', 'rgb(239, 68, 68)', { timeout: 500 })
    }, 'T9: the X turns red under the pointer').toPass({ timeout: 5000 })
    await page.mouse.up()

    await expectLinks(page, [], 'T9 drop on X')
    await expect(x, 'T9: the X is gone').toHaveCount(0)
  })
})
