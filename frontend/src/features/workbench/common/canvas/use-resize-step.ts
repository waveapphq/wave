/** One Undo step per Block or Note resize drag, from pointer down to release (REQ-3.1.1.1). */

import { useCallback } from 'react'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

/** Closes the step on pointer release too, since React Flow skips onResizeEnd when the size did not change. */
export function useResizeStep(nodeId: string) {
  const startResizeOperation = useWorkflowStore((state) => state.startResizeOperation)
  const endResizeOperation = useWorkflowStore((state) => state.endResizeOperation)

  const onResizeStart = useCallback(() => {
    startResizeOperation(nodeId)
    const release = new AbortController()
    const close = () => {
      release.abort()
      setTimeout(endResizeOperation, 0)
    }
    globalThis.addEventListener('pointerup', close, { capture: true, signal: release.signal })
    globalThis.addEventListener('pointercancel', close, { capture: true, signal: release.signal })
  }, [nodeId, startResizeOperation, endResizeOperation])

  return { onResizeStart, onResizeEnd: endResizeOperation }
}
