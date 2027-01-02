/** V-FUNCTION-RUN-REFUSED-LOG-FUNCTIONAL: a refused Function run leaves no secret Current value in the server log (REQ-6.4.1, REQ-5.2.3.5). */

import { randomUUID } from 'node:crypto'
import type { APIResponse } from '@playwright/test'
import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { delayNode, localFunctionNode, logNode, startEdge } from '../../../helpers/fn-seed'
import { removeSpawnedBackends, spawnBackend, type SpawnedBackend } from '../../../helpers/spawn-backend'
import { RUN_IN_PROGRESS } from '../../../helpers/tracked-run'

const HIDDEN = '***REDACTED***'
const HOLD_MS = 60_000
const FN = 'login-fn'

type Current = Record<string, { type: string; value: string }>

/** A Function whose secret local has a name no list of secret words holds. */
const LOGIN_BODY = {
  nodes: [logNode('login-log', 'Login Log', '"signed in"')],
  edges: [startEdge('login-log')],
  variables: [
    { name: 'db_login', type: 'string', value: 'initial', secret: true },
    { name: 'region', type: 'string', value: 'initial' },
  ],
}

function current(login: string): Current {
  return { db_login: { type: 'string', value: login }, region: { type: 'string', value: 'eu-west' } }
}

async function created(response: APIResponse, what: string): Promise<string> {
  expect(response.ok(), `${what}: ${response.status()} ${await response.text()}`).toBeTruthy()
  return (await response.json()).data.id as string
}

async function createTest(
  request: APIRequestContext,
  backend: SpawnedBackend,
  node: Record<string, unknown>,
): Promise<string> {
  const workflow = { nodes: [node], edges: [startEdge(String(node.id))] }
  const response = await request.post(`${backend.baseUrl}/tests`, {
    data: { name: `Refused run ${randomUUID().slice(0, 8)}`, version: '1.0.0', workflow, variables: {}, metadata: {} },
  })
  return created(response, 'POST /tests')
}

/** The request body the server log holds for one answered request. */
async function loggedBody(backend: SpawnedBackend, response: APIResponse): Promise<Record<string, unknown>> {
  const requestId = response.headers()['x-request-id']
  expect(requestId, 'the response carries a request id').toBeTruthy()
  const mark = `[${requestId.slice(0, 8)}]   req body: `
  const lines = (): string[] => backend.output().split('\n').filter((line) => line.includes(mark))
  await expect.poll(lines, { message: 'the log holds the request body once' }).toHaveLength(1)
  const [line] = lines()
  return JSON.parse(line.slice(line.indexOf(mark) + mark.length)) as Record<string, unknown>
}

test.describe('V-FUNCTION-RUN-REFUSED-LOG-FUNCTIONAL: a Function run that never starts', () => {
  let backend: SpawnedBackend
  let environmentId = ''
  let fnTestId = ''
  let login = ''

  test.beforeEach(async ({ request }) => {
    backend = await spawnBackend({ env: { WAVE_LOG_LEVEL: 'DEBUG' } })
    login = `Sw0rdfish-${randomUUID().slice(0, 8)}`
    environmentId = await created(
      await request.post(`${backend.baseUrl}/environments/`, { data: { name: 'Refused run env' } }),
      'POST /environments',
    )
    fnTestId = await createTest(request, backend, localFunctionNode(FN, 'Login', LOGIN_BODY))
  })

  test.afterEach(async () => {
    await removeSpawnedBackends()
  })

  /** A run that stays in progress until its backend stops. */
  async function holdARun(request: APIRequestContext): Promise<void> {
    const testId = await createTest(request, backend, delayNode('hold', 'Hold', HOLD_MS))
    const response = await request.post(`${backend.baseUrl}/workbench/run`, {
      data: { test_id: testId, environment_id: environmentId },
    })
    expect(response.status(), await response.text()).toBe(200)
  }

  async function runTheFunction(
    request: APIRequestContext,
    target: { test_id: string; environment_id: string },
  ): Promise<APIResponse> {
    return request.post(`${backend.baseUrl}/workbench/run`, {
      data: {
        ...target,
        workflow: { nodes: [localFunctionNode(FN, 'Login', LOGIN_BODY)], edges: [startEdge(FN)] },
        variables: {},
        scope_mode: 'function',
        scoped_function_node_id: FN,
        function_variables: [{ function_path: [FN], variables: current(login) }],
      },
    })
  }

  test('a Function run inside a Test, refused while another run is in progress', async ({ request }) => {
    await holdARun(request)

    const response = await runTheFunction(request, { test_id: fnTestId, environment_id: environmentId })
    expect(response.status(), await response.text()).toBe(409)
    expect((await response.json()).error.message).toBe(RUN_IN_PROGRESS)

    const body = await loggedBody(backend, response)
    expect(body.function_variables).toEqual([{ function_path: [FN], variables: current(HIDDEN) }])
    expect(backend.output(), 'the log holds the secret').not.toContain(login)
  })

  test('a Function run from its own page, refused while another run is in progress', async ({ request }) => {
    const functionId = await created(
      await request.post(`${backend.baseUrl}/functions`, {
        data: {
          name: 'Login',
          description: '',
          tags: [],
          inputs: [],
          outputs: [],
          variables: LOGIN_BODY.variables,
          dependencies: { functions: [], plugins: [] },
          workflow: { nodes: LOGIN_BODY.nodes, edges: LOGIN_BODY.edges },
          version: '1.0.0',
          changelog: 'Initial release',
          details: '',
        },
      }),
      'POST /functions',
    )
    await holdARun(request)

    const response = await request.post(`${backend.baseUrl}/functions/${functionId}/run`, {
      data: { environment_id: environmentId, version: '1.0.0', variables: current(login) },
    })
    expect(response.status(), await response.text()).toBe(409)

    const body = await loggedBody(backend, response)
    expect(body.variables).toEqual(current(HIDDEN))
    expect(backend.output(), 'the log holds the secret').not.toContain(login)
  })

  test('a Function run whose Environment was deleted', async ({ request }) => {
    const gone = randomUUID()

    const response = await runTheFunction(request, { test_id: fnTestId, environment_id: gone })
    expect(response.status(), await response.text()).toBe(404)
    expect((await response.json()).error.message).toBe(`Environment with ID '${gone}' not found`)

    const body = await loggedBody(backend, response)
    expect(body.function_variables).toEqual([{ function_path: [FN], variables: current(HIDDEN) }])
    expect(backend.output(), 'the log holds the secret').not.toContain(login)
  })
})
