/**
 * Workbench Dialogs - All dialog components rendered by the WorkbenchContainer
 *
 * Extracted to keep the main container file focused on layout and hook wiring.
 */

import { useMemo, useRef, useState, type ReactNode } from 'react'
import { CloseConfirmDialog } from '@/features/workbench/common/canvas/dialogs/close-confirm-dialog'
import { SwitchTestConfirmDialog } from '@/features/workbench/common/canvas/dialogs/switch-test-dialog'
import { TestFormDialog } from '@/features/workbench/common/test-form'
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog'
import { SessionArtifactLossCallout } from '@/components/shared/session-artifact-loss-callout'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { AlertTriangle } from 'lucide-react'
import type { DeletedTestInfo } from '@/features/workbench/stores/deleted-test-store'
import {
  ValidationErrorDialog,
  type ValidationError,
  type ValidationDialogMode,
} from '@/features/workbench/common/canvas/dialogs/validation-error-dialog'
import type { TestFormPayload, WorkflowData } from '@/features/workbench/common/test-form'
import { alreadyReported } from '@/features/workbench/lib/already-reported'
import { keepDeletedTestOnCanvas } from '@/features/workbench/live/deleted-test-dismiss'
import { EditModeNotice, FunctionViewLeaveNotice } from '@/features/workbench/live/edit-mode-notice'

interface WorkbenchDialogsProps {
  // Save Test Dialog
  showSaveDialog: boolean
  onCloseSaveDialog: () => void
  onSaveTest: (payload: TestFormPayload) => Promise<void>
  saveMode: 'create' | 'edit' | 'edit-metadata'
  saveWorkflowData?: WorkflowData
  saveTestId?: string
  saveInitialValues?: { name: string }

  // Close Confirm Dialog
  showCloseConfirmDialog: boolean
  onCloseConfirmDialog: () => void
  onSaveAndClose: () => Promise<void>
  onDiscardAndClose: () => void
  /** Revert to saved + keep the test open. */
  onDiscardAndStay: () => Promise<void>
  isSaving: boolean
  isDirty: boolean
  executionActive: boolean

  // Session artifact warn-on-wipe (0 for tracked sessions)
  sessionArtifactCount: number
  /** Test data files still arriving; the close and switch warnings name them. */
  uploadCount: number

  // Artifact-guarded Reset confirmation
  showResetConfirmDialog: boolean
  onCancelResetConfirm: () => void
  onConfirmReset: () => void

  // Edit-mode close nag (OK-only)
  showEditModeNag: boolean
  onCloseEditModeNag: () => void

  // Leaving a library View that holds an edit-mode draft (OK-only)
  showFunctionViewLeaveNotice: boolean
  onAcknowledgeFunctionViewLeave: () => void
  onCancelFunctionViewLeave: () => void

  // Switch Test Dialog
  showSwitchTestDialog: boolean
  switchEntityKind?: 'test' | 'function'
  currentTestName: string | null
  onViewPendingWorkflow: () => void
  onSaveAndSwitch: () => Promise<void>
  onDiscardAndSwitch: () => void
  isRunning: boolean

  // Variable Delete Confirm
  pendingDeleteVarId: string | null
  pendingDeleteVarName: string
  pendingDeleteDescription: string
  onCloseDeleteVar: () => void
  onConfirmDeleteVar: () => void

  // Edit Metadata Dialog
  editingTestId: string | null
  editingTestName: string | null
  showEditMetadataDialog: boolean
  onCloseEditMetadata: () => void
  onSaveMetadata: (payload: TestFormPayload) => Promise<void>

  // Deleted Test Detection
  deletedTestInfo: DeletedTestInfo | null
  onDismissDeletedTest: () => void

  // A saved test's draft that started from an older saved version
  newerSavedVersionName?: string | null
  onKeepSavedVersion?: () => void
  onRestoreDraftEdits?: () => void

  // Validation Error Dialog
  showValidationErrorDialog: boolean
  validationFatal: boolean
  validationErrors: ValidationError[]
  validationMode: ValidationDialogMode
  isFixingTest: boolean
  onValidationClose: () => void
  onFixAll?: () => Promise<void>
  onDeleteFatalTest?: () => Promise<void>
  onNavigateToIssue?: (error: ValidationError, depthIndex?: number) => void
}

