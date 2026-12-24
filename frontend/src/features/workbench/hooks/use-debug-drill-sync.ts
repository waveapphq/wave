/** A debug pause drills only into another Function, keeping zoom and pan in the one in view (REQ-3.2.1.3). */

import { useEffect } from 'react'

import { drillToPath, noteFollowedScope, type DrillSegment } from '@/features/functions/canvas/use-drill-handler'
import {
  indexNodeAncestors,
  resolveNodeAncestors,
  type AncestorNode,
} from '@/features/functions/canvas/node-ancestors'
import { reportFunctionBodyFailure } from '@/features/functions/lib/function-body-report'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

interface UseDebugDrillSyncArgs {
  pausedNodeId: string | null
  isPaused: boolean
  /** Reports a library Function body that could not be loaded for the pause. */
  toastError?: (message: string, title?: string) => void
}

/** The pause is in the Function in view: only its Block is selected, so zoom and pan stay. */
function followPause(path: DrillSegment[], pausedNodeId: string): void {
  const store = useWorkflowStore.getState()
  const inView = store.drillPath.map((entry) => entry.nodeId)
  const target = path.map((segment) => segment.nodeId)
  if (inView.length === target.length && inView.every((id, index) => id === target[index])) {
    store.setSelectedNodes([pausedNodeId])
  } else {
    noteFollowedScope(path)
    drillToPath(path, pausedNodeId)
  }
}

export function useDebugDrillSync({ pausedNodeId, isPaused, toastError }: UseDebugDrillSyncArgs): void {
  useEffect(() => {
    let current = true
    if (isPaused && pausedNodeId) {
      const nodes = useWorkflowStore.getState().nodes as unknown as AncestorNode[]
      const loaded = indexNodeAncestors(nodes).get(pausedNodeId)
      if (loaded) {
        followPause(loaded, pausedNodeId)
      } else {
        // The pause sits in a library body that is not loaded: open it the way dig-in does.
        void resolveNodeAncestors(nodes, pausedNodeId).then(
          (path) => {
            if (current && path) followPause(path, pausedNodeId)
          },
          (error: unknown) => {
            if (current && toastError) reportFunctionBodyFailure(toastError, error)
          },
        )
      }
    }
    return () => {
      current = false
    }
  }, [isPaused, pausedNodeId, toastError])
}
