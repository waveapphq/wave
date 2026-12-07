/** V-PROFILE-TYPE-RULE-FUNCTIONAL: a typed profile keeps its type for extra parameters and converts on a declared change (REQ-4.7.4, PROFILE-8). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { E2E_ENV_NAME } from '../../../helpers/config'
import { resolveEnvironmentId } from '../../../helpers/k8s-run'
import {
  convertDialog,
  openProfileCreateDialog,
  openProfileEditor,
  parameterNames,
  parameterRowNamed,
  profileIdsNamed,
  profileToken,
  readProfile,
  removeSeeded,
  seedBoundTest,
  seedProfile,
  selectProfileType,
} from '../../../helpers/profiles'
import { SECRET_MASK, sweepStore } from '../../../helpers/secret-canary'

const SSH_FIELDS = ['host', 'port', 'username', 'password', 'private_key', 'passphrase', 'connect_timeout']

const convertBody = (type: string): string =>
  `Renaming, retyping or deleting a ${type} parameter converts this profile to the custom type. Its values and secret settings stay as they are.`

const lockNote = (usage: number): string =>
  `In use by ${usage} ${usage === 1 ? 'test' : 'tests'}: existing parameters are locked. Values can still be edited, and new parameters added.`

const rows = (dialog: Locator): Locator => dialog.locator('tbody tr[data-parameter-id]')
const typeSelector = (dialog: Locator): Locator => dialog.locator('[data-testid="type-selector"]')
const addButton = (dialog: Locator): Locator => dialog.locator('[data-testid="add-parameter-btn"]')
const nameBox = (row: Locator): Locator => row.locator('textarea[aria-label="Parameter name"]')
const typeBox = (row: Locator): Locator => row.locator('select[aria-label="Parameter type"]')
const secretBox = (row: Locator): Locator => row.locator('input[aria-label="Mark as secret"]')
const deleteButton = (row: Locator): Locator => row.getByRole('button', { name: 'Delete parameter', exact: true })
const numberBox = (row: Locator): Locator => row.locator('[data-testid="scalar-edit-input"]')

/** The value a stored field holds, whether written raw or in its typed wrapper. */
function heldValue(stored: unknown): unknown {
  return stored !== null && typeof stored === 'object' && 'value' in stored
    ? (stored as { value: unknown }).value
    : stored
}

/** The last row, a new one: named, typed integer and given a value; no dialog asks. */
async function fillNewIntegerRow(page: Page, dialog: Locator, name: string, value: string): Promise<Locator> {
  const row = rows(dialog).last()
  await nameBox(row).fill(name)
  await typeBox(row).selectOption('integer')
  await numberBox(row).fill(value)
  await expect(convertDialog(page), 'a change to an added row asks nothing').toHaveCount(0)
  return row
}

async function saveEdit(dialog: Locator): Promise<void> {
  await dialog.getByRole('button', { name: 'Save Changes', exact: true }).click()
  await expect(dialog).toBeHidden({ timeout: 15_000 })
}