export function WorkbenchDialogs(props: Readonly<WorkbenchDialogsProps>): ReactNode {
  // Each dialog action reports its own failure; these start it from a prop the
  // dialogs declare as returning nothing.
  const { onFixAll, onDeleteFatalTest } = props
  return (
    <>
      {/* Save Test Dialog */}
      <TestFormDialog
        isOpen={props.showSaveDialog}
        onClose={props.onCloseSaveDialog}
        onSave={props.onSaveTest}
        mode={props.saveMode}
        workflowData={props.saveWorkflowData}
        testId={props.saveTestId}
        initialValues={props.saveInitialValues}
      />

      {/* Close Confirmation Dialog */}
      <CloseConfirmDialog
        isOpen={props.showCloseConfirmDialog}
        onClose={props.onCloseConfirmDialog}
        onSaveAndClose={() => { props.onSaveAndClose().catch(alreadyReported) }}
        onDiscardAndClose={props.onDiscardAndClose}
        onDiscardAndStay={() => { props.onDiscardAndStay().catch(alreadyReported) }}
        isSaving={props.isSaving}
        isDirty={props.isDirty}
        executionActive={props.executionActive}
        sessionArtifactCount={props.sessionArtifactCount}
        uploadCount={props.uploadCount}
      />

      {/* Switch Test Confirmation Dialog */}
      <SwitchTestConfirmDialog
        isOpen={props.showSwitchTestDialog}
        entityKind={props.switchEntityKind}
        currentTestName={props.currentTestName}
        onViewPendingWorkflow={props.onViewPendingWorkflow}
        onSaveAndSwitch={() => { props.onSaveAndSwitch().catch(alreadyReported) }}
        onDiscardAndSwitch={props.onDiscardAndSwitch}
        isSaving={props.isSaving}
        isDirty={props.isDirty}
        executionActive={props.executionActive}
        isRunning={props.isRunning}
        sessionArtifactCount={props.sessionArtifactCount}
        uploadCount={props.uploadCount}
      />

      {/* Artifact-guarded Reset confirmation (only opens when artifacts exist) */}
      <ConfirmationDialog
        isOpen={props.showResetConfirmDialog}
        onClose={props.onCancelResetConfirm}
        onConfirm={props.onConfirmReset}
        variant="reset"
        title="Reset Session?"
        description="Resetting clears the run state from the canvas and empties the console."
        confirmLabel="Reset"
      >
        <div className="mb-6">
          <SessionArtifactLossCallout count={props.sessionArtifactCount} />
        </div>
      </ConfirmationDialog>

      {/* Variable / input / output delete confirmation. Always fires - the
          description carries the "permanently removed" / "references will
          become unresolved" copy and `itemName` drives the dialog title
          (`Delete "<name>"?`) to match suite / profile delete UX. */}
      <ConfirmationDialog
        isOpen={props.pendingDeleteVarId !== null}
        onClose={props.onCloseDeleteVar}
        onConfirm={props.onConfirmDeleteVar}
        variant="delete"
        itemName={props.pendingDeleteVarName || undefined}
        description={props.pendingDeleteDescription}
        confirmLabel="Delete"
      />

      {/* Edit Test Metadata Dialog */}
      {props.editingTestId && props.editingTestName && (
        <TestFormDialog
          isOpen={props.showEditMetadataDialog}
          onClose={props.onCloseEditMetadata}
          onSave={props.onSaveMetadata}
          mode="edit-metadata"
          testId={props.editingTestId}
          initialValues={{ name: props.editingTestName }}
        />
      )}

      <DeletedTestDialog
        info={props.deletedTestInfo}
        isDirty={props.isDirty}
        workflowData={props.saveWorkflowData}
        onDismiss={props.onDismissDeletedTest}
        onSaveAsNew={props.onSaveTest}
      />

      <SavedVersionNewerDialog
        testName={props.newerSavedVersionName ?? null}
        onKeepSavedVersion={props.onKeepSavedVersion}
        onRestoreDraftEdits={props.onRestoreDraftEdits}
      />

      {/* Edit-mode close nag: OK-only, non-blocking. */}
      <EditModeNotice
        open={props.showEditModeNag}
        testId="edit-mode-nag-modal"
        title="Functions still in edit mode"
        onAcknowledge={props.onCloseEditModeNag}
      >
        One or more Shared Functions were left in edit mode. Their changes are
        not published, and those instances stay unlinked from the shared library
        until you publish or drop the changes.
      </EditModeNotice>

      <FunctionViewLeaveNotice
        open={props.showFunctionViewLeaveNotice}
        onAcknowledge={props.onAcknowledgeFunctionViewLeave}
        onCancel={props.onCancelFunctionViewLeave}
      />

      {/* Validation Error Dialog */}
      <ValidationErrorDialog
        isOpen={props.showValidationErrorDialog}
        fatal={props.validationFatal}
        errors={props.validationErrors}
        onClose={props.onValidationClose}
        onFixAll={onFixAll && (() => { onFixAll().catch(alreadyReported) })}
        onDeleteTest={onDeleteFatalTest && (() => { onDeleteFatalTest().catch(alreadyReported) })}
        isFixing={props.isFixingTest}
        mode={props.validationMode}
        onNavigateToIssue={props.onNavigateToIssue}
      />
    </>
  )
}

interface DeletedTestDialogProps {
  info: DeletedTestInfo | null
  isDirty: boolean
  workflowData?: WorkflowData
  onDismiss: () => void
  onSaveAsNew: (payload: TestFormPayload) => Promise<void>
}

