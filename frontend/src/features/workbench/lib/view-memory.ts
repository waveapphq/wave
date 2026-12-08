/** The view the person left on each scope of the open Test or Function View, kept while the page stays loaded (REQ-3.1.1.1). */

import type { Viewport } from '@xyflow/react'

export interface ViewMemory {
  /** The Test, Function View or draft canvas the views belong to. */
  owner: string
  /** Each scope's last view, keyed by its drill path ('' is the root). */
  views: Readonly<Record<string, Viewport>>
}

export interface ViewScope {
  editingTestId: string | null
  functionViewMode: { functionId: string; version: string } | null
  canvasGeneration: number
  drillPath: ReadonlyArray<{ nodeId: string }>
}

const DRAFT_OWNER = 'draft:'

export const EMPTY_VIEW_MEMORY: ViewMemory = { owner: `${DRAFT_OWNER}0`, views: {} }

function viewOwner(scope: ViewScope): string {
  if (scope.functionViewMode) return `view:${scope.functionViewMode.functionId}@${scope.functionViewMode.version}`
  return scope.editingTestId ? `test:${scope.editingTestId}` : `${DRAFT_OWNER}${scope.canvasGeneration}`
}

/** A draft saved as a Test keeps its views; any other change of owner starts with none. */
function ownedViews(memory: ViewMemory, scope: ViewScope): Readonly<Record<string, Viewport>> {
  if (memory.owner === viewOwner(scope)) return memory.views
  const savedDraft = scope.editingTestId !== null && memory.owner === `${DRAFT_OWNER}${scope.canvasGeneration}`
  return savedDraft ? memory.views : {}
}

function scopeKey(scope: ViewScope): string {
  return scope.drillPath.map((entry) => entry.nodeId).join('/')
}

export function scopeViewOf(memory: ViewMemory, scope: ViewScope): Viewport | null {
  return ownedViews(memory, scope)[scopeKey(scope)] ?? null
}

export function withScopeView(memory: ViewMemory, scope: ViewScope, viewport: Viewport): ViewMemory {
  return { owner: viewOwner(scope), views: { ...ownedViews(memory, scope), [scopeKey(scope)]: viewport } }
}
