/**
 * Test CRUD Actions Hook - create/open, edit, delete, duplicate,
 * move-to-suite for individual and bulk test actions.
 */

import type React from 'react'
import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Test } from '@/features/tests/api/types'
import type { TestFormPayload } from '@/features/workbench/common/test-form'
import {
  deleteTest,
  cloneTest,
  batchDeleteTests,
  updateTestMetadata,
} from '@/features/tests/api/crud'
import { addTestToSuite, removeTestFromSuite } from '@/features/suites/api/crud'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { clearTestDraft } from '@/features/workbench/hooks/use-draft-persistence'
import { workbenchApi, type WorkbenchSessionResponse } from '@/features/workbench/api/workbench'
import { closeCanvas } from '@/features/workbench/lib/clear-session'
import { useToast } from '@/components/ui/toast'
import { toFailureDetail } from '@/lib/failure-detail'
import {
  bulkFailureMessage,
  refusedByIndex,
  refusedItems,
  refusedItemsMessage,
  type LandedSentence,
  type RefusedItem,
} from '@/lib/bulk-failure'
import { useSeenNames } from '@/hooks/use-data-table'
import { handleDeleteConflict } from '@/lib/delete-conflict-toast'

/** The session reads decide whether a gesture is safe; without them nothing starts. */
const SESSION_READ_FAILED = 'Could not read the workbench session'

const ADDED: LandedSentence = (done, total) => `Added ${done} of ${total} tests to the suite.`
const REMOVED: LandedSentence = (done, total) => `Removed ${done} of ${total} tests from the suite.`

interface TestCrudDeps {
  tests: Test[]
  selectedIds: string[]
  clearSelection: () => void
  setSelectionModeActive: React.Dispatch<React.SetStateAction<boolean>>
  loadData: () => Promise<void>
  setSwitchTestDialogOpen: React.Dispatch<React.SetStateAction<boolean>>
  /** Records whether a terminal execution session was the trigger for the
   *  switch dialog so the dialog can render the "Active Execution State"
   *  variant instead of the default "Unsaved Changes" variant. */
  setSwitchTestExecutionActive: React.Dispatch<React.SetStateAction<boolean>>
  setPendingOpenTestId: React.Dispatch<React.SetStateAction<string | null>>
  setNewTestDialogOpen: React.Dispatch<React.SetStateAction<boolean>>
  setRunningSession: React.Dispatch<React.SetStateAction<{ testName: string | null } | null>>
  /** Ephemeral-session artifact count feeding the switch dialog's file rows. */
  setSessionArtifactCount: React.Dispatch<React.SetStateAction<number>>
}

