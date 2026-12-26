/**
 * ExecutionsBulkActions Component
 *
 * Bulk action dropdown for selected executions (Export + Delete). Delete is
 * gated behind a confirmation warning that the removal also permanently
 * deletes the executions' artifacts and reports.
 */

import { useState } from 'react'
import { BulkActionMenuItems, BulkActionsDropdown } from '@/components/shared/actions/bulk-actions-dropdown'
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog'

export interface ExecutionsBulkActionsProps {
  selectedCount: number
  totalCount: number
  selectionModeActive: boolean
  onExport: () => void
  onDelete: () => void
  onEnterSelectionMode: () => void
  onExitSelectionMode: () => void
}

export function ExecutionsBulkActions({
  selectedCount,
  totalCount,
  selectionModeActive,
  onExport,
  onDelete,
  onEnterSelectionMode,
  onExitSelectionMode,
}: Readonly<ExecutionsBulkActionsProps>) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const isDisabled = selectedCount === 0
  const isAllSelected = selectedCount === totalCount && totalCount > 0

  const selectionLabel = isAllSelected
    ? `All ${selectedCount} selected`
    : `${selectedCount} selected`

  const noun = selectedCount === 1 ? 'execution' : 'executions'

  return (
    <BulkActionsDropdown
      selectedCount={selectedCount}
      selectionModeActive={selectionModeActive}
      selectionLabel={selectionLabel}
      onEnterSelectionMode={onEnterSelectionMode}
      onExitSelectionMode={onExitSelectionMode}
      extraContent={
        <ConfirmationDialog
          isOpen={confirmOpen}
          onClose={() => setConfirmOpen(false)}
          onConfirm={() => {
            setConfirmOpen(false)
            onDelete()
          }}
          variant="delete"
          title={`Delete ${selectedCount} ${noun}?`}
          description={`This permanently removes ${selectedCount} ${noun} and all of their artifacts and reports. This action cannot be undone.`}
          confirmLabel="Delete"
        />
      }
    >
      <BulkActionMenuItems isDisabled={isDisabled} onExport={onExport} onDelete={() => setConfirmOpen(true)} />
    </BulkActionsDropdown>
  )
}
