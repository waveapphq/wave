/** V-PROFILE-SSH-PORT-FUNCTIONAL: an SSH profile's port takes 1 to 65535 in Create and Edit Profile (REQ-4.7.4, FIELDERR-1). */

import { test, expect, type Locator } from '../../../helpers/playwright-fixtures'
import { E2E_ENV_NAME } from '../../../helpers/config'
import { resolveEnvironmentId } from '../../../helpers/k8s-run'
import {
  openProfileCreateDialog,
  openProfileEditor,
  parameterRowNamed,
  profileToken,
  readProfile,
  removeSeeded,
  seedProfile,
  selectProfileType,
} from '../../../helpers/profiles'

const PORT_MESSAGE = 'port must be between 1 and 65535'
const SSH_FIELD_COUNT = 7

const portBox = (row: Locator): Locator => row.locator('[data-testid="scalar-edit-input"]')
const portMessage = (row: Locator): Locator => row.locator('[data-testid^="param-value-error-"]')

async function expectRefused(row: Locator, submit: Locator, value: string): Promise<void> {
  await portBox(row).fill(value)
  await expect(portMessage(row), `port ${value}`).toHaveText(PORT_MESSAGE)
  await expect(portBox(row)).toHaveAttribute('aria-invalid', 'true')
  await expect(submit, `port ${value} blocks the save`).toBeDisabled()
}

async function expectTaken(row: Locator, submit: Locator, value: string): Promise<void> {
  await portBox(row).fill(value)
  await expect(portMessage(row), `port ${value}`).toHaveCount(0)
  await expect(submit, `port ${value} saves`).toBeEnabled()
}

test.describe('V-PROFILE-SSH-PORT-FUNCTIONAL: the SSH port range in the profile form', () => {
  const seeded = { tests: [] as string[], profiles: [] as string[] }
  let envId = ''

  test.beforeAll(async ({ request }) => {
    envId = await resolveEnvironmentId(request)
  })

  test.afterEach(async ({ request }) => {
    await removeSeeded(request, seeded)
  })

  test('Create: port 70000 and 0 show the range under the field and hold Create', async ({ page }) => {
    const dialog = await openProfileCreateDialog(page)
    await dialog.locator('#name').fill(`SSH Port Create ${profileToken()}`)
    await selectProfileType(page, dialog, 'ssh', SSH_FIELD_COUNT)
    const row = await parameterRowNamed(dialog, 'port')
    const create = dialog.getByRole('button', { name: 'Create', exact: true })

    await expect(portBox(row), 'the ssh port starts at its default').toHaveValue('22')
    await expect(create).toBeEnabled()

    await expectRefused(row, create, '70000')
    await expectRefused(row, create, '0')
    await expectTaken(row, create, '65535')
    await expectTaken(row, create, '1')
    await expectTaken(row, create, '')
  })

  test('Edit: port 70000 and 0 show the range and hold Save; an in-range port saves', async ({ page, request }) => {
    const name = `SSH Port Edit ${profileToken()}`
    const profile = await seedProfile(request, {
      name,
      type: 'ssh',
      environment_values: { [envId]: { host: 'ssh.example', port: 22, username: 'svc' } },
    })
    seeded.profiles.push(profile.id)

    const dialog = await openProfileEditor(page, name, E2E_ENV_NAME)
    const row = await parameterRowNamed(dialog, 'port')
    const save = dialog.getByRole('button', { name: 'Save Changes', exact: true })
    await expect(portBox(row)).toHaveValue('22')

    await expectRefused(row, save, '70000')
    await expectRefused(row, save, '0')
    await expectTaken(row, save, '2222')

    await save.click()
    await expect(dialog).toBeHidden({ timeout: 15_000 })
    const stored = await readProfile(request, profile.id)
    expect(Number(stored.environment_values[envId].port)).toBe(2222)
  })
})
