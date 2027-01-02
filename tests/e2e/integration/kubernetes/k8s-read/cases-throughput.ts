/** The large ConfigMap list read as data: the Apply that writes it on WAVE and the Get that reads it. */

import {
  chainEdges,
  k8sApplyNode,
  k8sConnectNode,
  k8sReadNode,
  markerNode,
  stackNodes,
  type WorkflowNode,
} from '../../../helpers/k8s-nodes'
import { BULK, bulkConfigMapNames } from '../../../helpers/k8s-seed'
import { K8S_API_URL } from './cases-get'

/** The Get must finish under this on the WAVE host (REQ-5.1.1). */
export const LOCAL_GET_BOUND_MS = 4_000

/** The Get must finish under this inside a Remote Execution body (REQ-3.4.1.3). */
export const REMOTE_GET_BOUND_MS = 6_000

/** The Block names the duration lines carry. */
export const BULK_APPLY_NAME = 'Apply 16 large ConfigMaps'
export const BULK_GET_NAME = 'Get the large ConfigMap list'

export const BULK_DONE_MARKER = 'k8s-bulk-get-done'
export const BULK_MARKER = '[K8S-BULK]'

/** The variable the manifest template reads the 900 KB value from. */
export const BULK_BLOB_VAR = 'bulk_blob'

export const BULK_VARS = {
  session: 'sess_bulk',
  appliedNames: 'applied_names',
  appliedCount: 'applied_count',
  names: 'bulk_names',
  count: 'bulk_count',
} as const

export const BULK_IDS = {
  connect: 'connect-bulk',
  apply: 'apply-bulk',
  get: 'get-bulk',
  summary: 'log-bulk-summary',
  done: 'log-bulk-done',
} as const

export type FixtureVariable = { value: unknown; type: string; scope: string; secret?: boolean }

/** Sixteen ConfigMap documents in the run namespace, each carrying the 900 KB variable. */
export function bulkManifest(namespace: string): string {
  return bulkConfigMapNames()
    .map((name) =>
      [
        'apiVersion: v1',
        'kind: ConfigMap',
        'metadata:',
        `  name: ${name}`,
        `  namespace: ${namespace}`,
        '  labels:',
        `    ${BULK.label}: ${BULK.labelValue}`,
        'data:',
        `  ${BULK.dataKey}: "{{ ${BULK_BLOB_VAR} }}"`,
        '',
      ].join('\n'),
    )
    .join('---\n')
}

/** The Get of every bulk ConfigMap by its label, names and count bound. */
export function bulkGetNode(session: string, namespace: string): WorkflowNode {
  return k8sReadNode({
    id: BULK_IDS.get,
    elementType: 'k8s-get',
    label: BULK_GET_NAME,
    description: 'Read the 16 ConfigMaps of 900 KB as one list',
    expressionFields: ['session'],
    values: {
      session,
      timeout: 60,
      namespace,
      resource_type: 'default',
      kind: 'ConfigMap',
      search_by: 'selector',
      label_selector: BULK.labelSelector,
      output_format: 'map',
      on_error: 'fail',
    },
    outputBindings: { names: BULK_VARS.names, count: BULK_VARS.count },
  })
}

/** On WAVE: a Connect, the Apply of the 16 ConfigMaps, the Get of their list, the summary and the bookend. */
export function buildBulkGetFixture(material: {
  namespace: string
  caCert: string
  adminToken: string
  blob: string
}): Record<string, unknown> {
  const v = BULK_VARS
  const variables: Record<string, FixtureVariable> = {
    k8s_admin_token: { value: material.adminToken, type: 'string', scope: 'test', secret: true },
    k8s_ca: { value: material.caCert, type: 'string', scope: 'test' },
    [BULK_BLOB_VAR]: { value: material.blob, type: 'string', scope: 'test' },
    [v.session]: { value: '', type: 'string', scope: 'test', secret: true },
    [v.appliedNames]: { value: [], type: 'array', scope: 'test' },
    [v.appliedCount]: { value: 0, type: 'integer', scope: 'test' },
    [v.names]: { value: [], type: 'array', scope: 'test' },
    [v.count]: { value: 0, type: 'integer', scope: 'test' },
  }

  const nodes: WorkflowNode[] = [
    k8sConnectNode({
      id: BULK_IDS.connect,
      description: 'The kwok cluster, CA verified',
      expressionFields: ['token', 'ca_cert'],
      values: {
        api_url: K8S_API_URL,
        namespace: material.namespace,
        timeout: 30,
        token: 'k8s_admin_token',
        verify_ssl: true,
        ca_cert: 'k8s_ca',
      },
      outputBindings: { session: v.session },
    }),
    k8sApplyNode({
      id: BULK_IDS.apply,
      label: BULK_APPLY_NAME,
      description: 'Write the 16 ConfigMaps of 900 KB',
      expressionFields: ['session'],
      templateFields: ['manifest'],
      values: {
        session: v.session,
        timeout: 300,
        namespace: material.namespace,
        define_with: 'manifest',
        manifest: bulkManifest(material.namespace),
        if_exists: 'update',
        output_format: 'map',
        on_error: 'fail',
      },
      outputBindings: { names: v.appliedNames, count: v.appliedCount },
    }),
    bulkGetNode(v.session, material.namespace),
    markerNode({
      id: BULK_IDS.summary,
      description: 'Summary marker',
      expression: `f'${BULK_MARKER} applied={${v.appliedCount}} got={${v.count}}'`,
    }),
    markerNode({ id: BULK_IDS.done, description: 'Bookend', text: BULK_DONE_MARKER }),
  ]

  const laidOut = stackNodes(nodes)
  return {
    name: 'K8s Large List Get E2E Test',
    version: '1.0.0',
    description: '',
    workflow: { nodes: laidOut, edges: chainEdges(laidOut.map((node) => node.id)) },
    variables,
    metadata: { tags: [], suite_id: null, parent_suite: null },
  }
}
