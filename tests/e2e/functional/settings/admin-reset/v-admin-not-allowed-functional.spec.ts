/** V-ADMIN-NOT-ALLOWED-FUNCTIONAL: with admin mode not allowed the admin API does not exist, and Settings still works (REQ-5.2.6.1, REQ-4.7.18, REQ-3.1.3.17). */

import { test, expect, type APIRequestContext, type APIResponse, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { configSection } from '../../../helpers/config-file'
import { removeSpawnedBackends, spawnBackend, type SpawnedBackend } from '../../../helpers/spawn-backend'

const NOT_FOUND = { status: 404, body: '{"detail":"Not Found"}' }
const UNKNOWN_ROUTE = '/admin/no-such-route'
const BROKEN_JSON = '{"reason": '
const BULK_TYPES = ['executions', 'tests', 'suites', 'regressions', 'environments', 'profiles']

/** The routes that take a body, each with one that is valid for it. */
const BODY_ROUTES: Record<string, string> = {
  '/admin/enable': JSON.stringify({ reason: 'not allowed here' }),
  '/admin/reset': JSON.stringify({ confirm: true }),
  ...Object.fromEntries(BULK_TYPES.map((type) => [`/admin/bulk/${type}`, JSON.stringify({ operations: [] })])),
}

const OLD_SETTINGS: Record<string, string> = {
  '/admin/log-level': JSON.stringify({ level: 'DEBUG' }),
  '/admin/secret-masking': JSON.stringify({ run_output: false }),
}

interface Answer {
  status: number
  body: string
}

async function answerOf(response: APIResponse): Promise<Answer> {
  return { status: response.status(), body: await response.text() }
}

async function send(
  request: APIRequestContext,
  method: 'POST' | 'PUT' | 'GET',
  url: string,
  data?: string,
): Promise<Answer> {
  return answerOf(
    await request.fetch(url, {
      method,
      // Bytes, so a body that is not JSON goes out as it is.
      ...(data === undefined ? {} : { data: Buffer.from(data), headers: { 'Content-Type': 'application/json' } }),
    }),
  )
}

/** A WAVE whose deployment does not allow admin mode, proven by an admin route with no body. */
async function spawnWithoutAdmin(request: APIRequestContext): Promise<SpawnedBackend> {
  const backend = await spawnBackend({ env: { WAVE_ADMIN_ALLOWED: 'false' } })
  expect(await send(request, 'GET', `${backend.baseUrl}/admin/status`)).toEqual(NOT_FOUND)
  expect(await send(request, 'POST', `${backend.baseUrl}${UNKNOWN_ROUTE}`, BROKEN_JSON)).toEqual(NOT_FOUND)
  return backend
}

/** Serve the page's API calls from another backend. */
async function useBackend(page: Page, backend: SpawnedBackend): Promise<void> {
  const own = new URL(BACKEND_URL).origin
  await page.route(
    (url) => url.origin === own,
    (route) => route.continue({ url: route.request().url().replace(own, backend.baseUrl) }),
  )
}

test.describe('V-ADMIN-NOT-ALLOWED-FUNCTIONAL: a WAVE that does not allow admin mode', () => {
  test.afterEach(async () => {
    await removeSpawnedBackends()
  })

  test('the admin routes answer as an unknown route does, for a valid body and for broken JSON', async ({ request }) => {
    const backend = await spawnWithoutAdmin(request)
    for (const [route, valid] of Object.entries(BODY_ROUTES)) {
      expect(await send(request, 'POST', `${backend.baseUrl}${route}`, valid), `${route}, valid body`).toEqual(NOT_FOUND)
      expect(await send(request, 'POST', `${backend.baseUrl}${route}`, BROKEN_JSON), `${route}, broken JSON`).toEqual(
        NOT_FOUND,
      )
    }
  })

  test('the old addresses of the two settings answer as an unknown route does', async ({ request }) => {
    const backend = await spawnWithoutAdmin(request)
    for (const [route, valid] of Object.entries(OLD_SETTINGS)) {
      expect(await send(request, 'GET', `${backend.baseUrl}${route}`), `GET ${route}`).toEqual(NOT_FOUND)
      expect(await send(request, 'PUT', `${backend.baseUrl}${route}`, valid), `PUT ${route}`).toEqual(NOT_FOUND)
      expect(await send(request, 'PUT', `${backend.baseUrl}${route}`, BROKEN_JSON), `PUT ${route}`).toEqual(NOT_FOUND)
    }
  })

  test('Settings > General loads and saves the Log Level', async ({ page, request }) => {
    const backend = await spawnWithoutAdmin(request)
    const address = `${backend.baseUrl}/settings/log-level`
    const before = await request.get(address)
    expect(before.status(), 'the setting answers at its own address').toBe(200)
    expect((await before.json()).level).toBe('INFO')

    await useBackend(page, backend)
    await page.goto('/settings')
    const select = page.getByTestId('log-level-select')
    await expect(select).toHaveText('INFO')

    await select.click()
    await page.getByRole('option', { name: 'ERROR', exact: true }).click()
    const save = page.getByTestId('general-logging-tab').getByRole('button', { name: 'Save', exact: true })
    await save.click()
    await expect(save).toBeDisabled()

    expect((await (await request.get(address)).json()).level).toBe('ERROR')
    expect(configSection(backend.configFile, 'logging')).toMatch(/^ {2}level: ERROR$/m)
    await page.reload()
    await expect(select, 'the saved level is read back').toHaveText('ERROR')
  })
})
