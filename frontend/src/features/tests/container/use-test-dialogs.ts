/**
 * Test Dialogs Hook
 *
 * Manages run dialog, export/import dialogs, and switch-test dialog
 * state and handlers.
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
import { startExecution } from '@/features/executions/api/executions'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { closeCanvas } from '@/features/workbench/lib/clear-session'
import { useReplaceFilesGuard } from '@/features/workbench/hooks/use-replace-files-guard'
import { alreadyReported } from '@/features/workbench/lib/already-reported'
import { publishThen } from '@/features/workbench/lib/publish-then'
import { useToast } from '@/components/ui/toast'
import { RUN_NOT_STARTED_TITLE, useFailureToast } from '@/hooks/use-failure-toast'
import { useEnvironmentSelect } from '@/hooks/use-environment-select'
import { saveOpenTest } from '@/features/workbench/live/save-utils'
import { clearTestDraft } from '@/features/workbench/hooks/use-draft-persistence'
import type { ExportSecretsMode } from '@/types/import-export'

/** Opens the New Test window once the Tests page shows. */
export const NEW_TEST = { newTest: true }

interface TestDialogsDeps {
  tests: Test[]
  selectedIds: string[]
  loadData: () => Promise<void>
  setError: (error: string | null) => void
  /** The surface's gated environments list; the dialog runs no environments read of its own. */
  environments: Array<{ id: string; name: string }>
  // Switch-test dialog state owned by container to break circular dependency
  setSwitchTestDialogOpen: React.Dispatch<React.SetStateAction<boolean>>
  pendingOpenTestId: string | null
  setPendingOpenTestId: React.Dispatch<React.SetStateAction<string | null>>
  setNewTestDialogOpen: React.Dispatch<React.SetStateAction<boolean>>
}

