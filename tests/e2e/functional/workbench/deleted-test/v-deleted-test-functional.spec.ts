/** V-DELETED-TEST-FUNCTIONAL: every read or write of a Test deleted while open raises the No Longer Available window (REQ-5.2.1.22). */

import { randomUUID } from 'node:crypto'
import type { BrowserContext } from '@playwright/test'
import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { dragPaletteItemToCanvas } from '../../../helpers/canvas'
import { BACKEND_URL, FRONTEND_URL } from '../../../helpers/config'
import { apiPathMatcher } from '../../../helpers/api-route'
import { createValidTest, logNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { SEL, openWorkbench, resetOwnership, waitUntilHeld } from '../../../helpers/ownership'
import { expandVariableManager } from '../../../helpers/variable-create'
import { canvasBlockIds, openBlockSheet, saveBlockSheet, saveBtn } from '../../../helpers/workbench'

const LOG_ID = 'deleted-test-log'
const DELAY_MS = '5'
const DIRTY_BODY = (name: string): string =>
  `Test "${name}" was deleted. Save your changes as a new Test, keep them on the canvas as a draft, or discard them.`
const CLEAN_BODY = (name: string): string =>
  `Test "${name}" was deleted. Close clears the canvas and starts a new draft.`
const TITLE = 'No Longer Available'

const created: string[] = []

const modal = (page: Page) => page.getByTestId('deleted-test-modal')
const blockedCard = (page: Page) => page.getByTestId('page-blocked-card')
const workflowNodes = (page: Page) => page.locator('[data-testid^="workflow-node-"][data-nodetype]')
const breadcrumb = (page: Page) => page.getByTestId('canvas-breadcrumb')
const newTestDialog = (page: Page) => page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'New Test' }) })

async function seed(request: APIRequestContext, label: string): Promise<{ id: string; name: string }> {
  const name = `Deleted ${label} ${randomUUID().slice(0, 8)}`
  const id = await createValidTest(request, {
    name,
    nodes: [logNode(LOG_ID, 'Log', "'deleted-test'")],
    edges: [startEdge(LOG_ID)],
  })
  created.push(id)
  return { id, name }
}

async function deleteTest(request: APIRequestContext, id: string): Promise<void> {
  const resp = await request.delete(`${BACKEND_URL}/tests/${id}`)
  expect(resp.ok(), `DELETE /tests/${id}: ${resp.status()}`).toBeTruthy()
}

/** Tests whose stored name is exactly `name`. */
async function testIdsNamed(request: APIRequestContext, name: string): Promise<string[]> {
  const resp = await request.get(`${BACKEND_URL}/tests?search=${encodeURIComponent(name)}&per_page=100`)
  expect(resp.ok()).toBeTruthy()
  const rows = ((await resp.json()).data ?? []) as Array<{ id: string; name: string }>
  return rows.filter((row) => row.name === name).map((row) => row.id)
}

/** Fill the required duration of the dropped Delay, so Create Test passes validation. */
async function giveDelayItsDuration(page: Page): Promise<void> {
  const added = (await canvasBlockIds(page)).filter((id) => id !== LOG_ID)
  expect(added, 'one Block was added beside the seeded Log').toHaveLength(1)
  const sheet = await openBlockSheet(page, added[0])
  await sheet.getByTestId('param-input-duration').fill(DELAY_MS)
  await saveBlockSheet(sheet)
}

/** Open the seeded Test, add one Block so the canvas holds unsaved work, then delete the Test behind it. */
async function openDirtyThenDelete(page: Page, label: string): Promise<{ id: string; name: string }> {
  const seeded = await seed(page.request, label)
  await openTest(page, seeded.id)
  await expect(workflowNodes(page)).toHaveCount(1)
  const box = await page.getByTestId('workflow-canvas').boundingBox()
  await dragPaletteItemToCanvas(page, 'delay', { x: box!.width * 0.5, y: box!.height * 0.6 })
  await expect(workflowNodes(page)).toHaveCount(2)
  await giveDelayItsDuration(page)
  await expect(saveBtn(page)).toBeEnabled()
  await deleteTest(page.request, seeded.id)
  return seeded
}

