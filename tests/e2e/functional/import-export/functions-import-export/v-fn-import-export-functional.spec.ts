/** V-LIB-EXPORT-01 / V-LIB-IMPORT-01 (functional): the /functions Import dialog imports a real file against the real backend (REQ-3.1.2.5). */

import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import {   type SeededLibraryFunction } from '../../../helpers/fn-seed'
import { BACKEND_URL } from '../../../helpers/config'
import { randomUUID } from 'node:crypto'

const RUN = randomUUID().slice(0, 8)

async function postFunction(
  request: APIRequestContext,
  name: string,
  extra: Record<string, unknown> = {},
): Promise<SeededLibraryFunction> {
  const resp = await request.post(`${BACKEND_URL}/functions`, {
    data: {
      name,
      description: 'import/export seed',
      tags: [],
      inputs: [],
      outputs: [],
      dependencies: { functions: [], plugins: [] },
      workflow: { nodes: [], edges: [] },
      version: '1.0.0',
      changelog: 'Initial',
      details: '',
      ...extra,
    },
  })
  const body = await resp.json().catch(() => null)
  expect(resp.ok(), `POST /functions ${name}: ${resp.status()} ${JSON.stringify(body)}`).toBeTruthy()
  return { functionId: body.data.id, name, version: '1.0.0' }
}

test.describe('V-LIB-EXPORT-01 / V-LIB-IMPORT-01: Function import/export', () => {
  // Nothing resets the Function library between phases.
  test.afterAll(async ({ request }) => {
    const listed = await request.get(`${BACKEND_URL}/functions?search=${RUN}&per_page=100`)
    expect(listed.ok(), `cleanup list failed: ${listed.status()}`).toBeTruthy()
    const left = (await listed.json()).data as Array<{ id: string; name: string }>
    for (const fn of left) {
      const deleted = await request.delete(`${BACKEND_URL}/functions/${fn.id}?cascade=true`)
      expect(deleted.ok(), `cleanup delete of ${fn.name} failed: ${deleted.status()}`).toBeTruthy()
    }
    const after = await request.get(`${BACKEND_URL}/functions?search=${RUN}&per_page=100`)
    expect((await after.json()).pagination.total, 'Functions left behind').toBe(0)
  })

  test('the /functions Import dialog imports a real file end-to-end', async ({ page, request }) => {
    const fn = await postFunction(request, `UiImp-${RUN}-${randomUUID().slice(0, 6)}`)
    const yaml = await (await request.get(`${BACKEND_URL}/functions/${fn.functionId}/export`)).text()
    await request.delete(`${BACKEND_URL}/functions/${fn.functionId}`)

    await page.goto('/functions')
    await expect(page.locator('[data-testid="functions-page"]')).toBeVisible()
    await page.locator('[data-testid="import-button"]').click()

    const dialog = page.locator('[data-testid="import-dialog"]')
    await expect(dialog).toBeVisible()
    await dialog.locator('[data-testid="file-input"]').setInputFiles({
      name: `${fn.name}.yaml`,
      mimeType: 'application/x-yaml',
      buffer: Buffer.from(yaml),
    })
    await dialog.locator('[data-testid="validate-button"]').click()
    await expect(dialog.locator('[data-testid="review-step"]')).toBeVisible()
    await dialog.locator('[data-testid="import-button"]').click()

    // The imported Function shows up in the list.
    await page.locator('[data-testid="search-input"] input').fill(fn.name)
    await expect(page.locator('[data-testid="function-name"]').filter({ hasText: fn.name })).toBeVisible()
  })
})
