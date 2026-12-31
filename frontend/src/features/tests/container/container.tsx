/**
 * Tests List Container
 *
 * Thin shell that composes data, table, CRUD, and dialog hooks
 * and renders the tests page with all dialog overlays.
 */

import { useEffect, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { TestsPage as TestsPageComponent } from '@/features/tests/page'
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog'
import { ReplaceFilesDialog } from '@/features/workbench/common/canvas/dialogs/replace-files-dialog'
import { RunDialog } from '@/components/shared/dialogs/run-dialog'
import { RunWindowGoneDialog } from '@/components/shared/dialogs/no-longer-available-dialog'
import { OpenInWorkbenchDialogs } from '@/features/tests/components/open-in-workbench-dialogs'
import { NEW_TEST, useOpenInWorkbench } from '@/features/tests/hooks/use-open-in-workbench'
import { TestFormDialog } from '@/features/workbench/common/test-form'
import { ExportDialog } from '@/components/shared/dialogs/export-dialog'
import { ImportDialog } from '@/features/tests/components/import-dialog'
import { validateTestImport, importTests } from '@/features/tests/api/export-import'
import { useEnvironments } from '@/hooks/use-environments'
import { useFailureToast } from '@/hooks/use-failure-toast'
import { alreadyReported } from '@/lib/already-reported'
import { useTestsTable } from './use-tests-table'
import { useTestsData } from './use-tests-data'
import { useTestCrud } from './use-test-crud'
import { useTestDialogs } from './use-test-dialogs'

/**
 * Tests page with data fetching and state management
 */
export function TestsListContainer(): ReactNode {
  const navigate = useNavigate()

  // A void-typed prop cannot carry a rejection, so it is reported here instead.
  const { run } = useFailureToast('Something Went Wrong')

  // The New Test dialog state lives here so crud, the switch question and the dialogs share it.
  const location = useLocation()
  const opensNewTest = (location.state as typeof NEW_TEST | null)?.newTest === true
  const [newTestDialogOpen, setNewTestDialogOpen] = useState(opensNewTest)
  // The address forgets the request, so a reload of the page opens no window.
  useEffect(() => {
    if (opensNewTest) void navigate('.', { replace: true, state: null })
  }, [opensNewTest, navigate])
  // Opening a Test and New Test ask the same questions first.
  const opening = useOpenInWorkbench({ onNewTest: () => setNewTestDialogOpen(true) })

  // Table presentation: filters, pagination, sorting, columns, selection
  const table = useTestsTable()

  // Data fetching: tests, suites, tags, loading, error
  const data = useTestsData(
    table.pageInfo,
    table.filters,
    table.sortColumn,
    table.sortDirection,
    table.setPageInfo
  )

  // CRUD actions: create, edit, delete, duplicate, move, bulk ops
  const crud = useTestCrud({
    tests: data.tests,
    selectedIds: table.selectedIds,
    clearSelection: table.handleExitSelectionMode,
    setSelectionModeActive: table.setSelectionModeActive,
    loadData: data.loadData,
    setSwitchTestDialogOpen: opening.setSwitchOpen,
    setSwitchTestExecutionActive: opening.setExecutionActive,
    setNewTestDialogOpen,
    setRunningSession: opening.setRunningSession,
    setSessionArtifactCount: opening.setFileCount,
  })

  // The page owns the one environments read; the run dialog takes its list.
  const { environments, readLatest } = useEnvironments(data.primary)

  // Dialog state: run, export/import, new test
  const dialogs = useTestDialogs({
    tests: data.tests,
    selectedIds: table.selectedIds,
    loadData: data.loadData,
    setError: data.setError,
    environments,
    readLatest,
    setNewTestDialogOpen,
  })

  return (
    <>
    <TestsPageComponent
      tests={data.tests}
      pageInfo={table.pageInfo}
      filters={table.filters}
      suites={data.suites}
      allTags={data.allTags}
      loading={data.loading}
      settled={data.settled}
      error={data.error ?? undefined}
      // Sorting (TanStack native)
      sorting={table.sorting}
      onSortingChange={table.onSortingChange}
      // Column visibility (TanStack native)
      columnVisibility={table.columnVisibility}
      onColumnVisibilityChange={table.onColumnVisibilityChange}
      visibleColumns={table.visibleColumns}
      // Selection (TanStack native)
      enableSelection={table.selectionModeActive}
      rowSelection={table.rowSelection}
      onRowSelectionChange={table.onRowSelectionChange}
      selectedIds={table.selectedIds}
      // Actions
      onNewTest={crud.handleNewTest}
      onImport={dialogs.handleImportOpen}
      onEditTest={crud.handleEditTest}
      onExportTest={dialogs.handleExportTest}
      onOpenInWorkbench={opening.openTest}
      onDeleteTest={crud.handleDeleteTest}
      onDuplicateTest={crud.handleDuplicateTest}
      onRunTest={dialogs.handleRunTest}
      onAddToSuite={crud.handleAddToSuite}
      onRemoveFromSuite={crud.handleRemoveFromSuite}
      onBulkDelete={crud.handleBulkDelete}
      onBulkExport={dialogs.handleBulkExport}
      onBulkDuplicate={() => { crud.handleBulkDuplicate().catch(alreadyReported) }}
      onBulkAddToSuite={crud.handleBulkAddToSuite}
      onBulkRemoveFromSuite={crud.handleBulkRemoveFromSuite}
      onFilterChange={table.handleFilterChange}
      onPageChange={table.handlePageChange}
      onPageSizeChange={table.handlePageSizeChange}
      onColumnToggle={table.handleColumnToggle}
      onEnterSelectionMode={table.handleEnterSelectionMode}
      onExitSelectionMode={table.handleExitSelectionMode}
      onRetry={run(data.loadData)}
    />

    {/* Single delete confirmation dialog */}
    <ConfirmationDialog
      isOpen={crud.deleteDialogOpen}
      onClose={() => {
        crud.setDeleteDialogOpen(false)
        crud.setTestToDelete(null)
      }}
      onConfirm={crud.confirmDeleteTest}
      variant="delete"
      itemName={crud.testToDelete?.name}
      description="This action cannot be undone. The test and all its associated data will be permanently removed."
    />

    {/* Bulk delete confirmation dialog */}
    <ConfirmationDialog
      isOpen={crud.bulkDeleteDialogOpen}
      onClose={() => crud.setBulkDeleteDialogOpen(false)}
      onConfirm={crud.confirmBulkDelete}
      variant="delete-multiple"
      itemCount={table.selectedIds.length}
      itemNames={table.selectedIds
        .map((id) => data.tests.find((t) => t.id === id)?.name)
        .filter((name): name is string => Boolean(name))}
      description="This action cannot be undone. All selected tests and their associated data will be permanently removed."
    />

    {/* Run dialog */}
    <RunDialog
      open={dialogs.testRunDialogOpen}
      onOpenChange={dialogs.setTestRunDialogOpen}
      onOpened={readLatest}
      entityType="test"
      entityName={dialogs.testToRun?.name ?? ''}
      entityId={dialogs.testToRun?.id ?? ''}
      environments={dialogs.testEnvironments}
      recentEnvironments={dialogs.testRecentEnvironments}
      selectedEnvironmentId={dialogs.testSelectedEnvironmentId}
      onEnvironmentSelect={dialogs.handleTestEnvironmentSelect}
      onRun={dialogs.handleTestRunDialogRun}
      onCancel={dialogs.handleTestRunDialogCancel}
      isRunning={dialogs.testRunStarting}
    />

    <ReplaceFilesDialog {...dialogs.filesDialog} />
    <RunWindowGoneDialog {...dialogs.goneDialog} />

    {/* Edit Test Info dialog */}
    {crud.testToEdit && (
      <TestFormDialog
        isOpen={crud.editDialogOpen}
        onClose={crud.handleCloseEditDialog}
        onSave={crud.handleEditMetadataSave}
        mode="edit-metadata"
        testId={crud.testToEdit.id}
        initialValues={{ name: crud.testToEdit.name }}
      />
    )}

    {/* New Test dialog - opens directly on Tests List so the user never
        sees the previously edited test's canvas during creation. */}
    <TestFormDialog
      isOpen={newTestDialogOpen}
      onClose={dialogs.handleCloseNewTestDialog}
      onSave={dialogs.handleCreateNewTest}
      mode="create"
      workflowData={{ nodes: [], edges: [] }}
    />

    <OpenInWorkbenchDialogs {...opening.dialogs} />

    {/* Export Dialog */}
    <ExportDialog
      open={dialogs.exportDialogOpen}
      onOpenChange={dialogs.setExportDialogOpen}
      entityIds={dialogs.exportTestIds}
      entityNames={dialogs.exportTestNames}
      entityLabel="test"
      onExport={run(dialogs.handleExportAction)}
      loading={dialogs.exportLoading}
    />

    {/* Import Dialog */}
    <ImportDialog
      open={dialogs.importDialogOpen}
      onOpenChange={dialogs.setImportDialogOpen}
      onValidate={validateTestImport}
      onImport={importTests}
      onImportComplete={dialogs.handleImportComplete}
    />
    </>
  )
}