/** Open the seeded Test clean, then delete it behind the open canvas. */
async function openCleanThenDelete(page: Page, label: string): Promise<{ id: string; name: string }> {
  const seeded = await seed(page.request, label)
  await openTest(page, seeded.id)
  await expect(workflowNodes(page)).toHaveCount(1)
  await expect(saveBtn(page)).toBeDisabled()
  await deleteTest(page.request, seeded.id)
  return seeded
}

/** The reveal reads run only while the matching unmask flag is on; this page reads them as on. */
async function revealFlagsOn(page: Page): Promise<void> {
  await page.route(apiPathMatcher('/settings/secret-masking'), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    const body = (await response.json()) as Record<string, any>
    const flags = (body.data ?? body) as Record<string, boolean>
    flags.test_variables = true
    flags.credential_inputs = true
    await route.fulfill({ response, json: body })
  })
}

async function expectDirtyDialog(page: Page, name: string): Promise<void> {
  const dialog = modal(page)
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  await expect(dialog.getByRole('heading', { name: TITLE, exact: true })).toBeVisible()
  await expect(dialog).toContainText(DIRTY_BODY(name))
  const actions = dialog.getByRole('button')
  await expect(actions).toHaveText(['Discard changes', 'Keep on canvas', 'Save as new test'])
  await expect(dialog.getByRole('button', { name: 'Save as new test' })).toBeFocused()
}

async function expectCleanDialog(page: Page, name: string): Promise<void> {
  const dialog = modal(page)
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  await expect(dialog.getByRole('heading', { name: TITLE, exact: true })).toBeVisible()
  await expect(dialog).toContainText(CLEAN_BODY(name))
  await expect(dialog.getByRole('button')).toHaveText(['Close'])
  await expect(blockedCard(page), 'no Try Again card that 404s forever').toHaveCount(0)
}

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  for (const id of created.splice(0)) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
})

