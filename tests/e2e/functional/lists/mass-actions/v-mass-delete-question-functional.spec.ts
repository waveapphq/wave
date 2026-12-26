/** V-MASS-DELETE-QUESTION: a mass delete of Environments or Profiles asks first, and Environments that Profiles use need a typed word (REQ-5.2.1.35, REQ-5.2.1.23). */

import fs from 'fs'
import path from 'path'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { importThroughListPage } from '../../../helpers/fixture-import'
import { chooseMassAction, confirmDeleteAll, confirmWindow, rowOf, selectRows, tableRows } from '../../../helpers/list-page'
import { readProfile, seedProfile } from '../../../helpers/profiles'
import { removeSpawnedBackends, spawnBackend, type SpawnedBackend } from '../../../helpers/spawn-backend'
import { openToasts, toastWith } from '../../../helpers/toasts'
import { uniqueName } from '../../../helpers/tracked-run'
import { buildEnvironmentYaml } from '../../import-export/import-export-env/helpers'

const REMOVED = (what: string): string => `This action cannot be undone. All selected ${what} will be permanently removed.`
const VALUES_TOO = ' The values that profiles store for them are removed too.'

interface Item {
  id: string
  name: string
}

const made = { environments: [] as string[], profiles: [] as string[] }

async function seedEnvironments(request: APIRequestContext, token: string, count: number): Promise<Item[]> {
  const items: Item[] = []
  for (let n = 1; n <= count; n++) {
    const name = `${token} ${String(n).padStart(2, '0')}`
    const resp = await request.post(`${BACKEND_URL}/environments/`, { data: { name, description: '' } })
    expect(resp.ok(), `POST /environments: ${resp.status()}`).toBeTruthy()
    items.push({ id: String((await resp.json()).data.id), name })
  }
  made.environments.push(...items.map((item) => item.id))
  return items
}

async function seedProfiles(request: APIRequestContext, token: string, count: number): Promise<Item[]> {
  const items: Item[] = []
  for (let n = 1; n <= count; n++) {
    const name = `${token} ${String(n).padStart(2, '0')}`
    const config = { user: { type: 'string', secret: false, value: 'u' } }
    items.push({ id: (await seedProfile(request, { name, type: 'custom', config })).id, name })
  }
  made.profiles.push(...items.map((item) => item.id))
  return items
}

/** A Profile that stores values for one Environment. */
async function useEnvironment(request: APIRequestContext, environment: Item): Promise<string> {
  const values = { [environment.id]: { host: 'ssh.example', port: 22 } }
  const profile = await seedProfile(request, { name: uniqueName('zz-mass-delete user'), type: 'ssh', environment_values: values })
  made.profiles.push(profile.id)
  return profile.id
}

test.afterAll(async ({ request }) => {
  for (const id of made.profiles) await request.delete(`${BACKEND_URL}/profiles/${id}`).catch(() => undefined)
  for (const id of made.environments) await request.delete(`${BACKEND_URL}/environments/${id}`).catch(() => undefined)
})

const search = (page: Page): Locator => page.getByTestId('search-input').locator('input')
const typed = (page: Page): Locator => confirmWindow(page).getByRole('textbox', { name: 'Type delete to confirm', exact: true })
const deleteAll = (page: Page): Locator => confirmWindow(page).getByRole('button', { name: 'Delete All', exact: true })

async function openNarrowed(page: Page, route: string, text: string, rows: number): Promise<void> {
  await page.goto(route)
  await expect(tableRows(page).first()).toBeVisible({ timeout: 15_000 })
  await search(page).fill(text)
  await expect(tableRows(page)).toHaveCount(rows)
}

/** The window asks for this many, with this text and these names; no names above ten. */
async function expectQuestion(page: Page, count: number, text: string, names: string[]): Promise<void> {
  await expect(confirmWindow(page).getByRole('heading', { name: `Delete ${count} items?`, exact: true })).toBeVisible()
  await expect(confirmWindow(page).getByText(text, { exact: true })).toBeVisible()
  await expect(confirmWindow(page).getByRole('listitem')).toHaveCount(names.length)
  for (const name of names) await expect(confirmWindow(page).getByRole('listitem').filter({ hasText: name })).toBeVisible()
}

