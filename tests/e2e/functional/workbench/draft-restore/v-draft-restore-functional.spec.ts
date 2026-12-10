/** V-DRAFT-RESTORE-FUNCTIONAL: unsaved edits of a saved Test survive a refresh; a newer saved version asks once (REQ-5.2.1.22, REQ-3.1.1.12.2). */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { dragPaletteItemToCanvas, readViewport, waitForCanvasLoad, zoomCanvasTo } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { createValidTest, logNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { canvasBlockIds, openBlockSheet, saveBlockSheet, saveBtn } from '../../../helpers/workbench'

const LOG_ID = 'draft-restore-log'
const SERVER_ID = 'draft-restore-server'
const DRAFT_ZOOM = 0.6
const DELAY_MS = '5'
const NEWER_BODY = (name: string): string =>
  `"${name}" was saved again after your last edits. Restore your edits on the canvas, or keep the saved version and drop your edits.`

const created: string[] = []

const workflowNodes = (page: Page) => page.locator('[data-testid^="workflow-node-"][data-nodetype]')
const nodeById = (page: Page, id: string) => page.locator(`[data-testid="workflow-node-${id}"]`)
const newerDialog = (page: Page) =>
  page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Saved version is newer' }) })

async function seed(request: APIRequestContext, label: string): Promise<{ id: string; name: string }> {
  const name = `Draft restore ${label} ${randomUUID().slice(0, 8)}`
  const id = await createValidTest(request, {
    name,
    nodes: [logNode(LOG_ID, 'Log', "'draft-restore'")],
    edges: [startEdge(LOG_ID)],
  })
  created.push(id)
  return { id, name }
}

/** The stored draft of one saved Test: the unsaved-test draft shape plus its testId. */
async function savedTestDraft(page: Page, testId: string): Promise<{ nodes: unknown[]; viewport?: { zoom?: number } } | null> {
  return page.evaluate((id) => {
    for (let i = 0; i < localStorage.length; i += 1) {
      const raw = localStorage.getItem(localStorage.key(i) ?? '') ?? ''
      try {
        const value = JSON.parse(raw)
        if (value && typeof value === 'object' && value.testId === id && Array.isArray(value.nodes)) return value
      } catch {
        continue
      }
    }
    return null
  }, testId)
}

/** The added Block count and the zoom the saved Test's draft holds, or null with no draft. */
async function draftSummary(page: Page, testId: string): Promise<{ nodes: number; zoom: number } | null> {
  const draft = await savedTestDraft(page, testId)
  return draft ? { nodes: draft.nodes.length, zoom: Number(draft.viewport?.zoom?.toFixed(2)) } : null
}

/** Fill the required duration of the dropped Delay, so a save of the Test passes validation. */
async function giveDelayItsDuration(page: Page): Promise<void> {
  const added = (await canvasBlockIds(page)).filter((id) => id !== LOG_ID)
  expect(added, 'one Block was added beside the seeded Log').toHaveLength(1)
  const sheet = await openBlockSheet(page, added[0])
  await sheet.getByTestId('param-input-duration').fill(DELAY_MS)
  await saveBlockSheet(sheet)
}

/** Open the saved Test, add one Block and zoom to a view no fit chooses; the draft then holds both. */
async function editAndZoom(page: Page, testId: string): Promise<{ nodes: number; zoom: number }> {
  await openTest(page, testId)
  await expect(workflowNodes(page)).toHaveCount(1)
  const box = await page.getByTestId('workflow-canvas').boundingBox()
  await dragPaletteItemToCanvas(page, 'delay', { x: box!.width * 0.5, y: box!.height * 0.6 })
  await expect(workflowNodes(page)).toHaveCount(2)
  await giveDelayItsDuration(page)
  await zoomCanvasTo(page, DRAFT_ZOOM)
  const view = await readViewport(page)
  return { nodes: 2, zoom: Number(view.zoom.toFixed(2)) }
}

/** Save the Test again from elsewhere: one more Block on the server. */
async function saveAgainElsewhere(request: APIRequestContext, testId: string): Promise<void> {
  const resp = await request.put(`${BACKEND_URL}/tests/${testId}`, {
    data: {
      workflow: {
        nodes: [logNode(LOG_ID, 'Log', "'draft-restore'"), logNode(SERVER_ID, 'Server Log', "'saved-elsewhere'", { x: 200, y: 360 })],
        edges: [startEdge(LOG_ID), { id: 'e-server', source: LOG_ID, target: SERVER_ID, type: 'default' }],
      },
    },
  })
  expect(resp.ok(), `PUT /tests/${testId}: ${resp.status()} ${await resp.text()}`).toBeTruthy()
}

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  for (const id of created.splice(0)) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
})

