/** V-MCP-RECIPE-PROFILE-RENAME-FUNCTIONAL: `get_test_recipe` names a bound profile by its current name (REQ-5.2.7.6). */

import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_PORT, BACKEND_URL } from '../../../helpers/config'
import { callTool, enableMcpUntilRestart, recipeData, resetMcpSettings } from '../../../helpers/mcp'
import {
  profileIdsNamed,
  profileToken,
  readProfile,
  removeSeeded,
  seedBoundTest,
  seedProfile,
  type SeededBinding,
} from '../../../helpers/profiles'
import { listZipEntries, readZipEntry } from '../../../helpers/zip-reader'
import { buildZip } from '../../../helpers/zip-writer'

const MCP_PORT = Number(BACKEND_PORT) + 765
const ALIAS = 'cred'

/** The profile names the exported recipe binds, one list per bound step. */
function exportedProfiles(testId: string): { recipe: string; bound: unknown[] } {
  const answer = callTool(MCP_PORT, 'get_test_recipe', { test_ref: testId })
  expect(answer.isError, JSON.stringify(answer.payload)).toBe(false)
  const recipe = String(answer.payload.recipe)
  const flow = (recipeData(recipe).flow ?? []) as Array<Record<string, any>>
  const bound = flow
    .filter((step) => Array.isArray(step.profiles))
    .map((step) => (step.profiles as Array<Record<string, unknown>>).map(({ profile, alias }) => ({ profile, alias })))
  return { recipe, bound }
}

function expectValidRecipe(recipe: string, testId: string): void {
  const verdict = callTool(MCP_PORT, 'validate_recipe', { recipe, test_ref: testId })
  expect(verdict.isError, JSON.stringify(verdict.payload)).toBe(false)
  expect(verdict.payload.findings, JSON.stringify(verdict.payload.findings)).toEqual([])
  expect(verdict.payload.valid).toBe(true)
}

async function testIdsNamed(request: APIRequestContext, name: string): Promise<string[]> {
  const response = await request.get(`${BACKEND_URL}/tests?search=${encodeURIComponent(name)}&per_page=100`)
  const body = await response.json().catch(() => null)
  const listed = (Array.isArray(body) ? body : (body?.data ?? [])) as Array<{ id: string; name?: string }>
  return listed.filter((item) => item.name === name).map((item) => item.id)
}

async function storedBinding(request: APIRequestContext, testId: string, logId: string): Promise<Record<string, unknown>> {
  const response = await request.get(`${BACKEND_URL}/tests/${testId}`)
  expect(response.ok(), `GET /tests/${testId}: ${response.status()}`).toBeTruthy()
  const nodes = ((await response.json()).data?.workflow?.nodes ?? []) as Array<Record<string, any>>
  const log = nodes.find((node) => node.id === logId)
  expect(log, `the Log Block ${logId} is stored`).toBeTruthy()
  return log!.data.config.profileBindings[0]
}

test.describe('V-MCP-RECIPE-PROFILE-RENAME-FUNCTIONAL: recipe export after a profile rename', () => {
  const seeded = { tests: [] as string[], profiles: [] as string[] }

  test.beforeEach(async ({ page }) => {
    await enableMcpUntilRestart(page, MCP_PORT)
  })

  test.afterEach(async ({ page, request }) => {
    await resetMcpSettings(page)
    await removeSeeded(request, seeded)
  })

  async function seedBound(request: APIRequestContext, token: string) {
    const profileName = `Recipe Bind ${token}`
    const profile = await seedProfile(request, { name: profileName, type: 'custom', config: { user: 'u' } })
    seeded.profiles.push(profile.id)
    const binding: SeededBinding = {
      profileId: profile.id,
      profileName,
      profileType: 'custom',
      alias: ALIAS,
      fields: [{ name: 'user', type: 'string' }],
    }
    const testName = `Recipe Bound ${token}`
    const { testId, logId } = await seedBoundTest(request, testName, binding)
    seeded.tests.push(testId)
    return { profile, profileName, testName, testId, logId }
  }

  test('after a rename the export binds the new name, validates, and the stored Test is not rewritten', async ({
    request,
  }) => {
    const token = profileToken()
    const seed = await seedBound(request, token)
    expect(exportedProfiles(seed.testId).bound, 'before the rename').toEqual([[{ profile: seed.profileName, alias: ALIAS }]])

    const newName = `Recipe Renamed ${token}`
    const renamed = await request.put(`${BACKEND_URL}/profiles/${seed.profile.id}`, { data: { name: newName } })
    expect(renamed.ok(), `PUT /profiles: ${renamed.status()} ${await renamed.text()}`).toBeTruthy()
    expect((await readProfile(request, seed.profile.id)).name).toBe(newName)

    const exported = exportedProfiles(seed.testId)
    expect(exported.bound, 'the export names the current profile name').toEqual([[{ profile: newName, alias: ALIAS }]])
    expectValidRecipe(exported.recipe, seed.testId)
    expect(
      (await storedBinding(request, seed.testId, seed.logId)).profileName,
      'reading the name by id rewrites no stored Test',
    ).toBe(seed.profileName)
  })

  test('after a restore with Rename the copied Test exports the copied profile name', async ({ request }) => {
    const token = profileToken()
    const seed = await seedBound(request, token)

    const archive = await test.step('a backup of this Test and its profile only', async () => {
      const response = await request.post(`${BACKEND_URL}/api/backup/create`, {
        data: {
          entity_types: ['tests', 'profiles'],
          format: 'json',
          compression_method: 'deflate',
          compression_level: 6,
          secrets: 'mask',
        },
      })
      expect(response.status(), 'POST /api/backup/create').toBe(200)
      const full = await response.body()
      const members = listZipEntries(full)
        .filter((entry) => entry.name === 'manifest.json' || entry.name.includes(token))
        .map((entry) => ({ name: entry.name, data: readZipEntry(full, entry.name) }))
      expect([...new Set(members.map((member) => member.name.split('/')[0]))].sort()).toEqual(['manifest.json', 'profiles', 'tests'])
      return buildZip(members)
    })

    const copies = await test.step('restored with Rename, the copies stand beside the originals', async () => {
      const response = await request.post(`${BACKEND_URL}/api/backup/restore`, {
        multipart: {
          file: { name: `rename-${token}.zip`, mimeType: 'application/zip', buffer: archive },
          entity_types: 'tests,profiles',
          conflict_resolution: 'rename',
          auto_repair: 'false',
        },
      })
      expect(response.status(), `POST /api/backup/restore: ${await response.text()}`).toBe(200)
      const profileIds = await profileIdsNamed(request, `${seed.profileName} (2)`)
      const testIds = await testIdsNamed(request, `${seed.testName} (2)`)
      seeded.tests.push(...testIds)
      seeded.profiles.push(...profileIds)
      expect(profileIds, 'one copied profile').toHaveLength(1)
      expect(testIds, 'one copied Test').toHaveLength(1)
      expect((await storedBinding(request, testIds[0], seed.logId)).profileId, 'the copy binds the copied profile').toBe(
        profileIds[0],
      )
      return { testId: testIds[0], profileName: `${seed.profileName} (2)` }
    })

    const exported = exportedProfiles(copies.testId)
    expect(exported.bound, 'the copied Test exports the copied profile name').toEqual([
      [{ profile: copies.profileName, alias: ALIAS }],
    ])
    expectValidRecipe(exported.recipe, copies.testId)
  })
})
