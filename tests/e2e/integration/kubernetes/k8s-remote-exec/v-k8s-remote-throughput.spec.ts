/** Remote K8s Get of a large list: 16 ConfigMaps of 900 KB read in under 6 s on the SSH host (REQ-3.4.1.3). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
} from '../../../helpers/fixture-import'
import { startRun } from '../../../helpers/k8s-run'
import {
  BULK,
  bulkConfigMapNames,
  listBulkConfigMaps,
  seedRun,
  type SeededRun,
} from '../../../helpers/k8s-seed'
import {
  handleEdge,
  k8sConnectNode,
  markerNode,
  remoteExecutionNode,
  sshSessionOpenNode,
  stackNodes,
  chainEdges,
  edge,
  type WorkflowNode,
} from '../../../helpers/k8s-nodes'
import {
  blockDurationMs,
  recordRuns,
  runTexts,
  setRunLogLevel,
  waitForRunText,
} from '../../../helpers/log-reader'
import {
  K8S_ADMIN_TOKEN,
  K8S_CA_PEM,
  SSH_FIXTURE_HOST_SENTINEL,
  SSH_MAIN_PORT,
  SSH_STACK_PASSWORD,
  SSH_STACK_USER,
} from '../../../helpers/config'
import {
  BULK_GET_NAME,
  BULK_IDS,
  BULK_MARKER,
  BULK_VARS,
  bulkGetNode,
  REMOTE_GET_BOUND_MS,
  type FixtureVariable,
} from '../k8s-read/cases-throughput'
import {
  connectedLine,
  expectLocusBadges,
  expectStatuses,
  K8S_DIRECT_URL,
  SHARED_IDS,
} from './cases-remote'

const DONE_MARKER = 'k8s-remote-bulk-get-done'

/** SSH open, then a Connect and the large list Get inside the container, then the summary and the bookend. */
function buildRemoteBulkGetFixture(namespace: string): Record<string, unknown> {
  const v = BULK_VARS
  const variables: Record<string, FixtureVariable> = {
    ssh_pwd: { value: SSH_STACK_PASSWORD, type: 'string', scope: 'test', secret: true },
    k8s_admin_token: { value: K8S_ADMIN_TOKEN, type: 'string', scope: 'test', secret: true },
    k8s_ca: { value: K8S_CA_PEM, type: 'string', scope: 'test' },
    sid: { value: '', type: 'string', scope: 'test' },
    rsid: { value: '', type: 'string', scope: 'test' },
    [v.session]: { value: '', type: 'string', scope: 'test', secret: true },
    [v.names]: { value: [], type: 'array', scope: 'test' },
    [v.count]: { value: 0, type: 'integer', scope: 'test' },
  }

  const head: WorkflowNode[] = [
    sshSessionOpenNode({
      id: SHARED_IDS.openSession,
      description: 'SSH session the worker rides',
      expressionFields: ['password'],
      values: {
        host: SSH_FIXTURE_HOST_SENTINEL,
        port: Number(SSH_MAIN_PORT),
        username: SSH_STACK_USER,
        password: 'ssh_pwd',
        host_key_verification: 'disabled',
      },
      outputBindings: { session_id: 'sid' },
    }),
    remoteExecutionNode({
      id: SHARED_IDS.container,
      description: 'Run the body on the SSH host',
      expressionFields: ['session_id'],
      values: { session_id: 'sid' },
      outputBindings: { remote_session_id: 'rsid' },
    }),
  ]
  const body: WorkflowNode[] = [
    k8sConnectNode({
      id: BULK_IDS.connect,
      description: 'The cluster by its stack name, CA verified',
      expressionFields: ['token', 'ca_cert'],
      values: {
        api_url: K8S_DIRECT_URL,
        namespace,
        timeout: 30,
        token: 'k8s_admin_token',
        verify_ssl: true,
        ca_cert: 'k8s_ca',
      },
      outputBindings: { session: v.session },
    }),
    bulkGetNode(v.session, namespace),
  ]
  const after: WorkflowNode[] = [
    markerNode({
      id: SHARED_IDS.summary,
      description: 'Summary marker',
      expression: `f'${BULK_MARKER} got={${v.count}}'`,
    }),
    markerNode({ id: SHARED_IDS.done, description: 'Bookend', text: DONE_MARKER }),
  ]

  const nodes = [
    ...stackNodes(head, { x: -75, startY: 100 }),
    ...stackNodes(body, { x: 120, startY: 240 }),
    ...stackNodes(after, { x: -75, startY: 380 }),
  ]
  const edges = [
    ...chainEdges(head.map((node) => node.id)),
    handleEdge(SHARED_IDS.container, 'body', BULK_IDS.connect),
    edge(BULK_IDS.connect, BULK_IDS.get),
    handleEdge(SHARED_IDS.container, 'then', SHARED_IDS.summary),
    edge(SHARED_IDS.summary, SHARED_IDS.done),
  ]
  return {
    name: 'K8s Remote Large List Get E2E Test',
    version: '1.0.0',
    description: '',
    workflow: { nodes, edges },
    variables,
    metadata: { tags: [], suite_id: null, parent_suite: null },
  }
}

let run: SeededRun

test.describe('Remote K8s Get of a large list', () => {
  test.beforeAll(async ({ request }) => {
    test.setTimeout(180_000)
    run = await seedRun(request, 'bulk')
  })

  test.afterAll(async () => {
    await run?.teardown()
  })

  test('K8s Get of 16 ConfigMaps of 900 KB inside Remote Execution finishes in under 6 s', async ({
    page,
  }) => {
    test.setTimeout(300_000)

    await test.step('the namespace holds 16 ConfigMaps of 900 KB each', async () => {
      const stored = await listBulkConfigMaps(page.request, run.namespace)
      expect(stored).toEqual(bulkConfigMapNames().map((name) => ({ name, bytes: BULK.blobBytes })))
    })

    const fixture = buildRemoteBulkGetFixture(run.namespace)
    await importValidateAndNavigate(page, fixture, { injectSsh: true })
    await expectLocusBadges(page, fixture)
    await recordRuns(page)
    await setRunLogLevel(page, 'DEBUG')

    const status = await startRun(page)
    const connected = await waitForRunText(page, connectedLine(K8S_DIRECT_URL), 120_000)
    expect(connected, 'the Connect ran on the SSH host').toContain(connectedLine(K8S_DIRECT_URL))
    await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 240_000 })
    const verdict = await status.getAttribute('data-status')
    const ended = (await runTexts(page)).join('\n')
    expect(verdict, `the run passes with the large list read on the host.\n${ended}`).toBe('passed')
    const logs = await waitForRunText(page, DONE_MARKER, 30_000)
    const all = logs.join('\n')

    await test.step('the Get of the list finishes in under 6 s on the host', async () => {
      const getMs = blockDurationMs(await runTexts(page), BULK_GET_NAME)
      expect(getMs, `the Get took ${getMs} ms.\n${all}`).toBeLessThan(REMOTE_GET_BOUND_MS)
    })

    await test.step('the Get returns the 16 items', async () => {
      const vars = await getSessionVariables(page, await getActiveSessionId(page))
      expect(sessionValue(vars, BULK_VARS.count)).toBe(BULK.count)
      expect([...(sessionValue(vars, BULK_VARS.names) as string[])].sort()).toEqual(bulkConfigMapNames())
      expect(logs).toContain(`${BULK_MARKER} got=${BULK.count}`)
      await expectStatuses(page, fixture, {})
    })
  })
})
