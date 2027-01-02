/** V-PROFILE-FORM-STATE-FUNCTIONAL: the profile form keeps its input across a notification and clears the environment search after a pick (REQ-4.7.4). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher, failApiRoute, type ReleaseHold } from '../../../helpers/api-route'
import { BACKEND_URL, E2E_ENV_NAME } from '../../../helpers/config'
import { resolveEnvironmentId } from '../../../helpers/k8s-run'
import {
  openProfileCreateDialog,
  openProfileEditor,
  parameterNames,
  parameterRowNamed,
  profileToken,
  removeSeeded,
  seedProfile,
} from '../../../helpers/profiles'
import { dismissToast } from '../../../helpers/toasts'

const POLICY_READ = apiPathMatcher('/network/ssh-hosts/policy')
const TOAST_TITLE = 'Could Not Load Host Key Policy'
const TOAST_REASON = 'E2E held policy read failure'

/** Fail the app's start-up policy read, held until the release, so its notification shows while the form is open. */
function holdPolicyFailure(page: Page): Promise<ReleaseHold> {
  return failApiRoute(page, POLICY_READ, { held: true, detail: TOAST_REASON })
}

const policyToast = (page: Page): Locator => page.locator('[data-toast]').filter({ hasText: TOAST_TITLE })

/** Let the held read fail, see the notification come, then close it with its X while the form is open. */
async function toastComesAndGoes(page: Page, release: ReleaseHold, kept: () => Promise<void>): Promise<void> {
  release()
  await expect(policyToast(page)).toHaveCount(1)
  await kept()
  await dismissToast(page, policyToast(page))
  await kept()
}

const envSearchBox = (page: Page): Locator => page.getByPlaceholder('Search environment…')
const envPopover = (page: Page): Locator =>
  page.getByRole('dialog').filter({ has: page.getByPlaceholder('Search environment…') })

test.describe('V-PROFILE-FORM-STATE-FUNCTIONAL: the profile form keeps what the author typed', () => {
  const seeded = { tests: [] as string[], profiles: [] as string[] }
  const environments: string[] = []

  test.afterEach(async ({ request }) => {
    await removeSeeded(request, seeded)
    for (const id of environments.splice(0)) {
      await request.delete(`${BACKEND_URL}/environments/${id}`).catch(() => undefined)
    }
  })

  test('Create Profile keeps the typed Name, Description and parameter while a notification shows and leaves', async ({
    page,
    request,
  }) => {
    await resolveEnvironmentId(request)
    const release = await holdPolicyFailure(page)
    const dialog = await openProfileCreateDialog(page)
    const name = `Form State Create ${profileToken()}`
    await dialog.locator('#name').fill(name)
    await dialog.locator('#description').fill('Typed while a notification was up')
    await dialog.locator('[data-testid="add-parameter-btn"]').click()
    await dialog.locator('textarea[aria-label="Parameter name"]').last().fill('typed_param')

    await toastComesAndGoes(page, release, async () => {
      await expect(dialog.locator('#name')).toHaveValue(name)
      await expect(dialog.locator('#description')).toHaveValue('Typed while a notification was up')
      expect(await parameterNames(dialog)).toEqual(['typed_param'])
    })
  })

  test('Edit Profile keeps the edited Description and value while a notification shows and leaves', async ({
    page,
    request,
  }) => {
    const envId = await resolveEnvironmentId(request)
    const name = `Form State Edit ${profileToken()}`
    const profile = await seedProfile(request, {
      name,
      type: 'ssh',
      description: 'Stored description',
      environment_values: { [envId]: { host: 'ssh.example', port: 22, username: 'svc' } },
    })
    seeded.profiles.push(profile.id)

    const release = await holdPolicyFailure(page)
    const dialog = await openProfileEditor(page, name, E2E_ENV_NAME)
    await expect(dialog.locator('#description')).toHaveValue('Stored description')
    await dialog.locator('#description').fill('Edited while a notification was up')
    const port = (await parameterRowNamed(dialog, 'port')).locator('[data-testid="scalar-edit-input"]')
    await port.fill('2200')

    await toastComesAndGoes(page, release, async () => {
      await expect(dialog.locator('#description')).toHaveValue('Edited while a notification was up')
      await expect(port).toHaveValue('2200')
    })
  })

  test('picking an environment clears the search, so the reopened list shows every environment', async ({
    page,
    request,
  }) => {
    const token = profileToken()
    const names = [`FormEnv Prod ${token}`, `FormEnv Stag ${token}`]
    for (const envName of names) {
      const response = await request.post(`${BACKEND_URL}/environments/`, { data: { name: envName } })
      expect(response.ok(), `POST /environments/ ${envName}: ${response.status()}`).toBeTruthy()
      const body = await response.json()
      environments.push(body.data?.id ?? body.id)
    }

    const dialog = await openProfileCreateDialog(page)
    const selector = dialog.locator('[data-testid="env-selector"]')
    await selector.click()
    await expect(envPopover(page)).toBeVisible()
    await envSearchBox(page).fill(`Stag ${token}`)
    const listed = envPopover(page).getByRole('listbox').locator('button')
    await expect(listed).toHaveCount(1)
    await listed.filter({ hasText: names[1] }).click()
    await expect(envPopover(page)).toHaveCount(0)
    await expect(selector).toHaveText(names[1])

    await selector.click()
    await expect(envPopover(page)).toBeVisible()
    await expect(envSearchBox(page)).toHaveValue('')
    for (const envName of names) {
      await expect(listed.filter({ hasText: envName }), `${envName} is listed again`).toHaveCount(1)
    }
  })
})
