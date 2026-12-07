/** V-CANVAS-RESIZE: a Block or Note resize enables Save and is one Undo step per drag (REQ-3.1.1.1). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { createValidTest, logNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { storedNode } from '../../../helpers/entry-behavior'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { clickRedo, clickUndo, redoBtn, saveBtn, saveTest, undoBtn } from '../../../helpers/workbench'
import {
  dragResizeControl,
  pressResizeControl,
  selectBlock,
  selectNote,
  settledSize,
  undoToast,
  type ResizeSide,
} from '../../../helpers/canvas-resize'
import { randomUUID } from 'node:crypto'

const LOG = 'resize-log'
const NOTE = 'resize-note'

function noteNode(id: string, position: { x: number; y: number }): Record<string, unknown> {
  return {
    id,
    type: 'noteNode',
    position,
    width: 200,
    height: 100,
    data: {
      label: 'Note',
      elementType: 'note',
      nodeType: 'control',
      category: 'annotation',
      version: '1.0.0',
      expressionFields: [],
      templateFields: [],
      config: { values: { text: 'Resize me', color: 'slate' }, outputBindings: {}, profileBindings: [] },
    },
  }
}

/** One Undo restores the size from before the drag, one Redo the size after it, each with its toast. */
async function expectOneStep(
  page: Page,
  id: string,
  what: 'block' | 'note',
  before: { width: number; height: number },
  after: { width: number; height: number },
): Promise<void> {
  await clickUndo(page)
  await expect(undoToast(page, `Undone: Resize ${what}`)).toBeVisible()
  expect(await settledSize(page, id), 'one Undo restores the size from before the drag').toEqual(before)
  await clickRedo(page)
  await expect(undoToast(page, `Redone: Resize ${what}`)).toBeVisible()
  expect(await settledSize(page, id), 'Redo reapplies the drag').toEqual(after)
}

let testId = ''

test.beforeEach(async ({ request }) => {
  const log = logNode(LOG, 'Log', "'resize'", { x: 200, y: 140 })
  log.width = 200
  testId = await createValidTest(request, {
    name: `V-CANVAS-RESIZE ${Date.now()}-${randomUUID().slice(0, 4)}`,
    nodes: [log, noteNode(NOTE, { x: 520, y: 140 })],
    edges: [startEdge(LOG)],
  })
})

test.afterEach(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
  testId = ''
})

test('a Block width drag enables Save, is one Undo step, and keeps its width through save and reload', async ({
  page,
  request,
}) => {
  expect((await storedNode(request, testId, LOG)).width, 'the seed stores width 200').toBe(200)
  await openTest(page, testId)
  const start = await settledSize(page, LOG)
  expect(start.width, 'the Log draws its stored width').toBe(200)
  await expect(saveBtn(page)).toBeDisabled()
  await expect(undoBtn(page)).toBeDisabled()

  await selectBlock(page, LOG)
  const widened = await dragResizeControl(page, LOG, 'right', { dx: 60, dy: 0 })
  expect(Math.abs(widened.width - 260), 'the right edge drag widens the Block by 60 px').toBeLessThanOrEqual(2)
  await expect(saveBtn(page), 'a Block resize enables Save').toBeEnabled()
  await clickUndo(page)
  await expect(undoToast(page, 'Undone: Resize block')).toBeVisible()
  expect(await settledSize(page, LOG), 'one Undo restores the old width').toEqual(start)
  await expect(undoBtn(page), 'the drag was one Undo step').toBeDisabled()
  await clickRedo(page)
  await expect(undoToast(page, 'Redone: Resize block')).toBeVisible()
  expect(await settledSize(page, LOG), 'Redo reapplies the width').toEqual(widened)

  await pressResizeControl(page, LOG, 'right')
  expect(await settledSize(page, LOG), 'a release with no move changes nothing').toEqual(widened)
  await clickUndo(page)
  expect(await settledSize(page, LOG), 'a release with no change added no Undo step').toEqual(start)
  await expect(undoBtn(page)).toBeDisabled()
  await clickRedo(page)
  await expect(redoBtn(page)).toBeDisabled()

  await selectBlock(page, LOG)
  const fromLeft = await dragResizeControl(page, LOG, 'left', { dx: -40, dy: 0 })
  expect(Math.abs(fromLeft.width - widened.width - 40), 'the left edge drag widens the Block by 40 px').toBeLessThanOrEqual(2)
  await expectOneStep(page, LOG, 'block', widened, fromLeft)

  await saveTest(page)
  const saved = (await storedNode(request, testId, LOG)).width as number
  expect(Math.abs(saved - fromLeft.width), 'the saved width is the one drawn').toBeLessThanOrEqual(1)
  await page.reload()
  await waitForCanvasLoad(page)
  expect((await settledSize(page, LOG)).width, 'the width after reload').toBe(fromLeft.width)
})

test('a Note drag in each direction enables Save and is one Undo step', async ({ page, request }) => {
  const seeded = await storedNode(request, testId, NOTE)
  expect([seeded.width, seeded.height], 'the seed stores the Note at 200 x 100').toEqual([200, 100])
  await openTest(page, testId)
  await expect(saveBtn(page)).toBeDisabled()
  await expect(undoBtn(page)).toBeDisabled()

  const drags: ReadonlyArray<{ side: ResizeSide; dx: number; dy: number }> = [
    { side: 'right', dx: 60, dy: 0 },
    { side: 'bottom', dx: 0, dy: 40 },
    { side: 'bottom-right', dx: 30, dy: 30 },
    { side: 'left', dx: -40, dy: 0 },
    { side: 'top', dx: 0, dy: -30 },
    { side: 'top-left', dx: -20, dy: -20 },
  ]
  let last = await settledSize(page, NOTE)
  for (const drag of drags) {
    await selectNote(page, NOTE)
    const after = await dragResizeControl(page, NOTE, drag.side, { dx: drag.dx, dy: drag.dy })
    expect(after, `the ${drag.side} drag resizes the Note`).not.toEqual(last)
    await expect(saveBtn(page), `the ${drag.side} Note resize enables Save`).toBeEnabled()
    await expectOneStep(page, NOTE, 'note', last, after)
    last = after
  }
  for (let i = 0; i < drags.length; i += 1) await clickUndo(page)
  await expect(undoBtn(page), 'six drags were six Undo steps').toBeDisabled()
  for (let i = 0; i < drags.length; i += 1) await clickRedo(page)
  expect(await settledSize(page, NOTE), 'Redo reapplies every drag').toEqual(last)

  await saveTest(page)
  const stored = await storedNode(request, testId, NOTE)
  expect(Math.abs((stored.width as number) - last.width), 'the saved Note width').toBeLessThanOrEqual(1)
  expect(Math.abs((stored.height as number) - last.height), 'the saved Note height').toBeLessThanOrEqual(1)
})
