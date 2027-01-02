/** What a reset clears, picked for the Reset button and for a run with Reset State on Run on (REQ-5.2.1.23). */

import { useState, type ReactNode } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog'
import { Separator } from '@/components/ui/separator'
import type { ResetChoices } from '@/features/workbench/stores/canvas-options-store'
import { countText } from '@/lib/pluralize'
import { cn } from '@/lib/utils'
import { DontAskAgainBox, useAnswerOnce } from './replace-files-dialog'
import type { EntityKind } from './switch-entity'

export type ResetTrigger = 'reset' | 'run' | 'debug'

const CONFIRM_LABELS: Record<ResetTrigger, string> = {
  reset: 'Reset',
  run: 'Reset and Run',
  debug: 'Reset and Debug',
}

const FIRST_CHOICES: ResetChoices = { consoleLogs: true, variableValues: true, inputValues: false, files: true }

export interface ResetSessionDialogProps {
  isOpen: boolean
  /** A tab that only watches clears what it shows: the values and the files are the holder's. */
  isWatching?: boolean
  trigger: ResetTrigger
  entityKind: EntityKind
  /** The Files choice shows only when there are files. */
  fileCount: number
  onCancel: () => void
  /** `keepChoices`: the runs that follow reset with these choices without asking. */
  onConfirm: (choices: ResetChoices, keepChoices: boolean) => void
}

function ChoiceRow({
  label,
  hint,
  checked,
  onChange,
}: Readonly<{ label: string; hint: ReactNode; checked: boolean; onChange?: (checked: boolean) => void }>) {
  const locked = onChange === undefined
  return (
    <label className={cn('flex items-start gap-2', locked ? 'cursor-not-allowed' : 'cursor-pointer')}>
      <Checkbox
        className="mt-0.5"
        checked={checked}
        disabled={locked}
        onCheckedChange={(next) => onChange?.(next === true)}
      />
      <span className="min-w-0">
        <span className={cn('block text-sm', locked && 'opacity-50')}>{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  )
}

function FilesHint({ count }: Readonly<{ count: number }>) {
  return (
    <>
      <span className="text-warning">
        {countText(count, 'file')} in{' '}
        <span translate="no" className="font-mono">
          artifact://
        </span>{' '}
        will be permanently deleted.
      </span>{' '}
      <span translate="no" className="font-mono">
        testdata://
      </span>{' '}
      remains intact.
    </>
  )
}

export function ResetSessionDialog(props: Readonly<ResetSessionDialogProps>) {
  // Mounted per opening, so the choices start over each time.
  return props.isOpen ? <OpenDialog {...props} /> : null
}

function OpenDialog({ trigger, isWatching = false, entityKind, fileCount, onCancel, onConfirm }: Readonly<ResetSessionDialogProps>) {
  const [choices, setChoices] = useState(FIRST_CHOICES)
  const [keepChoices, setKeepChoices] = useState(false)
  const { confirm, close } = useAnswerOnce(onCancel)
  const pick = (choice: keyof ResetChoices) => (checked: boolean) =>
    setChoices((current) => ({ ...current, [choice]: checked }))

  return (
    <ConfirmationDialog
      isOpen
      onClose={close}
      onConfirm={() => confirm(() => onConfirm(choices, keepChoices))}
      variant="reset"
      title="Reset Session?"
      confirmLabel={CONFIRM_LABELS[trigger]}
    >
      <div className="mb-6 text-left">
        <div className="space-y-3">
          <ChoiceRow label="Run State" hint="Block results, statuses and runtime values." checked />
          <ChoiceRow
            label="Console Logs"
            hint="All lines in the console."
            checked={choices.consoleLogs}
            onChange={pick('consoleLogs')}
          />
          {isWatching ? null : (
            <ChoiceRow
              label="Variable Values"
              hint="Values set in the Variable Manager go back to Initial."
              checked={choices.variableValues}
              onChange={pick('variableValues')}
            />
          )}
          {entityKind === 'function' && !isWatching ? (
            <ChoiceRow
              label="Input Values"
              hint="Values typed for this Function's inputs."
              checked={choices.inputValues}
              onChange={pick('inputValues')}
            />
          ) : null}
          {fileCount > 0 && !isWatching ? (
            <ChoiceRow
              label="Files"
              hint={<FilesHint count={fileCount} />}
              checked={choices.files}
              onChange={pick('files')}
            />
          ) : null}
        </div>
        {trigger === 'reset' ? null : (
          <>
            <Separator className="mt-4" />
            <DontAskAgainBox entityKind={entityKind} checked={keepChoices} onChange={setKeepChoices} />
          </>
        )}
      </div>
    </ConfirmationDialog>
  )
}