test.describe('V-DRAFT-RESTORE-FUNCTIONAL: a refresh keeps the edits of a saved Test', () => {
  test('a refresh with the saved version unchanged restores the edits silently, at the view left, Save on', async ({
    page,
  }) => {
    const { id, name } = await seed(page.request, 'same')
    const left = await editAndZoom(page, id)
    await expect.poll(() => draftSummary(page, id), { message: 'the saved Test keeps a draft of the edits and the view' }).toEqual(left)

    await page.reload()
    await waitForCanvasLoad(page)

    await expect(workflowNodes(page), 'the added Block is back').toHaveCount(2)
    await expect(newerDialog(page), 'an unchanged saved version asks nothing').toHaveCount(0)
    await expect(page.getByTestId('canvas-breadcrumb')).toContainText(name)
    await expect(saveBtn(page)).toBeEnabled()
    expect((await readViewport(page)).zoom, 'the view is the stored one, not a fit').toBeCloseTo(left.zoom, 2)
  })

  test('a refresh with a newer saved version shows it and asks once; Restore my edits puts the edits back', async ({
    page,
    request,
  }) => {
    const { id, name } = await seed(request, 'restore')
    const left = await editAndZoom(page, id)
    await expect.poll(() => draftSummary(page, id), { message: 'the saved Test keeps a draft of the edits and the view' }).toEqual(left)
    await saveAgainElsewhere(request, id)

    await page.reload()
    const dialog = newerDialog(page)
    await expect(dialog).toBeVisible({ timeout: 15_000 })
    await expect(dialog).toContainText(NEWER_BODY(name))
    await expect(dialog.getByRole('button')).toHaveText(['Keep saved version', 'Restore my edits'])
    await expect(dialog.getByRole('button', { name: 'Restore my edits' })).toBeFocused()
    await expect(nodeById(page, SERVER_ID), 'the saved version is on the canvas behind the question').toBeVisible()
    await expect(workflowNodes(page)).toHaveCount(2)

    await dialog.getByRole('button', { name: 'Restore my edits' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(nodeById(page, LOG_ID)).toBeVisible()
    await expect(nodeById(page, SERVER_ID), 'the edits replace the saved version on the canvas').toHaveCount(0)
    await expect(workflowNodes(page)).toHaveCount(2)
    await expect(saveBtn(page)).toBeEnabled()
  })

  test('Keep saved version drops the edits, and the next refresh asks nothing', async ({ page, request }) => {
    const { id } = await seed(request, 'keep')
    const left = await editAndZoom(page, id)
    await expect.poll(() => draftSummary(page, id), { message: 'the saved Test keeps a draft of the edits and the view' }).toEqual(left)
    await saveAgainElsewhere(request, id)

    await page.reload()
    const dialog = newerDialog(page)
    await expect(dialog).toBeVisible({ timeout: 15_000 })
    await dialog.getByRole('button', { name: 'Keep saved version' }).click()

    await expect(dialog).toHaveCount(0)
    await expect(nodeById(page, SERVER_ID)).toBeVisible()
    await expect(workflowNodes(page)).toHaveCount(2)
    await expect(saveBtn(page)).toBeDisabled()
    await expect.poll(() => savedTestDraft(page, id), { message: 'Keep saved version clears the draft' }).toBeNull()

    await page.reload()
    await waitForCanvasLoad(page)
    await expect(newerDialog(page)).toHaveCount(0)
    await expect(nodeById(page, SERVER_ID)).toBeVisible()
    await expect(saveBtn(page)).toBeDisabled()
  })

  test('Escape on the newer question keeps the saved version', async ({ page, request }) => {
    const { id } = await seed(request, 'escape')
    const left = await editAndZoom(page, id)
    await expect.poll(() => draftSummary(page, id), { message: 'the saved Test keeps a draft of the edits and the view' }).toEqual(left)
    await saveAgainElsewhere(request, id)

    await page.reload()
    const dialog = newerDialog(page)
    await expect(dialog).toBeVisible({ timeout: 15_000 })
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(nodeById(page, SERVER_ID)).toBeVisible()
    await expect(saveBtn(page)).toBeDisabled()
  })

  test('a save of the Test clears its draft, so a refresh opens the saved Test clean', async ({ page }) => {
    const { id } = await seed(page.request, 'saved')
    const left = await editAndZoom(page, id)
    await expect.poll(() => draftSummary(page, id), { message: 'the saved Test keeps a draft of the edits and the view' }).toEqual(left)
    await saveBtn(page).click()
    await expect(saveBtn(page)).toBeDisabled({ timeout: 15_000 })
    await expect.poll(() => savedTestDraft(page, id), { message: 'a save clears the draft' }).toBeNull()

    await page.reload()
    await waitForCanvasLoad(page)
    await expect(workflowNodes(page)).toHaveCount(2)
    await expect(newerDialog(page)).toHaveCount(0)
    await expect(saveBtn(page)).toBeDisabled()
  })
})

test.describe('V-DRAFT-RESTORE-FUNCTIONAL: the browser leave warning', () => {
  /** Close the page as a person closes the tab; true when the browser asked to leave. */
  async function closeAsksToLeave(page: Page): Promise<boolean> {
    let asked = false
    page.on('dialog', (dialog) => {
      if (dialog.type() === 'beforeunload') asked = true
      dialog.accept().catch(() => undefined)
    })
    const closed = page.waitForEvent('close')
    await page.close({ runBeforeUnload: true })
    await closed
    return asked
  }

  test('closing a clean saved Test gives no leave warning', async ({ context, request }) => {
    const { id } = await seed(request, 'clean-close')
    const page = await context.newPage()
    await openTest(page, id)
    await expect(saveBtn(page)).toBeDisabled()
    // Chromium shows beforeunload only after a user gesture on the page.
    await page.getByTestId('workflow-canvas').click({ position: { x: 5, y: 5 } })
    expect(await closeAsksToLeave(page), 'a clean canvas leaves without a warning').toBe(false)
  })

  test('closing the Tests list gives no leave warning', async ({ context }) => {
    const page = await context.newPage()
    await page.goto('/tests')
    await expect(page.getByTestId('tests-page')).toBeVisible()
    await page.locator('h1').click()
    expect(await closeAsksToLeave(page), 'a page with nothing unsaved leaves without a warning').toBe(false)
  })

  test('closing a saved Test with unsaved edits gives the leave warning', async ({ context, request }) => {
    const { id } = await seed(request, 'dirty-close')
    const page = await context.newPage()
    await openTest(page, id)
    const box = await page.getByTestId('workflow-canvas').boundingBox()
    await dragPaletteItemToCanvas(page, 'delay', { x: box!.width * 0.5, y: box!.height * 0.6 })
    await expect(saveBtn(page)).toBeEnabled()
    expect(await closeAsksToLeave(page), 'unsaved edits ask before the tab closes').toBe(true)
  })
})
