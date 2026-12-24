/** Settings > General > Workbench (REQ-4.7.17): the runtime and console defaults, staged until Save. */

import { useCallback, useState } from 'react'
import {
  fetchLogLevel,
  fetchWorkbenchDefaults,
  setWorkbenchDefaults,
  type LogLevelApiResponse,
  type WorkbenchDefaultsApiResponse,
  type WorkbenchDefaultsPartial,
} from '@/features/settings/api/admin'
import type { ApplyDefaultsDialogProps } from '@/features/settings/components/apply-defaults-dialog'
import type { GeneralPageState } from '@/features/settings/components/general-page'
import { useActivationRead } from '@/features/settings/container/use-activation-read'
import { useApplyDefaults } from '@/features/settings/container/use-apply-defaults'
import { useStagedFields } from '@/features/settings/container/use-staged-fields'
import type { LogLevel } from '@/lib/log-levels'
import {
  readWorkbenchDefaults,
  useWorkbenchDefaultsStore,
  type DisplayOptions,
  type RuntimeToggles,
} from '@/stores/workbench-defaults-store'

export interface WorkbenchDefaultFields extends RuntimeToggles, DisplayOptions {}

export interface UseWorkbenchDefaultsResult extends GeneralPageState {
  /** Set once the first read has answered. */
  staged?: WorkbenchDefaultFields
  /** Run Log Level, which the Logging page changes. */
  runLogLevel: LogLevel
  stage: <K extends keyof WorkbenchDefaultFields>(field: K, value: WorkbenchDefaultFields[K]) => void
  /** Asks first when a Test or Function is open. */
  applyDialog?: ApplyDefaultsDialogProps
}

type DefaultsRead = [LogLevelApiResponse, WorkbenchDefaultsApiResponse]

const RUNTIME_NAMES: Record<keyof RuntimeToggles, keyof WorkbenchDefaultsApiResponse['runtime_options']> = {
  resetStateOnRun: 'reset_state_on_run',
  pauseOnErrors: 'pause_on_errors',
  pauseOnFirstBlock: 'pause_on_first_block',
}
const CONSOLE_NAMES: Record<keyof DisplayOptions, keyof WorkbenchDefaultsApiResponse['console']> = {
  showTimestamps: 'timestamps',
  showLevel: 'level',
  showSource: 'source',
  showSystemLogs: 'system_logs',
  fontSize: 'text_size',
}

const loadDefaults = (): Promise<DefaultsRead> => Promise.all([fetchLogLevel(), fetchWorkbenchDefaults()])

/** One group's changed options under their API names, or undefined when none changed. */
function changedGroup(
  names: Record<string, string>,
  saved: WorkbenchDefaultFields,
  staged: WorkbenchDefaultFields,
): object | undefined {
  const changed = Object.entries(names)
    .filter(([field]) => staged[field as keyof WorkbenchDefaultFields] !== saved[field as keyof WorkbenchDefaultFields])
    .map(([field, name]) => [name, staged[field as keyof WorkbenchDefaultFields]])
  return changed.length > 0 ? Object.fromEntries(changed) : undefined
}

function changedDefaults(saved: WorkbenchDefaultFields, staged: WorkbenchDefaultFields): WorkbenchDefaultsPartial {
  const runtime = changedGroup(RUNTIME_NAMES, saved, staged)
  const console = changedGroup(CONSOLE_NAMES, saved, staged)
  return { ...(runtime && { runtime_options: runtime }), ...(console && { console }) }
}

export function useWorkbenchDefaults(active: boolean): UseWorkbenchDefaultsResult {
  const [saved, setSaved] = useState<WorkbenchDefaultFields | undefined>()
  const runLogLevel = useWorkbenchDefaultsStore((state) => state.runLogLevel)
  const { dialog, request } = useApplyDefaults()

  const keep = useCallback((answer: WorkbenchDefaultsApiResponse) => {
    const groups = readWorkbenchDefaults(answer)
    setSaved({ ...groups.runtimeOptions, ...groups.console })
    useWorkbenchDefaultsStore.getState().set(groups)
  }, [])
  const keepRead = useCallback(
    ([levels, answer]: DefaultsRead) => {
      useWorkbenchDefaultsStore.getState().set({ runLogLevel: levels.run_level })
      keep(answer)
    },
    [keep],
  )
  const send = useCallback(async (update: WorkbenchDefaultsPartial) => keep(await setWorkbenchDefaults(update)), [keep])

  const { staged, dirty, saving, stage, cancel, save } = useStagedFields({
    saved,
    toUpdate: changedDefaults,
    send,
    failureTitle: 'Could Not Save Workbench Defaults',
  })
  const { status, error, retry } = useActivationRead(active, dirty, loadDefaults, keepRead)

  return {
    status,
    error,
    retry,
    staged: status === 'loaded' ? staged : undefined,
    runLogLevel,
    dirty,
    saving,
    stage,
    cancel,
    save: () => request(save),
    applyDialog: dialog,
  }
}
