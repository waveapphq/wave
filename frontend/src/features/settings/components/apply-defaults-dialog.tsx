/** Asks whether saved defaults also replace the options of the open Test or Function (REQ-4.7.17). */

import { ConfirmationDialog } from '@/components/ui/confirmation-dialog'
import { entitySubject, type EntityKind } from '@/features/workbench/common/canvas/dialogs/switch-entity'

export interface ApplyDefaultsDialogProps {
  isOpen: boolean
  /** The name is null for a Test never saved. */
  openEntity: { kind: EntityKind; name: string | null }
  onCancel: () => void
  onSaveOnly: () => void
  onSaveAndApply: () => void
}

export function ApplyDefaultsDialog({
  isOpen,
  openEntity: { kind, name },
  onCancel,
  onSaveOnly,
  onSaveAndApply,
}: Readonly<ApplyDefaultsDialogProps>) {
  return (
    <ConfirmationDialog
      isOpen={isOpen}
      variant="apply"
      title={`Apply to the Open ${kind === 'function' ? 'Function' : 'Test'}?`}
      description={`${entitySubject(kind, name)} is open in the Workbench. Applying replaces its current runtime and console options with the new defaults.`}
      confirmLabel="Save and Apply"
      secondaryAction={{ label: 'Save Only', onClick: onSaveOnly }}
      escapeCancels
      onClose={onCancel}
      onConfirm={onSaveAndApply}
    />
  )
}
