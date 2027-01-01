/** Holds a run that would delete the files of the open Test or Function behind the file window (ARTIF-17). */

import { useCallback, useRef, useState } from 'react'
import type { StartFailure } from '@/components/shared/dialogs/run-dialog'
import { toFailureDetail } from '@/lib/failure-detail'
import { workbenchApi } from '@/features/workbench/api/workbench'
import { deriveSwitchEntity, type EntityKind } from '@/features/workbench/common/canvas/dialogs/switch-entity'
import { alreadyReported } from '@/lib/already-reported'
import { useCanvasOptionsStore } from '@/features/workbench/stores/canvas-options-store'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

type RunAction = 'run' | 'debug'

/** What ReplaceFilesDialog takes. */
export interface ReplaceFilesDialogState {
  isOpen: boolean
  action: RunAction
  entityKind: EntityKind
  fileCount: number
  onConfirm: (skipNext: boolean) => void
  onCancel: () => void
}

export interface ReplaceFilesGuard {
  dialog: ReplaceFilesDialogState
  /** Starts the run, asking first when files would go; rejects with nothing started when they cannot be read. */
  requestRun: (
    start: () => void | Promise<void>,
    action?: RunAction,
    onCancel?: () => void,
    beforeAsking?: () => Promise<void>,
  ) => Promise<void>
  /** requestRun for a Run window; `check` rejects with the refusal the start would get, before the file window opens. */
  requestStart: (
    start: () => Promise<StartFailure>,
    check?: () => Promise<void>,
    onRefused?: (err: unknown) => StartFailure,
  ) => Promise<StartFailure>
}

/** The files a new run would delete; those of a tracked run stay with its execution (ARTIF-17). */
async function countLosableFiles(): Promise<number> {
  const [session, files] = await Promise.all([workbenchApi.getCurrentSession(), workbenchApi.listSessionArtifacts()])
  return session?.execution_id || session?.parent_execution_id ? 0 : files.items.length
}

interface HeldRun {
  start: () => void | Promise<void>
  onCancel?: () => void
}

export function useReplaceFilesGuard(): ReplaceFilesGuard {
  const entityKind = useWorkflowStore((state) => deriveSwitchEntity(state.functionViewMode, null).entityKind)
  const [question, setQuestion] = useState<{ action: RunAction; fileCount: number } | null>(null)
  const heldRef = useRef<HeldRun | null>(null)

  const requestRun = useCallback(
    async (
      start: () => void | Promise<void>,
      action: RunAction = 'run',
      onCancel?: () => void,
      beforeAsking?: () => Promise<void>,
    ) => {
      const skips = useCanvasOptionsStore.getState().skipFileWindow
      const fileCount = skips ? 0 : await countLosableFiles()
      if (fileCount === 0) {
        await start()
        return
      }
      await beforeAsking?.()
      heldRef.current = { start, onCancel }
      setQuestion({ action, fileCount })
    },
    [],
  )

  const requestStart = useCallback(
    (
      start: () => Promise<StartFailure>,
      check?: () => Promise<void>,
      onRefused: (err: unknown) => StartFailure = (err) => toFailureDetail(err).message,
    ) =>
      new Promise<StartFailure>((resolve) => {
        requestRun(async () => resolve(await start()), 'run', () => resolve(undefined), check).catch((err: unknown) =>
          resolve(onRefused(err)),
        )
      }),
    [requestRun],
  )

  const answer = (): HeldRun | null => {
    const held = heldRef.current
    heldRef.current = null
    setQuestion(null)
    return held
  }

  return {
    requestRun,
    requestStart,
    dialog: {
      isOpen: question !== null,
      action: question?.action ?? 'run',
      entityKind,
      fileCount: question?.fileCount ?? 0,
      onConfirm: (skipNext) => {
        if (skipNext) useCanvasOptionsStore.getState().setSkipFileWindow(true)
        Promise.resolve(answer()?.start()).catch(alreadyReported)
      },
      onCancel: () => answer()?.onCancel?.(),
    },
  }
}
