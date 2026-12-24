/** A page on a second WAVE backend, for a spec that saves settings the shared stack must keep (REQ-4.7.17, REQ-4.7.18). */

import { expect, type APIRequestContext, type Page, type Route } from '@playwright/test'
import { BACKEND_PORT } from './config'
import type { Rec } from './fn-block'
import type { SpawnedBackend } from './spawn-backend'

/** The requests of each page that its backend has not answered yet. */
const inFlight = new WeakMap<Page, Set<Promise<void>>>()

/** Send every backend request and WebSocket of `page` to `backend`; call it before the first navigation. */
export async function pointPageAt(page: Page, backend: SpawnedBackend): Promise<void> {
  const host = new URL(backend.baseUrl).host
  const toBackend = (address: string): string => {
    const url = new URL(address)
    url.host = host
    return url.toString()
  }
  const answer = async (route: Route): Promise<void> => {
    // An event stream never ends, so it cannot be fetched whole; the page polls without it.
    if ((route.request().headers().accept ?? '').includes('text/event-stream')) {
      await route.abort()
      return
    }
    await route.fulfill({ response: await route.fetch({ url: toBackend(route.request().url()) }) })
  }
  const requests = new Set<Promise<void>>()
  inFlight.set(page, requests)
  await page.route(
    (url) => url.port === BACKEND_PORT && url.hostname === 'localhost',
    async (route) => {
      const request = answer(route)
      requests.add(request)
      try {
        await request
      } finally {
        requests.delete(request)
      }
    },
  )
  await page.routeWebSocket(
    (url) => url.port === BACKEND_PORT && url.hostname === 'localhost',
    (socket) => {
      const server = new WebSocket(toBackend(socket.url()))
      const waiting: string[] = []
      socket.onMessage((message) => {
        if (server.readyState === WebSocket.OPEN) server.send(String(message))
        else waiting.push(String(message))
      })
      server.addEventListener('open', () => {
        for (const message of waiting.splice(0)) server.send(message)
      })
      server.addEventListener('message', (event: MessageEvent) => socket.send(String(event.data)))
      server.addEventListener('close', () => void socket.close())
      socket.onClose(() => server.close())
    },
  )
}

/** Leave the app and let its last requests end, before the backend of `pointPageAt` stops. */
export async function leaveBackend(page: Page): Promise<void> {
  await page.goto('about:blank')
  // The route stays until they end: Playwright takes over the requests a removed route still holds.
  const requests = inFlight.get(page)
  while (requests?.size) await Promise.allSettled(requests)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
}

/** Call one route of `backend` and return the `data` of its answer, or the answer itself. */
export async function callBackend(
  request: APIRequestContext,
  backend: SpawnedBackend,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  route: string,
  data?: Rec,
): Promise<Rec> {
  const response = await request.fetch(`${backend.baseUrl}${route}`, { method, data })
  const text = await response.text()
  expect(response.ok(), `${method} ${route}: ${response.status()} ${text}`).toBeTruthy()
  const body = (text ? JSON.parse(text) : {}) as Rec
  return (body.data ?? body) as Rec
}

/** The id of the built-in Local Environment, which every WAVE has. */
export async function localEnvironment(request: APIRequestContext, backend: SpawnedBackend): Promise<string> {
  const rows = (await callBackend(request, backend, 'GET', '/environments/')) as unknown as Array<{ id: string; name: string }>
  const local = rows.find((row) => row.name === 'Local')
  expect(local, 'the Local Environment exists').toBeTruthy()
  return local!.id
}

/** Save a Test on `backend`; returns its id. */
export async function seedTestOn(
  request: APIRequestContext,
  backend: SpawnedBackend,
  name: string,
  nodes: Rec[],
): Promise<string> {
  const chain = ['start-node', ...nodes.map((node) => String(node.id))]
  const edges = chain.slice(1).map((target, index) => ({ id: `e-${chain[index]}-${target}`, source: chain[index], target }))
  const saved = await callBackend(request, backend, 'POST', '/tests', {
    name,
    version: '1.0.0',
    description: name,
    workflow: { nodes, edges },
    variables: {},
    metadata: {},
  })
  const validation = await callBackend(request, backend, 'POST', `/tests/${String(saved.id)}/validate`)
  expect(validation.errors ?? [], `${name} validates clean`).toEqual([])
  return String(saved.id)
}

/** Save a Suite of Tests on `backend`; returns its id. */
export async function seedSuiteOn(
  request: APIRequestContext,
  backend: SpawnedBackend,
  name: string,
  tests: string[],
): Promise<string> {
  return String((await callBackend(request, backend, 'POST', '/suites', { name, description: name, tags: [], tests })).id)
}

/** Start a tracked run on `backend`; returns its id. */
export async function startRunOn(
  request: APIRequestContext,
  backend: SpawnedBackend,
  type: 'test' | 'suite',
  id: string,
): Promise<string> {
  const environment_id = await localEnvironment(request, backend)
  return String((await callBackend(request, backend, 'POST', '/executions', { type, id, environment_id })).id)
}

/** Wait until a tracked run of `backend` ends; returns its verdict. */
export async function waitForRunOn(request: APIRequestContext, backend: SpawnedBackend, executionId: string): Promise<string> {
  let status = ''
  await expect
    .poll(
      async () => {
        status = String((await callBackend(request, backend, 'GET', `/executions/${executionId}`)).status)
        return /^(passed|failed|stopped|skipped)$/.test(status)
      },
      { timeout: 60_000, intervals: [200, 500], message: `run ${executionId} ends` },
    )
    .toBe(true)
  return status
}

/** Every line a tracked run of `backend` wrote. */
export async function runLinesOn(
  request: APIRequestContext,
  backend: SpawnedBackend,
  executionId: string,
): Promise<Array<{ level: string; source: string; message: string }>> {
  const logs = await callBackend(request, backend, 'GET', `/executions/${executionId}/logs?limit=1000`)
  return (logs.entries ?? []) as Array<{ level: string; source: string; message: string }>
}