/** The "Test not found" dialog; a clean canvas only closes (REQ-5.2.1.22). */
function DeletedTestDialog({ info, isDirty, workflowData, onDismiss, onSaveAsNew }: Readonly<DeletedTestDialogProps>): ReactNode {
  // The deleted test's name the New Test dialog starts with, while it is open.
  const [saveAsNewName, setSaveAsNewName] = useState<string | null>(null)
  // The report already answered by keeping the work, until a new one arrives.
  const [answered, setAnswered] = useState<DeletedTestInfo | null>(null)
  const saveAsNewRef = useRef<HTMLButtonElement>(null)
  // A stable object: the form starts over, clearing its error line, whenever its start values change.
  const saveAsNewValues = useMemo(() => ({ name: saveAsNewName ?? '' }), [saveAsNewName])
  const testName = info?.testName ? ` "${info.testName}"` : ''

  const keepOnCanvas = () => {
    setAnswered(info)
    keepDeletedTestOnCanvas()
  }

  const handleSaveAsNew = () => {
    const name = info?.testName ?? ''
    // The work becomes an unbound draft first, so a canceled save leaves it on the canvas.
    keepOnCanvas()
    setSaveAsNewName(name)
  }

  return (
    <>
      <Dialog
        open={info !== null && info !== answered}
        onOpenChange={(open) => {
          // Escape and the backdrop keep the work on canvas; a clean canvas keeps the dialog up.
          if (!open && isDirty) keepOnCanvas()
        }}
      >
        <DialogContent
          data-testid="deleted-test-modal"
          hideCloseButton
          onOpenAutoFocus={(event) => {
            if (!isDirty) return
            event.preventDefault()
            saveAsNewRef.current?.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" aria-hidden="true" />
              Test not found
            </DialogTitle>
            <DialogDescription className="break-words [overflow-wrap:anywhere]">
              {isDirty
                ? `The test${testName} is no longer on the server, so your changes cannot be saved to it. Save them as a new test, keep them on the canvas as a draft, or discard them.`
                : `The test${testName} is no longer on the server. Close clears the canvas and starts a new draft.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            {isDirty ? (
              <>
                <Button variant="destructive" onClick={onDismiss}>
                  Discard changes
                </Button>
                <Button variant="secondary" onClick={keepOnCanvas}>
                  Keep on canvas
                </Button>
                <Button ref={saveAsNewRef} variant="default" onClick={handleSaveAsNew}>
                  Save as new test
                </Button>
              </>
            ) : (
              <Button variant="default" onClick={onDismiss}>
                Close
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {saveAsNewName !== null && (
        <TestFormDialog
          isOpen
          onClose={() => setSaveAsNewName(null)}
          onSave={onSaveAsNew}
          mode="create"
          workflowData={workflowData}
          initialValues={saveAsNewValues}
        />
      )}
    </>
  )
}

interface SavedVersionNewerDialogProps {
  testName: string | null
  onKeepSavedVersion?: () => void
  onRestoreDraftEdits?: () => void
}

/** Asked once when a refresh finds unsaved edits of a test that was saved again since (REQ-5.2.1.22). */
function SavedVersionNewerDialog({ testName, onKeepSavedVersion, onRestoreDraftEdits }: Readonly<SavedVersionNewerDialogProps>): ReactNode {
  const restoreRef = useRef<HTMLButtonElement>(null)
  // Both answers clear the name as the dialog closes; the fading body keeps the last one.
  const [shownName, setShownName] = useState(testName)
  if (testName !== null && testName !== shownName) setShownName(testName)
  return (
    <Dialog
      open={testName !== null}
      onOpenChange={(open) => {
        // Escape and the backdrop keep the saved version.
        if (!open) onKeepSavedVersion?.()
      }}
    >
      <DialogContent
        data-testid="saved-version-newer-modal"
        className="max-w-xl"
        hideCloseButton
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          restoreRef.current?.focus()
        }}
      >
        <DialogHeader className="flex-row items-center gap-3 space-y-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-warning/10">
            <AlertTriangle className="h-5 w-5 text-warning" aria-hidden="true" />
          </div>
          <DialogTitle>Saved version is newer</DialogTitle>
        </DialogHeader>
        <DialogDescription className="break-words [overflow-wrap:anywhere]">
          {`"${shownName}" was saved again after your last edits. Restore your edits on the canvas, or keep the saved version and drop your edits.`}
        </DialogDescription>
        <DialogFooter className="gap-3 sm:space-x-0">
          <Button variant="secondary" className="whitespace-nowrap" onClick={onKeepSavedVersion}>
            Keep saved version
          </Button>
          <Button ref={restoreRef} variant="default" className="whitespace-nowrap" onClick={onRestoreDraftEdits}>
            Restore my edits
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
