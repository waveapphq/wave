/**
 * Executions List Container
 *
 * Executions page with data fetching and state management.
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ExecutionsPage as ExecutionsPageComponent } from '@/features/executions/page'
import type { Execution as ExecutionItem } from '@/features/executions/page'
import {
  fetchExecution,
  fetchExecutions,
  fetchExecutionUsers,
  transformApiExecution,
  checkExecution,
  startExecution,
  stopExecution as stopExecutionApi,
  deleteExecution as deleteExecutionApi,
} from '@/features/executions/api/executions'
import { resolveDateRange } from '@/lib/date-range'
import { toFailureDetail } from '@/lib/failure-detail'
import { useReplaceFilesGuard } from '@/features/workbench/hooks/use-replace-files-guard'
import { ReplaceFilesDialog } from '@/features/workbench/common/canvas/dialogs/replace-files-dialog'
import { useToast } from '@/components/ui/toast'
import { refusedItems, refusedItemsMessage } from '@/lib/bulk-failure'
import { RunDialog, type StartFailure } from '@/components/shared/dialogs/run-dialog'
import { RunWindowGoneDialog, useRunWindowGone } from '@/components/shared/dialogs/no-longer-available-dialog'
import { useSuiteRunDialog } from '@/features/suites/hooks/use-suite-run-dialog'
import { SuiteRunDialogView } from '@/features/suites/components/suite-run-dialog-view'
import { useRegressionRunDialog } from '@/features/regressions/hooks/use-regression-run-dialog'
import { RegressionRunDialogView } from '@/features/regressions/components/regression-run-dialog-view'
import { useEnvironments } from '@/hooks/use-environments'
import { keepIfUnchanged, useVisiblePoll } from '@/hooks/use-visible-poll'
import { useEnvironmentSelect } from '@/hooks/use-environment-select'
import { useFailureToast } from '@/hooks/use-failure-toast'
import { useBlockingReads, type BlockingRead, type PrimaryState } from '@/hooks/use-blocking-reads'
import { useDataTable, useSeenNames } from '@/hooks/use-data-table'
import { useDebouncedLoading } from '@/hooks/use-debounced-loading'
import { useUrlListFilters } from '@/hooks/use-url-list-filters'
import { alreadyReported } from '@/lib/already-reported'

interface TestRerun {
  entityType: string
  entityId: string
  name: string
  envId: string
}

/**
 * Executions page with data fetching and state management
 */
