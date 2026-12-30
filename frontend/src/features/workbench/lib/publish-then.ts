/** Publishes the library Function opened on its own through its publish window, then goes on (VIEW-10). */

import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

/** Resolves once the publish window closed, true when the Function was published. */
function publishWindowClosed(rootId: string): Promise<boolean> {
  let settle!: (published: boolean) => void
  const closed = new Promise<boolean>((resolve) => {
    settle = resolve
  })
  const stop = useWorkflowStore.subscribe((state) => {
    if (state.publishEditModeDialogNodeId !== null) return
    // A publish takes the Function out of edit mode before its window closes.
    const root = state.nodes.find((node) => node.id === rootId)
    settle(root !== undefined && (root.data as Record<string, unknown>).editMode !== true)
  })
  return closed.finally(stop)
}

/** `next` runs once the Function is published; canceling the window keeps the Function open and drops it. */
export async function publishThen(next: () => void | Promise<void>): Promise<void> {
  const { drillPath, openPublishEditModeDialog } = useWorkflowStore.getState()
  const rootId = drillPath[0].nodeId
  openPublishEditModeDialog(rootId)
  if (await publishWindowClosed(rootId)) await next()
}
