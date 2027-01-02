/** Asks before a run deletes the files of the last one (ARTIF-17). */

import { useRef, useState } from 'react'
import { FileLossRows } from '@/components/shared/file-loss-rows'
import { Checkbox } from '@/components/ui/checkbox'
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog'
import type { EntityKind } from './switch-entity'

export interface ReplaceFilesDialogProps {
  isOpen: boolean
  action: 'run' | 'debug'
  /** What is open in the Workbench, whose files go. */
  entityKind: EntityKind
  fileCount: number
  onCancel: () => void
  /** `skipNext`: the runs that follow delete without asking until the canvas closes. */
  onConfirm: (skipNext: boolean) => void
}

/** The box of a window that asks before a run: how long its answer holds stands in its text. */
export function DontAskAgainBox({
  entityKind,
  checked,
  onChange,
}: Readonly<{ entityKind: EntityKind; checked: boolean; onChange: (checked: boolean) => void }>) {
  return (
    <label className="mt-4 flex cursor-pointer items-center gap-2 text-left">
      <Checkbox checked={checked} onCheckedChange={(next) => onChange(next === true)} />
      <span className="text-sm">
        Don&apos;t ask again until this {entityKind === 'function' ? 'Function' : 'Test'} is closed
      </span>
    </label>
  )
}

/** The question window calls onClose after a confirm too; only a close with no answer is a Cancel. */
export function useAnswerOnce(onCancel: () => void): { confirm: (answer: () => void) => void; close: () => void } {
  const answered = useRef(false)
  return {
    confirm: (answer) => {
      answered.current = true
      answer()
    },
    close: () => {
      if (!answered.current) onCancel()
    },
  }
}

export function ReplaceFilesDialog(props: Readonly<ReplaceFilesDialogProps>) {
  // Mounted per opening, so the box starts empty each time.
  return props.isOpen ? <OpenDialog {...props} /> : null
}

function OpenDialog({ action, entityKind, fileCount, onCancel, onConfirm }: Readonly<ReplaceFilesDialogProps>) {
  const [skipNext, setSkipNext] = useState(false)
  const { confirm, close } = useAnswerOnce(onCancel)
  return (
    <ConfirmationDialog
      isOpen
      onClose={close}
      onConfirm={() => confirm(() => onConfirm(skipNext))}
      variant="replace-files"
      title="Delete the Last Run's Files?"
      confirmLabel={action === 'debug' ? 'Debug' : 'Run'}
    >
      <div className="mb-6">
        <FileLossRows count={fileCount} />
        <DontAskAgainBox entityKind={entityKind} checked={skipNext} onChange={setSkipNext} />
      </div>
    </ConfirmationDialog>
  )
}
