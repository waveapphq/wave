/** V-SETTINGS-DISABLED-FIELDS: disabled Settings fields look disabled, once (REQ-5.2.1.6). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { apiPathMatcher } from '../../helpers/api-route'
import { BACKEND_URL, FRONTEND_URL } from '../../helpers/config'
import { toggleTheme } from '../../helpers/theme'

type Theme = 'light' | 'dark'
type Look = Record<string, string>

const LOOK_PROPS = ['opacity', 'background-color', 'cursor', 'border-top-color']

// A stored custom proxy with no password, so every field of Proxy Setup is a plain input.
const CUSTOM_PROXY = {
  enabled: true,
  source: 'custom',
  host: 'proxy.corp.example',
  port: 3128,
  username: 'svc-wave',
  password_set: false,
  list_mode: 'except',
  entries: [{ kind: 'exact', address: 'https://registry.corp.example' }],
  proxy_local_addresses: false,
}
const STAGED_PORT = '3129'
const PROXY_FIELDS = ['proxy-host', 'proxy-port', 'proxy-username', 'password', 'proxy-entry-1']

const ENABLED_SCHEDULE = { enabled: true, cron: '0 2 * * *' }
const STAGED_DIRECTORY = '~/wave-backups-disabled-look'
const BACKUP_FIELDS = ['cron', 'max_backups', 'save_directory']

interface HeldSave {
  /** Resolves once the page sent its save. */
  sent: Promise<void>
  /** Lets the held save end; it is aborted, so nothing is stored. */
  release: () => void
}

/** A save the page sends is held until released, then aborted. */
async function holdSaves(page: Page, path: string, method: 'PATCH' | 'PUT'): Promise<HeldSave> {
  let markSent = (): void => {}
  let release = (): void => {}
  const sent = new Promise<void>((resolve) => {
    markSent = resolve
  })
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(apiPathMatcher(path), async (route) => {
    if (route.request().method() !== method) {
      await route.fallback()
      return
    }
    markSent()
    await released
    await route.abort()
  })
  return { sent, release }
}

/** Lays fields over the real read of a setting. */
async function overlayRead(page: Page, path: string, overlay: (body: Record<string, unknown>) => unknown): Promise<void> {
  await page.route(apiPathMatcher(path), async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback()
      return
    }
    const response = await route.fetch()
    const body = (await response.json()) as Record<string, unknown>
    await route.fulfill({ response, json: overlay(body) })
  })
}

/** Answers the proxy check with no problems, so Save stays enabled. */
async function answerProxyCheck(page: Page): Promise<void> {
  await page.route(apiPathMatcher('/network/proxy/validate'), async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback()
      return
    }
    await route.fulfill({
      status: 200,
      // The API is another origin for the page, so the answer carries the backend's CORS headers.
      headers: {
        'Access-Control-Allow-Origin': route.request().headers().origin ?? new URL(FRONTEND_URL).origin,
        'Access-Control-Allow-Credentials': 'true',
      },
      json: { problems: [] },
    })
  })
}

async function readSetting(request: APIRequestContext, path: string): Promise<unknown> {
  const response = await request.get(`${BACKEND_URL}${path}`)
  expect(response.status(), `GET ${path}`).toBe(200)
  return response.json()
}

/** The stored settings of an enveloped answer, without its per-request meta. */
async function readStoredData(request: APIRequestContext, path: string): Promise<unknown> {
  return ((await readSetting(request, path)) as { data: unknown }).data
}

/** The computed look once every running transition of the element has ended. */
async function settledLook(field: Locator): Promise<Look> {
  return field.evaluate(async (element, props) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished.catch(() => undefined)))
    const style = getComputedStyle(element)
    return Object.fromEntries(props.map((name) => [name, style.getPropertyValue(name)]))
  }, LOOK_PROPS)
}

/** The opacity the eye sees: the element's own times every ancestor's. */
async function seenOpacity(field: Locator): Promise<number> {
  return field.evaluate((element) => {
    let seen = 1
    for (let node: Element | null = element; node; node = node.parentElement) {
      seen *= Number.parseFloat(getComputedStyle(node).opacity)
    }
    return seen
  })
}

