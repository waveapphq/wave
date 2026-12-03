/** Profile Import/Export Functional Tests. */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import {
  createEnvironmentViaApi,
  deleteEnvironmentViaApi,
  createProfileViaApi,
  deleteProfileViaApi,
  fetchProfileViaApi,
  buildProfileYaml,
  buildProfileJson,
} from './helpers'

// Single File Import

test.describe('Import Single Profile', () => {
  test('import valid YAML creates new profile', async ({ page }) => {
    const name = `Import YAML Profile ${Date.now()}`
    const yamlContent = buildProfileYaml(name)

    const response = await page.request.post(`${BACKEND_URL}/profiles/import`, {
      multipart: {
        file: {
          name: 'import-profile.yaml',
          mimeType: 'application/x-yaml',
          buffer: Buffer.from(yamlContent),
        },
        conflict_resolutions: '{}',
      },
    })
    expect(response.ok()).toBeTruthy()

    const json = await response.json()
    expect(json.data.total_imported).toBe(1)
    expect(json.data.imported[0].name).toBe(name)

    // Cleanup
    await deleteProfileViaApi(page, json.data.imported[0].id)
  })

  test('import valid JSON creates new profile', async ({ page }) => {
    const name = `Import JSON Profile ${Date.now()}`
    const jsonContent = buildProfileJson(name)

    const response = await page.request.post(`${BACKEND_URL}/profiles/import`, {
      multipart: {
        file: {
          name: 'import-profile.json',
          mimeType: 'application/json',
          buffer: Buffer.from(jsonContent),
        },
        conflict_resolutions: '{}',
      },
    })
    expect(response.ok()).toBeTruthy()

    const json = await response.json()
    expect(json.data.total_imported).toBe(1)

    // Cleanup
    await deleteProfileViaApi(page, json.data.imported[0].id)
  })

  test('import with env names resolves to IDs', async ({ page }) => {
    // Create environment
    const envName = `Import Env ${Date.now()}`
    const envId = await createEnvironmentViaApi(page, envName)

    // Import profile referencing environment by name
    const name = `Env Resolve Profile ${Date.now()}`
    const yamlContent = buildProfileYaml(name, {
      envValues: { [envName]: { host: 'resolved.example.com' } },
    })

    const response = await page.request.post(`${BACKEND_URL}/profiles/import`, {
      multipart: {
        file: {
          name: 'env-resolve.yaml',
          mimeType: 'application/x-yaml',
          buffer: Buffer.from(yamlContent),
        },
        conflict_resolutions: '{}',
      },
    })
    expect(response.ok()).toBeTruthy()

    const json = await response.json()
    expect(json.data.total_imported).toBe(1)

    // Verify the profile has env_values keyed by ID
    const profileId = json.data.imported[0].id
    const fetched = await fetchProfileViaApi(page, profileId)
    expect(fetched).not.toBeNull()
    const envValues = fetched!.environment_values as Record<string, Record<string, unknown>>
    // Should have the env ID as key, not the name
    expect(envValues[envId]).toBeDefined()
    expect(envValues[envId]?.host).toBe('resolved.example.com')

    // Cleanup
    await deleteProfileViaApi(page, profileId)
    await deleteEnvironmentViaApi(page, envId)
  })
})

// Conflict Resolution

test.describe('Import Conflict Resolution', () => {
  test('rename appends numeric suffix', async ({ page }) => {
    const name = `Rename Profile ${Date.now()}`
    const profileId = await createProfileViaApi(page, name)

    const yaml = buildProfileYaml(name)
    const response = await page.request.post(`${BACKEND_URL}/profiles/import`, {
      multipart: {
        file: {
          name: 'rename-prof.yaml',
          mimeType: 'application/x-yaml',
          buffer: Buffer.from(yaml),
        },
        conflict_resolutions: JSON.stringify({ [name]: 'rename' }),
      },
    })
    expect(response.ok()).toBeTruthy()

    const json = await response.json()
    expect(json.data.total_imported).toBe(1)
    expect(json.data.imported[0].name).toContain(name)
    expect(json.data.imported[0].name).not.toBe(name)

    // Cleanup
    await deleteProfileViaApi(page, profileId)
    await deleteProfileViaApi(page, json.data.imported[0].id)
  })

  test('skip does not import conflicting profile', async ({ page }) => {
    const name = `Skip Profile ${Date.now()}`
    const profileId = await createProfileViaApi(page, name)

    const yaml = buildProfileYaml(name)
    const response = await page.request.post(`${BACKEND_URL}/profiles/import`, {
      multipart: {
        file: {
          name: 'skip-prof.yaml',
          mimeType: 'application/x-yaml',
          buffer: Buffer.from(yaml),
        },
        conflict_resolutions: JSON.stringify({ [name]: 'skip' }),
      },
    })
    expect(response.ok()).toBeTruthy()

    const json = await response.json()
    expect(json.data.total_imported).toBe(0)
    expect(json.data.total_skipped).toBe(1)

    // Cleanup
    await deleteProfileViaApi(page, profileId)
  })
})

// ZIP Round-Trip

test.describe('ZIP Round-Trip', () => {
  test('export as ZIP then import recreates profiles', async ({ page }) => {
    const idA = await createProfileViaApi(page, 'ZIP RT Profile A')
    const idB = await createProfileViaApi(page, 'ZIP RT Profile B')

    // Export as ZIP
    const exportResponse = await page.request.post(`${BACKEND_URL}/profiles/export`, {
      data: {
        profile_ids: [idA, idB],
        format: 'yaml',
        secrets: 'encrypted',
      },
    })
    expect(exportResponse.ok()).toBeTruthy()
    const zipBuffer = await exportResponse.body()

    // Delete originals
    await deleteProfileViaApi(page, idA)
    await deleteProfileViaApi(page, idB)

    // Import the ZIP
    const importResponse = await page.request.post(`${BACKEND_URL}/profiles/import`, {
      multipart: {
        file: {
          name: 'profiles-export.zip',
          mimeType: 'application/zip',
          buffer: zipBuffer,
        },
        conflict_resolutions: '{}',
      },
    })
    expect(importResponse.ok()).toBeTruthy()

    const json = await importResponse.json()
    expect(json.data.total_imported).toBe(2)

    const names = json.data.imported.map((p: { name: string }) => p.name)
    expect(names).toContain('ZIP RT Profile A')
    expect(names).toContain('ZIP RT Profile B')

    // Cleanup
    for (const imported of json.data.imported) {
      await deleteProfileViaApi(page, imported.id)
    }
  })
})
