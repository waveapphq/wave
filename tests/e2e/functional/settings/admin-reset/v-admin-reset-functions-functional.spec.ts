/** V-ADMIN-RESET-FUNCTIONS: an admin reset clears the Functions library (REQ-5.2.6.3). */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type APIResponse } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { exec } from '../../../helpers/exec'
import {
  createValidTest,
  enableAdmin,
  logNode,
  publishLibraryFunction,
  sharedNode,
  startEdge,
  validateTest,
} from '../../../helpers/fn-seed'

const RUN = `rst-${randomUUID().slice(0, 8)}`

/** How many library Functions carry `search` in their name. */
async function libraryTotal(request: APIRequestContext, search: string): Promise<number> {
  const resp = await request.get(`${BACKEND_URL}/functions?search=${encodeURIComponent(search)}&per_page=1`)
  expect(resp.ok(), `GET /functions failed: ${resp.status()}`).toBeTruthy()
  return (await resp.json()).pagination.total as number
}

/** The status GET /tests/{id} answers: 200 while the Test is stored, 404 once it is gone. */
async function testStatus(request: APIRequestContext, testId: string): Promise<number> {
  return (await request.get(`${BACKEND_URL}/tests/${testId}`)).status()
}

/** POST /admin/reset with admin mode on; no scope means the default set. */
async function adminReset(request: APIRequestContext, scope?: string[]): Promise<APIResponse> {
  await enableAdmin(request)
  return request.post(`${BACKEND_URL}/admin/reset`, { data: { confirm: true, ...(scope ? { scope } : {}) } })
}

/** The per-category counts a reset answered with. */
async function clearedCounts(resp: APIResponse): Promise<Record<string, number>> {
  const body = await resp.json()
  return ((body.data ?? body) as { cleared: Record<string, number> }).cleared
}

/** A library Function and a valid Test that calls it, both named for this run. */
async function seedCalledFunction(request: APIRequestContext, tag: string): Promise<{ functionId: string; testId: string }> {
  const fn = await publishLibraryFunction(request, {
    name: `${RUN} ${tag}`,
    workflow: { nodes: [logNode('body-log', 'Log', "'body'")], edges: [startEdge('body-log')] },
  })
  const testId = await createValidTest(request, {
    name: `${RUN} ${tag} caller`,
    nodes: [sharedNode('fn-call', { functionId: fn.functionId, functionVersion: fn.version, label: fn.name })],
    edges: [startEdge('fn-call')],
  })
  const validation = await validateTest(request, testId, 'run')
  expect(validation.errors, JSON.stringify(validation.errors)).toEqual([])
  return { functionId: fn.functionId, testId }
}

test.describe('V-ADMIN-RESET-FUNCTIONS: an admin reset clears the Functions library', () => {
  test('the default reset clears the Functions library with the test data', async ({ request }) => {
    const called = await seedCalledFunction(request, 'default called')
    await publishLibraryFunction(request, { name: `${RUN} default alone` })
    expect(await libraryTotal(request, `${RUN} default`), 'both seeded Functions are in the library').toBe(2)
    expect(await testStatus(request, called.testId), 'the calling Test is stored').toBe(200)

    const resp = await adminReset(request)
    expect(resp.ok(), `POST /admin/reset failed: ${resp.status()} ${await resp.text()}`).toBeTruthy()
    const cleared = await clearedCounts(resp)
    expect(cleared, 'the default reset names the functions category').toHaveProperty('functions')
    expect(cleared.functions, 'the reset counts every Function it cleared').toBeGreaterThanOrEqual(2)

    expect(await libraryTotal(request, ''), 'the library is empty after the reset').toBe(0)
    expect(await testStatus(request, called.testId), 'the calling Test is cleared too').toBe(404)
  })

  test('the functions category alone clears only the Functions library', async ({ request }) => {
    await publishLibraryFunction(request, { name: `${RUN} alone` })
    const keptTest = await createValidTest(request, {
      name: `${RUN} kept test`,
      nodes: [logNode('kept-log', 'Log', "'kept'")],
      edges: [startEdge('kept-log')],
    })
    expect(await libraryTotal(request, `${RUN} alone`), 'the seeded Function is in the library').toBe(1)

    const resp = await adminReset(request, ['functions'])
    expect(resp.status(), `POST /admin/reset {scope: [functions]}: ${await resp.text()}`).toBe(200)
    expect(await clearedCounts(resp), 'only the functions category is cleared').toEqual({
      functions: expect.any(Number),
    })

    expect(await libraryTotal(request, ''), 'the library is empty after the reset').toBe(0)
    expect(await testStatus(request, keptTest), 'a Test outside the category is kept').toBe(200)
    await request.delete(`${BACKEND_URL}/tests/${keptTest}`)
  })

  test('the E2E reset script clears the Functions library', async ({ request }) => {
    await publishLibraryFunction(request, { name: `${RUN} reset script` })
    expect(await libraryTotal(request, `${RUN} reset script`), 'the seeded Function is in the library').toBe(1)

    exec('./tests/e2e/scripts/reset.sh')

    expect(await libraryTotal(request, `${RUN} reset script`), 'reset.sh clears the seeded Function').toBe(0)
  })

  test('the E2E reset of everything clears the Functions library', async ({ request }) => {
    await publishLibraryFunction(request, { name: `${RUN} reset all` })
    expect(await libraryTotal(request, `${RUN} reset all`), 'the seeded Function is in the library').toBe(1)

    exec("bash -c 'source tests/e2e/scripts/lib.sh && _admin_on && _reset_all && _admin_off'")

    expect(await libraryTotal(request, `${RUN} reset all`), '_reset_all clears the seeded Function').toBe(0)
  })
})
