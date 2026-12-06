/** V-CANVAS-LANES-FUNCTIONAL: links on a lane that a removed branch or a mode switch takes away (PARALLEL-3, WAIT-13, REQ-3.1.1.3, REQ-3.5.1.11, REQ-3.5.4.3). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { clickRedo, clickUndo, removeLinksDialog, saveBlockSheetRemovingLinks } from '../../../helpers/workbench'
import {
  LANE_VIEWPORT,
  controlNode,
  deleteTest,
  dropBelow,
  edge,
  edgeOnCanvas,
  edgesFrom,
  expectDrawnFromLane,
  expectSavedLane,
  expr,
  laneDot,
  openConfig,
  openLaneCanvas,
  parallelNode,
  quickAddLogAfter,
  saveCanvas,
  saveConfig,
  savedEdges,
  seedTest,
  setLogText,
  type SavedEdge,
} from './lanes-helpers'

test.use({ viewport: LANE_VIEWPORT })

const DIALOG_BODY = 'The new mode keeps only the main link out of this Block. Its other links are removed.'

function waitUntilBlock(id: string, mode: 'retry' | 'watch', position: { x: number; y: number }) {
  return controlNode({
    id,
    label: 'Wait Until',
    elementType: 'wait-until',
    category: 'timing',
    description: id,
    values: {
      conditions: [expr(`${id}-c0`, 'True')],
      timeout: 5000,
      check_interval: 200,
      message: `${id} gave up`,
      mode,
      fail_current_scope: false,
    },
    position,
  })
}

function assertBlock(id: string, mode: 'split' | 'single', position: { x: number; y: number }) {
  return controlNode({
    id,
    label: 'Assert',
    elementType: 'assert',
    category: 'flow',
    description: id,
    values: { assertions: [expr(`${id}-a`, 'True')], mode, fail_current_scope: false },
    position,
  })
}

/** The stored mode of a Block. */
async function storedMode(request: APIRequestContext, testId: string, id: string): Promise<unknown> {
  const resp = await request.get(`${BACKEND_URL}/tests/${testId}`)
  expect(resp.ok(), `GET /tests/${testId} failed: ${resp.status()}`).toBeTruthy()
  const body = await resp.json()
  const nodes = ((body.data ?? body).workflow?.nodes ?? []) as Array<{ id: string; data: { config: { values: Record<string, unknown> } } }>
  return nodes.find((node) => node.id === id)?.data.config.values.mode
}

/** The links out of a Block as [lane, target], sorted. */
function lanesOut(edges: readonly SavedEdge[], source: string): Array<[string | null, string]> {
  return edges
    .filter((e) => e.source === source)
    .map((e): [string | null, string] => [e.sourceHandle ?? null, e.target])
    .sort((a, b) => a[1].localeCompare(b[1]))
}

/** Pick a mode in the open window: the label of its radio. */
async function pickMode(sheet: Locator, radioId: string): Promise<void> {
  await sheet.locator(`label[for="${radioId}"]`).click()
  await expect(sheet.locator(`#${radioId}`)).toHaveAttribute('data-state', 'checked')
}

/** Save the window: the question shows its texts; Escape leaves it open; Cancel goes back to the window. */
async function saveThenCancel(page: Page, sheet: Locator): Promise<void> {
  await sheet.getByRole('button', { name: 'Save', exact: true }).click()
  const dialog = removeLinksDialog(page)
  await expect(dialog, 'the switch asks before it removes links').toBeVisible()
  await expect(dialog).toContainText(DIALOG_BODY)
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Remove and save', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog, 'Escape does nothing on the question').toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(sheet, 'Cancel goes back to the window').toBeVisible()
}

/** Save a window whose switch removes no link: no question, the window closes. */
async function saveWithoutQuestion(page: Page, sheet: Locator): Promise<void> {
  await sheet.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(removeLinksDialog(page), 'a switch that removes no link asks nothing').toHaveCount(0)
}

