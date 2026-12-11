/** Seeds for the list page specs: Tests, Suites, Regressions and Environments with unique names, created through the backend API and removed by `cleanUpListSeeds`. */

import { randomUUID } from 'node:crypto'
import { expect, type APIRequestContext, type Page } from './playwright-fixtures'
import { BACKEND_URL } from './config'

/** What a spec seeded, in the order it is removed. */
export interface ListSeeds {
  regressions: string[]
  suites: string[]
  tests: string[]
  environments: string[]
}

export function newListSeeds(): ListSeeds {
  return { regressions: [], suites: [], tests: [], environments: [] }
}

/** A short token that makes every name a spec seeds unique to its run. */
export function seedToken(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`
}

async function createdId(resp: Awaited<ReturnType<APIRequestContext['post']>>, what: string): Promise<string> {
  const body = await resp.json().catch(() => null)
  expect(resp.ok(), `${what}: ${resp.status()} ${JSON.stringify(body)}`).toBeTruthy()
  return (body?.data?.id ?? body?.id) as string
}

/** A Test with one Log Block, optionally tagged. */
export async function seedListTest(
  request: APIRequestContext,
  seeds: ListSeeds,
  name: string,
  tags: string[] = [],
): Promise<string> {
  const id = await createdId(
    await request.post(`${BACKEND_URL}/tests`, {
      data: {
        name,
        version: '1.0.0',
        description: 'list seed',
        workflow: {
          nodes: [
            {
              id: 'list-seed-log',
              type: 'workflowNode',
              position: { x: 200, y: 200 },
              data: {
                label: 'Log',
                elementType: 'log',
                nodeType: 'plugin',
                category: 'system',
                version: '1.0.0',
                expressionFields: ['message'],
                templateFields: [],
                config: { values: { message: "'list-seed'", level: 'INFO' }, outputBindings: {}, profileBindings: [] },
              },
              measured: { width: 120, height: 62 },
            },
          ],
          edges: [{ id: 'e-list-seed', source: 'start-node', target: 'list-seed-log', type: 'default' }],
        },
        variables: {},
        metadata: { tags },
        tags,
      },
    }),
    `POST /tests ${name}`,
  )
  seeds.tests.push(id)
  return id
}

/** A Suite holding the given Tests in order. */
export async function seedListSuite(
  request: APIRequestContext,
  seeds: ListSeeds,
  name: string,
  testIds: string[],
  tags: string[] = [],
): Promise<string> {
  const id = await createdId(
    await request.post(`${BACKEND_URL}/suites`, { data: { name, tests: testIds, tags } }),
    `POST /suites ${name}`,
  )
  seeds.suites.push(id)
  return id
}

/** A Regression holding the given Suites in order. */
export async function seedListRegression(
  request: APIRequestContext,
  seeds: ListSeeds,
  name: string,
  suiteIds: string[],
  tags: string[] = [],
): Promise<string> {
  const id = await createdId(
    await request.post(`${BACKEND_URL}/regressions`, { data: { name, tags } }),
    `POST /regressions ${name}`,
  )
  seeds.regressions.push(id)
  if (suiteIds.length > 0) {
    const update = await request.put(`${BACKEND_URL}/regressions/${id}`, { data: { suites: suiteIds } })
    expect(update.ok(), `PUT /regressions/${id}: ${update.status()}`).toBeTruthy()
  }
  return id
}

/** An Environment with no profiles. */
export async function seedListEnvironment(request: APIRequestContext, seeds: ListSeeds, name: string): Promise<string> {
  const id = await createdId(
    await request.post(`${BACKEND_URL}/environments/`, { data: { name, description: 'list seed' } }),
    `POST /environments ${name}`,
  )
  seeds.environments.push(id)
  return id
}

/** Remove everything a spec seeded, children last so nothing is refused for its parent. */
export async function cleanUpListSeeds(request: APIRequestContext, seeds: ListSeeds): Promise<void> {
  for (const id of seeds.regressions.splice(0)) await request.delete(`${BACKEND_URL}/regressions/${id}`).catch(() => undefined)
  for (const id of seeds.suites.splice(0)) await request.delete(`${BACKEND_URL}/suites/${id}`).catch(() => undefined)
  for (const id of seeds.tests.splice(0)) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
  for (const id of seeds.environments.splice(0)) await request.delete(`${BACKEND_URL}/environments/${id}`).catch(() => undefined)
}

/** Open a list page narrowed to one search token and wait for its rows. */
export async function openListFiltered(page: Page, route: '/tests' | '/suites' | '/regressions', token: string): Promise<void> {
  await page.goto(`${route}?search=${encodeURIComponent(token)}`)
  const pageId = `${route.slice(1)}-page`
  await expect(page.getByTestId(pageId)).toBeVisible()
  await expect(page.getByTestId(pageId)).toHaveAttribute('aria-busy', 'false')
}
