/** V-PROFILE-USAGE-RULES-FUNCTIONAL: profile usage with delete blocked, environment delete, parameter type list and cpr. autocomplete end to end. */

import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad, waitForCanvasToolbar } from '../../../helpers/canvas'
import { BACKEND_PORT, ensureEnvironment } from '../../../helpers/config'
import { configSheet } from '../../../helpers/workbench'
import { answerSwitch } from '../../../helpers/value-field'

const BACKEND = `http://localhost:${BACKEND_PORT}`

// Backend helpers

async function createEnv(request: APIRequestContext, name: string): Promise<string> {
  const existing = await request.get(`${BACKEND}/environments/`)
  const body = await existing.json()
  const envs = Array.isArray(body) ? body : (body.data ?? [])
  const found = envs.find((e: { name: string }) => e.name === name)
  if (found) return found.id
  const created = await request.post(`${BACKEND}/environments/`, { data: { name } })
  expect(created.ok(), `create env ${name}: ${created.status()}`).toBeTruthy()
  const cb = await created.json()
  return cb.data?.id ?? cb.id
}

async function deleteEnv(request: APIRequestContext, id: string) {
  await request.delete(`${BACKEND}/environments/${id}`).catch(() => {})
}

async function createCustomProfile(
  request: APIRequestContext,
  name: string,
  envId: string,
  fields: Record<string, { type: string; value: unknown; secret?: boolean }>,
): Promise<string> {
  // Clean up any prior copy with the same name.
  const list = await request.get(`${BACKEND}/profiles?per_page=200`)
  const lb = await list.json()
  const arr = Array.isArray(lb) ? lb : (lb.data ?? [])
  for (const p of arr) {
    if (p.name === name) {
      await request.delete(`${BACKEND}/profiles/${p.id}`).catch(() => {})
    }
  }
  const config: Record<string, { type: string; secret: boolean; value: unknown }> = {}
  for (const [k, v] of Object.entries(fields)) {
    config[k] = { type: v.type, secret: !!v.secret, value: v.value }
  }
  const resp = await request.post(`${BACKEND}/profiles`, {
    data: {
      name,
      type: 'custom',
      tags: [],
      environment_values: { [envId]: config },
    },
  })
  expect(resp.ok(), `create profile ${name}: ${resp.status()} ${await resp.text()}`).toBeTruthy()
  const body = await resp.json()
  return body.data?.id ?? body.id
}

async function deleteProfile(request: APIRequestContext, id: string) {
  await request.delete(`${BACKEND}/profiles/${id}`).catch(() => {})
}

async function getProfileUsage(request: APIRequestContext, id: string): Promise<number> {
  const resp = await request.get(`${BACKEND}/profiles/${id}`)
  const body = await resp.json()
  return body.data?.usage ?? body.usage ?? 0
}

/** Create a minimal test that binds the given profile via element-level profileBindings on a single Log node. */
async function createTestBindingProfile(
  request: APIRequestContext,
  testName: string,
  profileId: string,
  profileNameForBinding: string,
  alias: string,
): Promise<string> {
  // Clean up any prior copy.
  const list = await request.get(`${BACKEND}/tests?per_page=200`)
  const lb = await list.json()
  const arr = Array.isArray(lb) ? lb : (lb.data ?? [])
  for (const t of arr) {
    if (t.name === testName) {
      await request.delete(`${BACKEND}/tests/${t.id}`).catch(() => {})
    }
  }

  const node = {
    id: 'log-node-1',
    type: 'workflowNode',
    position: { x: 100, y: 100 },
    data: {
      elementType: 'log',
      nodeType: 'plugin',
      version: '1.0.0',
      label: 'Log',
      config: {
        values: { message: 'hi' },
        profileBindings: [
          {
            profileId,
            profileName: profileNameForBinding,
            profileType: 'custom',
            alias,
            fields: [{ name: 'host', type: 'string' }],
          },
        ],
      },
    },
  }
  const create = await request.post(`${BACKEND}/tests`, {
    data: {
      name: testName,
      tags: [],
      workflow: { nodes: [node], edges: [] },
      variables: {},
    },
  })
  expect(create.ok(), `create test ${testName}: ${create.status()} ${await create.text()}`).toBeTruthy()
  const body = await create.json()
  return body.data?.id ?? body.id
}

async function deleteTest(request: APIRequestContext, id: string) {
  await request.delete(`${BACKEND}/tests/${id}`).catch(() => {})
}

// Suite