test.describe('V-CANVAS-LANES-FUNCTIONAL: lanes taken away', () => {
  test('Parallel: removing a branch removes its lane and its link; the other lanes keep theirs', async ({
    page,
    request,
  }) => {
    const par = parallelNode({
      id: 'par',
      description: 'par',
      branches: [
        { id: 'branch_1', name: 'b1' },
        { id: 'branch_2', name: 'b2' },
        { id: 'branch_3', name: 'b3' },
      ],
      position: { x: 0, y: 150 },
    })
    const testId = await seedTest(request, { name: 'V-CANVAS-LANES parallel remove', nodes: [par], edges: [edge('start-node', 'par')] })
    try {
      await openLaneCanvas(page, testId)
      const lanes = ['branch_1', 'branch_2', 'branch_3', 'then']
      const logs = new Map<string, string>()
      for (const lane of lanes) {
        const id = await dropBelow(page, 'par', lane)
        await setLogText(page, id, `remove-${lane}`)
        logs.set(lane, id)
        await expectDrawnFromLane(page, 'par', lane, id)
      }
      await saveCanvas(page)
      const before = await savedEdges(request, testId)
      for (const lane of lanes) expectSavedLane(before, 'par', lane, logs.get(lane)!)

      const sheet = await openConfig(page, 'par')
      await sheet.locator('[data-testid="parallel-branch-delete-branch_2"]').click()
      await expect(sheet.locator('[data-testid="parallel-branch-card-branch_2"]')).toHaveCount(0)
      await saveConfig(sheet)

      await expect(laneDot(page, 'par', 'branch_2'), 'the removed branch has no lane').toHaveCount(0)
      await expect(edgeOnCanvas(page, 'par', logs.get('branch_2')!), 'its link is gone from the canvas').toHaveCount(0)
      for (const lane of ['branch_1', 'branch_3', 'then']) await expectDrawnFromLane(page, 'par', lane, logs.get(lane)!)

      await saveCanvas(page)
      const after = await savedEdges(request, testId)
      expect.soft(after.filter((e) => e.target === logs.get('branch_2')), 'the removed lane link is not saved').toEqual([])
      for (const lane of ['branch_1', 'branch_3', 'then']) expectSavedLane(after, 'par', lane, logs.get(lane)!)
    } finally {
      await deleteTest(request, testId)
    }
  })

  test('Wait Until Retry to Watch: the question, Cancel keeps every link, Remove and save keeps the exit link, one undo', async ({
    page,
    request,
  }) => {
    const testId = await seedTest(request, {
      name: 'V-CANVAS-LANES wait mode',
      nodes: [waitUntilBlock('wu', 'retry', { x: 0, y: 150 })],
      edges: [edge('start-node', 'wu')],
    })
    try {
      await openLaneCanvas(page, testId)
      const retryLog = await dropBelow(page, 'wu', 'retry')
      await setLogText(page, retryLog, 'mode-retry')
      const thenLog = await quickAddLogAfter(page, 'wu')
      await setLogText(page, thenLog, 'mode-then')
      await expectDrawnFromLane(page, 'wu', 'retry', retryLog)
      await expectDrawnFromLane(page, 'wu', 'then', thenLog)
      await saveCanvas(page)
      expect(lanesOut(await savedEdges(request, testId), 'wu')).toEqual(
        [
          ['retry', retryLog],
          ['then', thenLog],
        ].sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
      )

      await test.step('Watch, Save: the question; Cancel keeps both links and the window', async () => {
        const sheet = await openConfig(page, 'wu')
        await pickMode(sheet, 'wait-mode-watch')
        await saveThenCancel(page, sheet)
        await expectDrawnFromLane(page, 'wu', 'retry', retryLog)
        await expectDrawnFromLane(page, 'wu', 'then', thenLog)

        await saveBlockSheetRemovingLinks(page, sheet)
        await expect(laneDot(page, 'wu', 'retry'), 'Watch mode draws no retry lane').toHaveCount(0)
        await expect(laneDot(page, 'wu', null), 'Watch mode draws one exit dot').toHaveCount(1)
        await expect(edgeOnCanvas(page, 'wu', retryLog), 'the retry link is removed').toHaveCount(0)
        await expectDrawnFromLane(page, 'wu', null, thenLog)
      })

      await test.step('one undo brings the retry lane and its link back; redo removes them again', async () => {
        await clickUndo(page)
        await expect(laneDot(page, 'wu', 'retry')).toHaveCount(1)
        await expectDrawnFromLane(page, 'wu', 'retry', retryLog)
        await expectDrawnFromLane(page, 'wu', 'then', thenLog)
        await clickRedo(page)
        await expect(laneDot(page, 'wu', 'retry')).toHaveCount(0)
        await expect(edgeOnCanvas(page, 'wu', retryLog)).toHaveCount(0)
        await expectDrawnFromLane(page, 'wu', null, thenLog)
      })

      await test.step('saved and reloaded: Watch with the exit link only', async () => {
        await saveCanvas(page)
        expect(lanesOut(await savedEdges(request, testId), 'wu')).toEqual([[null, thenLog]])
        expect(await storedMode(request, testId, 'wu')).toBe('watch')
        await openLaneCanvas(page, testId)
        await expect(laneDot(page, 'wu', 'retry')).toHaveCount(0)
        await expectDrawnFromLane(page, 'wu', null, thenLog)
        await expect(edgeOnCanvas(page, 'wu', retryLog)).toHaveCount(0)
      })
    } finally {
      await deleteTest(request, testId)
    }
  })

  test('Assert Split to Single: the question, Cancel keeps every link, Remove and save moves the pass link to the single output, one undo', async ({
    page,
    request,
  }) => {
    const testId = await seedTest(request, {
      name: 'V-CANVAS-LANES assert mode',
      nodes: [assertBlock('as', 'split', { x: 0, y: 150 })],
      edges: [edge('start-node', 'as')],
    })
    try {
      await openLaneCanvas(page, testId)
      const passLog = await dropBelow(page, 'as', 'pass')
      await setLogText(page, passLog, 'mode-pass')
      const failLog = await quickAddLogAfter(page, 'as')
      await setLogText(page, failLog, 'mode-fail')
      await expectDrawnFromLane(page, 'as', 'pass', passLog)
      await expectDrawnFromLane(page, 'as', 'fail', failLog)
      await saveCanvas(page)
      const before = await savedEdges(request, testId)
      expectSavedLane(before, 'as', 'pass', passLog)
      expectSavedLane(before, 'as', 'fail', failLog)

      await test.step('Single, Save: the question; Cancel keeps both links and the window', async () => {
        const sheet = await openConfig(page, 'as')
        await pickMode(sheet, 'mode-single')
        await saveThenCancel(page, sheet)
        await expectDrawnFromLane(page, 'as', 'pass', passLog)
        await expectDrawnFromLane(page, 'as', 'fail', failLog)

        await saveBlockSheetRemovingLinks(page, sheet)
        await expect(laneDot(page, 'as', 'pass'), 'single mode draws no pass lane').toHaveCount(0)
        await expect(laneDot(page, 'as', null), 'single mode draws one exit dot').toHaveCount(1)
        await expect(edgeOnCanvas(page, 'as', failLog), 'the fail link is removed').toHaveCount(0)
        await expectDrawnFromLane(page, 'as', null, passLog)
      })

      await test.step('one undo brings the pass and fail lanes and links back; redo removes the fail link again', async () => {
        await clickUndo(page)
        await expectDrawnFromLane(page, 'as', 'pass', passLog)
        await expectDrawnFromLane(page, 'as', 'fail', failLog)
        await clickRedo(page)
        await expect(edgeOnCanvas(page, 'as', failLog)).toHaveCount(0)
        await expectDrawnFromLane(page, 'as', null, passLog)
      })

      await test.step('saved and reloaded: Single with the pass link on its output', async () => {
        await saveCanvas(page)
        expect(lanesOut(await savedEdges(request, testId), 'as')).toEqual([[null, passLog]])
        expect(await storedMode(request, testId, 'as')).toBe('single')
        await openLaneCanvas(page, testId)
        await expect(laneDot(page, 'as', 'pass')).toHaveCount(0)
        await expectDrawnFromLane(page, 'as', null, passLog)
        await expect(edgeOnCanvas(page, 'as', failLog)).toHaveCount(0)
      })
    } finally {
      await deleteTest(request, testId)
    }
  })

  test('a switch that removes no link asks nothing: Watch to Retry, Single to Split, and a lone main link', async ({
    page,
    request,
  }) => {
    const testId = await seedTest(request, {
      name: 'V-CANVAS-LANES mode keeps',
      nodes: [
        waitUntilBlock('ww', 'watch', { x: 0, y: 150 }),
        assertBlock('sa', 'single', { x: 450, y: 150 }),
        waitUntilBlock('wr', 'retry', { x: 900, y: 150 }),
        assertBlock('sp', 'split', { x: 1350, y: 150 }),
      ],
      edges: [edge('start-node', 'ww'), edge('start-node', 'sa'), edge('start-node', 'wr'), edge('start-node', 'sp')],
    })
    try {
      await openLaneCanvas(page, testId)
      const logs = {
        ww: await dropBelow(page, 'ww', null),
        sa: await dropBelow(page, 'sa', null),
        wr: await dropBelow(page, 'wr', 'then'),
        sp: await dropBelow(page, 'sp', 'pass'),
      }
      for (const [id, log] of Object.entries(logs)) await setLogText(page, log, `keep-${id}`)
      await expectDrawnFromLane(page, 'wr', 'then', logs.wr)
      await expectDrawnFromLane(page, 'sp', 'pass', logs.sp)
      await saveCanvas(page)

      await test.step('Watch to Retry: no question, the exit link moves to then', async () => {
        const sheet = await openConfig(page, 'ww')
        await pickMode(sheet, 'wait-mode-retry')
        await saveWithoutQuestion(page, sheet)
        await expectDrawnFromLane(page, 'ww', 'then', logs.ww)
      })

      await test.step('Single to Split: no question, the output link moves to pass', async () => {
        const sheet = await openConfig(page, 'sa')
        await pickMode(sheet, 'mode-split')
        await saveWithoutQuestion(page, sheet)
        await expectDrawnFromLane(page, 'sa', 'pass', logs.sa)
      })

      await test.step('Retry to Watch with only the exit link: no question, the link stays on the exit', async () => {
        const sheet = await openConfig(page, 'wr')
        await pickMode(sheet, 'wait-mode-watch')
        await saveWithoutQuestion(page, sheet)
        await expectDrawnFromLane(page, 'wr', null, logs.wr)
      })

      await test.step('Split to Single with only the pass link: no question, the link moves to the output', async () => {
        const sheet = await openConfig(page, 'sp')
        await pickMode(sheet, 'mode-single')
        await saveWithoutQuestion(page, sheet)
        await expectDrawnFromLane(page, 'sp', null, logs.sp)
      })

      await test.step('saved and reloaded: every main link kept on the lane its mode draws', async () => {
        await saveCanvas(page)
        const saved = await savedEdges(request, testId)
        expect(lanesOut(saved, 'ww')).toEqual([['then', logs.ww]])
        expect(lanesOut(saved, 'sa')).toEqual([['pass', logs.sa]])
        expect(lanesOut(saved, 'wr')).toEqual([[null, logs.wr]])
        expect(lanesOut(saved, 'sp')).toEqual([[null, logs.sp]])
        await openLaneCanvas(page, testId)
        await expectDrawnFromLane(page, 'ww', 'then', logs.ww)
        await expectDrawnFromLane(page, 'sa', 'pass', logs.sa)
        await expectDrawnFromLane(page, 'wr', null, logs.wr)
        await expectDrawnFromLane(page, 'sp', null, logs.sp)
        for (const id of ['ww', 'sa', 'wr', 'sp']) await expect(edgesFrom(page, id)).toHaveCount(1)
      })
    } finally {
      await deleteTest(request, testId)
    }
  })
})