test.describe('V-PROFILE-TYPE-RULE-FUNCTIONAL: extra parameters keep the type; a declared change converts to custom', () => {
  const seeded = { tests: [] as string[], profiles: [] as string[] }
  let envId = ''

  test.beforeAll(async ({ request }) => {
    envId = await resolveEnvironmentId(request)
  })

  test.afterEach(async ({ request }) => {
    await removeSeeded(request, seeded)
  })

  async function seedSsh(
    request: APIRequestContext,
    token: string,
    extra: Record<string, unknown> = {},
  ): Promise<{ id: string; name: string; password: string; passphrase: string }> {
    const name = `TypeRule SSH ${token}`
    const password = `pw-canary-${token}`
    const passphrase = `pp-canary-${token}`
    const profile = await seedProfile(request, {
      name,
      type: 'ssh',
      environment_values: {
        [envId]: {
          host: 'ssh.example',
          port: 22,
          username: 'svc',
          password,
          private_key: `pk-canary-${token}`,
          passphrase,
          connect_timeout: 30,
          ...extra,
        },
      },
    })
    seeded.profiles.push(profile.id)
    return { id: profile.id, name, password, passphrase }
  }

  test('edit: adding, renaming, retyping and deleting extra parameters asks nothing and keeps the type', async ({
    page,
    request,
  }) => {
    const ssh = await seedSsh(request, profileToken(), {
      retries: { type: 'integer', secret: false, value: 2 },
      zone_id: { type: 'integer', secret: false, value: 7 },
    })
    const dialog = await openProfileEditor(page, ssh.name, E2E_ENV_NAME)

    await test.step('the saved profile opens as ssh with its two extra rows', async () => {
      await expect(typeSelector(dialog)).toHaveText('ssh')
      expect(await parameterNames(dialog)).toEqual([...SSH_FIELDS, 'retries', 'zone_id'])
    })

    await test.step('+ Add gives a new row at once, with no dialog', async () => {
      await addButton(dialog).click()
      await expect(rows(dialog)).toHaveCount(SSH_FIELDS.length + 3)
      await expect(convertDialog(page)).toHaveCount(0)
      await fillNewIntegerRow(page, dialog, 'extra_count', '5')
    })

    await test.step('renaming, retyping and deleting extra rows asks nothing', async () => {
      await nameBox(await parameterRowNamed(dialog, 'retries')).fill('max_retries')
      await expect(convertDialog(page)).toHaveCount(0)
      const zone = await parameterRowNamed(dialog, 'zone_id')
      await typeBox(zone).selectOption('float')
      await expect(convertDialog(page)).toHaveCount(0)
      await deleteButton(zone).click()
      await expect(convertDialog(page)).toHaveCount(0)
      expect(await parameterNames(dialog)).toEqual([...SSH_FIELDS, 'max_retries', 'extra_count'])
      await expect(typeSelector(dialog)).toHaveText('ssh')
    })

    await saveEdit(dialog)

    await test.step('the stored profile is still ssh and holds the extra parameters as edited', async () => {
      const stored = await readProfile(request, ssh.id)
      expect(stored.type).toBe('ssh')
      const values = stored.environment_values[envId]
      expect(heldValue(values.host)).toBe('ssh.example')
      expect(Number(heldValue(values.max_retries))).toBe(2)
      expect(Number(heldValue(values.extra_count))).toBe(5)
      expect(Object.keys(values)).not.toContain('retries')
      expect(Object.keys(values)).not.toContain('zone_id')
    })

    await test.step('reopened, the profile reads ssh with both extra rows', async () => {
      const reopened = await openProfileEditor(page, ssh.name, E2E_ENV_NAME)
      await expect(typeSelector(reopened)).toHaveText('ssh')
      expect(await parameterNames(reopened)).toEqual([...SSH_FIELDS, 'max_retries', 'extra_count'])
    })
  })

  test('edit: a declared change asks first; Convert saves custom and every value and secret stays', async ({
    page,
    request,
  }) => {
    const ssh = await seedSsh(request, profileToken(), {
      token: 'raw-extra-token',
      note_key: { type: 'string', secret: true, value: 'wrapped-extra-secret' },
    })
    const dialog = await openProfileEditor(page, ssh.name, E2E_ENV_NAME)
    await expect(typeSelector(dialog)).toHaveText('ssh')

    await test.step('declared secrets show Secret checked and fixed; extra secrets follow what is stored', async () => {
      for (const field of ['password', 'private_key', 'passphrase']) {
        const row = await parameterRowNamed(dialog, field)
        await expect(secretBox(row), `${field} is a declared secret`).toBeChecked()
        await expect(secretBox(row), `${field} cannot be made plain while the profile is ssh`).toBeDisabled()
      }
      await expect(secretBox(await parameterRowNamed(dialog, 'token')), 'a raw extra the server masks').toBeChecked()
      await expect(secretBox(await parameterRowNamed(dialog, 'note_key')), 'a wrapped extra secret').toBeChecked()
      await expect(secretBox(await parameterRowNamed(dialog, 'host'))).not.toBeChecked()
    })

    await test.step('renaming a declared row asks; Cancel keeps the name and the type', async () => {
      const row = await parameterRowNamed(dialog, 'connect_timeout')
      await nameBox(row).fill('timeout_s')
      const convert = convertDialog(page)
      await expect(convert).toBeVisible()
      await expect(convert).toHaveAccessibleDescription(convertBody('ssh'))
      await expect(convert.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()
      await expect(convert.getByRole('button', { name: 'Convert to Custom', exact: true })).toBeVisible()
      await convert.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(convert).toHaveCount(0)
      await expect(nameBox(row)).toHaveValue('connect_timeout')
      await expect(typeSelector(dialog)).toHaveText('ssh')
    })

    await test.step('retyping a declared row asks; Cancel keeps its type', async () => {
      const row = await parameterRowNamed(dialog, 'port')
      await typeBox(row).selectOption('string')
      await expect(convertDialog(page)).toHaveAccessibleDescription(convertBody('ssh'))
      await convertDialog(page).getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(convertDialog(page)).toHaveCount(0)
      await expect(typeBox(row)).toHaveValue('integer')
      await expect(typeSelector(dialog)).toHaveText('ssh')
    })

    await test.step('deleting a declared row asks; Convert to Custom applies it and the Type reads custom', async () => {
      await deleteButton(await parameterRowNamed(dialog, 'connect_timeout')).click()
      await expect(convertDialog(page)).toHaveAccessibleDescription(convertBody('ssh'))
      await convertDialog(page).getByRole('button', { name: 'Convert to Custom', exact: true }).click()
      await expect(convertDialog(page)).toHaveCount(0)
      await expect(typeSelector(dialog)).toHaveText('custom')
      expect(await parameterNames(dialog)).not.toContain('connect_timeout')
      for (const field of ['password', 'private_key', 'passphrase']) {
        await expect(secretBox(await parameterRowNamed(dialog, field)), `${field} stays secret`).toBeChecked()
      }
    })

    await saveEdit(dialog)

    await test.step('the stored profile is custom with every value, each declared secret sealed and masked', async () => {
      const stored = await readProfile(request, ssh.id)
      expect(stored.type).toBe('custom')
      const values = stored.environment_values[envId]
      expect(Object.keys(values)).not.toContain('connect_timeout')
      expect(heldValue(values.host)).toBe('ssh.example')
      expect(Number(heldValue(values.port))).toBe(22)
      expect(heldValue(values.username)).toBe('svc')
      for (const field of ['password', 'passphrase']) {
        expect(values[field], `${field} is a secret with a masked value`).toMatchObject({
          secret: true,
          value: SECRET_MASK,
        })
      }
      expect(sweepStore(ssh.passphrase), 'no store file holds the passphrase in plain text').toEqual([])
      expect(sweepStore(ssh.password), 'no store file holds the password in plain text').toEqual([])
    })

    await test.step('reopened, the profile reads custom and its declared secrets stay secret', async () => {
      const reopened = await openProfileEditor(page, ssh.name, E2E_ENV_NAME)
      await expect(typeSelector(reopened)).toHaveText('custom')
      for (const field of ['password', 'private_key', 'passphrase']) {
        await expect(secretBox(await parameterRowNamed(reopened, field)), field).toBeChecked()
      }
    })
  })

  test('create: an added parameter keeps the type; a declared change converts after the dialog', async ({
    page,
    request,
  }) => {
    const name = `TypeRule Create ${profileToken()}`
    const dialog = await openProfileCreateDialog(page)
    await dialog.locator('#name').fill(name)
    await selectProfileType(page, dialog, 'ssh', SSH_FIELDS.length)

    await test.step('+ Add gives a new row at once, with no dialog, and the Type stays ssh', async () => {
      await addButton(dialog).click()
      await expect(rows(dialog)).toHaveCount(SSH_FIELDS.length + 1)
      await expect(convertDialog(page)).toHaveCount(0)
      await fillNewIntegerRow(page, dialog, 'extra_retries', '4')
      await expect(typeSelector(dialog)).toHaveText('ssh')
    })

    await test.step('deleting a declared row asks; Cancel keeps the row and the type', async () => {
      await deleteButton(await parameterRowNamed(dialog, 'private_key')).click()
      await expect(convertDialog(page)).toHaveAccessibleDescription(convertBody('ssh'))
      await convertDialog(page).getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(convertDialog(page)).toHaveCount(0)
      expect(await parameterNames(dialog)).toEqual([...SSH_FIELDS, 'extra_retries'])
      await expect(typeSelector(dialog)).toHaveText('ssh')
    })

    await test.step('renaming a declared row asks; Convert to Custom applies it', async () => {
      await nameBox(await parameterRowNamed(dialog, 'username')).fill('login')
      await expect(convertDialog(page)).toHaveAccessibleDescription(convertBody('ssh'))
      await convertDialog(page).getByRole('button', { name: 'Convert to Custom', exact: true }).click()
      await expect(convertDialog(page)).toHaveCount(0)
      await expect(typeSelector(dialog)).toHaveText('custom')
      expect(await parameterNames(dialog)).toContain('login')
    })

    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(dialog).toBeHidden({ timeout: 15_000 })

    await test.step('the created profile is custom and its declared secrets are marked secret', async () => {
      const ids = await profileIdsNamed(request, name)
      expect(ids, `profile "${name}" was created once`).toHaveLength(1)
      seeded.profiles.push(ids[0])
      const stored = await readProfile(request, ids[0])
      expect(stored.type).toBe('custom')
      const values = stored.environment_values[envId]
      expect(Object.keys(values)).toContain('login')
      expect(Object.keys(values)).not.toContain('username')
      expect(Number(heldValue(values.extra_retries))).toBe(4)
      for (const field of ['password', 'private_key', 'passphrase']) {
        expect(values[field], `${field} stays secret`).toMatchObject({ secret: true })
      }
    })
  })

  test('in use: existing rows stay locked, + Add stays open and the added row saves with the type kept', async ({
    page,
    request,
  }) => {
    const token = profileToken()
    const ssh = await seedSsh(request, token)
    const binding = {
      profileId: ssh.id,
      profileName: ssh.name,
      profileType: 'ssh',
      alias: 'conn',
      fields: [{ name: 'host', type: 'string' }],
    }
    seeded.tests.push((await seedBoundTest(request, `TypeRule Bound ${token}`, binding)).testId)
    expect((await readProfile(request, ssh.id)).usage, 'one Test binds the profile').toBe(1)

    const dialog = await openProfileEditor(page, ssh.name, E2E_ENV_NAME)

    await test.step('the lock note names one test and + Add is enabled', async () => {
      await expect(dialog.locator('[data-testid="params-locked-notice"]')).toHaveText(lockNote(1))
      await expect(addButton(dialog)).toBeEnabled()
    })

    await test.step('the saved rows keep name, type and delete locked; values stay editable', async () => {
      const host = await parameterRowNamed(dialog, 'host')
      await expect(nameBox(host)).toBeDisabled()
      await expect(typeBox(host)).toBeDisabled()
      await expect(deleteButton(host)).toBeDisabled()
      await expect(numberBox(await parameterRowNamed(dialog, 'port'))).toBeEnabled()
    })

    await test.step('added rows are editable and deletable until saved, with no dialog', async () => {
      await addButton(dialog).click()
      await expect(rows(dialog)).toHaveCount(SSH_FIELDS.length + 1)
      await expect(convertDialog(page)).toHaveCount(0)
      const added = await fillNewIntegerRow(page, dialog, 'extra_retries', '6')
      await expect(deleteButton(added)).toBeEnabled()

      await addButton(dialog).click()
      const scratch = await fillNewIntegerRow(page, dialog, 'scratch', '1')
      await deleteButton(scratch).click()
      await expect(convertDialog(page)).toHaveCount(0)
      expect(await parameterNames(dialog)).toEqual([...SSH_FIELDS, 'extra_retries'])
      await expect(typeSelector(dialog)).toHaveText('ssh')
    })

    await saveEdit(dialog)

    await test.step('the stored profile is ssh and holds the added parameter', async () => {
      const stored = await readProfile(request, ssh.id)
      expect(stored.type).toBe('ssh')
      const values = stored.environment_values[envId]
      expect(Number(heldValue(values.extra_retries))).toBe(6)
      expect(heldValue(values.host)).toBe('ssh.example')
    })

    await test.step('reopened, the saved new row is locked like the others', async () => {
      const reopened = await openProfileEditor(page, ssh.name, E2E_ENV_NAME)
      const added = await parameterRowNamed(reopened, 'extra_retries')
      await expect(nameBox(added)).toBeDisabled()
      await expect(deleteButton(added)).toBeDisabled()
    })

    await test.step('with a second bound Test the note names two tests', async () => {
      seeded.tests.push((await seedBoundTest(request, `TypeRule Bound Two ${token}`, binding)).testId)
      const reopened = await openProfileEditor(page, ssh.name, E2E_ENV_NAME)
      await expect(reopened.locator('[data-testid="params-locked-notice"]')).toHaveText(lockNote(2))
    })
  })
})
