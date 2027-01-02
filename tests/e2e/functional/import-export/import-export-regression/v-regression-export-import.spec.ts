/** Regression Import/Export Functional Tests. */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import {
  createRegressionViaApi,
  deleteRegressionViaApi,
  fetchRegressionViaApi,
  buildRegressionYaml,
  buildRegressionJson,
} from './helpers'

// Single File Import

test.describe('Import Single Regression', () => {
  test('import valid YAML creates new regression', async ({ page }) => {
    const name = `Import YAML Regression ${Date.now()}`
    const yamlContent = buildRegressionYaml(name)

    const response = await page.request.post(`${BACKEND_URL}/regressions/import`, {
      multipart: {
        file: {
          name: 'import-regression.yaml',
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
    await deleteRegressionViaApi(page, json.data.imported[0].id)
  })

  test('import valid JSON creates new regression', async ({ page }) => {
    const name = `Import JSON Regression ${Date.now()}`
    const jsonContent = buildRegressionJson(name)

    const response = await page.request.post(`${BACKEND_URL}/regressions/import`, {
      multipart: {
        file: {
          name: 'import-regression.json',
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
    await deleteRegressionViaApi(page, json.data.imported[0].id)
  })
})

// Conflict Resolution

test.describe('Import Conflict Resolution', () => {
  test('rename appends numeric suffix', async ({ page }) => {
    const name = `Rename Regression ${Date.now()}`
    const regressionId = await createRegressionViaApi(page, name)

    const yaml = buildRegressionYaml(name)
    const response = await page.request.post(`${BACKEND_URL}/regressions/import`, {
      multipart: {
        file: {
          name: 'rename-regression.yaml',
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
    await deleteRegressionViaApi(page, regressionId)
    await deleteRegressionViaApi(page, json.data.imported[0].id)
  })

  test('skip does not import conflicting regression', async ({ page }) => {
    const name = `Skip Regression ${Date.now()}`
    const regressionId = await createRegressionViaApi(page, name)

    const yaml = buildRegressionYaml(name)
    const response = await page.request.post(`${BACKEND_URL}/regressions/import`, {
      multipart: {
        file: {
          name: 'skip-regression.yaml',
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
    await deleteRegressionViaApi(page, regressionId)
  })

  test('overwrite replaces existing regression', async ({ page }) => {
    const name = `Overwrite Regression ${Date.now()}`
    const regressionId = await createRegressionViaApi(page, name, {
      description: 'Original description',
    })

    const yaml = buildRegressionYaml(name, { tags: ['overwritten'] })
    const response = await page.request.post(`${BACKEND_URL}/regressions/import`, {
      multipart: {
        file: {
          name: 'overwrite-regression.yaml',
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
    expect(json.data.imported[0].id).toBe(regressionId)

    // Verify the overwritten regression has new data
    const fetched = await fetchRegressionViaApi(page, regressionId)
    expect(fetched).not.toBeNull()
    expect((fetched!.tags as string[])).toContain('overwritten')

    // Cleanup
    await deleteRegressionViaApi(page, regressionId)
  })
})

// ZIP Round-Trip

test.describe('ZIP Round-Trip', () => {
  test('export as ZIP then import recreates regressions', async ({ page }) => {
    const idA = await createRegressionViaApi(page, 'ZIP RT Regression A')
    const idB = await createRegressionViaApi(page, 'ZIP RT Regression B')

    // Export as ZIP
    const exportResponse = await page.request.post(`${BACKEND_URL}/regressions/export`, {
      data: {
        regression_ids: [idA, idB],
        format: 'yaml',
        secrets: 'encrypted',
      },
    })
    expect(exportResponse.ok()).toBeTruthy()
    const zipBuffer = await exportResponse.body()

    // Delete originals
    await deleteRegressionViaApi(page, idA)
    await deleteRegressionViaApi(page, idB)

    // Import the ZIP
    const importResponse = await page.request.post(`${BACKEND_URL}/regressions/import`, {
      multipart: {
        file: {
          name: 'regressions-export.zip',
          mimeType: 'application/zip',
          buffer: zipBuffer,
        },
        conflict_resolutions: '{}',
      },
    })
    expect(importResponse.ok()).toBeTruthy()

    const json = await importResponse.json()
    expect(json.data.total_imported).toBe(2)

    const names = json.data.imported.map((r: { name: string }) => r.name)
    expect(names).toContain('ZIP RT Regression A')
    expect(names).toContain('ZIP RT Regression B')

    // Cleanup
    for (const imported of json.data.imported) {
      await deleteRegressionViaApi(page, imported.id)
    }
  })
})
