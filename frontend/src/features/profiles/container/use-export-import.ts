/**
 * Profile export/import hooks
 *
 * Manages export dialog, import dialog, and bulk export/import
 * operations for profiles.
 */

import { useCallback, useState } from 'react'
import { deleteProfile, duplicateProfile, fetchProfile } from '@/features/profiles/api/crud'
import {
  exportProfile,
  exportProfiles,
} from '@/features/profiles/api/import-export'
import { downloadBlob } from '@/lib/download-blob'
import { useSeenNames } from '@/hooks/use-data-table'
import { refusedItems, refusedItemsMessage, type MassAction } from '@/lib/bulk-failure'
import { useToast } from '@/components/ui/toast'
import { toFailureDetail } from '@/lib/failure-detail'
import { ENVIRONMENTS_UNAVAILABLE_TOAST } from './refusal-copy'
import type { Profile } from '@/features/profiles/api/types'
import type { ExportSecretsMode, ImportResult } from '@/types/import-export'

export interface UseExportImportReturn {
  // Export dialog state
  exportDialogOpen: boolean
  setExportDialogOpen: React.Dispatch<React.SetStateAction<boolean>>
  exportProfileIds: string[]
  exportProfileNames: string[]
  exportLoading: boolean
  // Import dialog state
  importDialogOpen: boolean
  setImportDialogOpen: React.Dispatch<React.SetStateAction<boolean>>
  // Handlers
  handleExportProfile: (profileId: string) => void
  handleBulkExport: () => void
  handleExportAction: (options: { format: 'yaml' | 'json'; secrets: ExportSecretsMode }) => void
  handleImportOpen: () => void
  handleImportComplete: (result: ImportResult) => void
  // Bulk action handlers
  handleBulkDuplicate: () => Promise<void>
  handleBulkDelete: () => Promise<void>
  /** What the question before a mass delete names; null while it is closed. */
  massDeleteNames: string[] | null
  cancelMassDelete: () => void
  confirmMassDelete: () => Promise<void>
}

export function useExportImport(
  profiles: Profile[],
  selectedIds: string[],
  environmentsFailed: boolean,
  loadData: () => void,
  clearSelection: () => void
): UseExportImportReturn {
  // Export dialog state
  const [exportDialogOpen, setExportDialogOpen] = useState(false)
  const [exportProfileIds, setExportProfileIds] = useState<string[]>([])
  const [exportProfileNames, setExportProfileNames] = useState<string[]>([])
  const [exportLoading, setExportLoading] = useState(false)
  // Import dialog state
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const { error: toastError } = useToast()
  const nameOf = useSeenNames(profiles)

  const handleExportProfile = useCallback(
    (profileId: string) => {
      // profile is guaranteed to exist: handler is called from row actions with valid IDs
      const profile = profiles.find((p) => p.id === profileId)!
      setExportProfileIds([profileId])
      setExportProfileNames([profile.name])
      setExportDialogOpen(true)
    },
    [profiles]
  )

  const handleBulkExport = useCallback(() => {
    // selectedIds is guaranteed non-empty: bulk actions are only shown when items are selected
    const names = selectedIds
      .map((id) => profiles.find((p) => p.id === id)?.name)
      .filter((n): n is string => Boolean(n))
    setExportProfileIds(selectedIds)
    setExportProfileNames(names)
    setExportDialogOpen(true)
  }, [selectedIds, profiles])

  // None of these buttons can await, so each gesture carries its own reporting
  // catch and a failure is named in a toast.
  const handleExportAction = useCallback(
    (options: { format: 'yaml' | 'json'; secrets: ExportSecretsMode }): void => {
      setExportLoading(true)
      const run = async (): Promise<void> => {
        try {
          const blob =
            exportProfileIds.length === 1
              ? await exportProfile(exportProfileIds[0], { format: options.format, secrets: options.secrets })
              : await exportProfiles(exportProfileIds, { format: options.format, secrets: options.secrets })
          downloadBlob(
            blob,
            exportProfileIds.length === 1
              ? `${exportProfileNames[0]}.${options.format}`
              : 'profiles-export.zip',
          )
          setExportDialogOpen(false)
        } finally {
          setExportLoading(false)
        }
      }
      run().catch((err: unknown) => {
        console.error('Export failed:', err)
        toastError(toFailureDetail(err).message, 'Export Failed')
      })
    },
    [exportProfileIds, exportProfileNames, toastError]
  )

  const handleImportOpen = useCallback(() => {
    setImportDialogOpen(true)
  }, [])

  const handleImportComplete = useCallback(
    (_result: ImportResult) => {
      loadData()
    },
    [loadData]
  )

  const runMassAction = useCallback(
    async (action: (id: string) => Promise<unknown>, done: MassAction['done'], failedTitle: string): Promise<void> => {
      const results = await Promise.allSettled(selectedIds.map((id) => action(id)))
      const refused = refusedItems(selectedIds, results, nameOf)
      if (refused.length > 0) {
        toastError(refusedItemsMessage(refused, selectedIds.length, { nouns: 'profiles', done }), failedTitle)
      }
      clearSelection()
      loadData()
    },
    [selectedIds, nameOf, clearSelection, loadData, toastError]
  )

  // Refuses over a failed environments read, as the single-row actions do.
  const handleBulkDuplicate = useCallback(async (): Promise<void> => {
    if (environmentsFailed) {
      toastError(ENVIRONMENTS_UNAVAILABLE_TOAST, 'Profiles Not Duplicated')
      return
    }
    await runMassAction((id) => duplicateProfile(id), 'duplicated', 'Duplicate Failed')
  }, [environmentsFailed, runMassAction, toastError])

  // Mass delete asks first, naming each profile as it is stored now, also one the table does not show.
  const [massDeleteNames, setMassDeleteNames] = useState<string[] | null>(null)

  // Refuses over a failed environments read, as the single-row actions do.
  const handleBulkDelete = useCallback(async (): Promise<void> => {
    if (environmentsFailed) {
      toastError(ENVIRONMENTS_UNAVAILABLE_TOAST, 'Profiles Not Deleted')
      return
    }
    const reads = await Promise.allSettled(selectedIds.map((id) => fetchProfile(id)))
    setMassDeleteNames(
      reads.map((read, index) => (read.status === 'fulfilled' ? read.value.name : nameOf(selectedIds[index])))
    )
  }, [selectedIds, nameOf, environmentsFailed, toastError])

  const cancelMassDelete = useCallback(() => setMassDeleteNames(null), [])

  const confirmMassDelete = useCallback(
    () => runMassAction(deleteProfile, 'deleted', 'Delete Failed'),
    [runMassAction]
  )

  return {
    exportDialogOpen,
    setExportDialogOpen,
    exportProfileIds,
    exportProfileNames,
    exportLoading,
    importDialogOpen,
    setImportDialogOpen,
    handleExportProfile,
    handleBulkExport,
    handleExportAction,
    handleImportOpen,
    handleImportComplete,
    handleBulkDuplicate,
    handleBulkDelete,
    massDeleteNames,
    cancelMassDelete,
    confirmMassDelete,
  }
}