test.describe('V-PROFILE-USAGE-RULES: profile usage, structure lock, environment delete and alias rules', () => {
  test.beforeAll(async ({ request }) => {
    await ensureEnvironment(request)
  })

  // A prior spec's settled run in the shard backend would open the Active Execution State dialog.
  test.beforeEach(async ({ request }) => {
    await request.delete(`${BACKEND}/workbench/session/`).catch(() => {})
  })

  // usage tracking + delete blocked by element bindings
  test('profile usage counts element-level bindings; delete is blocked', async ({
    page,
    request,
  }) => {
    const envId = await createEnv(request, 'PB-env-1')
    const profileId = await createCustomProfile(request, 'PB-prof-1', envId, {
      host: { type: 'string', value: 'example.com' },
    })
    const testId = await createTestBindingProfile(
      request,
      'PB-test-binds-1',
      profileId,
      'PB-prof-1',
      'cpr',
    )

    // Backend usage reflects the element binding (not just metadata.profile_id).
    expect(await getProfileUsage(request, profileId)).toBeGreaterThanOrEqual(1)

    await page.goto('/profiles')
    const row = page.locator('tr', { hasText: 'PB-prof-1' })
    await expect(row).toBeVisible()
    // Usage cell must show >= 1 test.
    await expect(row).toContainText(/1 test/)

    // Open the kebab and confirm the delete item is disabled.
    await row.locator('[data-testid="action-menu-trigger"]').click()
    const deleteItem = page.getByRole('menuitem', { name: /Delete/i })
    await expect(deleteItem).toBeDisabled()

    await deleteTest(request, testId)
    await deleteProfile(request, profileId)
    await deleteEnv(request, envId)
  })

  // env delete allowed when profiles use it type-to-confirm modal cascades cleanup
  test('delete env in use opens type-to-confirm; cascades to profiles', async ({
    page,
    request,
  }) => {
    const envId = await createEnv(request, 'PB-env-cascade')
    const profileId = await createCustomProfile(request, 'PB-prof-cascade', envId, {
      host: { type: 'string', value: 'will-be-dropped' },
    })

    await page.goto('/settings/environments')
    const row = page.locator('[data-testid="environment-row"]', { hasText: 'PB-env-cascade' })
    await expect(row).toBeVisible()

    await row.locator('[data-testid="action-menu-trigger"]').click()
    const deleteItem = page.getByRole('menuitem', { name: /Delete/i })
    // Delete is enabled.
    await expect(deleteItem).not.toHaveAttribute('aria-disabled', 'true')
    await deleteItem.click()

    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(/used by 1 profile/i)

    // confirm is gated by typing the env name exactly.
    const typeBox = dialog.getByLabel(/Type PB-env-cascade to confirm/i)
    await expect(typeBox).toBeVisible()
    const confirmBtn = dialog.getByRole('button', { name: /Delete/i })
    await expect(confirmBtn).toBeDisabled()

    await typeBox.fill('PB-env-cascade')
    await expect(confirmBtn).toBeEnabled()
    await confirmBtn.click()

    await expect(dialog).toBeHidden({ timeout: 5000 })

    // Cascade: the profile must no longer have values for that env.
    const after = await request.get(`${BACKEND}/profiles/${profileId}`)
    const ab = await after.json()
    expect((ab.data ?? ab).environment_values?.[envId]).toBeUndefined()

    await deleteProfile(request, profileId)
  })

  // The param dropdown offers no Number type
  test('parameter type dropdown lists Integer/Float and not Number', async ({
    page,
    request,
  }) => {
    const envId = await createEnv(request, 'PB-env-6')
    const profileId = await createCustomProfile(request, 'PB-prof-6', envId, {
      v1: { type: 'string', value: 'x' },
    })

    await page.goto('/profiles')
    const row = page.locator('tr', { hasText: 'PB-prof-6' })
    await expect(row).toBeVisible()
    await row.getByTestId('action-edit').click()

    // allTextContents does not auto-wait: wait for the select to render its options first.
    const select = page.getByLabel('Parameter type').first()
    await expect(select).toBeVisible()
    await expect(select.locator('option')).not.toHaveCount(0)
    const options = await select.locator('option').allTextContents()
    expect(options).toContain('Integer')
    expect(options).toContain('Float')
    expect(options).not.toContain('Number')

    await deleteProfile(request, profileId)
    await deleteEnv(request, envId)
  })

  // Helpers for rules 7, 9, 10, 11 (canvas + binding modal flows).
  async function openLogConfig(page: Page) {
    const httpNode = page.locator('[data-testid^="workflow-node-"]').first()
    await expect(httpNode).toBeVisible({ timeout: 10000 })
    await httpNode.locator('button').first().dispatchEvent('click')
    const gear = page.locator(
      '[data-testid="node-configure"]',
    )
    await gear.click()
    await expect(configSheet(page)).toBeVisible()
  }

  // f-string autocomplete inside cpr.{...} works.
  test('cpr. autocomplete works inside an f-string expression', async ({
    page,
    request,
  }) => {
    const envId = await createEnv(request, 'PB-env-7')
    const profileId = await createCustomProfile(request, 'PB-prof-7', envId, {
      host: { type: 'string', value: 'h' },
    })
    const tId = await createTestBindingProfile(
      request,
      'PB-test-7',
      profileId,
      'PB-prof-7',
      'cpr',
    )

    await page.goto(`/workbench?editTest=${tId}`)
    await waitForCanvasLoad(page)
    await waitForCanvasToolbar(page)

    // Open the Log node config and switch the message field to expression.
    await openLogConfig(page)
    const configModal = configSheet(page)
    const messageRow = configModal.locator('[data-testid="param-row-message"]')
    await messageRow.scrollIntoViewIfNeeded()
    await messageRow.locator('[data-testid="expression-toggle"]').click()
    // The row holds 'hi', so the switch asks first (FIELD-7).
    await answerSwitch(page, 'Clear & Empty')

    const editor = messageRow.locator('.cm-content')
    await editor.click()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Backspace')
    await page.keyboard.type("f'val is {cpr.")

    // Trigger autocomplete and assert at least one cpr.* completion shows.
    await page.keyboard.press('Control+Space')
    const popup = page.locator('.cm-tooltip-autocomplete')
    await expect(popup).toBeVisible({ timeout: 3000 })
    await expect(popup).toContainText(/cpr\.host|cpr\.\w+/)

    await deleteTest(request, tId)
    await deleteProfile(request, profileId)
    await deleteEnv(request, envId)
  })
})
