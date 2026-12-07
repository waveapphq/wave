/** V-MCP-PROFILE-TYPES-FUNCTIONAL: `create_profile` holds a typed profile to its type's checks and seals its declared secrets (REQ-5.2.4.8). */

import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_PORT } from '../../../helpers/config'
import { resolveEnvironmentId } from '../../../helpers/k8s-run'
import { callTool, enableMcpUntilRestart, resetMcpSettings, type McpToolResult } from '../../../helpers/mcp'
import { profileToken, readProfile, removeSeeded } from '../../../helpers/profiles'
import { SECRET_MASK, sweepStore } from '../../../helpers/secret-canary'

const MCP_PORT = Number(BACKEND_PORT) + 765
const PORT_REFUSAL = "Configuration validation failed at 'config.port': must be between 1 and 65535"

/** The value a stored field holds, whether written raw or in its typed wrapper. */
function heldValue(stored: unknown): unknown {
  return stored !== null && typeof stored === 'object' && 'value' in stored
    ? (stored as { value: unknown }).value
    : stored
}

test.describe('V-MCP-PROFILE-TYPES-FUNCTIONAL: create_profile and the profile type', () => {
  const seeded = { tests: [] as string[], profiles: [] as string[] }
  let envId = ''

  test.beforeAll(async ({ request }) => {
    envId = await resolveEnvironmentId(request)
  })

  test.beforeEach(async ({ page }) => {
    await enableMcpUntilRestart(page, MCP_PORT)
  })

  test.afterEach(async ({ page, request }) => {
    await resetMcpSettings(page)
    await removeSeeded(request, seeded)
  })

  function create(args: Record<string, unknown>): McpToolResult {
    const result = callTool(MCP_PORT, 'create_profile', args)
    if (result.payload.profile_id) seeded.profiles.push(String(result.payload.profile_id))
    return result
  }

  function expectRefused(result: McpToolResult, problem: string): void {
    expect(result.isError, JSON.stringify(result.payload)).toBe(false)
    expect(result.payload.created, JSON.stringify(result.payload)).toBe(false)
    expect(result.payload.findings).toEqual([
      { step: 'input', code: 'VALIDATION', severity: 'error', problem, fix: null },
    ])
  }

  async function storedCreated(request: APIRequestContext, result: McpToolResult) {
    expect(result.payload.created, JSON.stringify(result.payload)).toBe(true)
    return readProfile(request, String(result.payload.profile_id))
  }

  test('a typed profile keeps an extra field, raw or typed, beside its declared ones', async ({ request }) => {
    const result = create({
      name: `MCP Types Extra ${profileToken()}`,
      profile_type: 'database',
      config: { host: 'db', port: 5432, region: 'eu', failover: { type: 'boolean', secret: false, value: true } },
    })
    const stored = await storedCreated(request, result)
    expect(stored.type).toBe('database')
    expect(stored.config.region).toBe('eu')
    expect(stored.config.failover).toEqual({ type: 'boolean', secret: false, value: true })
  })

  test('an ssh port outside 1 to 65535 is refused with its field path; the bounds themselves are taken', async ({
    request,
  }) => {
    const name = (label: string) => `MCP Types SSH ${label} ${profileToken()}`
    expectRefused(create({ name: name('70000'), profile_type: 'ssh', config: { host: 'h', port: 70000 } }), PORT_REFUSAL)
    expectRefused(create({ name: name('0'), profile_type: 'ssh', config: { host: 'h', port: 0 } }), PORT_REFUSAL)
    expectRefused(
      create({ name: name('typed'), profile_type: 'ssh', config: { host: 'h', port: { type: 'integer', value: 70000 } } }),
      PORT_REFUSAL,
    )
    expectRefused(
      create({ name: name('env'), profile_type: 'ssh', environment_values: { [envId]: { host: 'h', port: 70000 } } }),
      PORT_REFUSAL,
    )
    for (const port of [1, 65535]) {
      const stored = await storedCreated(
        request,
        create({ name: name(String(port)), profile_type: 'ssh', config: { host: 'h', port } }),
      )
      expect(Number(heldValue(stored.config.port))).toBe(port)
    }
  })

  test('config is checked even when environment values come with it', async () => {
    expectRefused(
      create({
        name: `MCP Types Both ${profileToken()}`,
        profile_type: 'database',
        config: { host: 'db', port: 70000 },
        environment_values: { [envId]: { host: 'db', port: 5432 } },
      }),
      PORT_REFUSAL,
    )
    expectRefused(
      create({
        name: `MCP Types Env Bad ${profileToken()}`,
        profile_type: 'database',
        config: { host: 'db', port: 5432 },
        environment_values: { [envId]: { host: 'db', port: 70000 } },
      }),
      PORT_REFUSAL,
    )
  })

  test('a declared secret sent with secret false is stored sealed and read masked', async ({ request }) => {
    const token = profileToken()
    const password = `pw-plain-canary-${token}`
    const passphrase = `pp-plain-canary-${token}`
    const configPassword = `pw-config-canary-${token}`

    const database = await storedCreated(
      request,
      create({
        name: `MCP Types Sealed DB ${token}`,
        profile_type: 'database',
        config: { host: 'db', password: { type: 'string', secret: false, value: configPassword } },
        environment_values: {
          [envId]: { host: 'db', password: { type: 'string', secret: false, value: password } },
        },
      }),
    )
    expect(heldValue(database.environment_values[envId].password)).toBe(SECRET_MASK)
    expect(heldValue(database.config.password)).toBe(SECRET_MASK)

    const ssh = await storedCreated(
      request,
      create({
        name: `MCP Types Sealed SSH ${token}`,
        profile_type: 'ssh',
        environment_values: {
          [envId]: { host: 'h', passphrase: { type: 'string', secret: false, value: passphrase } },
        },
      }),
    )
    expect(heldValue(ssh.environment_values[envId].passphrase)).toBe(SECRET_MASK)

    for (const canary of [password, configPassword, passphrase]) {
      expect(sweepStore(canary), `no store file holds ${canary} in plain text`).toEqual([])
    }
  })
})
