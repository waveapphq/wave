/** V-MCP-UPDATE-PROFILE-TYPE-FUNCTIONAL: `update_profile` changes a type only to custom and adds parameters to a profile in use (REQ-5.2.4.8, PROFILE-8). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_PORT } from '../../../helpers/config'
import { resolveEnvironmentId } from '../../../helpers/k8s-run'
import { callTool, enableMcpUntilRestart, resetMcpSettings, type McpToolResult } from '../../../helpers/mcp'
import {
  profileToken,
  readProfile,
  removeSeeded,
  seedBoundTest,
  seedProfile,
  type ProfileRecord,
} from '../../../helpers/profiles'
import { SECRET_MASK, sweepStore } from '../../../helpers/secret-canary'

const MCP_PORT = Number(BACKEND_PORT) + 765
const TYPE_REFUSAL = "A profile's type can change only to custom"
const inUseRefusal = (usage: number): string =>
  `Cannot remove or rename parameters of a profile in use by ${usage} test(s)`

function heldValue(stored: unknown): unknown {
  return stored !== null && typeof stored === 'object' && 'value' in stored
    ? (stored as { value: unknown }).value
    : stored
}

function update(args: Record<string, unknown>): McpToolResult {
  return callTool(MCP_PORT, 'update_profile', args)
}

function expectUpdated(result: McpToolResult): void {
  expect(result.isError, JSON.stringify(result.payload)).toBe(false)
  expect(result.payload.updated, JSON.stringify(result.payload)).toBe(true)
}

function expectRefused(result: McpToolResult, problem: string): void {
  expect(result.isError, JSON.stringify(result.payload)).toBe(false)
  expect(result.payload.updated, JSON.stringify(result.payload)).toBe(false)
  expect((result.payload.findings as Array<{ problem: string }>).map((finding) => finding.problem)).toEqual([problem])
}

test.describe('V-MCP-UPDATE-PROFILE-TYPE-FUNCTIONAL: update_profile profile_type and in-use adds', () => {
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

  test('profile_type custom converts an ssh profile; its values stay and its declared secrets stay sealed', async ({
    request,
  }) => {
    const token = profileToken()
    const passphrase = `pp-convert-canary-${token}`
    const profile = await seedProfile(request, {
      name: `MCP Convert ${token}`,
      type: 'ssh',
      environment_values: { [envId]: { host: 'ssh.example', port: 22, username: 'svc', passphrase } },
    })
    seeded.profiles.push(profile.id)

    expectUpdated(update({ profile_ref: profile.id, profile_type: 'custom' }))

    const stored = await readProfile(request, profile.id)
    expect(stored.type).toBe('custom')
    const values = stored.environment_values[envId]
    expect(heldValue(values.host)).toBe('ssh.example')
    expect(Number(heldValue(values.port))).toBe(22)
    expect(heldValue(values.username)).toBe('svc')
    expect(heldValue(values.passphrase), 'the converted passphrase still reads masked').toBe(SECRET_MASK)
    expect(sweepStore(passphrase), 'no store file holds the passphrase in plain text').toEqual([])
  })

  test('any other type change is refused and the type stays; the current type is no change', async ({ request }) => {
    const token = profileToken()
    const ssh = await seedProfile(request, {
      name: `MCP Retype SSH ${token}`,
      type: 'ssh',
      environment_values: { [envId]: { host: 'ssh.example', port: 22 } },
    })
    const custom = await seedProfile(request, {
      name: `MCP Retype Custom ${token}`,
      type: 'custom',
      config: { user: { type: 'string', secret: false, value: 'u' } },
    })
    seeded.profiles.push(ssh.id, custom.id)

    expectRefused(update({ profile_ref: ssh.id, profile_type: 'database' }), TYPE_REFUSAL)
    expectRefused(update({ profile_ref: custom.id, profile_type: 'ssh' }), TYPE_REFUSAL)
    expect((await readProfile(request, ssh.id)).type).toBe('ssh')
    expect((await readProfile(request, custom.id)).type).toBe('custom')

    expectUpdated(update({ profile_ref: ssh.id, profile_type: 'ssh', description: 'same type' }))
    expect((await readProfile(request, ssh.id)).type).toBe('ssh')
  })

  test('a profile in use takes an added parameter and a conversion, and refuses a removal', async ({ request }) => {
    const token = profileToken()
    const profile = await seedProfile(request, {
      name: `MCP In Use ${token}`,
      type: 'ssh',
      environment_values: { [envId]: { host: 'ssh.example', port: 22, username: 'svc' } },
    })
    seeded.profiles.push(profile.id)
    const bound = await seedBoundTest(request, `MCP In Use Test ${token}`, {
      profileId: profile.id,
      profileName: profile.name,
      profileType: 'ssh',
      alias: 'conn',
      fields: [{ name: 'host', type: 'string' }],
    })
    seeded.tests.push(bound.testId)
    expect((await readProfile(request, profile.id)).usage, 'one Test binds the profile').toBe(1)

    const current = (stored: ProfileRecord) => ({ ...stored.environment_values[envId] })

    await test.step('an added parameter is taken', async () => {
      const values = { ...current(await readProfile(request, profile.id)), retries: 3 }
      expectUpdated(update({ profile_ref: profile.id, environment_values: { [envId]: values } }))
      const stored = await readProfile(request, profile.id)
      expect(Number(heldValue(stored.environment_values[envId].retries))).toBe(3)
      expect(stored.type).toBe('ssh')
    })

    await test.step('removing a parameter is refused with the in-use message', async () => {
      const values = current(await readProfile(request, profile.id))
      delete values.username
      expectRefused(update({ profile_ref: profile.id, environment_values: { [envId]: values } }), inUseRefusal(1))
      expect(Object.keys((await readProfile(request, profile.id)).environment_values[envId])).toContain('username')
    })

    await test.step('a conversion to custom changes no parameter, so it is taken', async () => {
      expectUpdated(update({ profile_ref: profile.id, profile_type: 'custom' }))
      expect((await readProfile(request, profile.id)).type).toBe('custom')
    })
  })
})
