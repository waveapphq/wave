/** The links out of a Block that its saved config no longer draws (REQ-3.5.1.11, REQ-3.5.4.3). */

import { getNodeOutputHandles } from './node-builders'

type Rec = Record<string, unknown>

/** Minimal edge shape matching the workflow store's EdgeType */
interface StoreEdge {
  id: string
  source: string
  sourceHandle?: string
}

function removeMatchingEdges<E extends StoreEdge>(storeEdges: E[], sourceId: string, shouldRemove: (e: E) => boolean): E[] | null {
  const toRemove = storeEdges.filter((e) => e.source === sourceId && shouldRemove(e))
  if (toRemove.length === 0) return null
  const removeIds = new Set(toRemove.map((e) => e.id))
  return storeEdges.filter((e) => !removeIds.has(e.id))
}

function sameHandles(before: string[] | null, after: string[] | null): boolean {
  if (before === null || after === null) return before === after
  return before.length === after.length && before.every((handle, index) => handle === after[index])
}

/** The lane a run leaves a Block by: its main link, which a mode switch keeps (REQ-3.5.1.11, REQ-3.5.4.3). */
const MAIN_LINK_HANDLE: Readonly<Record<string, string>> = { assert: 'pass', 'wait-until': 'then' }

/** A mode change moves the main link to the new mode's exit; another edge stays only on a lane the new mode draws. */
function moveMainLinkEdges<E extends StoreEdge>(storeEdges: E[], nodeId: string, main: string, after: string[] | null): E[] | null {
  const out = storeEdges.filter((e) => e.source === nodeId)
  if (out.length === 0) return null
  // The main link is the edge on the main lane, else the first unnamed one.
  const next = out.find((e) => e.sourceHandle === main) ?? out.find((e) => !e.sourceHandle)
  const lanes = new Set(after)
  lanes.delete(main)
  return storeEdges
    .filter((e) => e.source !== nodeId || e === next || lanes.has(e.sourceHandle ?? ''))
    .map((e) => (e === next ? { ...e, sourceHandle: after === null ? undefined : main } : e))
}

/** The Block's edges out of a handle its saved config no longer draws go; null when nothing goes (REQ-3.5.1.11, REQ-3.5.4.3). */
export function cleanupGoneHandleEdges<E extends StoreEdge>(
  storeEdges: E[],
  nodeId: string,
  elementType: string,
  oldConfig: Rec,
  newConfig: Rec,
): E[] | null {
  const before = getNodeOutputHandles({ id: nodeId, data: { elementType, config: oldConfig } })
  const after = getNodeOutputHandles({ id: nodeId, data: { elementType, config: newConfig } })
  if (sameHandles(before, after)) return null
  const main = MAIN_LINK_HANDLE[elementType]
  if (main !== undefined) return moveMainLinkEdges(storeEdges, nodeId, main, after)
  if (after === null) return removeMatchingEdges(storeEdges, nodeId, (e) => !!e.sourceHandle)
  const kept = new Set(after)
  return removeMatchingEdges(storeEdges, nodeId, (e) => !e.sourceHandle || !kept.has(e.sourceHandle))
}

/** A Block whose mode switch keeps its main link: Wait Until and Assert. */
export function keepsMainLink(elementType: string): boolean {
  return MAIN_LINK_HANDLE[elementType] !== undefined
}

/** A mode switch of Wait Until or Assert that removes a link out of the Block; moving the main link removes none. */
export function modeSwitchRemovesLinks(
  storeEdges: StoreEdge[],
  nodeId: string,
  elementType: string,
  oldConfig: Rec,
  newConfig: Rec,
): boolean {
  const cleaned = cleanupGoneHandleEdges(storeEdges, nodeId, elementType, oldConfig, newConfig)
  return cleaned !== null && cleaned.length < storeEdges.length
}
