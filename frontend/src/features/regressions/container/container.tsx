/**
 * Regressions List Container
 *
 * Regressions page with data fetching and state management.
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { RegressionsPage as RegressionsPageComponent } from '@/features/regressions/page'
import type { Regression } from '@/features/regressions/api/types'
import type { RegressionsFilters } from '@/features/regressions/components/regressions-filters'
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog'
import { RegressionRunDialogView } from '@/features/regressions/components/regression-run-dialog-view'
import {
  fetchRegressions,
  deleteRegression,
  batchDeleteRegressions,
  batchCloneRegressions,
  cloneRegression,
  createRegression,
  fetchRegressionsTags,
} from '@/features/regressions/api/crud'
import { RegressionCreateModal } from '@/features/regressions/components/regression-create-modal'
import { useRegressionRunDialog } from '@/features/regressions/hooks/use-regression-run-dialog'
import { useDataTable, useSeenNames } from '@/hooks/use-data-table'
import { useMassActions, type MassCalls } from '@/hooks/use-mass-actions'
import { useUrlListFilters, type FilterKinds } from '@/hooks/use-url-list-filters'
import { useExportImport } from '@/features/regressions/container/use-export-import'
import { useDebouncedLoading } from '@/hooks/use-debounced-loading'
import { keepIfUnchanged, useVisiblePoll } from '@/hooks/use-visible-poll'
import { useBlockingReads, type BlockingRead, type PrimaryState } from '@/hooks/use-blocking-reads'
import { useEnvironments } from '@/hooks/use-environments'
import { ExportDialog } from '@/components/shared/dialogs/export-dialog'
import { ImportDialog } from '@/components/shared/dialogs/import-dialog'
import { importRegressions, validateRegressionImport } from '@/features/regressions/api/export-import'
import { useToast } from '@/components/ui/toast'
import { handleDeleteConflict } from '@/lib/delete-conflict-toast'
import { toFailureDetail } from '@/lib/failure-detail'

const FILTER_KINDS: FilterKinds<RegressionsFilters> = { search: 'text', status: 'list', tags: 'list' }

const MASS_CALLS: MassCalls = {
  batchDelete: (ids) => batchDeleteRegressions(ids),
  batchDuplicate: (ids) => batchCloneRegressions(ids),
}

/**
 * Regressions page with data fetching and state management
 */
