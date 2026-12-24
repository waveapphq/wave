/** Bulk Delete and Duplicate of a list, with its selection mode and the delete question (REQ-5.2.1.35). */

import { useCallback, useState } from 'react'
import { useToast } from '@/components/ui/toast'
import { useSelectionMode, type SelectionMode } from '@/hooks/use-selection-mode'
import { refusedByIndex, refusedItemsMessage, type MassAction } from '@/lib/bulk-failure'
import { toFailureDetail } from '@/lib/failure-detail'

type RefusedCalls = Array<{ index: number; error: string }>
type BatchCall = (ids: string[]) => Promise<{ failed: RefusedCalls }>

/** The server calls of a list's Mass Actions. */
export interface MassCalls {
  batchDelete: BatchCall
  batchDuplicate: BatchCall
}

export interface UseMassActionsOptions {
  nouns: MassAction['nouns']
  selectedIds: string[]
  nameOf: (id: string) => string
  clearSelection: () => void
  loadData: () => void
  /** Pass a module constant. */
  calls: MassCalls
}

export interface MassActions extends Omit<SelectionMode, 'setSelectionModeActive'> {
  bulkDeleteDialogOpen: boolean
  openBulkDelete: () => void
  closeBulkDelete: () => void
  confirmBulkDelete: () => void
  handleBulkDuplicate: () => void
}

export function useMassActions({
  nouns,
  selectedIds,
  nameOf,
  clearSelection,
  loadData,
  calls,
}: UseMassActionsOptions): MassActions {
  const toast = useToast()
  const { selectionModeActive, handleEnterSelectionMode, handleExitSelectionMode } = useSelectionMode(clearSelection)
  const [bulkDeleteDialogOpen, setBulkDeleteDialogOpen] = useState(false)

  const openBulkDelete = useCallback(() => setBulkDeleteDialogOpen(true), [])
  const closeBulkDelete = useCallback(() => setBulkDeleteDialogOpen(false), [])

  /** Clears the selection and reads the list again, then names what the server refused. */
  const finish = useCallback(
    (failed: RefusedCalls, done: MassAction['done'], failedTitle: string) => {
      handleExitSelectionMode()
      loadData()
      if (failed.length === 0) return
      const refused = refusedByIndex(selectedIds, failed, nameOf)
      toast.error(refusedItemsMessage(refused, selectedIds.length, { nouns, done }), failedTitle)
    },
    [nouns, selectedIds, nameOf, loadData, handleExitSelectionMode, toast]
  )

  const confirmBulkDelete = useCallback((): void => {
    if (selectedIds.length === 0) return
    calls
      .batchDelete(selectedIds)
      .then(({ failed }) => finish(failed, 'deleted', 'Delete Failed'))
      .finally(closeBulkDelete)
      .catch((err: unknown) => {
        console.error('Failed to bulk delete:', err)
        toast.error(toFailureDetail(err).message, 'Delete Failed')
      })
  }, [selectedIds, calls, finish, closeBulkDelete, toast])

  const handleBulkDuplicate = useCallback((): void => {
    calls
      .batchDuplicate(selectedIds)
      .then(({ failed }) => finish(failed, 'duplicated', 'Duplicate Failed'))
      .catch((err: unknown) => {
        console.error('Failed to bulk duplicate:', err)
        toast.error(toFailureDetail(err).message, 'Duplicate Failed')
      })
  }, [selectedIds, calls, finish, toast])

  return {
    selectionModeActive,
    handleEnterSelectionMode,
    handleExitSelectionMode,
    bulkDeleteDialogOpen,
    openBulkDelete,
    closeBulkDelete,
    confirmBulkDelete,
    handleBulkDuplicate,
  }
}