export function useTestCrud({
  tests,
  selectedIds,
  clearSelection,
  setSelectionModeActive,
  loadData,
  setSwitchTestDialogOpen,
  setSwitchTestExecutionActive,
  setPendingOpenTestId,
  setNewTestDialogOpen,
  setRunningSession,
  setSessionArtifactCount,
}: TestCrudDeps) {
  const navigate = useNavigate()
  const toastCtx = useToast()
  const nameOf = useSeenNames(tests)

  // Delete dialog state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [testToDelete, setTestToDelete] = useState<{ id: string; name: string } | null>(null)
  const [bulkDeleteDialogOpen, setBulkDeleteDialogOpen] = useState(false)

  // Edit dialog state
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [testToEdit, setTestToEdit] = useState<{ id: string; name: string } | null>(null)

  // Ephemeral sessions feed the dialog's file rows; tracked
  // sessions never produce a positive count (their artifacts persist).
  const updateSwitchDialogArtifactCount = useCallback(
    async (session: WorkbenchSessionResponse | null) => {
      if (!session || session.execution_id || session.parent_execution_id) {
        setSessionArtifactCount(0)
        return
      }
      const { items } = await workbenchApi.listSessionArtifacts()
      setSessionArtifactCount(items.length)
    },
    [setSessionArtifactCount]
  )

  const handleNewTest = useCallback((): void => {
    const startNewTest = async (): Promise<void> => {
      // Refuse to start a new test while a live execution is running -
      // resetting the workflow store and clearing the backend session would
      // silently kill the running test.
      const running = await workbenchApi.getRunningSession()
      if (running) {
        setRunningSession(running)
        return
      }

      const { isDirty, editingTestId, functionViewMode, reset } = useWorkflowStore.getState()
      // Confirm when the workbench has unsaved work OR any session whose run
      // state (and ephemeral artifacts) the new test would silently wipe.
      const session = await workbenchApi.getCurrentSession()
      if (isDirty || session) {
        setSwitchTestExecutionActive(!!session)
        await updateSwitchDialogArtifactCount(session)
        setSwitchTestDialogOpen(true)
        return
      }
      if (editingTestId || functionViewMode) {
        // The session clear comes first: while it is still there, a remount's
        // session recovery restores it and re-fires the unsaved-changes dialog,
        // so a new test must not be started on top of it.
        if (!(await closeCanvas(toastCtx.error))) return
        reset()
      }
      setNewTestDialogOpen(true)
    }

    startNewTest().catch((err: unknown) => {
      toastCtx.error(`${SESSION_READ_FAILED}: ${toFailureDetail(err).message}`, 'New Test Not Started')
    })
  }, [
    setSwitchTestDialogOpen,
    setSwitchTestExecutionActive,
    setNewTestDialogOpen,
    setRunningSession,
    updateSwitchDialogArtifactCount,
    toastCtx,
  ])

  const openInWorkbench = useCallback(
    async (testId: string) => {
      const { isDirty, editingTestId } = useWorkflowStore.getState()
      if (testId === editingTestId) {
        void navigate(`/workbench?editTest=${testId}`)
        return
      }

      const session = await workbenchApi.getCurrentSession()
      if (session && (session.status === 'running' || session.status === 'paused')) {
        setRunningSession({ testName: session.test_name ?? null })
        return
      }

      // Confirm switch when the workbench has unsaved work OR a terminal
      // execution session whose results would be discarded by the swap.
      // Without the session check the dialog still opens, but only after
      // the user has already navigated to /workbench - the workbench-side
      // ``?editTest=`` effect catches it on remount once session recovery
      // restores the terminal status.
      if (isDirty || session) {
        setPendingOpenTestId(testId)
        setSwitchTestExecutionActive(!!session)
        await updateSwitchDialogArtifactCount(session)
        setSwitchTestDialogOpen(true)
        return
      }
      void navigate(`/workbench?editTest=${testId}`)
    },
    [navigate, setSwitchTestDialogOpen, setSwitchTestExecutionActive, setPendingOpenTestId, setRunningSession, updateSwitchDialogArtifactCount]
  )

  const handleOpenInWorkbench = useCallback(
    (testId: string): void => {
      openInWorkbench(testId).catch((err: unknown) => {
        toastCtx.error(`${SESSION_READ_FAILED}: ${toFailureDetail(err).message}`, 'Test Not Opened')
      })
    },
    [openInWorkbench, toastCtx]
  )

  const handleEditTest = useCallback(
    (testId: string) => {
      const test = tests.find((t) => t.id === testId)
      setTestToEdit({ id: testId, name: test?.name ?? testId })
      setEditDialogOpen(true)
    },
    [tests]
  )

  const handleEditMetadataSave = useCallback(
    async (payload: TestFormPayload) => {
      await updateTestMetadata(payload.testId!, {
        name: payload.name,
        description: payload.description || undefined,
        tags: payload.tags,
      })
      const { editingTestId, setEditingTest } = useWorkflowStore.getState()
      if (payload.testId === editingTestId) {
        setEditingTest(payload.testId, payload.name)
      }
      await loadData()
    },
    [loadData]
  )

  const handleCloseEditDialog = useCallback(() => {
    setEditDialogOpen(false)
    setTestToEdit(null)
  }, [])

  const handleDeleteTest = useCallback(
    (testId: string) => {
      const test = tests.find((t) => t.id === testId)
      setTestToDelete({ id: testId, name: test?.name ?? testId })
      setDeleteDialogOpen(true)
    },
    [tests]
  )

  const confirmDeleteTest = useCallback((): void => {
    if (!testToDelete) return
    const target = testToDelete
    const removeTest = async (): Promise<void> => {
      try {
        await deleteTest(target.id)
        clearTestDraft(target.id)
        const { editingTestId, reset } = useWorkflowStore.getState()
        if (target.id === editingTestId) {
          await closeCanvas(toastCtx.error)
          reset()
        }
      } finally {
        setDeleteDialogOpen(false)
        setTestToDelete(null)
      }
      await loadData()
    }
    removeTest().catch((err: unknown) => {
      const handled = handleDeleteConflict({
        error: err,
        entityType: 'test',
        toast: toastCtx,
      })
      if (!handled) {
        console.error('Failed to delete test:', err)
        toastCtx.error(toFailureDetail(err).message, 'Delete Failed')
      }
    })
  }, [testToDelete, loadData, toastCtx])

  const handleDuplicateTest = useCallback(
    (testId: string): void => {
      const duplicate = async (): Promise<void> => {
        await cloneTest(testId)
        await loadData()
      }
      duplicate().catch((err: unknown) => {
        console.error('Failed to duplicate test:', err)
        toastCtx.error(toFailureDetail(err).message, 'Duplicate Failed')
      })
    },
    [loadData, toastCtx]
  )

  const handleAddToSuite = useCallback(
    (testId: string, suiteId: string): void => {
      const add = async (): Promise<void> => {
        await addTestToSuite(suiteId, testId)
        await loadData()
      }
      add().catch((err: unknown) => {
        console.error('Failed to add test to suite:', err)
        toastCtx.error(toFailureDetail(err).message, 'Add to Suite Failed')
      })
    },
    [loadData, toastCtx]
  )

  const handleRemoveFromSuite = useCallback(
    (testId: string, suiteId: string): void => {
      const remove = async (): Promise<void> => {
        await removeTestFromSuite(suiteId, testId)
        await loadData()
      }
      remove().catch((err: unknown) => {
        console.error('Failed to remove test from suite:', err)
        toastCtx.error(toFailureDetail(err).message, 'Remove from Suite Failed')
      })
    },
    [loadData, toastCtx]
  )

  const handleBulkDelete = useCallback(() => {
    if (selectedIds.length === 0) return
    setBulkDeleteDialogOpen(true)
  }, [selectedIds])

  const confirmBulkDelete = useCallback((): void => {
    if (selectedIds.length === 0) return
    const removeAll = async (): Promise<void> => {
      let refused: RefusedItem[]
      try {
        const { deleted, failed } = await batchDeleteTests(selectedIds)
        for (const id of deleted) clearTestDraft(id)
        const { editingTestId, reset } = useWorkflowStore.getState()
        // A refused test stays, and so do the open test and its edits unless it was deleted.
        if (editingTestId && deleted.includes(editingTestId)) {
          await closeCanvas(toastCtx.error)
          reset()
        }
        refused = refusedByIndex(selectedIds, failed, nameOf)
        clearSelection()
        setSelectionModeActive(false)
      } finally {
        setBulkDeleteDialogOpen(false)
      }
      await loadData()
      if (refused.length === 0) return
      const message = refusedItemsMessage(refused, selectedIds.length, { nouns: 'tests', done: 'deleted' })
      toastCtx.error(message, 'Delete Failed')
    }
    removeAll().catch((err: unknown) => {
      console.error('Failed to bulk delete:', err)
      toastCtx.error(toFailureDetail(err).message, 'Delete Failed')
    })
  }, [selectedIds, nameOf, loadData, clearSelection, setSelectionModeActive, toastCtx])

  // Every selected test is attempted, then the selection ends and the list reloads, so what landed is visible.
  const handleBulkDuplicate = useCallback(async (): Promise<void> => {
    const results = await Promise.allSettled(selectedIds.map((testId) => cloneTest(testId)))
    const refused = refusedItems(selectedIds, results, nameOf)
    if (refused.length > 0) {
      const message = refusedItemsMessage(refused, selectedIds.length, { nouns: 'tests', done: 'duplicated' })
      toastCtx.error(message, 'Duplicate Failed')
    }
    clearSelection()
    setSelectionModeActive(false)
    await loadData()
  }, [selectedIds, nameOf, loadData, clearSelection, setSelectionModeActive, toastCtx])

  const handleBulkAddToSuite = useCallback(
    (suiteId: string): void => {
      if (selectedIds.length === 0) return
      Promise.allSettled(selectedIds.map((id) => addTestToSuite(suiteId, id)))
        .then((results) => {
          const message = bulkFailureMessage(results, ADDED)
          if (message !== null) throw new Error(message)
          clearSelection()
          setSelectionModeActive(false)
        })
        .finally(loadData)
        .catch((err: unknown) => {
          toastCtx.error((err as Error).message, 'Add to Suite Failed')
        })
    },
    [selectedIds, loadData, clearSelection, setSelectionModeActive, toastCtx]
  )

  const handleBulkRemoveFromSuite = useCallback(
    (suiteId: string): void => {
      if (selectedIds.length === 0) return
      Promise.allSettled(selectedIds.map((id) => removeTestFromSuite(suiteId, id)))
        .then((results) => {
          const message = bulkFailureMessage(results, REMOVED)
          if (message !== null) throw new Error(message)
          clearSelection()
          setSelectionModeActive(false)
        })
        .finally(loadData)
        .catch((err: unknown) => {
          toastCtx.error((err as Error).message, 'Remove from Suite Failed')
        })
    },
    [selectedIds, loadData, clearSelection, setSelectionModeActive, toastCtx]
  )

  return {
    // New/Open
    handleNewTest,
    handleOpenInWorkbench,
    // Edit
    handleEditTest,
    handleEditMetadataSave,
    handleCloseEditDialog,
    editDialogOpen,
    testToEdit,
    // Delete
    handleDeleteTest,
    confirmDeleteTest,
    deleteDialogOpen,
    setDeleteDialogOpen,
    testToDelete,
    setTestToDelete,
    // Duplicate
    handleDuplicateTest,
    // Suite membership
    handleAddToSuite,
    handleRemoveFromSuite,
    // Bulk
    handleBulkDelete,
    confirmBulkDelete,
    bulkDeleteDialogOpen,
    setBulkDeleteDialogOpen,
    handleBulkDuplicate,
    handleBulkAddToSuite,
    handleBulkRemoveFromSuite,
  }
}