test.describe('V-DELETED-TEST-FUNCTIONAL: unsaved work on a deleted Test', () => {
  test('Save on a dirty canvas offers Discard changes, Keep on canvas and Save as new test', async ({ page }) => {
    const { name } = await openDirtyThenDelete(page, 'three-buttons')
    await saveBtn(page).click()
    await expectDirtyDialog(page, name)
    await expect(workflowNodes(page), 'nothing is dropped while the dialog is up').toHaveCount(2)
  })

  test('Save as new test opens New Test with the old name, and Create Test saves the work as a new Test', async ({
    page,
    request,
  }) => {
    const deleted = await openDirtyThenDelete(page, 'save-as-new')
    await saveBtn(page).click()
    await expect(modal(page)).toBeVisible({ timeout: 15_000 })
    await expect(modal(page).getByRole('button', { name: 'Save as new test' })).toBeVisible()
    await modal(page).getByRole('button', { name: 'Save as new test' }).click()

    const form = newTestDialog(page)
    await expect(form).toBeVisible()
    await expect(form.locator('#test-name')).toHaveValue(deleted.name)
    await form.getByRole('button', { name: 'Create Test' }).click()
    await expect(form).toHaveCount(0, { timeout: 15_000 })
    await expect(modal(page)).toHaveCount(0)

    const ids = await testIdsNamed(request, deleted.name)
    expect(ids, 'one new Test carries the old name').toHaveLength(1)
    expect(ids[0], 'the new Test has an id of its own').not.toBe(deleted.id)
    created.push(ids[0])
    const workflow = await request.get(`${BACKEND_URL}/tests/${ids[0]}/workflow`)
    expect(workflow.ok()).toBeTruthy()
    const nodes = (((await workflow.json()).data ?? {}).nodes ?? []) as Array<{ id: string }>
    expect(nodes.map((node) => node.id)).toContain(LOG_ID)
    expect(nodes, 'the added Block is saved with the seeded one').toHaveLength(2)

    await expect(breadcrumb(page)).toContainText(deleted.name)
    await expect(saveBtn(page), 'the new Test opens saved').toBeDisabled()
    expect((await request.get(`${BACKEND_URL}/tests/${deleted.id}`)).status()).toBe(404)
  })

  test('Save as new test with a name taken since shows the backend error in the form', async ({ page, request }) => {
    const deleted = await openDirtyThenDelete(page, 'taken-name')
    const twin = await createValidTest(request, { name: deleted.name, nodes: [], edges: [] })
    created.push(twin)

    await saveBtn(page).click()
    await expect(modal(page)).toBeVisible({ timeout: 15_000 })
    await expect(modal(page).getByRole('button', { name: 'Save as new test' })).toBeVisible()
    await modal(page).getByRole('button', { name: 'Save as new test' }).click()
    const form = newTestDialog(page)
    await expect(form.locator('#test-name')).toHaveValue(deleted.name)
    await form.getByRole('button', { name: 'Create Test' }).click()
    await expect(form.locator('#test-name')).toHaveAccessibleDescription(`Test with name '${deleted.name}' already exists`)
    await expect(workflowNodes(page), 'the work stays on the canvas').toHaveCount(2)
  })

  test('Cancel of Save as new test leaves the work as an unbound draft', async ({ page }) => {
    await openDirtyThenDelete(page, 'save-cancel')
    await saveBtn(page).click()
    await expect(modal(page)).toBeVisible({ timeout: 15_000 })
    await expect(modal(page).getByRole('button', { name: 'Save as new test' })).toBeVisible()
    await modal(page).getByRole('button', { name: 'Save as new test' }).click()
    const form = newTestDialog(page)
    await expect(form).toBeVisible()
    await form.getByRole('button', { name: 'Cancel' }).click()

    await expect(form).toHaveCount(0)
    await expect(modal(page)).toHaveCount(0)
    await expect(workflowNodes(page)).toHaveCount(2)
    await expect(breadcrumb(page)).toContainText('Draft Workflow')
    await expect(saveBtn(page)).toBeEnabled()
  })

  test('Keep on canvas leaves the work as an unbound draft, and Save then asks for a new Test', async ({ page }) => {
    await openDirtyThenDelete(page, 'keep')
    await saveBtn(page).click()
    await expect(modal(page)).toBeVisible({ timeout: 15_000 })
    await expect(modal(page).getByRole('button', { name: 'Save as new test' })).toBeVisible()
    await modal(page).getByRole('button', { name: 'Keep on canvas' }).click()

    await expect(modal(page)).toHaveCount(0)
    await expect(workflowNodes(page)).toHaveCount(2)
    await expect(breadcrumb(page)).toContainText('Draft Workflow')
    await saveBtn(page).click()
    await expect(newTestDialog(page)).toBeVisible()
  })

  test('Discard changes clears the canvas to a new draft', async ({ page }) => {
    await openDirtyThenDelete(page, 'discard')
    await saveBtn(page).click()
    await expect(modal(page)).toBeVisible({ timeout: 15_000 })
    await expect(modal(page).getByRole('button', { name: 'Save as new test' })).toBeVisible()
    await modal(page).getByRole('button', { name: 'Discard changes' }).click()

    await expect(modal(page)).toHaveCount(0)
    await expect(breadcrumb(page)).toContainText('Draft Workflow')
    await expect(workflowNodes(page)).toHaveCount(0)
  })

  test('Discard and Stay on a deleted Test raises the dialog, not a Could not load card', async ({ page }) => {
    const { name } = await openDirtyThenDelete(page, 'discard-stay')
    await page.getByTestId('toolbar-close-button').click()
    const discardAndStay = page.getByRole('button', { name: 'Discard and Stay' })
    await expect(discardAndStay).toBeVisible({ timeout: 10_000 })
    await discardAndStay.click()

    await expect(modal(page)).toBeVisible({ timeout: 15_000 })
    await expect(modal(page).getByRole('heading', { name: TITLE, exact: true })).toBeVisible()
    await expect(modal(page)).toContainText(`Test "${name}" was deleted.`)
    await expect(blockedCard(page)).toHaveCount(0)
  })
})

