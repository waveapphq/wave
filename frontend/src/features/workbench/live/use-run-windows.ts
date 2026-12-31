/** What a run of the open canvas asks first: what to reset, or whether the last run's files may go (REQ-5.2.1.23, ARTIF-17). */

import { useCallback, useRef, useState } from 'react'
import type { ResetTrigger } from '@/features/workbench/common/canvas/dialogs/reset-session-dialog'
import { useReplaceFilesGuard, type ReplaceFilesDialogState } from '@/features/workbench/hooks/use-replace-files-guard'
import { readRuntimeOptions, useCanvasOptionsStore, type ResetChoices } from '@/features/workbench/stores/canvas-options-store'

/** The go for a run, with what it resets; null when the user canceled. */
export type RunGo = { reset?: ResetChoices } | null

export type AskBeforeRun = (action: 'run' | 'debug', run: { replacesFiles: boolean }) => Promise<RunGo>

export interface ResetDialogState {
  isOpen: boolean
  trigger: ResetTrigger
  fileCount: number
  onConfirm: (choices: ResetChoices, keepChoices: boolean) => void
  onCancel: () => void
}

interface RunWindowsParams {
  /** The last run left something the Reset button could clear. */
  canReset: boolean
  /** The files of the open canvas that would go; 0 for a run whose files are kept elsewhere. */
  fileCount: number
  /** The Reset button's answer. */
  onReset: (choices: ResetChoices) => void
  /** Reads whether the run's Environment is still there, before a window asks about it; false once the page has said that it is gone. */
  canStart?: () => Promise<boolean>
}

const alwaysCanStart = () => Promise.resolve(true)

export function useRunWindows({ canReset, fileCount, onReset, canStart = alwaysCanStart }: RunWindowsParams): {
  askBeforeRun: AskBeforeRun
  requestReset: () => void
  resetDialog: ResetDialogState
  filesDialog: ReplaceFilesDialogState
} {
  const { requestRun, dialog: filesDialog } = useReplaceFilesGuard()
  const [trigger, setTrigger] = useState<ResetTrigger | null>(null)
  const goRef = useRef<((go: RunGo) => void) | null>(null)

  const askBeforeRun = useCallback<AskBeforeRun>(
    async (action, { replacesFiles }) => {
      if (!canReset) return {}
      if (readRuntimeOptions().resetStateOnRun) {
        const kept = useCanvasOptionsStore.getState().resetChoices
        if (kept) return { reset: kept }
        if (!(await canStart())) return null
        return new Promise((resolve) => {
          goRef.current = resolve
          setTrigger(action)
        })
      }
      if (!replacesFiles || fileCount === 0) return {}
      if (!useCanvasOptionsStore.getState().skipFileWindow && !(await canStart())) return null
      return new Promise((resolve, reject) => {
        requestRun(() => resolve({}), action, () => resolve(null)).catch(reject)
      })
    },
    [canReset, fileCount, requestRun, canStart],
  )

  const answer = (go: RunGo) => {
    setTrigger(null)
    goRef.current?.(go)
    goRef.current = null
  }

  return {
    askBeforeRun,
    requestReset: () => setTrigger('reset'),
    resetDialog: {
      isOpen: trigger !== null,
      trigger: trigger ?? 'reset',
      fileCount,
      onConfirm: (choices, keepChoices) => {
        if (trigger === 'reset') onReset(choices)
        if (keepChoices) useCanvasOptionsStore.getState().setResetChoices(choices)
        answer({ reset: choices })
      },
      onCancel: () => answer(null),
    },
    filesDialog,
  }
}
