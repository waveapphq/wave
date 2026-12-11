/** V-SAVE-VARIABLES-FUNCTIONAL: every save of the open Test saves its variables; Discard and Stay restores them (REQ-5.2.1.22). */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { createValidTest, logNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { createSimpleVariable, expandVariableManager, variableRow } from '../../../helpers/variable-create'
import { saveBtn } from '../../../helpers/workbench'

const LOG_ID = 'save-vars-log'
const SAVED_VAR = 'saved_var'
const ADDED_VAR = 'added_var'
const ADDED_VALUE = 'added-value'

const created: string[] = []

interface Seeded {
  id: string
  name: string
}

async function seed(request: APIRequestContext, label: string): Promise<Seeded> {
  const name = `Save variables ${label} ${randomUUID().slice(0, 8)}`
  const id = await createValidTest(request, {
    name,
    nodes: [logNode(LOG_ID, 'Log', "'save-variables'")],
    edges: [startEdge(LOG_ID)],
    variables: { [SAVED_VAR]: { type: 'string', value: 'saved', scope: 'test' } },
  })
  created.push(id)
  return { id, name }
}

async function storedVariableNames(request: APIRequestContext, testId: string): Promise<string[]> {
  const resp = await request.get(`${BACKEND_URL}/tests/${testId}`)
  expect(resp.ok(), `GET /tests/${testId}: ${resp.status()}`).toBeTruthy()
  return Object.keys(((await resp.json()).data ?? {}).variables ?? {}).sort()
}

async function storedValue(request: APIRequestContext, testId: string, name: string): Promise<unknown> {
  const resp = await request.get(`${BACKEND_URL}/tests/${testId}`)
  return (((await resp.json()).data ?? {}).variables ?? {})[name]?.value
}

/** Open the Test and add one String variable, which leaves only the variables unsaved. */
async function openAndAddVariable(page: Page, testId: string): Promise<void> {
  await openTest(page, testId)
  await expandVariableManager(page)
  await expect(variableRow(page, SAVED_VAR)).toBeVisible()
  await createSimpleVariable(page, ADDED_VAR, { value: ADDED_VALUE })
  await expect(saveBtn(page), 'the added variable is unsaved work').toBeEnabled()
}

/** Leave for the Tests list by the sidebar, so the unsaved work stays in the page, and click another Test. */
async function openFromTestsList(page: Page, target: Seeded): Promise<void> {
  await page.locator('[data-testid="sidebar"] a[href="/tests"]').click()
  await expect(page.getByTestId('tests-page')).toBeVisible()
  await page.locator('[data-testid="search-input"] input').fill(target.name)
  const cell = page.locator(`[data-testid="test-row"][data-row-id="${target.id}"] [data-testid="test-name"]`)
  await expect(cell).toBeVisible()
  await cell.click()
}

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  for (const id of created.splice(0)) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
})

test.describe('V-SAVE-VARIABLES-FUNCTIONAL: every save keeps the variables', () => {
  test('Save and Close saves an added variable', async ({ page, request }) => {
    const own = await seed(request, 'save-close')
    await openAndAddVariable(page, own.id)

    await page.getByTestId('toolbar-close-button').click()
    const saveAndClose = page.getByRole('button', { name: 'Save and Close' })
    await expect(saveAndClose).toBeVisible()
    await saveAndClose.click()
    await expect(saveAndClose).toHaveCount(0, { timeout: 15_000 })

    await expect
      .poll(() => storedVariableNames(request, own.id), { message: 'the saved Test holds the added variable' })
      .toEqual([ADDED_VAR, SAVED_VAR])
    expect(await storedValue(request, own.id, ADDED_VAR)).toBe(ADDED_VALUE)

    await openTest(page, own.id)
    await expandVariableManager(page)
    await expect(variableRow(page, ADDED_VAR)).toBeVisible()
    await expect(saveBtn(page)).toBeDisabled()
  })

  test('the Workbench switch Save saves an added variable', async ({ page, request }) => {
    const own = await seed(request, 'workbench-switch')
    const other = await seed(request, 'workbench-switch-target')
    await openAndAddVariable(page, own.id)

    // An in-app link to another Test, as the Function detail page's Used by list gives.
    await page.evaluate((target) => {
      globalThis.history.pushState({}, '', `/workbench?editTest=${target}`)
      globalThis.dispatchEvent(new PopStateEvent('popstate'))
    }, other.id)
    const dialog = page.getByTestId('switch-test-dialog')
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    await dialog.getByRole('button', { name: 'Save & Open New' }).click()
    await expect(dialog).toHaveCount(0, { timeout: 15_000 })
    await waitForCanvasLoad(page)
    await expect(page.getByTestId('canvas-breadcrumb')).toContainText(other.name)

    await expect
      .poll(() => storedVariableNames(request, own.id), { message: 'the switched-from Test holds the added variable' })
      .toEqual([ADDED_VAR, SAVED_VAR])
  })

  test('the Tests page switch Save saves an added variable', async ({ page, request }) => {
    const own = await seed(request, 'tests-switch')
    const other = await seed(request, 'tests-switch-target')
    await openAndAddVariable(page, own.id)
    await openFromTestsList(page, other)

    const dialog = page.getByTestId('switch-test-dialog')
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    await dialog.getByRole('button', { name: 'Save & Open New' }).click()
    await expect(page).toHaveURL(/\/workbench/, { timeout: 15_000 })
    await waitForCanvasLoad(page)
    await expect(page.getByTestId('canvas-breadcrumb')).toContainText(other.name)

    await expect
      .poll(() => storedVariableNames(request, own.id), { message: 'the switched-from Test holds the added variable' })
      .toEqual([ADDED_VAR, SAVED_VAR])
  })

  test('Discard and Stay puts the saved variables back and leaves nothing to save', async ({ page, request }) => {
    const own = await seed(request, 'discard-stay')
    await openAndAddVariable(page, own.id)

    await page.getByTestId('toolbar-close-button').click()
    const discardAndStay = page.getByRole('button', { name: 'Discard and Stay' })
    await expect(discardAndStay).toBeVisible()
    await discardAndStay.click()
    await expect(discardAndStay).toHaveCount(0)

    await expect(variableRow(page, ADDED_VAR), 'the added variable is discarded with the canvas').toHaveCount(0)
    await expect(variableRow(page, SAVED_VAR)).toBeVisible()
    await expect(saveBtn(page)).toBeDisabled()
    expect(await storedVariableNames(request, own.id)).toEqual([SAVED_VAR])

    await page.reload()
    await waitForCanvasLoad(page)
    await expandVariableManager(page)
    await expect(variableRow(page, ADDED_VAR)).toHaveCount(0)
  })

  test('toolbar Save saves an added variable and a reload shows it', async ({ page, request }) => {
    const own = await seed(request, 'toolbar-save')
    await openAndAddVariable(page, own.id)

    await saveBtn(page).click()
    await expect(saveBtn(page)).toBeDisabled({ timeout: 15_000 })
    expect(await storedVariableNames(request, own.id)).toEqual([ADDED_VAR, SAVED_VAR])

    await page.reload()
    await waitForCanvasLoad(page)
    await expandVariableManager(page)
    await expect(variableRow(page, ADDED_VAR)).toBeVisible()
    await expect(saveBtn(page)).toBeDisabled()
  })
})