async function stillStored(request: APIRequestContext, kind: 'environments' | 'profiles', items: Item[]): Promise<number> {
  const statuses = await Promise.all(items.map(async (item) => (await request.get(`${BACKEND_URL}/${kind}/${item.id}`)).status()))
  return statuses.filter((status) => status === 200).length
}

/** One success toast with a title and a text. */
async function expectDone(page: Page, title: string, text: string): Promise<void> {
  const toast = toastWith(page, text)
  await expect(toast.getByText(title, { exact: true })).toBeVisible()
  await expect(toast.getByText(text, { exact: true })).toBeVisible()
  await expect(toast.locator('[data-toast-icon="success"]')).toHaveCount(1)
  await expect(openToasts(page)).toHaveCount(1)
}

test.describe('V-MASS-DELETE-QUESTION: Environments', () => {
  test('no Profile uses them: a plain question names them; Cancel and Escape delete nothing, Delete All deletes', async ({ page, request }) => {
    const token = uniqueName('zz-mass-delete plain')
    const items = await seedEnvironments(request, token, 3)
    await openNarrowed(page, '/settings/environments', token, 3)
    await selectRows(page, items.map((item) => item.id))
    await chooseMassAction(page, 'Delete')
    await expect(confirmWindow(page), 'the mass delete asks first').toBeVisible()
    await expectQuestion(page, 3, REMOVED('environments'), items.map((item) => item.name))
    await expect(typed(page), 'no word to type').toHaveCount(0)
    await expect(deleteAll(page)).toBeEnabled()

    await page.keyboard.press('Escape')
    await expect(confirmWindow(page), 'Escape does nothing').toBeVisible()
    await confirmWindow(page).getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(confirmWindow(page)).toHaveCount(0)
    await expect(tableRows(page)).toHaveCount(3)
    expect(await stillStored(request, 'environments', items), 'Cancel deletes nothing').toBe(3)

    await chooseMassAction(page, 'Delete')
    await confirmDeleteAll(page)
    await expectDone(page, 'Environments Deleted', '3 environments were deleted.')
    for (const item of items) await expect(rowOf(page, item.id)).toHaveCount(0)
    expect(await stillStored(request, 'environments', items)).toBe(0)
  })

  test('a Profile uses one of them: Delete All waits for the word delete, and the stored values go too', async ({ page, request }) => {
    const token = uniqueName('zz-mass-delete used')
    const items = await seedEnvironments(request, token, 2)
    const profile = await useEnvironment(request, items[1])
    await openNarrowed(page, '/settings/environments', token, 2)
    await selectRows(page, items.map((item) => item.id))
    await chooseMassAction(page, 'Delete')
    await expect(confirmWindow(page), 'the mass delete asks first').toBeVisible()
    await expectQuestion(page, 2, `${REMOVED('environments')}${VALUES_TOO}`, items.map((item) => item.name))
    await expect(typed(page), 'the typed field has the focus').toBeFocused()
    await expect(deleteAll(page)).toBeDisabled()
    await typed(page).fill('Delete')
    await expect(deleteAll(page), 'another word does not do').toBeDisabled()
    await typed(page).fill('delete')
    await expect(deleteAll(page)).toBeEnabled()
    await deleteAll(page).click()
    await expectDone(page, 'Environments Deleted', '2 environments were deleted.')
    expect(await stillStored(request, 'environments', items)).toBe(0)
    expect(Object.keys((await readProfile(request, profile)).environment_values ?? {}), 'the values of the Profile are gone').not.toContain(items[1].id)
  })

  test('selected rows that a search hides are counted, named and checked for a Profile too', async ({ page, request }) => {
    const token = uniqueName('zz-mass-delete hidden')
    const items = await seedEnvironments(request, token, 3)
    await useEnvironment(request, items[0])
    await openNarrowed(page, '/settings/environments', token, 3)
    await selectRows(page, [items[0].id, items[1].id])
    await search(page).fill(items[2].name)
    await expect(tableRows(page), 'the selected rows are hidden').toHaveCount(1)
    await rowOf(page, items[2].id).getByTestId('row-checkbox').click()
    await expect(page.getByTestId('selection-counter')).toHaveText(/^3 selected/)
    await chooseMassAction(page, 'Delete')
    await expect(confirmWindow(page), 'the mass delete asks first').toBeVisible()
    await expectQuestion(page, 3, `${REMOVED('environments')}${VALUES_TOO}`, items.map((item) => item.name))
    await typed(page).fill('delete')
    await deleteAll(page).click()
    await expectDone(page, 'Environments Deleted', '3 environments were deleted.')
    expect(await stillStored(request, 'environments', items)).toBe(0)
  })

  test('more than ten show no names, and one in use still needs the word', async ({ page, request }) => {
    const token = uniqueName('zz-mass-delete eleven')
    const items = await seedEnvironments(request, token, 11)
    await useEnvironment(request, items[10])
    await openNarrowed(page, '/settings/environments', token, 11)
    await selectRows(page, items.map((item) => item.id))
    await chooseMassAction(page, 'Delete')
    await expect(confirmWindow(page), 'the mass delete asks first').toBeVisible()
    await expectQuestion(page, 11, `${REMOVED('environments')}${VALUES_TOO}`, [])
    await expect(typed(page)).toBeVisible()
    await expect(deleteAll(page)).toBeDisabled()
    await confirmWindow(page).getByRole('button', { name: 'Cancel', exact: true }).click()
    expect(await stillStored(request, 'environments', items)).toBe(11)
  })

  test('one deleted Environment, a mass Duplicate and an import report under a title', async ({ page, request }) => {
    const token = uniqueName('zz-mass-delete titled')
    const items = await seedEnvironments(request, token, 3)
    await openNarrowed(page, '/settings/environments', token, 3)
    await selectRows(page, items.map((item) => item.id))
    await chooseMassAction(page, 'Duplicate')
    await expect(toastWith(page, 'Environments Duplicated'), 'the toast has a title').toHaveCount(1)
    await expectDone(page, 'Environments Duplicated', '3 environments were duplicated.')
    await expect(tableRows(page)).toHaveCount(6)

    await openNarrowed(page, '/settings/environments', items[0].name, 2)
    await selectRows(page, [items[0].id])
    await chooseMassAction(page, 'Delete')
    await confirmDeleteAll(page)
    await expectDone(page, 'Environments Deleted', '1 environment was deleted.')

    const imported = `${token} imported`
    await importThroughListPage(page, '/settings/environments', {
      name: 'environment.yaml',
      mimeType: 'application/x-yaml',
      buffer: Buffer.from(buildEnvironmentYaml(imported)),
    })
    await expectDone(page, 'Import Complete', 'Import completed successfully')

    const left = (await (await request.get(`${BACKEND_URL}/environments/?search=${encodeURIComponent(token)}&per_page=100`)).json()).data as Item[]
    made.environments.push(...left.map((item) => item.id))
  })
})