export function RegressionsListContainer(): ReactNode {
  const navigate = useNavigate()
  const toastCtx = useToast()
  // Shared table state: sort, pagination, columns (TanStack native)
  const {
    pageInfo,
    setPageInfo,
    onPageChange,
    onPageSizeChange,
    sorting,
    onSortingChange,
    sortColumn,
    sortDirection,
    columnVisibility,
    onColumnVisibilityChange,
    visibleColumns,
    toggleColumn,
    rowSelection,
    onRowSelectionChange,
    selectedIds,
    clearSelection,
  } = useDataTable({
    defaultVisibleColumns: [
      'name',
      'suitesCount',
      'testsCount',
      'status',
      'lastRun',
    ],
    defaultHiddenColumns: [
      'tags',
      'createdAt',
      'updatedAt',
    ],
    visibleColumnsStorageKey: 'wave_regressions_visible_columns',
    defaultSorting: [{ id: 'name', desc: false }],
  })

  // State
  const [regressions, setRegressions] = useState<Regression[]>([])
  const nameOf = useSeenNames(regressions)
  const [allTags, setAllTags] = useState<string[]>([])
  const [primary, setPrimary] = useState<PrimaryState>('pending')
  const { loading, settled, startLoading, stopLoading } = useDebouncedLoading()
  const [error, setError] = useState<string | null>(null)
  const blocking = useBlockingReads(primary)

  const tagReads = useMemo<BlockingRead[]>(
    () => [{ label: 'tags', run: async () => setAllTags(await fetchRegressionsTags()) }],
    []
  )
  const { filters, handleFilterChange } = useUrlListFilters<RegressionsFilters>({
    kinds: FILTER_KINDS,
    pageSize: pageInfo.pageSize,
    setPageInfo,
  })

  // Create modal state
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [createLoading, setCreateLoading] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  // Delete confirmation dialog state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [regressionToDelete, setRegressionToDelete] = useState<{ id: string; name: string } | null>(
    null
  )

  const { environments, readLatest } = useEnvironments(primary)

  // Load data
  const fetchPage = useCallback(
    () =>
      fetchRegressions({
        page: pageInfo.currentPage,
        per_page: pageInfo.pageSize,
        search: filters.search || undefined,
        status: filters.status.length > 0 ? filters.status : undefined,
        tags: filters.tags.length > 0 ? filters.tags : undefined,
        sort_by: sortColumn || undefined,
        sort_order: sortDirection || undefined,
      }),
    [pageInfo.currentPage, pageInfo.pageSize, filters, sortColumn, sortDirection]
  )

  const applyPage = useCallback(
    (result: Awaited<ReturnType<typeof fetchRegressions>>) => {
      setRegressions((prev) => keepIfUnchanged(prev, result.data))
      setPageInfo((prev) =>
        prev.totalItems === result.pagination.total && prev.totalPages === result.pagination.total_pages
          ? prev
          : { ...prev, totalItems: result.pagination.total, totalPages: result.pagination.total_pages }
      )
    },
    [setPageInfo]
  )

  const readRegressions = useCallback(async () => {
    startLoading()
    setError(null)
    setPrimary('pending')

    try {
      applyPage(await fetchPage())
      setPrimary('loaded')
    } catch (err) {
      setPrimary('failed')
      throw err
    } finally {
      stopLoading()
    }
  }, [fetchPage, applyPage, startLoading, stopLoading])

  // REQ-5.2.1.35: a re-read every 5 s with no loading state; a failed one keeps the last good rows.
  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (primary !== 'loaded') return
      const result = await fetchPage()
      if (!signal.aborted) applyPage(result)
    },
    [primary, fetchPage, applyPage]
  )
  useVisiblePoll(refresh)

  // Nothing that starts this read can await it, so the page's own error state
  // is where a failure is reported.
  const loadData = useCallback((): void => {
    readRegressions().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Failed to load regressions')
    })
  }, [readRegressions])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Run dialog state lives in the shared hook so the detail page can reuse it
  const runDialog = useRegressionRunDialog({ environments, readLatest, onBackToList: loadData })

  // Export/import hook (must be after loadData)
  const exportImport = useExportImport(regressions, selectedIds, loadData, clearSelection)

  // Tag universe (REQ-9.5.3.3), read once on mount
  useEffect(() => {
    blocking.start(tagReads)
  }, [blocking, tagReads])

  // Handlers
  const handleNewRegression = useCallback(() => {
    setCreateModalOpen(true)
    setCreateError(null)
  }, [])

  const handleCreateSubmit = useCallback(
    (data: { name: string; description: string; tags: string[] }): void => {
      setCreateLoading(true)
      setCreateError(null)
      createRegression(data)
        .then((created) => {
          setCreateModalOpen(false)
          void navigate(`/regressions/${created.id}`)
        })
        .finally(() => setCreateLoading(false))
        .catch((err: unknown) => {
          setCreateError(toFailureDetail(err).message)
        })
    },
    [navigate],
  )

  const handleDeleteRegression = useCallback(
    (regressionId: string) => {
      const regression = regressions.find((r) => r.id === regressionId)!
      setRegressionToDelete({ id: regressionId, name: regression.name })
      setDeleteDialogOpen(true)
    },
    [regressions]
  )

  const handleDuplicateRegression = useCallback(
    (regressionId: string): void => {
      const regression = regressions.find((r) => r.id === regressionId)
      cloneRegression(regressionId, regression?.name)
        .then(loadData)
        .catch((err: unknown) => {
          console.error('Failed to duplicate regression:', err)
          toastCtx.error(toFailureDetail(err).message, 'Duplicate Failed')
        })
    },
    [regressions, loadData, toastCtx]
  )

  const handleRunRegression = useCallback(
    (regressionId: string): void => {
      const regression = regressions.find((r) => r.id === regressionId)!
      runDialog.openForRegression(regressionId, regression.name)
    },
    [regressions, runDialog]
  )

  const confirmDeleteRegression = useCallback((): void => {
    if (!regressionToDelete) return
    deleteRegression(regressionToDelete.id)
      .then(loadData)
      .finally(() => {
        setDeleteDialogOpen(false)
        setRegressionToDelete(null)
      })
      .catch((err: unknown) => {
        const handled = handleDeleteConflict({
          error: err,
          entityType: 'regression',
          toast: toastCtx,
        })
        if (!handled) {
          console.error('Failed to delete regression:', err)
          toastCtx.error(toFailureDetail(err).message, 'Delete Failed')
        }
      })
  }, [regressionToDelete, loadData, toastCtx])

  const massActions = useMassActions({
    nouns: 'regressions',
    selectedIds,
    nameOf,
    clearSelection,
    loadData,
    calls: MASS_CALLS,
  })

  const handleRetry = useCallback(() => {
    loadData()
  }, [loadData])

  return (
    <>
      <RegressionsPageComponent
        regressions={regressions}
        pageInfo={pageInfo}
        filters={filters}
        allTags={allTags}
        loading={loading}
        settled={settled}
        error={error ?? undefined}
        sorting={sorting}
        onSortingChange={onSortingChange}
        columnVisibility={columnVisibility}
        onColumnVisibilityChange={onColumnVisibilityChange}
        visibleColumns={visibleColumns}
        enableSelection={massActions.selectionModeActive}
        selectedIds={selectedIds}
        rowSelection={rowSelection}
        onRowSelectionChange={onRowSelectionChange}
        onNewRegression={handleNewRegression}
        onDeleteRegression={handleDeleteRegression}
        onDuplicateRegression={handleDuplicateRegression}
        onRunRegression={handleRunRegression}
        onExportRegression={exportImport.handleExportRegression}
        onBulkExport={exportImport.handleBulkExport}
        onBulkDelete={massActions.openBulkDelete}
        onBulkDuplicate={massActions.handleBulkDuplicate}
        onEnterSelectionMode={massActions.handleEnterSelectionMode}
        onExitSelectionMode={massActions.handleExitSelectionMode}
        onImport={exportImport.handleImportOpen}
        onFilterChange={handleFilterChange}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
        onColumnToggle={toggleColumn}
        onRetry={handleRetry}
      />

      {/* Create regression modal */}
      <RegressionCreateModal
        open={createModalOpen}
        allTags={allTags}
        loading={createLoading}
        error={createError}
        onClose={() => setCreateModalOpen(false)}
        onSubmit={handleCreateSubmit}
      />

      {/* Single delete confirmation dialog */}
      <ConfirmationDialog
        isOpen={deleteDialogOpen}
        onClose={() => {
          setDeleteDialogOpen(false)
          setRegressionToDelete(null)
        }}
        onConfirm={confirmDeleteRegression}
        variant="delete"
        itemName={regressionToDelete?.name}
        description="This action cannot be undone. The regression and all its associated data will be permanently removed."
      />

      {/* Bulk delete confirmation dialog */}
      <ConfirmationDialog
        isOpen={massActions.bulkDeleteDialogOpen}
        onClose={massActions.closeBulkDelete}
        onConfirm={massActions.confirmBulkDelete}
        variant="delete-multiple"
        itemCount={selectedIds.length}
        itemNames={selectedIds
          .map((id) => regressions.find((r) => r.id === id)?.name)
          .filter((name): name is string => Boolean(name))}
        description="This action cannot be undone. All selected regressions and their associated data will be permanently removed."
      />

      {/* Run dialog */}
      <RegressionRunDialogView hook={runDialog} />

      {/* Export dialog */}
      <ExportDialog
        open={exportImport.exportDialogOpen}
        onOpenChange={exportImport.setExportDialogOpen}
        entityLabel="regression"
        entityIds={exportImport.exportRegressionIds}
        entityNames={exportImport.exportRegressionNames}
        hasSecrets
        onExport={exportImport.handleExportAction}
        loading={exportImport.exportLoading}
      />

      {/* Import dialog */}
      <ImportDialog
        open={exportImport.importDialogOpen}
        onOpenChange={exportImport.setImportDialogOpen}
        entityLabel="regression"
        onValidate={validateRegressionImport}
        onImport={importRegressions}
        onImportComplete={exportImport.handleImportComplete}
      />
    </>
  )
}
