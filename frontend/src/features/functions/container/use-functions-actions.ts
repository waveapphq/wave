/**
 * Functions Actions Hook.
 *
 * Owns the dialog state + handlers for the list page's destructive and
 * transfer actions: per-Function + bulk delete (via ConfirmationDialog),
 * single + bulk export (via the shared ExportDialog), and import.
 */

import { useCallback, useMemo, useState } from 'react'
import { deleteFunction, batchDeleteFunctions } from '@/features/functions/api/functions-api'
import { exportFunction, exportFunctions } from '@/features/functions/api/export-import'
import { useToast } from '@/components/ui/toast'
import { useSeenNames } from '@/hooks/use-data-table'
import { refusedItemsMessage } from '@/lib/bulk-failure'
import { toFailureDetail } from '@/lib/failure-detail'
import { downloadBlob } from '@/lib/download-blob'
import type { FunctionRow } from '@/features/functions/components/functions-columns'
import type { ExportSecretsMode, ImportResult } from '@/types/import-export'

export interface FunctionsActionsParams {
  functions: FunctionRow[]
  selectedIds: string[]
  loadData: () => Promise<void>
  setError: (error: string | null) => void
  clearSelection: () => void
}

export function useFunctionsActions({
  functions,
  selectedIds,
  loadData,
  setError,
  clearSelection,
}: FunctionsActionsParams) {
  const { error: toastError } = useToast()
  const nameOf = useSeenNames(functions)

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [functionToDelete, setFunctionToDelete] = useState<FunctionRow | null>(null)
  const [bulkDeleteDialogOpen, setBulkDeleteDialogOpen] = useState(false)

  const [exportDialogOpen, setExportDialogOpen] = useState(false)
  const [exportIds, setExportIds] = useState<string[]>([])
  const [exportLoading, setExportLoading] = useState(false)

  const [importDialogOpen, setImportDialogOpen] = useState(false)

  const handleDeleteFunction = useCallback(
    (functionId: string) => {
      setFunctionToDelete(functions.find((fn) => fn.id === functionId) ?? null)
      setDeleteDialogOpen(true)
    },
    [functions],
  )

  const confirmDeleteFunction = useCallback(async () => {
    if (!functionToDelete) return
    try {
      await deleteFunction(functionToDelete.id, { cascade: true })
      await loadData()
    } catch (err) {
      toastError(toFailureDetail(err).message, 'Delete Failed')
    } finally {
      setDeleteDialogOpen(false)
      setFunctionToDelete(null)
    }
  }, [functionToDelete, loadData, toastError])

  const handleBulkDelete = useCallback(() => {
    if (selectedIds.length > 0) setBulkDeleteDialogOpen(true)
  }, [selectedIds])

  const confirmBulkDelete = useCallback(async () => {
    try {
      const { failed } = await batchDeleteFunctions(selectedIds, { cascade: true })
      if (failed.length > 0) {
        const refused = failed.map(({ id, errors }) => ({ id, name: nameOf(id), reason: errors.join(' ') }))
        const message = refusedItemsMessage(refused, selectedIds.length, { nouns: 'functions', done: 'deleted' })
        toastError(message, 'Delete Failed')
      }
      clearSelection()
      await loadData()
    } catch (err) {
      toastError(toFailureDetail(err).message, 'Delete Failed')
    } finally {
      setBulkDeleteDialogOpen(false)
    }
  }, [selectedIds, nameOf, clearSelection, loadData, toastError])

  const handleExportFunction = useCallback((functionId: string) => {
    setExportIds([functionId])
    setExportDialogOpen(true)
  }, [])

  const handleBulkExport = useCallback(() => {
    if (selectedIds.length > 0) {
      setExportIds(selectedIds)
      setExportDialogOpen(true)
    }
  }, [selectedIds])

  const exportNames = useMemo(
    () => exportIds.map((id) => functions.find((fn) => fn.id === id)?.name ?? id),
    [exportIds, functions],
  )

  const handleExportAction = useCallback(
    async ({ format, secrets }: { format: 'yaml' | 'json'; secrets: ExportSecretsMode }) => {
      setExportLoading(true)
      try {
        const blob =
          exportIds.length === 1
            ? await exportFunction(exportIds[0], { format, secrets })
            : await exportFunctions(exportIds, { format, secrets })
        const filename =
          exportIds.length === 1 ? `${exportNames[0]}.${format}` : 'functions-export.zip'
        downloadBlob(blob, filename)
        setExportDialogOpen(false)
      } catch (err) {
        toastError(toFailureDetail(err).message, 'Export Failed')
      } finally {
        setExportLoading(false)
      }
    },
    [exportIds, exportNames, toastError],
  )

  const handleImportOpen = useCallback(() => setImportDialogOpen(true), [])

  /** An action that failed without reporting itself lands on the list's error line. */
  const reportFailure = useCallback(
    (err: unknown) => {
      setError(err instanceof Error ? err.message : 'Failed to complete the action')
    },
    [setError],
  )

  const handleImportComplete = useCallback(
    (_result: ImportResult) => {
      setImportDialogOpen(false)
      loadData().catch(reportFailure)
    },
    [loadData, reportFailure],
  )

  return {
    // delete
    deleteDialogOpen,
    setDeleteDialogOpen,
    functionToDelete,
    setFunctionToDelete,
    handleDeleteFunction,
    confirmDeleteFunction,
    bulkDeleteDialogOpen,
    setBulkDeleteDialogOpen,
    handleBulkDelete,
    confirmBulkDelete,
    // export
    exportDialogOpen,
    setExportDialogOpen,
    exportIds,
    exportNames,
    exportLoading,
    handleExportFunction,
    handleBulkExport,
    handleExportAction,
    // import
    importDialogOpen,
    setImportDialogOpen,
    handleImportOpen,
    handleImportComplete,
    reportFailure,
  }
}
