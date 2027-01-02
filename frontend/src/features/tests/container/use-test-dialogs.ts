/**
 * Test Dialogs Hook
 *
 * Manages the run, export, import and new-test dialogs' state and handlers.
 */

import type React from 'react'
import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Test, ImportResult } from '@/features/tests/api/types'
import type { TestFormPayload } from '@/features/workbench/common/test-form'
import { createTest } from '@/features/tests/api/crud'
import { exportTest, exportTests } from '@/features/tests/api/export-import'
import { downloadBlob } from '@/lib/download-blob'
import { toFailureDetail } from '@/lib/failure-detail'
import { checkExecution, startExecution } from '@/features/executions/api/executions'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { useReplaceFilesGuard } from '@/features/workbench/hooks/use-replace-files-guard'
import { useToast } from '@/components/ui/toast'
import type { StartFailure } from '@/components/shared/dialogs/run-dialog'
import { useRunWindowGone } from '@/components/shared/dialogs/no-longer-available-dialog'
import { useEnvironmentSelect } from '@/hooks/use-environment-select'
import type { ExportSecretsMode } from '@/types/import-export'

interface TestDialogsDeps {
  tests: Test[]
  selectedIds: string[]
  loadData: () => Promise<void>
  setError: (error: string | null) => void
  /** The surface's gated environments list; the dialog runs no environments read of its own. */
  environments: Array<{ id: string; name: string }>
  /** Reads that list again when the picked one was deleted. */
  readLatest?: () => Promise<unknown>
  setNewTestDialogOpen: React.Dispatch<React.SetStateAction<boolean>>
}

const NO_READ = () => Promise.resolve()

