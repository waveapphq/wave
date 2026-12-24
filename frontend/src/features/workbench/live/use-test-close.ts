/** The ways out of the open Test or Function: Close, and opening something else over it (REQ-5.2.1.23, VIEW-10). */

import { useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { useToast } from '@/components/ui/toast'
import type {
  ValidationError,
  ValidationDialogMode,
} from '@/features/workbench/common/canvas/dialogs/validation-error-dialog'
import { handleSaveError, saveOpenTest } from './save-utils'
import { clearTestDraft } from '@/features/workbench/hooks/use-draft-persistence'
import type { LoadTestOptions } from './use-load-test'
import { publishThen } from '@/features/workbench/lib/publish-then'
import { alreadyReported } from '@/features/workbench/lib/already-reported'
import { CANVAS_FIT_PADDING } from '@/features/workbench/common/canvas/workflow-canvas/use-canvas-fitview'

export interface TestCloseResult {
  // Dialog state
  showCloseConfirmDialog: boolean
  setShowCloseConfirmDialog: (show: boolean) => void
  showSwitchTestDialog: boolean
  setShowSwitchTestDialog: (show: boolean) => void
  // Edit-mode close nag (OK-only)
  showEditModeNag: boolean
  setShowEditModeNag: (show: boolean) => void

  // Handlers
  handleClose: () => void
  handleSaveAndClose: () => Promise<void>
  handleDiscardAndClose: () => void
  /** Revert to the saved state and keep the test open. */
  handleDiscardAndStay: () => Promise<void>
  /** Dismiss the OK-only edit-mode nag. */
  handleCloseEditModeNag: () => void
  handleCloseConfirmDialog: () => void
  handleSwitchTestSave: () => Promise<void>
  handleSwitchTestDiscard: () => void
  handleViewPendingWorkflow: () => void
}

export interface UseTestCloseParams {
  executionActive: boolean
  /** Fired right before a close actually resets the canvas (not on cancel). */
  onCanvasClosed?: () => void
  pendingEditTestId: string | null
  setPendingEditTestId: (id: string | null) => void
  loadTest: (testId: string, options?: LoadTestOptions) => Promise<void>
  clearDraft: () => void
  resetWorkbenchRun: () => void
  setIsDirectSaving: (saving: boolean) => void
  saveAndCloseModeRef: React.RefObject<boolean>
  setShowSaveDialog: (show: boolean) => void
  setValidationErrors: (errors: ValidationError[]) => void
  setValidationFatal: (fatal: boolean) => void
  setValidationMode: (mode: ValidationDialogMode) => void
  setShowValidationErrorDialog: (show: boolean) => void
  /** The tab only watches another one's canvas, so leaving it clears nothing on the server. */
  isMirroring?: boolean
}

export function useTestClose(params: UseTestCloseParams): TestCloseResult {
  const {
    executionActive,
    onCanvasClosed,
    pendingEditTestId,
    setPendingEditTestId,
    loadTest,
    clearDraft,
    resetWorkbenchRun,
    setIsDirectSaving,
    saveAndCloseModeRef,
    setShowSaveDialog,
    setValidationErrors,
    setValidationFatal,
    setValidationMode,
    setShowValidationErrorDialog,
    isMirroring = false,
  } = params
  const navigate = useNavigate()

  const isDirty = useWorkflowStore((state) => state.isDirty)
  const hasDirtySheets = useWorkflowStore((state) => state.dirtyConfigNodeIds.length > 0)
  const reset = useWorkflowStore((state) => state.reset)
  const setPulseValidationNodeIds = useWorkflowStore((state) => state.setPulseValidationNodeIds)
  const requestFitView = useWorkflowStore((state) => state.requestFitView)
  const editingTestId = useWorkflowStore((state) => state.editingTestId)
  const editingTestName = useWorkflowStore((state) => state.editingTestName)
  const clearEditingTest = useWorkflowStore((state) => state.clearEditingTest)
  const functionViewMode = useWorkflowStore((state) => state.functionViewMode)
  const hasEditModeNodes = useWorkflowStore((state) => state.hasEditModeNodes)
  const { error: toastError } = useToast()

  const [showCloseConfirmDialog, setShowCloseConfirmDialog] = useState(false)
  const [showSwitchTestDialog, setShowSwitchTestDialog] = useState(false)
  // OK-only nag shown before a close proceeds when a Function is still in
  // edit mode (non-blocking - the close continues on OK).
  const [showEditModeNag, setShowEditModeNag] = useState(false)

  // Final canvas reset for a close - after the nag is acknowledged, or directly
  // when no Function is in edit mode. The draft is cleared by the caller.
  const finalizeCloseReset = useCallback(
    function finalizeCloseReset() {
      onCanvasClosed?.()
      reset()
      clearEditingTest()
      requestFitView({ padding: CANVAS_FIT_PADDING, duration: 0 })
      // The address still names the Function, which would open it again.
      if (functionViewMode) void navigate('/workbench')
    },
    [onCanvasClosed, reset, clearEditingTest, requestFitView, functionViewMode, navigate]
  )

  // Handle Close button click
  const handleClose = useCallback(
    function handleCloseClick() {
      // Dirty / running / dirty config sheets: the confirm dialog
      // decides first; the nag (if any) fires from the chosen close action
      // so it is skipped on Discard.
      if (isDirty || executionActive || hasDirtySheets) {
        setShowCloseConfirmDialog(true)
        return
      }
      // Clean close: a Function of a Test left in edit mode asks before the canvas goes.
      clearDraft()
      if (!isMirroring) resetWorkbenchRun()
      if (!functionViewMode && hasEditModeNodes()) {
        setShowEditModeNag(true)
        return
      }
      finalizeCloseReset()
    },
    [functionViewMode, isDirty, executionActive, hasDirtySheets, clearDraft, isMirroring, resetWorkbenchRun, hasEditModeNodes, finalizeCloseReset]
  )

  // Shared direct-save path used by both Save-and-Close and Save-and-Switch.
  // If there is no editing test (untitled draft), routes to the save dialog
  // instead. After a successful save the helper either loads the pending
  // test (if one was queued) or invokes the caller-supplied `onAfterSave`.
  // Both callers report a failure the same way: the validation dialog when the
  // server named the offending elements, a toast otherwise.
  const performDirectSaveOrShowDialog = useCallback(
    async function performDirectSave(
      onAfterSaveWithoutPending: (() => void) | null,
    ): Promise<void> {
      if (!editingTestId || !editingTestName) {
        saveAndCloseModeRef.current = true
        setShowSaveDialog(true)
        return
      }
      setIsDirectSaving(true)
      try {
        await saveOpenTest(editingTestId, editingTestName)
        setPulseValidationNodeIds([])
        clearDraft()
        resetWorkbenchRun()

        if (pendingEditTestId) {
          const testIdToLoad = pendingEditTestId
          setPendingEditTestId(null)
          loadTest(testIdToLoad).catch(alreadyReported)
        } else if (onAfterSaveWithoutPending) {
          onAfterSaveWithoutPending()
        }
      } catch (err: unknown) {
        handleSaveError(err, { error: toastError }, {
          setValidationErrors,
          setValidationFatal,
          setValidationMode,
          setShowValidationErrorDialog,
        })
      } finally {
        setIsDirectSaving(false)
      }
    },
    [editingTestId, editingTestName, clearDraft, resetWorkbenchRun, pendingEditTestId, loadTest, setPulseValidationNodeIds, setIsDirectSaving, saveAndCloseModeRef, setShowSaveDialog, setPendingEditTestId, toastError, setValidationErrors, setValidationFatal, setValidationMode, setShowValidationErrorDialog]
  )

  /** Drops the canvas with its changes and its run, then opens what waits, if anything. */
  const dropCanvas = useCallback(
    function dropCanvas(): boolean {
      clearDraft()
      // A page load shows no edits yet, so the window never named them: their draft stays.
      if (editingTestId && isDirty) clearTestDraft(editingTestId)
      reset()
      resetWorkbenchRun()
      if (!pendingEditTestId) {
        requestFitView({ padding: CANVAS_FIT_PADDING, duration: 0 })
        return false
      }
      setPendingEditTestId(null)
      loadTest(pendingEditTestId).catch(alreadyReported)
      return true
    },
    [clearDraft, editingTestId, isDirty, reset, resetWorkbenchRun, pendingEditTestId, setPendingEditTestId, loadTest, requestFitView]
  )

  const closeWithoutSaving = useCallback(
    function closeWithoutSaving() {
      onCanvasClosed?.()
      const opensNext = dropCanvas()
      clearEditingTest()
      if (functionViewMode && !opensNext) void navigate('/workbench')
    },
    [onCanvasClosed, dropCanvas, clearEditingTest, functionViewMode, navigate]
  )

  // Handle "Save and Close" from close confirm dialog
  const handleSaveAndClose = useCallback(
    async function saveAndClose() {
      setShowCloseConfirmDialog(false)
      if (functionViewMode) {
        publishThen(closeWithoutSaving).catch(alreadyReported)
        return
      }
      // Captured before the save resets the canvas: a saved edit-mode
      // Function persists, so nag before the reset; otherwise reset now.
      const hadEditMode = hasEditModeNodes()
      await performDirectSaveOrShowDialog(() => {
        if (hadEditMode) {
          setShowEditModeNag(true)
        } else {
          finalizeCloseReset()
        }
      })
    },
    [functionViewMode, closeWithoutSaving, performDirectSaveOrShowDialog, hasEditModeNodes, finalizeCloseReset]
  )

  // Handle "Discard and Close"
  const handleDiscardAndClose = useCallback(
    function discardAndClose() {
      setShowCloseConfirmDialog(false)
      closeWithoutSaving()
    },
    [closeWithoutSaving]
  )

  // "Discard and Stay" reloads the saved test through the open path, variables included; breakpoints stay while the test is open.
  const handleDiscardAndStay = useCallback(
    async function discardAndStay() {
      setShowCloseConfirmDialog(false)
      if (functionViewMode) {
        useWorkflowStore.getState().revertFunctionView()
        return
      }
      if (!editingTestId) return
      clearTestDraft(editingTestId)
      await loadTest(editingTestId, { blockLabel: 'saved test', keepBreakpoints: true }).catch(alreadyReported)
    },
    [functionViewMode, editingTestId, loadTest]
  )

  // Close confirm dialog (Cancel)
  const handleCloseConfirmDialog = useCallback(function closeConfirmDialog() {
    setShowCloseConfirmDialog(false)
    setPendingEditTestId(null)
  }, [setPendingEditTestId])

  // Acknowledge the OK-only edit-mode nag, then finalize the close.
  const handleCloseEditModeNag = useCallback(() => {
    setShowEditModeNag(false)
    finalizeCloseReset()
  }, [finalizeCloseReset])

  // Switch Test Dialog handlers
  // No test waiting: a View named in the URL then boots over this blank canvas.
  const leaveForBlankCanvas = useCallback(
    function leaveForBlankCanvas() {
      reset()
      requestFitView({ padding: CANVAS_FIT_PADDING, duration: 0 })
    },
    [reset, requestFitView]
  )

  const handleSwitchTestSave = useCallback(
    async function saveAndSwitch() {
      setShowSwitchTestDialog(false)
      if (functionViewMode) {
        publishThen(() => {
          dropCanvas()
        }).catch(alreadyReported)
        return
      }
      await performDirectSaveOrShowDialog(leaveForBlankCanvas)
    },
    [functionViewMode, dropCanvas, performDirectSaveOrShowDialog, leaveForBlankCanvas]
  )

  const handleSwitchTestDiscard = useCallback(
    function discardAndSwitch() {
      setShowSwitchTestDialog(false)
      dropCanvas()
    },
    [dropCanvas]
  )

  const handleViewPendingWorkflow = useCallback(
    function viewPendingWorkflow() {
      setShowSwitchTestDialog(false)
      setPendingEditTestId(null)
      // Restore the open entity's URL. A Function View keeps its ?viewFunction
      // param (the read-only guards depend on it); a Test returns to /workbench.
      if (functionViewMode) {
        void navigate(`/workbench?viewFunction=${functionViewMode.functionId}&version=${functionViewMode.version}`)
      } else {
        void navigate('/workbench')
      }
    },
    [navigate, setPendingEditTestId, functionViewMode]
  )

  return {
    showCloseConfirmDialog,
    setShowCloseConfirmDialog,
    showSwitchTestDialog,
    setShowSwitchTestDialog,
    showEditModeNag,
    setShowEditModeNag,
    handleClose,
    handleSaveAndClose,
    handleDiscardAndClose,
    handleDiscardAndStay,
    handleCloseEditModeNag,
    handleCloseConfirmDialog,
    handleSwitchTestSave,
    handleSwitchTestDiscard,
    handleViewPendingWorkflow,
  }
}
