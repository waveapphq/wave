/** V-PROFILE-BINDING-RENAME-FUNCTIONAL: a bound Block shows its profile's current name after a rename (REQ-5.2.7.6). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_PORT, BACKEND_URL } from '../../../helpers/config'
import { openTest } from '../../../helpers/fn-seed'
import { callTool, enableMcpUntilRestart, recipeData, resetMcpSettings } from '../../../helpers/mcp'
import { profileToken, readProfile, removeSeeded, seedBoundTest, seedProfile } from '../../../helpers/profiles'
import { cancelCreate, openCreateModal, setCreateKind, valueEditor } from '../../../helpers/variable-create'
import { openBlockSheet } from '../../../helpers/workbench'

const MCP_PORT = Number(BACKEND_PORT) + 765
const ALIAS = 'cred'

/** The suggestion for the profile alias after typing its first letters into `editor`. */
async function aliasSuggestion(page: Page, editor: Locator): Promise<Locator> {
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await page.keyboard.type(ALIAS.slice(0, 3))
  await page.keyboard.press('Control+Space')
  const list = page.locator('.cm-tooltip-autocomplete')
  await expect(list).toBeVisible()
  const option = list.locator('li').filter({ has: page.locator('.cm-completionLabel', { hasText: new RegExp(`^${ALIAS}$`) }) })
  await expect(option).toHaveCount(1)
  return option
}

/** Open the Block's Profiles sheet from its config sheet; returns the bound row. */
async function boundRow(page: Page, sheet: Locator, profileId: string): Promise<Locator> {
  await sheet.getByRole('button', { name: 'Profiles', exact: true }).click()
  const profiles = page.locator('[data-testid="profile-binding-sheet"]')
  await expect(profiles).toBeVisible()
  return profiles.locator(`[data-testid="bound-profile-${profileId}"]`)
}

test.describe('V-PROFILE-BINDING-RENAME-FUNCTIONAL: the profile name follows the profile, not the stored binding', () => {
  const seeded = { tests: [] as string[], profiles: [] as string[] }

  test.afterEach(async ({ page, request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    await resetMcpSettings(page)
    await removeSeeded(request, seeded)
  })

  test('after a rename the binding sheet, both suggestion lists, a reload and the recipe export show the new name', async ({
    page,
    request,
  }) => {
    const token = profileToken()
    const oldName = `Bind Before ${token}`
    const newName = `Bind After ${token}`
    const profile = await seedProfile(request, { name: oldName, type: 'custom', config: { user: 'u' } })
    seeded.profiles.push(profile.id)
    const { testId, logId } = await seedBoundTest(request, `Bind Rename ${token}`, {
      profileId: profile.id,
      profileName: oldName,
      profileType: 'custom',
      alias: ALIAS,
      fields: [{ name: 'user', type: 'string' }],
    })
    seeded.tests.push(testId)

    await test.step('the profile is renamed', async () => {
      const response = await request.put(`${BACKEND_URL}/profiles/${profile.id}`, { data: { name: newName } })
      expect(response.ok(), `PUT /profiles/${profile.id}: ${response.status()} ${await response.text()}`).toBeTruthy()
      expect((await readProfile(request, profile.id)).name).toBe(newName)
    })

    await openTest(page, testId)
    const sheet = await openBlockSheet(page, logId)

    await test.step('the Profiles sheet names the bound profile by its new name', async () => {
      const row = await boundRow(page, sheet, profile.id)
      await expect(row).toContainText(newName)
      await expect(row).not.toContainText(oldName)
      await page.locator('[data-testid="profile-binding-sheet"]').getByRole('button', { name: 'Close', exact: true }).click()
      await expect(page.locator('[data-testid="profile-binding-sheet"]')).toHaveCount(0)
    })

    await test.step('the Block field suggestion names the new profile name as its source', async () => {
      const editor = sheet.locator('[data-testid="param-row-message"] .cm-content')
      const option = await aliasSuggestion(page, editor)
      await expect(option).toContainText(`Profile: ${newName}`)
      await expect(option).not.toContainText(oldName)
    })

    await test.step('after a reload the Profiles sheet still names the new name', async () => {
      await openTest(page, testId)
      const reopened = await openBlockSheet(page, logId)
      const row = await boundRow(page, reopened, profile.id)
      await expect(row).toContainText(newName)
      await expect(row).not.toContainText(oldName)
    })

    await test.step('the Variable Manager suggestion names the new profile name as its source', async () => {
      await openTest(page, testId)
      const win = await openCreateModal(page)
      await setCreateKind(page, 'Expression', win)
      const option = await aliasSuggestion(page, valueEditor(page, win))
      await expect(option).toContainText(`Profile: ${newName}`)
      await expect(option).not.toContainText(oldName)
      await page.keyboard.press('Escape')
      await cancelCreate(page, win)
    })

    await test.step('the recipe export names the new profile name', async () => {
      await enableMcpUntilRestart(page, MCP_PORT)
      const answer = callTool(MCP_PORT, 'get_test_recipe', { test_ref: testId })
      expect(answer.isError, JSON.stringify(answer.payload)).toBe(false)
      const flow = (recipeData(String(answer.payload.recipe)).flow ?? []) as Array<Record<string, any>>
      const bound = flow.filter((step) => Array.isArray(step.profiles))
      const named = bound.map((step) =>
        (step.profiles as Array<Record<string, unknown>>).map(({ profile, alias }) => ({ profile, alias })),
      )
      expect(named, JSON.stringify(flow)).toEqual([[{ profile: newName, alias: ALIAS }]])
    })
  })
})