export function useTestDialogs({
  tests,
  selectedIds,
  loadData,
  setError,
  environments,
  readLatest = NO_READ,
  setNewTestDialogOpen,
}: TestDialogsDeps) {
  const navigate = useNavigate()
  const { error: toastError } = useToast()

  // --- Run dialog state ---
  const [testRunDialogOpen, setTestRunDialogOpen] = useState(false)
  const [testRunStarting, setTestRunStarting] = useState(false)
  const [testToRun, setTestToRun] = useState<{ id: string; name: string } | null>(null)
  const envSelect = useEnvironmentSelect(environments)
  const {
    recentEnvironments: testRecentEnvironments,
    selectedEnvironmentId: testSelectedEnvironmentId,
    selectEnvironment: handleTestEnvironmentSelect,
    recordRecent: recordTestRecentEnvironment,
  } = envSelect

  // --- Export/Import dialog state ---
  const [exportDialogOpen, setExportDialogOpen] = useState(false)
  const [exportTestIds, setExportTestIds] = useState<string[]>([])
  const [exportTestNames, setExportTestNames] = useState<string[]>([])
  const [exportLoading, setExportLoading] = useState(false)
  const [importDialogOpen, setImportDialogOpen] = useState(false)

  // --- Run handlers ---

  const handleRunTest = useCallback((testId: string) => {
    const test = tests.find((t) => t.id === testId)
    setTestToRun({ id: testId, name: test?.name ?? testId })
    handleTestEnvironmentSelect(null)
    setTestRunDialogOpen(true)
  }, [tests, handleTestEnvironmentSelect])

  const handleTestRunDialogCancel = useCallback(() => {
    setTestRunDialogOpen(false)
    setTestToRun(null)
    handleTestEnvironmentSelect(null)
  }, [handleTestEnvironmentSelect])

  const reloadList = useCallback(() => {
    // The windows are closed by now, so a failed reload reports on the list itself.
    loadData().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Could not reload the tests')
    })
  }, [loadData, setError])

  const { onRefused, dialog: goneDialog } = useRunWindowGone({
    entityType: 'test',
    ...envSelect,
    readLatest,
    closeRunWindow: handleTestRunDialogCancel,
    onBackToList: reloadList,
  })

  const { requestStart, dialog: filesDialog } = useReplaceFilesGuard()
  const handleTestRunDialogRun = useCallback((): Promise<StartFailure> => {
    const { id, name } = testToRun!
    const environmentId = testSelectedEnvironmentId!
    const request = { type: 'test', id, environmentId }
    // REQ-5.2.7.10: a refused start keeps the dialog open as the user left it, and the dialog says why.
    const refused = (err: unknown): StartFailure => onRefused(err, name)
    const start = async (): Promise<StartFailure> => {
      setTestRunStarting(true)
      let failure: StartFailure
      try {
        const execution = await startExecution(request)
        // REQ-5.2.1.28: only a started run puts its Environment at the top of Recent.
        recordTestRecentEnvironment(environmentId)
        handleTestRunDialogCancel()
        // Test runs stream live on the Workbench canvas, which leads to the results at the end.
        void navigate('/workbench', { state: { followRun: execution.id } })
      } catch (err) {
        failure = refused(err)
      }
      setTestRunStarting(false)
      return failure
    }
    return requestStart(start, () => checkExecution(request), refused)
  }, [
    testToRun,
    testSelectedEnvironmentId,
    navigate,
    recordTestRecentEnvironment,
    handleTestRunDialogCancel,
    onRefused,
    requestStart,
  ])

  // --- Export handlers ---

  const handleExportTest = useCallback((testId: string) => {
    const test = tests.find((t) => t.id === testId)!
    setExportTestIds([testId])
    setExportTestNames([test.name])
    setExportDialogOpen(true)
  }, [tests])

  const handleBulkExport = useCallback(() => {
    const names = selectedIds
      .map((id) => tests.find((t) => t.id === id)?.name)
      .filter((n): n is string => Boolean(n))
    setExportTestIds(selectedIds)
    setExportTestNames(names)
    setExportDialogOpen(true)
  }, [selectedIds, tests])

  const handleExportAction = useCallback(async (options: { format: 'yaml' | 'json'; secrets: ExportSecretsMode }) => {
    setExportLoading(true)
    try {
      if (exportTestIds.length === 1) {
        const { blob, filename } = await exportTest(exportTestIds[0], {
          ...options,
          name: exportTestNames[0],
        })
        downloadBlob(blob, filename)
      } else {
        downloadBlob(await exportTests(exportTestIds, options), 'tests-export.zip')
      }
      setExportDialogOpen(false)
    } catch (err) {
      console.error('Export failed:', err)
      toastError(toFailureDetail(err).message, 'Export Failed')
    } finally {
      setExportLoading(false)
    }
  }, [exportTestIds, exportTestNames, toastError])

  // --- Import handlers ---

  const handleImportOpen = useCallback(() => {
    setImportDialogOpen(true)
  }, [])

  const handleImportComplete = useCallback((result: ImportResult) => {
    reloadList()
    const { editingTestId, reset: resetWorkflow } = useWorkflowStore.getState()
    if (editingTestId) {
      const overwritten = result.imported.some(
        (t) => t.action === 'overwritten' && t.id === editingTestId
      )
      if (overwritten) {
        resetWorkflow()
      }
    }
  }, [reloadList])

  // --- New test handlers ---

  const handleCreateNewTest = useCallback(
    async (payload: TestFormPayload) => {
      const created = await createTest({
        name: payload.name,
        description: payload.description || undefined,
        tags: payload.tags,
        workflow: { nodes: [], edges: [] },
      })
      setNewTestDialogOpen(false)
      void navigate(`/workbench?editTest=${created.id}`)
    },
    [navigate, setNewTestDialogOpen]
  )

  const handleCloseNewTestDialog = useCallback(() => {
    setNewTestDialogOpen(false)
  }, [setNewTestDialogOpen])

  return {
    // Run dialog
    handleRunTest,
    handleTestRunDialogRun,
    handleTestRunDialogCancel,
    filesDialog,
    goneDialog,
    handleTestEnvironmentSelect,
    testRunDialogOpen,
    setTestRunDialogOpen,
    testRunStarting,
    testToRun,
    testSelectedEnvironmentId,
    testEnvironments: environments,
    testRecentEnvironments,
    // Export
    handleExportTest,
    handleBulkExport,
    handleExportAction,
    exportDialogOpen,
    setExportDialogOpen,
    exportTestIds,
    exportTestNames,
    exportLoading,
    // Import
    handleImportOpen,
    handleImportComplete,
    importDialogOpen,
    setImportDialogOpen,
    // New test
    handleCreateNewTest,
    handleCloseNewTestDialog,
  }
}
