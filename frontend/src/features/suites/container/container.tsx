/**
 * Suites List Container
 *
 * Suites page with data fetching and state management.
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { SuitesPage as SuitesPageComponent } from '@/features/suites/page'
import type { SuiteListItem } from '@/features/suites/api/types'
import type { SuitesFilters } from '@/features/suites/components/suites-filters'
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog'
import { SuiteRunDialogView } from '@/features/suites/components/suite-run-dialog-view'
import {
  fetchSuitesList,
  transformApiSuiteList,
  deleteSuite,
  cloneSuite,
  batchDeleteSuites,
  batchCloneSuites,
  createSuite,
} from '@/features/suites/api/crud'
import { validateSuiteImport, importSuites } from '@/features/suites/api/export-import'
import { SuiteCreateModal } from '@/features/suites/components/suite-create-modal'
import { ExportDialog } from '@/components/shared/dialogs/export-dialog'
import { ImportDialog } from '@/components/shared/dialogs/import-dialog'
import { useExportImport } from './use-export-import'
import { useSuitesTags } from './use-suites-tags'
import type { PrimaryState } from '@/hooks/use-blocking-reads'
import { useEnvironments } from '@/hooks/use-environments'
import { useSuiteRunDialog } from '@/features/suites/hooks/use-suite-run-dialog'
import { useToast } from '@/components/ui/toast'
import { handleDeleteConflict } from '@/lib/delete-conflict-toast'
import { toFailureDetail } from '@/lib/failure-detail'
import { useDataTable, useSeenNames } from '@/hooks/use-data-table'
import { useMassActions, type MassCalls } from '@/hooks/use-mass-actions'
import { useUrlListFilters, type FilterKinds } from '@/hooks/use-url-list-filters'
import { keepIfUnchanged, useVisiblePoll } from '@/hooks/use-visible-poll'
import { useDebouncedLoading } from '@/hooks/use-debounced-loading'

const FILTER_KINDS: FilterKinds<SuitesFilters> = { search: 'text', status: 'list', tags: 'list' }

const MASS_CALLS: MassCalls = {
  batchDelete: (ids) => batchDeleteSuites(ids),
  batchDuplicate: (ids) => batchCloneSuites(ids),
}

/**
 * Suites page with data fetching and state management
 */