export function useTestDialogs({
  tests,
  selectedIds,
  loadData,
  setError,
  environments,
  setSwitchTestDialogOpen,
  pendingOpenTestId,
  setPendingOpenTestId,
  setNewTestDialogOpen,
}: TestDialogsDeps) {
  const navigate = useNavigate()
  const { error: toastError } = useToast()
  const { report: reportStartFailure } = useFailureToast(RUN_NOT_STARTED_TITLE)

  // Get current editing test name from store (for switch test dialog)
  const editingTestName = useWorkflowStore((state) => state.editingTestName)

  // --- Run dialog state ---
  const [testRunDialogOpen, setTestRunDialogOpen] = useState(false)
  const [testRunStarting, setTestRunStarting] = useState(false)
  const [testToRun, setTestToRun] = useState<{ id: string; name: string } | null>(null)
  const {
    recentEnvironments: testRecentEnvironments,
    selectedEnvironmentId: testSelectedEnvironmentId,
    selectEnvironment: handleTestEnvironmentSelect,
    recordRecent: recordTestRecentEnvironment,
  } = useEnvironmentSelect(environments)

  // --- Export/Import dialog state ---
  const [exportDialogOpen, setExportDialogOpen] = useState(false)
  const [exportTestIds, setExportTestIds] = useState<string[]>([])
  const [exportTestNames, setExportTestNames] = useState<string[]>([])
  const [exportLoading, setExportLoading] = useState(false)
  const [importDialogOpen, setImportDialogOpen] = useState(false)

  // --- Switch test dialog state (switchTestDialogOpen/pendingOpenTestId from container) ---
  const [isSavingBeforeNewTest, setIsSavingBeforeNewTest] = useState(false)

  // --- Run handlers ---

  const handleRunTest = useCallback((testId: string) => {
    const test = tests.find((t) => t.id === testId)
    setTestToRun({ id: testId, name: test?.name ?? testId })
    handleTestEnvironmentSelect(null)
    setTestRunDialogOpen(true)
  }, [tests, handleTestEnvironmentSelect])

  const { requestRun, dialog: filesDialog } = useReplaceFilesGuard()
  const startTestRun = useCallback(async () => {
    setTestRunStarting(true)
    try {
      await startExecution({
        type: 'test',
        id: testToRun!.id,
        environmentId: testSelectedEnvironmentId!,
      })
      // REQ-5.2.1.28: only a started run puts its Environment at the top of Recent.
      recordTestRecentEnvironment(testSelectedEnvironmentId!)
      setTestRunDialogOpen(false)
      setTestToRun(null)
      handleTestEnvironmentSelect(null)
      // Test runs stream live on the Workbench canvas. On terminal the
      // workbench redirects to the Historical Test Canvas.
      void navigate('/workbench')
    } catch (err) {
      // REQ-5.2.7.10: a refused start keeps the dialog open as the user left it.
      reportStartFailure(err)
    } finally {
      setTestRunStarting(false)
    }
  }, [
    testToRun,
    testSelectedEnvironmentId,
    navigate,
    handleTestEnvironmentSelect,
    recordTestRecentEnvironment,
    reportStartFailure,
  ])

  const handleTestRunDialogRun = useCallback(
    () => requestRun(startTestRun).catch(reportStartFailure),
    [requestRun, startTestRun, reportStartFailure],
  )

  const handleTestRunDialogCancel = useCallback(() => {
    setTestRunDialogOpen(false)
    setTestToRun(null)
    handleTestEnvironmentSelect(null)
  }, [handleTestEnvironmentSelect])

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
      setError(toFailureDetail(err).message)
    } finally {
      setExportLoading(false)
    }
  }, [exportTestIds, exportTestNames, setError])

  // --- Import handlers ---

  const handleImportOpen = useCallback(() => {
    setImportDialogOpen(true)
  }, [])

  const handleImportComplete = useCallback((result: ImportResult) => {
    // The dialog has already closed, so a failed reload reports on the list itself.
    loadData().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Could not reload the tests')
    })
    const { editingTestId, reset: resetWorkflow } = useWorkflowStore.getState()
    if (editingTestId) {
      const overwritten = result.imported.some(
        (t) => t.action === 'overwritten' && t.id === editingTestId
      )
      if (overwritten) {
        resetWorkflow()
      }
    }
  }, [loadData, setError])

  // --- Switch test dialog handlers ---

  const showOpenCanvas = useCallback(() => {
    // Return to whatever is open: a Function View keeps its ?viewFunction param
    // (the read-only guards depend on it); a Test returns to /workbench.
    const fvm = useWorkflowStore.getState().functionViewMode
    if (fvm) {
      void navigate(`/workbench?viewFunction=${fvm.functionId}&version=${fvm.version}`)
    } else {
      void navigate('/workbench')
    }
  }, [navigate])

  const handleViewPendingWorkflow = useCallback(() => {
    setSwitchTestDialogOpen(false)
    setPendingOpenTestId(null)
    showOpenCanvas()
  }, [showOpenCanvas, setSwitchTestDialogOpen, setPendingOpenTestId])

  /** The Function is published in the Workbench, whose publish window shows its Blocks and versions (VIEW-10). */
  const publishAndCreateNew = useCallback(() => {
    const targetTestId = pendingOpenTestId
    setSwitchTestDialogOpen(false)
    setPendingOpenTestId(null)
    const openNext = async (): Promise<void> => {
      if (!(await closeCanvas(toastError))) return
      useWorkflowStore.getState().reset()
      if (targetTestId) void navigate(`/workbench?editTest=${targetTestId}`)
      else void navigate('/tests', { state: NEW_TEST })
    }
    publishThen(openNext).catch(alreadyReported)
    showOpenCanvas()
  }, [navigate, showOpenCanvas, pendingOpenTestId, setSwitchTestDialogOpen, setPendingOpenTestId, toastError])

  const handleSaveAndCreateNew = useCallback(async () => {
    if (useWorkflowStore.getState().functionViewMode) {
      publishAndCreateNew()
      return
    }
    setIsSavingBeforeNewTest(true)
    try {
      const { editingTestId, editingTestName: storeName, reset } = useWorkflowStore.getState()

      if (editingTestId && storeName) {
        await saveOpenTest(editingTestId, storeName)
      }

      // The session clear comes first (see handleDiscardAndCreateNew): the save
      // is done, but the switch stops here while the old session is still there.
      if (!(await closeCanvas(toastError))) return

      const targetTestId = pendingOpenTestId
      setPendingOpenTestId(null)
      reset()
      setSwitchTestDialogOpen(false)

      if (targetTestId) {
        void navigate(`/workbench?editTest=${targetTestId}`)
      } else {
        setNewTestDialogOpen(true)
      }
    } catch (err) {
      console.error('Failed to save before creating new test:', err)
      setError(err instanceof Error ? err.message : 'Failed to save test')
    } finally {
      setIsSavingBeforeNewTest(false)
    }
  }, [publishAndCreateNew, navigate, pendingOpenTestId, setPendingOpenTestId, setSwitchTestDialogOpen, setNewTestDialogOpen, setError, toastError])

  const handleDiscardAndCreateNew = useCallback(async () => {
    // The session clear comes first: while it is still there, the Workbench
    // remount's session recovery restores it and re-fires the dialog, so the
    // discard neither drops the canvas nor moves on.
    if (!(await closeCanvas(toastError))) return

    const targetTestId = pendingOpenTestId
    setPendingOpenTestId(null)

    const { editingTestId, reset } = useWorkflowStore.getState()
    if (editingTestId) clearTestDraft(editingTestId)
    reset()
    setSwitchTestDialogOpen(false)

    if (targetTestId) {
      void navigate(`/workbench?editTest=${targetTestId}`)
    } else {
      setNewTestDialogOpen(true)
    }
  }, [navigate, pendingOpenTestId, setPendingOpenTestId, setSwitchTestDialogOpen, setNewTestDialogOpen, toastError])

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
    // Switch test
    editingTestName,
    isSavingBeforeNewTest,
    handleViewPendingWorkflow,
    handleSaveAndCreateNew,
    handleDiscardAndCreateNew,
  }
}
