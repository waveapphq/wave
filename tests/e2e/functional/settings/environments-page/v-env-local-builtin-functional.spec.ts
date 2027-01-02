/** V-ENV-LOCAL-BUILTIN: every WAVE has a built-in Environment named Local that cannot be deleted or renamed (REQ-4.7.10). */

import { test, expect, type Page, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { LOCAL_ENVIRONMENT_ID, adminResetEnvironments } from '../../../helpers/seed-execution'
import { waitForTooltipText } from '../../../helpers/tooltip-wait'
import { uniqueName } from '../../../helpers/tracked-run'

const DELETE_REASON = 'Local is built in and cannot be deleted'
const RENAME_REASON = 'Local is built in and cannot be renamed'

async function environments(request: APIRequestContext): Promise<Array<Record<string, any>>> {
  const resp = await request.get(`${BACKEND_URL}/environments/?per_page=100`)
  expect(resp.ok(), `GET /environments failed: ${resp.status()}`).toBeTruthy()
  const body = await resp.json()
  return (Array.isArray(body) ? body : (body.data ?? [])) as Array<Record<string, any>>
}

async function openEnvironmentsPage(page: Page): Promise<void> {
  await page.goto('/settings/environments')
  await page.waitForSelector('[data-testid="settings-page"][aria-busy="false"]', { state: 'attached' })
  await page.waitForSelector('[data-testid="environments-table"]', { state: 'visible' })
}

const envRow = (page: Page, id: string) => page.locator(`[data-testid="environment-row"][data-row-id="${id}"]`)
const localRow = (page: Page) => envRow(page, LOCAL_ENVIRONMENT_ID)

test.describe('V-ENV-LOCAL-BUILTIN: the built-in Local Environment', () => {
  const created: string[] = []

  test.afterEach(async ({ request }) => {
    for (const id of created.splice(0)) await request.delete(`${BACKEND_URL}/environments/${id}`).catch(() => undefined)
    await ensureEnvironment(request)
  })

  test('after an admin reset of the Environments, Local is the one row, with its fixed id, no description and no tags', async ({
    page,
    request,
  }) => {
    await adminResetEnvironments(request)

    const rows = await environments(request)
    expect(rows.map((row) => ({ id: row.id, name: row.name, description: row.description ?? '', tags: row.tags ?? [] }))).toEqual([
      { id: LOCAL_ENVIRONMENT_ID, name: 'Local', description: '', tags: [] },
    ])

    await openEnvironmentsPage(page)
    await expect(page.locator('[data-testid="environment-row"]'), 'Settings, Environments lists Local alone').toHaveCount(1)
    await expect(localRow(page).getByTestId('environment-name')).toHaveText('Local')
    await expect(localRow(page).getByTestId('environment-description')).toHaveText('-')
    await expect(localRow(page).getByTestId('environment-usage')).toHaveText('0 profiles')
    await expect(page.getByText('No environments yet'), 'the empty state is gone').toHaveCount(0)

    await page.reload()
    await page.waitForSelector('[data-testid="environments-table"]', { state: 'visible' })
    await expect(localRow(page), 'Local stays after a reload').toBeVisible()
    expect((await environments(request)).filter((row) => row.name === 'Local'), 'a second read adds no second Local').toHaveLength(1)
  })

  test('Local\'s Delete is dimmed with the reason, and Local cannot be picked for a Mass Action', async ({ page, request }) => {
    const otherName = uniqueName('zz-env-local-other')
    const resp = await request.post(`${BACKEND_URL}/environments/`, { data: { name: otherName, description: 'Another environment' } })
    expect(resp.ok(), `POST /environments failed: ${resp.status()}`).toBeTruthy()
    const otherId = String((await resp.json()).data.id)
    created.push(otherId)
    const localId = LOCAL_ENVIRONMENT_ID

    await openEnvironmentsPage(page)
    await expect(envRow(page, localId), 'Settings, Environments lists Local').toBeVisible()

    await envRow(page, localId).getByTestId('action-menu-trigger').click()
    const menu = page.getByTestId('action-menu-content')
    await expect(menu).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'Export' }), 'Export stays').toBeEnabled()
    await expect(menu.getByRole('menuitem', { name: 'Duplicate' }), 'Duplicate stays').toBeEnabled()
    const deleteItem = menu.getByRole('menuitem', { name: 'Delete' })
    await expect(deleteItem, 'Local\'s Delete is dimmed').toBeDisabled()
    await deleteItem.hover({ force: true })
    await waitForTooltipText(page, DELETE_REASON, 'Local\'s Delete tooltip', 5_000)
    await page.keyboard.press('Escape')

    await page.getByRole('button', { name: /Mass Action/ }).click()
    const localCheckbox = envRow(page, localId).getByTestId('row-checkbox')
    const otherCheckbox = page.locator(`[data-testid="environment-row"][data-row-id="${otherId}"]`).getByTestId('row-checkbox')
    await expect(otherCheckbox, 'another Environment can be picked').toBeEnabled()
    await expect(localCheckbox, 'Local cannot be picked for a Mass Action').toBeDisabled()
    await localCheckbox.locator('xpath=..').hover()
    await waitForTooltipText(page, DELETE_REASON, 'Local\'s select tooltip', 5_000)

    expect((await environments(request)).some((row) => row.id === localId), 'Local is still stored').toBe(true)
  })

  test('Local\'s name is locked in Edit while Description and Tags stay editable; the API refuses a rename and a delete', async ({
    page,
    request,
  }) => {
    const localId = LOCAL_ENVIRONMENT_ID
    await openEnvironmentsPage(page)
    await expect(envRow(page, localId), 'Settings, Environments lists Local').toBeVisible()
    await envRow(page, localId).getByTestId('action-edit').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByLabel('Name', { exact: true }), 'Local\'s name is read-only').not.toBeEditable()
    await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Local')
    await expect(dialog.getByLabel('Description', { exact: true }), 'Local\'s description stays editable').toBeEditable()
    await expect(dialog.locator('#env-form-tags'), 'Local\'s tags stay editable').toBeEnabled()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()

    const renamed = await request.put(`${BACKEND_URL}/environments/${localId}`, {
      data: { name: 'Local renamed', description: '', tags: [] },
    })
    expect(renamed.status(), 'a rename of Local is refused').toBe(409)
    expect((await renamed.json()).error.message).toBe(RENAME_REASON)

    const deleted = await request.delete(`${BACKEND_URL}/environments/${localId}`)
    expect(deleted.status(), 'a delete of Local is refused').toBe(409)
    expect((await deleted.json()).error.message).toBe(DELETE_REASON)

    const local = (await environments(request)).filter((row) => row.id === localId)
    expect(local.map((row) => row.name), 'Local stays, under its name').toEqual(['Local'])
  })
})
