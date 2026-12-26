/** The place a Workbench address names: the open Test or library View, and the Function inside it. */

import type { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

const OWN_PARAMS = new Set(['editTest', 'viewFunction', 'version', 'function'])

export interface WorkbenchPlace {
  testId: string | null
  view: { functionId: string; version: string } | null
  /** The Block ids of the entered Functions, without the root Block of a View. */
  functions: string[]
}

type PlaceSource = Pick<
  ReturnType<typeof useWorkflowStore.getState>,
  'editingTestId' | 'functionViewMode' | 'drillPath'
>

/** Where the canvas is, or was at a smaller depth of its drill path. */
export function placeOf({ editingTestId, functionViewMode, drillPath }: PlaceSource, depth?: number): WorkbenchPlace {
  return {
    testId: functionViewMode ? null : editingTestId,
    view: functionViewMode && { functionId: functionViewMode.functionId, version: functionViewMode.version },
    functions: drillPath.slice(functionViewMode ? 1 : 0, depth).map((entry) => entry.nodeId),
  }
}

/** The query that names a place, followed by the parts of `current` that belong to something else. */
export function placeSearch({ testId, view, functions }: WorkbenchPlace, current?: URLSearchParams): string {
  const parts: Array<[string, string]> = []
  if (view) parts.push(['viewFunction', view.functionId], ['version', view.version])
  if (testId) parts.push(['editTest', testId])
  if (functions.length > 0) parts.push(['function', functions.join('/')])
  for (const [name, value] of current ?? []) if (!OWN_PARAMS.has(name)) parts.push([name, value])
  const query = parts.map(([name, value]) => `${name}=${encodeURIComponent(value).replaceAll('%2F', '/')}`)
  return query.length > 0 ? `?${query.join('&')}` : ''
}

/** The place a query names. */
export function readPlace(params: URLSearchParams): WorkbenchPlace {
  const viewFunction = params.get('viewFunction')
  return {
    testId: viewFunction ? null : params.get('editTest'),
    view: viewFunction ? { functionId: viewFunction, version: params.get('version') ?? '' } : null,
    functions: (params.get('function') ?? '').split('/').filter(Boolean),
  }
}

/** The part of a place that names its Test or View. */
export const entityOf = (place: WorkbenchPlace): string => placeSearch({ ...place, functions: [] })