export function ExecutionsListContainer(): ReactNode {
  const navigate = useNavigate()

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
    defaultPageSize: 10,
    defaultVisibleColumns: [
      'name',
      'type',
      'triggeredBy',
      'startedAt',
      'duration',
      'status',
    ],
    visibleColumnsStorageKey: 'wave_executions_visible_columns',
    defaultSorting: [{ id: 'startedAt', desc: true }],
  })

  // State
  const [executions, setExecutions] = useState<ExecutionItem[]>([])
  const [allUsers, setAllUsers] = useState<string[]>([])
  const { loading, startLoading, stopLoading } = useDebouncedLoading()
  const [error, setError] = useState<string | null>(null)

  // Selection mode
  const [selectionModeActive, setSelectionModeActive] = useState(false)

  const { filters, handleFilterChange } = useUrlListFilters({
    pageSize: pageInfo.pageSize,
    setPageInfo,
  })

  // The users read blocks the page; the executions read keeps the page's own error state.
  const [primary, setPrimary] = useState<PrimaryState>('pending')
  const blocking = useBlockingReads(primary)
  const userReads = useMemo<BlockingRead[]>(
    () => [{ label: 'users', run: async () => setAllUsers(await fetchExecutionUsers()) }],
    []
  )

  // Load data
  const fetchPage = useCallback(() => {
    const resolved = resolveDateRange(filters.dateRange)
    return fetchExecutions({
      page: pageInfo.currentPage,
      per_page: pageInfo.pageSize,
      search: filters.search || undefined,
      status: filters.status.length > 0 ? filters.status : undefined,
      type: filters.type.length > 0 ? filters.type : undefined,
      triggered_by: filters.user.length > 0 ? filters.user : undefined,
      from_date: resolved.from_date,
      to_date: resolved.to_date,
      sort_by: sortColumn || undefined,
      sort_order: sortDirection || undefined,
    })
  }, [pageInfo.currentPage, pageInfo.pageSize, filters, sortColumn, sortDirection])

  const applyPage = useCallback(
    (result: Awaited<ReturnType<typeof fetchExecutions>>) => {
      const next = result.data.map(transformApiExecution)
      setExecutions((prev) => keepIfUnchanged(prev, next))
      setPageInfo((prev) =>
        prev.totalItems === result.pagination.total && prev.totalPages === result.pagination.total_pages
          ? prev
          : { ...prev, totalItems: result.pagination.total, totalPages: result.pagination.total_pages }
      )
    },
    [setPageInfo]
  )

  const readExecutions = useCallback(async () => {
    startLoading()
    setError(null)
    setPrimary('pending')

    // Started before the primary read is awaited so both reads stay concurrent.
    const reads = blocking.load(userReads)

    try {
      applyPage(await fetchPage())
      setPrimary('loaded')
      await reads
    } catch (err) {
      setPrimary('failed')
      throw err
    } finally {
      stopLoading()
    }
  }, [fetchPage, applyPage, startLoading, stopLoading, blocking, userReads])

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

  // Nothing that starts the read can await it, so the page's own error state
  // is where a failure is reported.
  const loadData = useCallback((): void => {
    readExecutions().catch((err: unknown) => {
      setError(toFailureDetail(err).message)
    })
  }, [readExecutions])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Run dialog hooks for re-run from the list (same flow as execution-toolbar)
  const { environments, readLatest } = useEnvironments(primary)
  const suiteRunDialog = useSuiteRunDialog({ environments, readLatest })
  const regressionRunDialog = useRegressionRunDialog({ environments, readLatest })
  const [testRerunOpen, setTestRerunOpen] = useState(false)
  const [testRerunExec, setTestRerunExec] = useState<TestRerun | null>(null)
  const testRerunEnv = useEnvironmentSelect(environments)
  const [testRerunStarting, setTestRerunStarting] = useState(false)
  const closeTestRerun = useCallback(() => {
    setTestRerunOpen(false)
    setTestRerunExec(null)
  }, [])
  const testRerunGone = useRunWindowGone({
    entityType: 'test',
    ...testRerunEnv,
    readLatest,
    closeRunWindow: closeTestRerun,
  })
  // A failed action keeps the list and reports in a toast (REQ-5.2.1.19).
  const rerunFailure = useFailureToast('Re-run Failed')
  const stopFailure = useFailureToast('Stop Failed')
  const deleteFailure = useFailureToast('Delete Failed')
  const { error: toastError } = useToast()
  const nameOf = useSeenNames(executions)

  // Handlers
  const handleRerunExecution = useCallback(
    (executionId: string): void => {
      const rerun = async (): Promise<void> => {
        const response = await fetchExecution(executionId)
        const exec = response.data
        const entityType = exec.entity_type
        const entityId = exec.entity_id
        const envId = exec.environment_id
        const name = exec.name

        if (entityType === 'suite') {
          const seedIds = Array.isArray(exec.selected_tests)
            ? (exec.selected_tests as string[])
            : null
          suiteRunDialog.openForSuite(entityId, name, seedIds)
          suiteRunDialog.presetEnvironment(envId)
        } else if (entityType === 'regression') {
          const seedPairs = Array.isArray(exec.selected_tests)
            ? (exec.selected_tests as Array<{ suite_id: string; test_id: string }>).map((p) => ({
                suiteId: p.suite_id,
                testId: p.test_id,
              }))
            : null
          regressionRunDialog.openForRegression(entityId, name, seedPairs)
          regressionRunDialog.presetEnvironment(envId)
        } else {
          setTestRerunExec({ entityType, entityId, name, envId })
          testRerunEnv.presetEnvironment(envId)
          setTestRerunOpen(true)
        }
      }
      rerun().catch(rerunFailure.report)
    },
    [suiteRunDialog, regressionRunDialog, testRerunEnv, rerunFailure.report]
  )

  const selectedEnvId = testRerunEnv.selectedEnvironmentId
  const { requestStart, dialog: filesDialog } = useReplaceFilesGuard()
  const handleTestRerun = ({ entityType, entityId, name }: TestRerun): Promise<StartFailure> => {
    // Run stays disabled until an Environment is picked.
    const environmentId = selectedEnvId!
    const request = { type: entityType, id: entityId, environmentId }
    // REQ-5.2.7.10: a refused start keeps the window open as the user left it, and the window says why.
    const refused = (err: unknown): StartFailure => testRerunGone.onRefused(err, name)
    const start = (): Promise<StartFailure> => {
      setTestRerunStarting(true)
      return startExecution(request)
        .then((started) => {
          // REQ-5.2.1.28: the started run's Environment goes to the top of Recent.
          testRerunEnv.recordRecent(environmentId)
          closeTestRerun()
          // Test runs stream live on the Workbench canvas.
          void navigate('/workbench', { state: { followRun: started.id } })
          return undefined
        })
        .catch(refused)
        .finally(() => setTestRerunStarting(false))
    }
    return requestStart(start, () => checkExecution(request), refused)
  }

  const handleStopExecution = useCallback(
    (executionId: string): void => {
      stopExecutionApi(executionId).then(loadData).catch(stopFailure.report)
    },
    [loadData, stopFailure.report]
  )

  const handleDeleteExecution = useCallback(
    (executionId: string): void => {
      deleteExecutionApi(executionId).then(loadData).catch(deleteFailure.report)
    },
    [loadData, deleteFailure.report]
  )

  const handleRetry = useCallback(() => {
    loadData()
  }, [loadData])

  // Selection mode handlers
  const handleEnterSelectionMode = useCallback(() => {
    setSelectionModeActive(true)
  }, [])

  const handleExitSelectionMode = useCallback(() => {
    setSelectionModeActive(false)
    clearSelection()
  }, [clearSelection])

  // Bulk action handlers
  const handleBulkDelete = useCallback(async (): Promise<void> => {
    const results = await Promise.allSettled(selectedIds.map((id) => deleteExecutionApi(id)))
    const refused = refusedItems(selectedIds, results, nameOf)
    if (refused.length > 0) {
      const message = refusedItemsMessage(refused, selectedIds.length, { nouns: 'executions', done: 'deleted' })
      toastError(message, 'Delete Failed')
    }
    clearSelection()
    setSelectionModeActive(false)
    loadData()
  }, [selectedIds, nameOf, loadData, clearSelection, toastError])

  return (
    <>
      <ExecutionsPageComponent
        executions={executions}
        allUsers={allUsers}
        pageInfo={pageInfo}
        filters={filters}
        loading={loading}
        error={error ?? undefined}
        sorting={sorting}
        onSortingChange={onSortingChange}
        columnVisibility={columnVisibility}
        onColumnVisibilityChange={onColumnVisibilityChange}
        visibleColumns={visibleColumns}
        enableSelection={selectionModeActive}
        selectedIds={selectedIds}
        rowSelection={rowSelection}
        onRowSelectionChange={onRowSelectionChange}
        onRerunExecution={handleRerunExecution}
        onStopExecution={handleStopExecution}
        onDeleteExecution={handleDeleteExecution}
        onBulkDelete={() => { handleBulkDelete().catch(alreadyReported) }}
        onEnterSelectionMode={handleEnterSelectionMode}
        onExitSelectionMode={handleExitSelectionMode}
        onFilterChange={handleFilterChange}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
        onColumnToggle={toggleColumn}
        onRetry={handleRetry}
      />

      {/* Re-run dialogs (same hooks as execution-toolbar) */}
      {testRerunOpen && testRerunExec && (
        <RunDialog
          open={testRerunOpen}
          onOpenChange={setTestRerunOpen}
          onOpened={readLatest}
          entityType="test"
          entityName={testRerunExec.name}
          entityId={testRerunExec.entityId}
          environments={environments}
          recentEnvironments={testRerunEnv.recentEnvironments}
          selectedEnvironmentId={selectedEnvId}
          onEnvironmentSelect={testRerunEnv.selectEnvironment}
          onRun={() => handleTestRerun(testRerunExec)}
          onCancel={closeTestRerun}
          isRunning={testRerunStarting}
        />
      )}

      <ReplaceFilesDialog {...filesDialog} />
      <RunWindowGoneDialog {...testRerunGone.dialog} />

      <SuiteRunDialogView hook={suiteRunDialog} />
      <RegressionRunDialogView hook={regressionRunDialog} />
    </>
  )
}