test.describe('V-DELETED-TEST-FUNCTIONAL: reads of a clean deleted Test', () => {
  test('opening the deleted Test by its link raises the clean dialog with Close only', async ({ page }) => {
    const { name } = await openCleanThenDelete(page, 'load')
    await page.reload()
    await expectCleanDialog(page, name)
    await modal(page).getByRole('button', { name: 'Close' }).click()
    await expect(breadcrumb(page)).toContainText('Draft Workflow')
  })

  test('a link to a Test deleted before this tab knew its name says This Test was deleted', async ({ page }) => {
    const { id, name } = await seed(page.request, 'no-name')
    await deleteTest(page.request, id)
    await page.goto(`/workbench?editTest=${id}`)
    const dialog = modal(page)
    await expect(dialog).toBeVisible({ timeout: 15_000 })
    await expect(dialog.getByRole('heading', { name: TITLE, exact: true })).toBeVisible()
    await expect(dialog).toContainText('This Test was deleted. Close clears the canvas and starts a new draft.')
    await expect(dialog).not.toContainText(name)
    await expect(dialog.getByRole('button')).toHaveText(['Close'])
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(breadcrumb(page)).toContainText('Draft Workflow')
  })

  test('the Test Data sheet list of a deleted Test raises the clean dialog', async ({ page }) => {
    const { name } = await openCleanThenDelete(page, 'testdata')
    await page.getByTestId('breadcrumb-testdata-chip').click()
    await expectCleanDialog(page, name)
  })

  test('the Variable Manager reveal of a deleted Test raises the clean dialog', async ({ page }) => {
    await revealFlagsOn(page)
    const seeded = await seed(page.request, 'reveal')
    await openTest(page, seeded.id)
    await expandVariableManager(page)
    await deleteTest(page.request, seeded.id)
    // A return to the Workbench mounts the Variable Manager again, which reads the revealed values.
    await page.locator('[data-testid="sidebar"] a[href="/suites"]').click()
    await expect(page.locator('h1')).toBeVisible()
    await page.locator('[data-testid="sidebar"] a[href="/workbench"]').click()
    await expectCleanDialog(page, seeded.name)
  })

  test('the credential unmask of a deleted Test raises the clean dialog', async ({ page }) => {
    await revealFlagsOn(page)
    const seeded = await seed(page.request, 'unmask')
    await openTest(page, seeded.id)
    await deleteTest(page.request, seeded.id)
    await openBlockSheet(page, LOG_ID)
    await expectCleanDialog(page, seeded.name)
  })
})

test.describe('V-DELETED-TEST-FUNCTIONAL: a watching tab', () => {
  const open: BrowserContext[] = []

  test.afterEach(async ({ request }) => {
    for (const context of open.splice(0)) await context.close().catch(() => undefined)
    await resetOwnership(request)
  })

  test('a tab watching a deleted Test shows no dialog on its reads', async ({ browser, request }) => {
    await resetOwnership(request)
    const holderContext = await browser.newContext({ baseURL: FRONTEND_URL })
    open.push(holderContext)
    const holder = await holderContext.newPage()
    const seeded = await seed(request, 'watching')
    await openTest(holder, seeded.id)
    expect((await waitUntilHeld(request)).kind).toBe('person')

    const watching = await openWorkbench(browser)
    open.push(watching.context)
    const watcher = watching.page
    await expect(watcher.locator(SEL.bannerPerson)).toBeVisible()
    await expect(watcher.locator(`[data-testid="workflow-node-${LOG_ID}"]`)).toBeVisible({ timeout: 10_000 })

    await deleteTest(request, seeded.id)
    await watcher.getByTestId('breadcrumb-testdata-chip').click()
    await expect(watcher.getByTestId('testdata-sheet')).toBeVisible()
    await expect(blockedCard(watcher), 'no Try Again card that 404s forever').toHaveCount(0)
    await expect(modal(watcher)).toHaveCount(0)
    await expect(watcher.locator(SEL.bannerPerson)).toBeVisible()
  })
})
