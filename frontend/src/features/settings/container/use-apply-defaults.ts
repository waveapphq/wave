/** Saves defaults, asking first whether they also replace the options of the open Test or Function (REQ-4.7.17). */

import { useCallback, useState } from 'react'
import { useToast } from '@/components/ui/toast'
import type { ApplyDefaultsDialogProps } from '@/features/settings/components/apply-defaults-dialog'
import { deriveSwitchEntity } from '@/features/workbench/common/canvas/dialogs/switch-entity'
import { pushToLiveRun } from '@/features/workbench/lib/live-options'
import {
  keepCanvasOptions,
  readDisplayOptions,
  readRuntimeOptions,
  useCanvasOptionsStore,
} from '@/features/workbench/stores/canvas-options-store'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { alreadyReported } from '@/features/workbench/lib/already-reported'

/** Resolves true once saved; it reports a failure itself. */
type SaveDefaults = () => Promise<boolean>

interface Question {
  openEntity: ApplyDefaultsDialogProps['openEntity']
  save: SaveDefaults
}

export interface ApplyDefaults {
  /** The window while it asks. */
  dialog?: ApplyDefaultsDialogProps
  /** Asks and saves on the answer; with nothing open it saves at once. */
  request: (save: SaveDefaults) => void
}

/** What is open in the Workbench, or null for an empty canvas. */
function readOpenEntity(): Question['openEntity'] | null {
  const { functionViewMode, editingTestId, editingTestName, nodes } = useWorkflowStore.getState()
  if (!functionViewMode && !editingTestId && nodes.length === 0) return null
  const { entityKind, currentName } = deriveSwitchEntity(functionViewMode, editingTestName)
  return { kind: entityKind, name: currentName }
}

export function useApplyDefaults(): ApplyDefaults {
  const { error: toastError } = useToast()
  const [question, setQuestion] = useState<Question | null>(null)

  const request = useCallback((save: SaveDefaults) => {
    const openEntity = readOpenEntity()
    if (openEntity) setQuestion({ openEntity, save })
    else save().catch(alreadyReported)
  }, [])

  if (!question) return { request }

  const answer = (applies: boolean) => () => {
    setQuestion(null)
    const saveAndAnswer = async () => {
      const runtime = readRuntimeOptions()
      const display = readDisplayOptions()
      if (!(await question.save())) return
      if (!applies) {
        keepCanvasOptions(runtime, display)
        return
      }
      const options = useCanvasOptionsStore.getState()
      options.restoreRuntimeOptions()
      options.restoreDisplayOptions()
      await pushToLiveRun(runtime, toastError)
    }
    saveAndAnswer().catch(alreadyReported)
  }

  return {
    request,
    dialog: {
      isOpen: true,
      openEntity: question.openEntity,
      onCancel: () => setQuestion(null),
      onSaveOnly: answer(false),
      onSaveAndApply: answer(true),
    },
  }
}
