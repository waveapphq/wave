/** Suite Import/Export Functional Tests. */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import {
  createSuiteViaApi,
  deleteSuiteViaApi,
  fetchSuiteViaApi,
  buildSuiteYaml,
  buildSuiteJson,
} from './helpers'

// Single File Import

test.describe('Import Single Suite', () => {
  test('import valid YAML creates new suite', async ({ page }) => {
    const name = `Import YAML Suite ${Date.now()}`
    const yamlContent = buildSuiteYaml(name)

    const response = await page.request.post(`${BACKEND_URL}/suites/import`, {
      multipart: {
        file: {
          name: 'import-suite.yaml',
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
    await deleteSuiteViaApi(page, json.data.imported[0].id)
  })

  test('import valid JSON creates new suite', async ({ page }) => {
    const name = `Import JSON Suite ${Date.now()}`
    const jsonContent = buildSuiteJson(name)

    const response = await page.request.post(`${BACKEND_URL}/suites/import`, {
      multipart: {
        file: {
          name: 'import-suite.json',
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
    await deleteSuiteViaApi(page, json.data.imported[0].id)
  })
})

// Conflict Resolution

test.describe('Import Conflict Resolution', () => {
  test('rename appends numeric suffix', async ({ page }) => {
    const name = `Rename Suite ${Date.now()}`
    const suiteId = await createSuiteViaApi(page, name)

    const yaml = buildSuiteYaml(name)
    const response = await page.request.post(`${BACKEND_URL}/suites/import`, {
      multipart: {
        file: {
          name: 'rename-suite.yaml',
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
    await deleteSuiteViaApi(page, suiteId)
    await deleteSuiteViaApi(page, json.data.imported[0].id)
  })

  test('skip does not import conflicting suite', async ({ page }) => {
    const name = `Skip Suite ${Date.now()}`
    const suiteId = await createSuiteViaApi(page, name)

    const yaml = buildSuiteYaml(name)
    const response = await page.request.post(`${BACKEND_URL}/suites/import`, {
      multipart: {
        file: {
          name: 'skip-suite.yaml',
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
    await deleteSuiteViaApi(page, suiteId)
  })

  test('overwrite replaces existing suite', async ({ page }) => {
    const name = `Overwrite Suite ${Date.now()}`
    const suiteId = await createSuiteViaApi(page, name, {
      description: 'Original description',
    })

    const yaml = buildSuiteYaml(name, { tags: ['overwritten'] })
    const response = await page.request.post(`${BACKEND_URL}/suites/import`, {
      multipart: {
        file: {
          name: 'overwrite-suite.yaml',
          mimeType: 'application/x-yaml',
          buffer: Buffer.from(yaml),
        },
        conflict_resolutions: JSON.stringify({ [name]: 'overwrite' }),
      },
    })
    expect(response.ok()).toBeTruthy()

    const json = await response.json()
    expect(json.data.total_imported).toBe(1)
    expect(json.data.imported[0].action).toBe('overwritten')
    expect(json.data.imported[0].id).toBe(suiteId)

    // Verify the overwritten suite has new data
    const fetched = await fetchSuiteViaApi(page, suiteId)
    expect(fetched).not.toBeNull()
    expect((fetched!.tags as string[])).toContain('overwritten')

    // Cleanup
    await deleteSuiteViaApi(page, suiteId)
  })
})

// ZIP Round-Trip

test.describe('ZIP Round-Trip', () => {
  test('export as ZIP then import recreates suites', async ({ page }) => {
    const idA = await createSuiteViaApi(page, 'ZIP RT Suite A')
    const idB = await createSuiteViaApi(page, 'ZIP RT Suite B')

    // Export as ZIP
    const exportResponse = await page.request.post(`${BACKEND_URL}/suites/export`, {
      data: {
        suite_ids: [idA, idB],
        format: 'yaml',
        secrets: 'encrypted',
      },
    })
    expect(exportResponse.ok()).toBeTruthy()
    const zipBuffer = await exportResponse.body()

    // Delete originals
    await deleteSuiteViaApi(page, idA)
    await deleteSuiteViaApi(page, idB)

    // Import the ZIP
    const importResponse = await page.request.post(`${BACKEND_URL}/suites/import`, {
      multipart: {
        file: {
          name: 'suites-export.zip',
          mimeType: 'application/zip',
          buffer: zipBuffer,
        },
        conflict_resolutions: '{}',
      },
    })
    expect(importResponse.ok()).toBeTruthy()

    const json = await importResponse.json()
    expect(json.data.total_imported).toBe(2)

    const names = json.data.imported.map((s: { name: string }) => s.name)
    expect(names).toContain('ZIP RT Suite A')
    expect(names).toContain('ZIP RT Suite B')

    // Cleanup
    for (const imported of json.data.imported) {
      await deleteSuiteViaApi(page, imported.id)
    }
  })
})