test.describe('V-MASS-DELETE-QUESTION: after a WAVE restart', () => {
  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await removeSpawnedBackends()
  })

  /** Every API call of the page goes to this backend. */
  async function servePageFrom(page: Page, backend: SpawnedBackend): Promise<void> {
    await page.route(
      (url) => url.origin === new URL(BACKEND_URL).origin || url.pathname.startsWith('/api/'),
      async (route) => {
        const url = new URL(route.request().url())
        const apiPath = url.origin === new URL(BACKEND_URL).origin ? url.pathname : url.pathname.slice('/api'.length)
        const response = await route.fetch({ url: `${backend.baseUrl}${apiPath}${url.search}` })
        await route.fulfill({ response })
      },
    )
  }

  async function create(request: APIRequestContext, url: string, data: Record<string, unknown>): Promise<string> {
    const resp = await request.post(url, { data })
    expect(resp.ok(), `POST ${url}: ${resp.status()}`).toBeTruthy()
    return String((await resp.json()).data.id)
  }

  /** The text of the Profile's file on disk. */
  const profileFile = (backend: SpawnedBackend, id: string): string =>
    fs.readFileSync(path.join(backend.dataDir, 'api_profiles', id, 'profile.yaml'), 'utf-8')

  test('a Profile nothing has read since the restart still asks for the word, and its stored values go too', async ({ page, request }) => {
    const token = uniqueName('zz-mass-delete restart')
    const first = await spawnBackend()
    const items: Item[] = []
    for (const name of [`${token} 01`, `${token} 02`]) {
      items.push({ id: await create(request, `${first.baseUrl}/environments`, { name, description: '' }), name })
    }
    const profile = await create(request, `${first.baseUrl}/profiles`, {
      name: `${token} user`,
      type: 'ssh',
      tags: [],
      environment_values: { [items[1].id]: { host: 'ssh.example', port: 22 } },
    })
    await first.stop()
    const second = await spawnBackend({ reuse: first })
    expect(profileFile(second, profile), 'the Profile stores values for the second Environment').toContain(items[1].id)

    await servePageFrom(page, second)
    await openNarrowed(page, '/settings/environments', token, 2)
    await selectRows(page, items.map((item) => item.id))
    await chooseMassAction(page, 'Delete')
    await expect(confirmWindow(page)).toBeVisible()
    await expect(typed(page), 'the question asks for the word').toBeVisible()
    await expectQuestion(page, 2, `${REMOVED('environments')}${VALUES_TOO}`, items.map((item) => item.name))
    await expect(deleteAll(page)).toBeDisabled()
    await typed(page).fill('delete')
    await deleteAll(page).click()
    await expectDone(page, 'Environments Deleted', '2 environments were deleted.')
    expect(profileFile(second, profile), 'the values left the Profile file').not.toContain(items[1].id)
  })
})

