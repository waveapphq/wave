/** V-PROFILE-OWN-SECRET-FUNCTIONAL: a secret parameter added to a typed profile stays secret on create and on edit (REQ-4.7.4, REQ-3.1.3.5). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { E2E_ENV_NAME } from '../../../helpers/config'
import { createValidTest, logNode, openTest, startEdge, validateTest } from '../../../helpers/fn-seed'
import { finishRun, resolveEnvironmentId, startRun } from '../../../helpers/k8s-run'
import { recordRuns } from '../../../helpers/log-reader'
import {
  openProfileCreateDialog,
  openProfileEditor,
  openProfileFieldSheet,
  parameterRowNamed,
  profileIdsNamed,
  profileToken,
  readProfile,
  removeSeeded,
  selectProfileModalEnvironment,
  selectProfileType,
} from '../../../helpers/profiles'
import { SECRET_MASK, sweepStore } from '../../../helpers/secret-canary'

/** Each typed profile and how many parameters it declares. */
const TYPES = [
  { type: 'ssh', declared: 7 },
  { type: 'database', declared: 10 },
  { type: 'http', declared: 12 },
  { type: 'kubernetes', declared: 8 },
  { type: 'opensearch', declared: 9 },
]

const ON_CREATE = 'relay_code'
const ON_EDIT = 'vault_pin'
const PLAIN = 'region'
const PLAIN_VALUE = 'eu-west'
const BOOKEND = 'own-secret-done'

const secretBox = (row: Locator): Locator => row.locator('input[aria-label="Mark as secret"]')

/** The value a stored field holds, whether written raw or in its typed wrapper. */
function heldValue(stored: unknown): unknown {
  return stored !== null && typeof stored === 'object' && 'value' in stored
    ? (stored as { value: unknown }).value
    : stored
}

/** Add one string parameter with a value to the open form. */
async function addParameter(page: Page, dialog: Locator, name: string, value: string, secret: boolean): Promise<void> {
  await dialog.locator('[data-testid="add-parameter-btn"]').click()
  await dialog.locator('tbody tr[data-parameter-id]').last().locator('textarea[aria-label="Parameter name"]').fill(name)
  const sheet = await openProfileFieldSheet(page, dialog, name)
  await sheet.locator('.cm-content').first().click()
  await page.keyboard.type(value)
  await sheet.locator('[data-testid="value-editor-save-button"]').click()
  await sheet.locator('[data-testid="value-editor-cancel-button"]').click()
  await expect(sheet).toBeHidden()
  const row = await parameterRowNamed(dialog, name)
  if (secret) await secretBox(row).check()
  await expect(secretBox(row)).toBeChecked({ checked: secret })
}

async function saveEdit(dialog: Locator, description: string): Promise<void> {
  await dialog.locator('#description').fill(description)
  await dialog.getByRole('button', { name: 'Save Changes', exact: true }).click()
  await expect(dialog).toBeHidden({ timeout: 15_000 })
}

test.describe('V-PROFILE-OWN-SECRET-FUNCTIONAL: an added secret parameter of a typed profile', () => {
  const seeded = { tests: [] as string[], profiles: [] as string[] }
  let envId = ''

  test.beforeAll(async ({ request }) => {
    envId = await resolveEnvironmentId(request)
  })

  test.afterEach(async ({ request }) => {
    await removeSeeded(request, seeded)
  })

  /** Every named parameter reads as a masked secret, and no store file holds its value. */
  async function expectSealed(request: APIRequestContext, id: string, secrets: Record<string, string>): Promise<void> {
    const values = (await readProfile(request, id)).environment_values[envId]
    for (const [name, value] of Object.entries(secrets)) {
      expect(values[name], `${name} is a masked secret`).toMatchObject({ secret: true, value: SECRET_MASK })
      expect(sweepStore(value), `no store file holds the value of ${name}`).toEqual([])
    }
    expect(heldValue(values[PLAIN]), 'the parameter not marked secret stays readable').toBe(PLAIN_VALUE)
  }

  for (const { type, declared } of TYPES) {
    test(`${type}: the mark and the value last through create, edit and a run`, async ({ page, request }) => {
      const token = profileToken()
      const name = `Own Secret ${type} ${token}`
      const created = { [ON_CREATE]: `relay-canary-${token}` }
      const both = { ...created, [ON_EDIT]: `vault-canary-${token}` }

      const form = await openProfileCreateDialog(page)
      await form.locator('#name').fill(name)
      await selectProfileType(page, form, type, declared)
      await selectProfileModalEnvironment(page, form, E2E_ENV_NAME)
      await addParameter(page, form, ON_CREATE, created[ON_CREATE], true)
      await addParameter(page, form, PLAIN, PLAIN_VALUE, false)
      await form.getByRole('button', { name: 'Create', exact: true }).click()
      await expect(form).toBeHidden({ timeout: 15_000 })
      const ids = await profileIdsNamed(request, name)
      seeded.profiles.push(...ids)
      expect(ids, `profile "${name}" was created once`).toHaveLength(1)
      expect((await readProfile(request, ids[0])).type).toBe(type)

      await test.step('created, the value is sealed and every answer masks it', async () => {
        await expectSealed(request, ids[0], created)
      })

      await test.step('opened again, Secret is ticked; a second save and a secret added on edit keep both', async () => {
        const dialog = await openProfileEditor(page, name, E2E_ENV_NAME)
        await expect(secretBox(await parameterRowNamed(dialog, ON_CREATE))).toBeChecked()
        await expect(secretBox(await parameterRowNamed(dialog, PLAIN))).not.toBeChecked()
        await saveEdit(dialog, 'saved again with the value untouched')
        await expectSealed(request, ids[0], created)

        const again = await openProfileEditor(page, name, E2E_ENV_NAME)
        await addParameter(page, again, ON_EDIT, both[ON_EDIT], true)
        await saveEdit(again, 'a second secret added')
        await expectSealed(request, ids[0], both)

        const last = await openProfileEditor(page, name, E2E_ENV_NAME)
        for (const own of [ON_CREATE, ON_EDIT]) {
          await expect(secretBox(await parameterRowNamed(last, own)), `${own} stays ticked`).toBeChecked()
        }
      })

      await test.step('a run that uses the profile gets the real values and shows the mask', async () => {
        const message = `f'relay={conn.${ON_CREATE} == want_relay} vault={conn.${ON_EDIT} == want_vault} shown={conn.${ON_CREATE}} ${BOOKEND}'`
        const log = logNode('own-log', 'Own Log', message) as { data: { config: Record<string, unknown> } }
        log.data.config.profileBindings = [{ profileId: ids[0], profileName: name, profileType: type, alias: 'conn' }]
        const testId = await createValidTest(request, {
          name: `Own Secret run ${type} ${token}`,
          nodes: [log],
          edges: [startEdge('own-log')],
          variables: {
            want_relay: { type: 'string', value: both[ON_CREATE] },
            want_vault: { type: 'string', value: both[ON_EDIT] },
          },
        })
        seeded.tests.push(testId)
        expect((await validateTest(request, testId)).errors).toEqual([])

        await recordRuns(page)
        await openTest(page, testId)
        const logs = await finishRun(page, await startRun(page), BOOKEND)
        expect(logs).toContain(`relay=True vault=True shown=${SECRET_MASK} ${BOOKEND}`)
      })
    })
  }
})
