/** Tracked runs that write DEBUG lines: a backend of the spec's own with Run Log Level DEBUG, so the shared one stays at INFO (REQ-4.7.18). */

import { expect, type APIRequestContext } from '../../helpers/playwright-fixtures'
import { E2E_ENV_NAME } from '../../helpers/config'
import { resetNetworkSettings } from '../../helpers/network-settings'
import { spawnBackend } from '../../helpers/spawn-backend'

export interface DebugBackend {
  baseUrl: string
  environmentId: string
}

const TERMINAL = /^(passed|failed|stopped|skipped)$/

/** POST and answer the body's data. */
export async function postData(
  request: APIRequestContext,
  url: string,
  data: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await request.post(url, { data })
  const body = await response.json().catch(() => null)
  expect(response.ok(), `POST ${url} answered ${response.status()}: ${JSON.stringify(body)}`).toBe(true)
  return (body?.data ?? body) as Record<string, unknown>
}

/** Start the backend, trust the stack's SSH hosts, set its Run Log Level to DEBUG and make its environment; `removeSpawnedBackends` ends it. */
export async function startDebugBackend(request: APIRequestContext): Promise<DebugBackend> {
  const { baseUrl } = await spawnBackend()
  await resetNetworkSettings(baseUrl)
  const saved = await request.put(`${baseUrl}/settings/log-level`, { data: { run_level: 'DEBUG' } })
  expect(saved.status(), `PUT /settings/log-level answered ${await saved.text()}`).toBe(200)
  const environment = await postData(request, `${baseUrl}/environments`, {
    name: E2E_ENV_NAME,
    description: 'Environment of the DEBUG runs',
  })
  return { baseUrl, environmentId: String(environment.id) }
}

/** Save the fixture on the DEBUG backend, run it tracked to its end and answer the execution and its verdict. */
export async function runTrackedAtDebug(
  request: APIRequestContext,
  backend: DebugBackend,
  fixture: Record<string, unknown>,
  timeout = 120_000,
): Promise<{ executionId: string; verdict: string }> {
  const { baseUrl, environmentId } = backend
  const test = await postData(request, `${baseUrl}/tests`, fixture)
  const started = await postData(request, `${baseUrl}/executions`, {
    type: 'test',
    id: test.id,
    environment_id: environmentId,
  })
  const executionId = String(started.id)
  let verdict = ''
  await expect
    .poll(
      async () => {
        const body = await (await request.get(`${baseUrl}/executions/${executionId}`)).json().catch(() => null)
        verdict = String(body?.data?.status ?? '')
        return verdict
      },
      { timeout, intervals: [200, 500, 1_000], message: `execution ${executionId} ends` },
    )
    .toMatch(TERMINAL)
  return { executionId, verdict }
}