test.describe('V-MASS-DELETE-QUESTION: Profiles', () => {
  test('the question names them with no word to type; Cancel deletes nothing, Delete All deletes', async ({ page, request }) => {
    const token = uniqueName('zz-mass-delete profiles')
    const items = await seedProfiles(request, token, 3)
    await openNarrowed(page, '/profiles', token, 3)
    await selectRows(page, items.map((item) => item.id))
    await chooseMassAction(page, 'Delete')
    await expect(confirmWindow(page), 'the mass delete asks first').toBeVisible()
    await expectQuestion(page, 3, REMOVED('profiles'), items.map((item) => item.name))
    await expect(typed(page)).toHaveCount(0)
    await confirmWindow(page).getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(tableRows(page)).toHaveCount(3)
    expect(await stillStored(request, 'profiles', items), 'Cancel deletes nothing').toBe(3)

    await chooseMassAction(page, 'Delete')
    await confirmDeleteAll(page)
    for (const item of items) await expect(rowOf(page, item.id)).toHaveCount(0)
    expect(await stillStored(request, 'profiles', items)).toBe(0)
  })

  test('selected Profiles that a search hides are counted and named; more than ten show no names', async ({ page, request }) => {
    const token = uniqueName('zz-mass-delete many')
    const items = await seedProfiles(request, token, 11)
    await openNarrowed(page, '/profiles', token, 11)
    await selectRows(page, [items[0].id, items[1].id])
    await search(page).fill(items[2].name)
    await expect(tableRows(page), 'the selected rows are hidden').toHaveCount(1)
    await chooseMassAction(page, 'Delete')
    await expect(confirmWindow(page), 'the mass delete asks first').toBeVisible()
    await expectQuestion(page, 2, REMOVED('profiles'), [items[0].name, items[1].name])
    await confirmWindow(page).getByRole('button', { name: 'Cancel', exact: true }).click()

    await search(page).fill(token)
    await expect(tableRows(page)).toHaveCount(11)
    for (const item of items.slice(2)) await rowOf(page, item.id).getByTestId('row-checkbox').click()
    await expect(page.getByTestId('selection-counter')).toHaveText(/^11 selected/)
    await chooseMassAction(page, 'Delete')
    await expectQuestion(page, 11, REMOVED('profiles'), [])
    await confirmWindow(page).getByRole('button', { name: 'Cancel', exact: true }).click()
    expect(await stillStored(request, 'profiles', items)).toBe(11)
  })
})
