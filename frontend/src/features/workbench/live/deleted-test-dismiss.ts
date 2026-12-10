/** The answers to the "Test not found" dialog; every answer drops the gone test's draft. */

import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { useDeletedTestStore } from '@/features/workbench/stores/deleted-test-store'
import { clearWorkbenchSession, type ReportSessionFailure } from '@/features/workbench/lib/clear-session'
import { alreadyReported } from '@/features/workbench/lib/already-reported'
import { CANVAS_FIT_PADDING } from '@/features/workbench/common/canvas/workflow-canvas/use-canvas-fitview'
import { clearTestDraft } from '@/features/workbench/hooks/use-draft-persistence'

/** Clears the dialog and drops the draft a refresh kept of the test that is gone. */
function clearDeletedTest(): void {
  const { info, clear } = useDeletedTestStore.getState()
  if (info) clearTestDraft(info.testId)
  clear()
}

export interface DismissDeletedTestDeps {
  /** Drops the local run state and its session id. */
  resetWorkbenchRun: () => void
  /** Where a failed session clear is reported. */
  toastError: ReportSessionFailure
  /** Drops the browser-storage draft so the empty canvas leaves nothing behind. */
  clearDraft: () => void
  /** Only the tab that holds the session drops the run and clears it on the server. */
  holdsSession: boolean
}

export function dismissDeletedTest(deps: DismissDeletedTestDeps): void {
  const store = useWorkflowStore.getState()
  clearDeletedTest()
  store.clearEditingTest()
  store.reset()
  // reset() lowers isCanvasReady and clears the pending fit request, so without
  // a new one the canvas stays behind the loading overlay for the rest of the mount.
  store.requestFitView({ padding: CANVAS_FIT_PADDING, duration: 0 })
  deps.clearDraft()
  // The run and the server session belong to the holder; any other tab only mirrors.
  if (!deps.holdsSession) return
  deps.resetWorkbenchRun()
  // The backend session still points at the deleted test; without this the
  // dialog comes back on the next /workbench navigation.
  clearWorkbenchSession(deps.toastError).catch(alreadyReported)
}

/** Keeps the work on the canvas as an unbound draft, so a save creates a new test. */
export function keepDeletedTestOnCanvas(): void {
  useWorkflowStore.getState().clearEditingTest()
  clearDeletedTest()
}
