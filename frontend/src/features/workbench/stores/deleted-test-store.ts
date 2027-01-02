/** The one place that raises the window of a deleted Test for a 404 on the open test (REQ-5.2.1.22). */

import { create } from 'zustand'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

/** The test the dialog names. */
export interface DeletedTestInfo {
  testId: string
  testName: string | null
}

interface DeletedTestState {
  info: DeletedTestInfo | null
  /** A tab that only watches another holder's run never shows the dialog. */
  watching: boolean
  raise: (info: DeletedTestInfo) => void
  clear: () => void
  setWatching: (watching: boolean) => void
}

export const useDeletedTestStore = create<DeletedTestState>((set) => ({
  info: null,
  watching: false,
  raise: (info: DeletedTestInfo) => set({ info }),
  clear: () => set({ info: null }),
  setWatching: (watching: boolean) => set({ watching }),
}))

/** True when the read failed because the test is gone from the server. */
export function isTestNotFound(err: unknown): boolean {
  return (err as { status?: number } | null)?.status === 404
}

/** Routes a 404 to the dialog (dropped in a watching tab); true when it took the failure. */
export function reportTestNotFound(err: unknown, info: DeletedTestInfo): boolean {
  if (!isTestNotFound(err)) return false
  const store = useDeletedTestStore.getState()
  if (!store.watching) store.raise(info)
  return true
}

/** reportTestNotFound for the test open on the canvas; false while none is open. */
export function reportOpenTestNotFound(err: unknown): boolean {
  const { editingTestId, editingTestName } = useWorkflowStore.getState()
  if (!editingTestId) return false
  return reportTestNotFound(err, { testId: editingTestId, testName: editingTestName })
}
