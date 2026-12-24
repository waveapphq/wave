/** Asks before closing a Test or a Function drops its changes or the results of its last run (V-SAVE-02, V-CANVAS-04, VIEW-10). */

import { useCallback, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FileLossRows } from '@/components/shared/file-loss-rows'
import { UploadsInProgressCallout } from '@/components/shared/uploads-in-progress-callout'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { entitySubject, type EntityKind } from './switch-entity'

// ===========================================================================
// Types
// ===========================================================================

export interface CloseConfirmDialogProps {
  /** Whether the dialog is open */
  isOpen: boolean
  entityKind?: EntityKind
  /** The open Test's or Function's name; null for a Test never saved. */
  entityName: string | null
  /** Called when dialog should close (X button, Escape, backdrop) */
  onClose: () => void
  /** Called when user clicks "Save and Close" or, for a Function, "Publish and Close" */
  onSaveAndClose: () => void
  /** Called when user clicks "Discard and Close" or "Reset and Close" */
  onDiscardAndClose: () => void
  /** Called when user clicks "Discard and Stay" (revert, keep test open).
   *  When omitted the button is not rendered. */
  onDiscardAndStay?: () => void
  /** Whether a save operation is in progress */
  isSaving?: boolean
  /** Whether there are unsaved changes (dirty state) */
  isDirty?: boolean
  /** Whether there is active execution state (non-idle) */
  executionActive?: boolean
  /** Files of the last run that go; > 0 shows the file rows. */
  sessionArtifactCount?: number
  /** Test data files still arriving, named in the warning (TDATA-14). */
  uploadCount?: number
}

// ===========================================================================
// Component
// ===========================================================================

export function CloseConfirmDialog({
  isOpen,
  entityKind = 'test',
  entityName,
  onClose,
  onSaveAndClose,
  onDiscardAndClose,
  onDiscardAndStay,
  isSaving = false,
  isDirty = true,
  executionActive = false,
  sessionArtifactCount = 0,
  uploadCount = 0,
}: Readonly<CloseConfirmDialogProps>): ReactNode {
  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open && !isSaving) {
        onClose()
      }
    },
    [isSaving, onClose]
  )

  // Determine dialog content based on state combination
  const executionOnlyMode = executionActive && !isDirty
  // The 4-button footer (Cancel / Discard and Stay / Discard and Close /
  // Save and Close) needs a wider shell so Cancel does not overflow the edge.
  const wideFooter = !executionOnlyMode && Boolean(onDiscardAndStay)

  const isFunction = entityKind === 'function'
  const changes = isFunction ? 'unpublished changes' : 'unsaved changes'
  const subject = entitySubject(entityKind, entityName)
  let title = isFunction ? 'Unpublished Changes' : 'Unsaved Changes'
  let description = `${subject} has ${changes}.`
  if (executionOnlyMode) {
    title = 'Active Execution State'
    description = `Closing clears the results of the last run of ${entityName ? subject : subject.replace('This', 'this')}.`
  } else if (executionActive) {
    title = `${title} & Execution State`
    description = `${description} Closing also clears the results of its last run.`
  }

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent
        className={wideFooter ? 'max-w-2xl' : 'max-w-xl'}
        hideCloseButton
        preventCloseOnClickOutside
      >
        <DialogHeader className="flex-row items-center gap-3 space-y-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-warning/10">
            <AlertTriangle className="h-5 w-5 text-warning" aria-hidden="true" />
          </div>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <DialogDescription>{description}</DialogDescription>

        <FileLossRows count={sessionArtifactCount} />
        <UploadsInProgressCallout count={uploadCount} />

        <DialogFooter className="gap-3 sm:space-x-0">
          <Button
            type="button"
            variant="outline"
            className="whitespace-nowrap"
            onClick={onClose}
            disabled={isSaving}
          >
            Cancel
          </Button>
          {executionOnlyMode ? (
            <Button
              type="button"
              className="whitespace-nowrap"
              onClick={onDiscardAndClose}
              disabled={isSaving}
            >
              Reset and Close
            </Button>
          ) : (
            <>
              {onDiscardAndStay ? (
                <Button
                  type="button"
                  variant="outline"
                  className="whitespace-nowrap"
                  onClick={onDiscardAndStay}
                  disabled={isSaving}
                >
                  Discard and Stay
                </Button>
              ) : null}
              <Button
                type="button"
                variant="destructive"
                className="whitespace-nowrap"
                onClick={onDiscardAndClose}
                disabled={isSaving}
              >
                Discard and Close
              </Button>
              <Button
                type="button"
                className="whitespace-nowrap"
                onClick={onSaveAndClose}
                loading={isSaving}
              >
                {isFunction ? 'Publish and Close' : 'Save and Close'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