/** The computed color of a theme token, read through a probe element. */
async function tokenColor(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${name})`
    document.body.appendChild(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, token)
}

async function themeOf(page: Page): Promise<Theme> {
  return (await page.locator('html').getAttribute('data-theme')) === 'dark' ? 'dark' : 'light'
}

/** Runs the checks in the theme the page opened in, then in the other one. */
async function inBothThemes(page: Page, check: (theme: Theme) => Promise<void>): Promise<void> {
  const first = await themeOf(page)
  await test.step(`${first} theme`, () => check(first))
  const second = await toggleTheme(page)
  await test.step(`${second} theme`, () => check(second))
}

/** Hovers the field's center with the pointer alone; a disabled field takes no action. */
async function hoverField(page: Page, field: Locator): Promise<void> {
  // The pointer reaches only what is on screen.
  await field.scrollIntoViewIfNeeded()
  const box = await field.boundingBox()
  if (!box) throw new Error('field has no bounding box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
}

/** An enabled field: full strength on the card background. */
async function expectEnabledLook(page: Page, field: Locator, name: string): Promise<void> {
  await expect(field, `${name} is enabled`).toBeEnabled()
  const look = await settledLook(field)
  expect(look.opacity, `${name} is at full strength`).toBe('1')
  expect(look['background-color'], `${name} sits on the card background`).toBe(
    await tokenColor(page, '--color-bg-card'),
  )
}

/** REQ-5.2.1.6: muted background, half strength, not-allowed cursor, no hover border change. */
async function expectDisabledLook(page: Page, field: Locator, name: string): Promise<void> {
  await page.mouse.move(0, 0)
  const halfStrength = `${name} is drawn at half strength`
  await expect.poll(async () => (await settledLook(field)).opacity, { message: halfStrength }).toBe('0.5')
  const resting = await settledLook(field)
  expect.soft(resting['background-color'], `${name} has the muted background`).toBe(
    await tokenColor(page, '--color-bg-muted'),
  )
  expect.soft(resting.cursor, `${name} shows the not-allowed cursor`).toBe('not-allowed')
  expect.soft(await seenOpacity(field), `${name} is faded once`).toBeCloseTo(0.5, 3)

  await hoverField(page, field)
  const hovered = await settledLook(field)
  expect.soft(hovered['border-top-color'], `${name} keeps its border under the pointer`).toBe(
    resting['border-top-color'],
  )
  await page.mouse.move(0, 0)
}

test.describe('V-SETTINGS-DISABLED-FIELDS: disabled Settings fields', () => {
  test('Proxy Setup during Save: every field looks disabled, in both themes', async ({ page, request }) => {
    const storedBefore = await readSetting(request, '/network/proxy')
    await overlayRead(page, '/network/proxy', (body) => ({ ...body, ...CUSTOM_PROXY }))
    await answerProxyCheck(page)
    const save = await holdSaves(page, '/network/proxy', 'PATCH')

    await page.goto('/settings/network/proxy/setup')
    const tab = page.getByTestId('network-proxy-setup-tab')
    const field = (name: string) => tab.locator(`input[name="${name}"]`)
    await expect(field('proxy-host')).toHaveValue(CUSTOM_PROXY.host)
    await expect(field('proxy-port')).toHaveValue(String(CUSTOM_PROXY.port))
    await expect(field('proxy-username')).toHaveValue(CUSTOM_PROXY.username)
    await expect(field('password')).toHaveValue('')
    await expect(field('proxy-entry-1')).toHaveValue(CUSTOM_PROXY.entries[0].address)

    for (const name of PROXY_FIELDS) await expectEnabledLook(page, field(name), name)

    await field('proxy-port').fill(STAGED_PORT)
    const saveButton = tab.getByRole('button', { name: 'Save', exact: true })
    await expect(saveButton).toBeEnabled()
    await saveButton.click()
    await save.sent
    for (const name of PROXY_FIELDS) await expect(field(name), `${name} is disabled while saving`).toBeDisabled()

    await inBothThemes(page, async () => {
      for (const name of PROXY_FIELDS) await expectDisabledLook(page, field(name), name)
    })

    save.release()
    await expect(field('proxy-port')).toBeEnabled()
    expect(await readSetting(request, '/network/proxy'), 'the held save stored nothing').toEqual(storedBefore)
  })

  test('Periodic Backup during Save: every field looks disabled, in both themes', async ({ page, request }) => {
    const storedBefore = await readStoredData(request, '/api/backup/schedule')
    await overlayRead(page, '/api/backup/schedule', (body) => ({
      ...body,
      data: { ...(body.data as Record<string, unknown>), ...ENABLED_SCHEDULE },
    }))
    const save = await holdSaves(page, '/api/backup/schedule', 'PUT')

    await page.goto('/settings/backup')
    const section = page.getByTestId('periodic-backup-section')
    const field = (name: string) => section.locator(`input[name="${name}"]`)
    await expect(section.getByTestId('periodic-enable-toggle')).toHaveAttribute('data-state', 'checked')
    await expect(field('cron')).toHaveValue(ENABLED_SCHEDULE.cron)

    for (const name of BACKUP_FIELDS) await expectEnabledLook(page, field(name), name)

    await field('save_directory').fill(STAGED_DIRECTORY)
    const saveButton = section.getByRole('button', { name: 'Save', exact: true })
    await expect(saveButton).toBeEnabled()
    await saveButton.click()
    await save.sent
    for (const name of BACKUP_FIELDS) await expect(field(name), `${name} is disabled while saving`).toBeDisabled()

    await inBothThemes(page, async () => {
      for (const name of BACKUP_FIELDS) await expectDisabledLook(page, field(name), name)
    })

    save.release()
    await expect(field('save_directory')).toBeEnabled()
    expect(await readStoredData(request, '/api/backup/schedule'), 'the held save stored nothing').toEqual(storedBefore)
  })

  test('MCP Server with authentication off: Username and Password fade once, with their row', async ({
    page,
    request,
  }) => {
    const settings = (await readSetting(request, '/mcp/settings')) as { auth_enabled: boolean }
    expect(settings.auth_enabled, 'the stack starts with MCP authentication off').toBe(false)

    await page.goto('/settings/mcp')
    await expect(page.getByTestId('mcp-status-bar')).toBeVisible()
    const fields: Array<[string, Locator, Locator]> = [
      [
        'Username',
        page.getByTestId('mcp-auth-username-row'),
        page.getByTestId('mcp-auth-username-row').locator('input[name="auth_username"]'),
      ],
      [
        'Password',
        page.getByTestId('mcp-auth-password-row'),
        page.getByTestId('mcp-auth-password-row').locator('input[name="password"]'),
      ],
    ]

    await inBothThemes(page, async () => {
      await page.mouse.move(0, 0)
      for (const [name, row, field] of fields) {
        await expect(field, `${name} is disabled while authentication is off`).toBeDisabled()
        await expect(row, `the ${name} row is faded`).toHaveCSS('opacity', '0.5')
        const look = await settledLook(field)
        expect.soft(look.opacity, `${name} does not fade again inside its faded row`).toBe('1')
        expect.soft(look['background-color'], `${name} keeps the card background`).toBe(
          await tokenColor(page, '--color-bg-card'),
        )
        expect.soft(await seenOpacity(field), `${name} is faded once`).toBeCloseTo(0.5, 3)
      }
    })
  })

  test('MCP Server with authentication off: Username and Password keep the default cursor and the strong hover border', async ({
    page,
    request,
  }) => {
    const settings = (await readSetting(request, '/mcp/settings')) as { auth_enabled: boolean }
    expect(settings.auth_enabled, 'the stack starts with MCP authentication off').toBe(false)

    await page.goto('/settings/mcp')
    await expect(page.getByTestId('mcp-status-bar')).toBeVisible()
    const fields: Array<[string, Locator, Locator]> = [
      [
        'Username',
        page.getByTestId('mcp-auth-username-row'),
        page.getByTestId('mcp-auth-username-row').locator('input[name="auth_username"]'),
      ],
      [
        'Password',
        page.getByTestId('mcp-auth-password-row'),
        page.getByTestId('mcp-auth-password-row').locator('input[name="password"]'),
      ],
    ]

    await inBothThemes(page, async () => {
      for (const [name, row, field] of fields) {
        await page.mouse.move(0, 0)
        await expect(field, `${name} is disabled while authentication is off`).toBeDisabled()
        await expect(row, `the ${name} row is faded`).toHaveCSS('opacity', '0.5')
        expect.soft((await settledLook(field)).cursor, `${name} keeps the default cursor`).toBe('default')

        await hoverField(page, field)
        expect.soft((await settledLook(field))['border-top-color'], `${name} takes the strong border under the pointer`).toBe(
          await tokenColor(page, '--color-border-strong'),
        )
      }
      await page.mouse.move(0, 0)
    })
  })
})