export function SuitesListContainer(): ReactNode {
  const navigate = useNavigate()
  const toastCtx = useToast()
  // Shared table state: sort, pagination, columns, selection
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
    defaultVisibleColumns: ['name', 'testsCount', 'status', 'lastRun'],
    defaultHiddenColumns: ['tags', 'createdAt', 'updatedAt'],
    visibleColumnsStorageKey: 'wave_suites_visible_columns',
    defaultSorting: [{ id: 'name', desc: false }],
  })

  // State
  const [suites, setSuites] = useState<SuiteListItem[]>([])
  const nameOf = useSeenNames(suites)
  const [primary, setPrimary] = useState<PrimaryState>('pending')
  const { loading, settled, startLoading, stopLoading } = useDebouncedLoading()
  const [error, setError] = useState<string | null>(null)
  const { filters, handleFilterChange } = useUrlListFilters<SuitesFilters>({
    kinds: FILTER_KINDS,
    pageSize: pageInfo.pageSize,
    setPageInfo,
  })

  // Delete confirmation dialog state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [suiteToDelete, setSuiteToDelete] = useState<{ id: string; name: string } | null>(null)

  const { environments, readLatest } = useEnvironments(primary)

  // Create modal state
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [createLoading, setCreateLoading] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  // Load data
  const fetchPage = useCallback(
    () =>
      fetchSuitesList({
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
    (suitesResult: Awaited<ReturnType<typeof fetchSuitesList>>) => {
      const next = suitesResult.data.map(transformApiSuiteList)
      setSuites((prev) => keepIfUnchanged(prev, next))
      setPageInfo((prev) =>
        prev.totalItems === suitesResult.pagination.total && prev.totalPages === suitesResult.pagination.total_pages
          ? prev
          : { ...prev, totalItems: suitesResult.pagination.total, totalPages: suitesResult.pagination.total_pages }
      )
    },
    [setPageInfo]
  )

  const readSuites = useCallback(async () => {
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
      const suitesResult = await fetchPage()
      if (!signal.aborted) applyPage(suitesResult)
    },
    [primary, fetchPage, applyPage]
  )
  useVisiblePoll(refresh)

  // Nothing that starts this read can await it, so the page's own error state
  // is where a failure is reported.
  const loadData = useCallback((): void => {
    readSuites().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Failed to load suites')
    })
  }, [readSuites])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Run dialog state lives in the shared hook so the detail page can reuse it
  const runDialog = useSuiteRunDialog({ environments, readLatest, onBackToList: loadData })

  // Tag universe (REQ-9.5.3.2); its read starts after the suite list's
  const allTags = useSuitesTags(primary)

  // Export/import hook
  const exportImport = useExportImport(suites, selectedIds, loadData, clearSelection)

  // Handlers
  const handleNewSuite = useCallback(() => {
    setCreateModalOpen(true)
    setCreateError(null)
  }, [])

  const handleCreateSubmit = useCallback(
    (data: { name: string; description: string; tags: string[] }): void => {
      setCreateLoading(true)
      setCreateError(null)
      createSuite(data)
        .then((newSuite) => {
          setCreateModalOpen(false)
          void navigate(`/suites/${newSuite.id}`)
        })
        .finally(() => setCreateLoading(false))
        .catch((err: unknown) => {
          setCreateError(toFailureDetail(err).message)
        })
    },
    [navigate]
  )

  const handleCreateModalClose = useCallback(() => {
    setCreateModalOpen(false)
    setCreateError(null)
  }, [])

  const handleDeleteSuite = useCallback(
    (suiteId: string) => {
      // Find suite name for the dialog
      const suite = suites.find((s) => s.id === suiteId)!
      setSuiteToDelete({ id: suiteId, name: suite.name })
      setDeleteDialogOpen(true)
    },
    [suites]
  )

  const confirmDeleteSuite = useCallback((): void => {
    if (!suiteToDelete) return
    deleteSuite(suiteToDelete.id)
      // Refresh the list after deletion
      .then(loadData)
      .finally(() => {
        setDeleteDialogOpen(false)
        setSuiteToDelete(null)
      })
      .catch((err: unknown) => {
        const handled = handleDeleteConflict({
          error: err,
          entityType: 'suite',
          toast: toastCtx,
        })
        if (!handled) {
          console.error('Failed to delete suite:', err)
          toastCtx.error(toFailureDetail(err).message, 'Delete Failed')
        }
      })
  }, [suiteToDelete, loadData, toastCtx])

  const handleDuplicateSuite = useCallback(
    (suiteId: string): void => {
      // Find suite name for generating copy name
      const suite = suites.find((s) => s.id === suiteId)
      cloneSuite(suiteId, suite?.name)
        // Refresh the list after duplication
        .then(loadData)
        .catch((err: unknown) => {
          console.error('Failed to duplicate suite:', err)
          toastCtx.error(toFailureDetail(err).message, 'Duplicate Failed')
        })
    },
    [suites, loadData, toastCtx]
  )

  const handleRunSuite = useCallback((suiteId: string): void => {
    const suite = suites.find((s) => s.id === suiteId)!
    runDialog.openForSuite(suiteId, suite.name)
  }, [suites, runDialog])

  const massActions = useMassActions({
    nouns: 'suites',
    selectedIds,
    nameOf,
    clearSelection,
    loadData,
    calls: MASS_CALLS,
  })

  const handleBulkExport = exportImport.handleBulkExport

  const handleRetry = useCallback(() => {
    loadData()
  }, [loadData])

  return (
    <>
    <SuitesPageComponent
      suites={suites}
      pageInfo={pageInfo}
      filters={filters}
      allTags={allTags}
      loading={loading}
      settled={settled}
      error={error ?? undefined}
      // Sorting (TanStack native)
      sorting={sorting}
      onSortingChange={onSortingChange}
      // Column visibility (TanStack native)
      columnVisibility={columnVisibility}
      onColumnVisibilityChange={onColumnVisibilityChange}
      visibleColumns={visibleColumns}
      // Selection (TanStack native)
      enableSelection={massActions.selectionModeActive}
      rowSelection={rowSelection}
      onRowSelectionChange={onRowSelectionChange}
      selectedIds={selectedIds}
      // Actions
      onNewSuite={handleNewSuite}
      onDeleteSuite={handleDeleteSuite}
      onDuplicateSuite={handleDuplicateSuite}
      onRunSuite={handleRunSuite}
      onBulkDelete={massActions.openBulkDelete}
      onBulkExport={handleBulkExport}
      onBulkDuplicate={massActions.handleBulkDuplicate}
      onExportSuite={exportImport.handleExportSuite}
      onImport={exportImport.handleImportOpen}
      onFilterChange={handleFilterChange}
      onPageChange={onPageChange}
      onPageSizeChange={onPageSizeChange}
      onEnterSelectionMode={massActions.handleEnterSelectionMode}
      onExitSelectionMode={massActions.handleExitSelectionMode}
      onColumnToggle={toggleColumn}
      onRetry={handleRetry}
    />

    {/* Single delete confirmation dialog */}
    <ConfirmationDialog
      isOpen={deleteDialogOpen}
      onClose={() => {
        setDeleteDialogOpen(false)
        setSuiteToDelete(null)
      }}
      onConfirm={confirmDeleteSuite}
      variant="delete"
      itemName={suiteToDelete?.name}
      description="This action cannot be undone. The suite and all its associated data will be permanently removed."
    />

    {/* Bulk delete confirmation dialog */}
    <ConfirmationDialog
      isOpen={massActions.bulkDeleteDialogOpen}
      onClose={massActions.closeBulkDelete}
      onConfirm={massActions.confirmBulkDelete}
      variant="delete-multiple"
      itemCount={selectedIds.length}
      itemNames={selectedIds
        .map((id) => suites.find((s) => s.id === id)?.name)
        .filter((name): name is string => Boolean(name))}
      description="This action cannot be undone. All selected suites and their associated data will be permanently removed."
    />

    {/* Run dialog */}
    <SuiteRunDialogView hook={runDialog} />

    {/* Create suite modal */}
    <SuiteCreateModal
      open={createModalOpen}
      allTags={allTags}
      loading={createLoading}
      error={createError}
      onClose={handleCreateModalClose}
      onSubmit={handleCreateSubmit}
    />

    {/* Export dialog */}
    <ExportDialog
      open={exportImport.exportDialogOpen}
      onOpenChange={exportImport.setExportDialogOpen}
      entityIds={exportImport.exportSuiteIds}
      entityNames={exportImport.exportSuiteNames}
      entityLabel="Suite"
      hasSecrets
      onExport={exportImport.handleExportAction}
      loading={exportImport.exportLoading}
    />

    {/* Import dialog */}
    <ImportDialog
      open={exportImport.importDialogOpen}
      onOpenChange={exportImport.setImportDialogOpen}
      entityLabel="Suite"
      onValidate={validateSuiteImport}
      onImport={importSuites}
      onImportComplete={exportImport.handleImportComplete}
    />
    </>
  )
}
