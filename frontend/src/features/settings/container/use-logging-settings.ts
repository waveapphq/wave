/** Settings > General > Logging (REQ-4.7.18): the server's own log level and the level of runs, staged until Save. */

import { useCallback, useState } from 'react'
import { fetchLogLevel, setLogLevel, type LogLevelApiResponse } from '@/features/settings/api/admin'
import type { ApplyDefaultsDialogProps } from '@/features/settings/components/apply-defaults-dialog'
import { useActivationRead } from '@/features/settings/container/use-activation-read'
import { useApplyDefaults } from '@/features/settings/container/use-apply-defaults'
import { useStagedFields } from '@/features/settings/container/use-staged-fields'
import type { GeneralPageState } from '@/features/settings/components/general-page'
import { alreadyReported } from '@/features/workbench/lib/already-reported'
import type { LogLevel } from '@/lib/log-levels'
import { useWorkbenchDefaultsStore } from '@/stores/workbench-defaults-store'

export interface LoggingFields {
  level: LogLevel
  runLevel: LogLevel
}

export interface UseLoggingSettingsResult extends GeneralPageState {
  /** Set once the first read has answered. */
  staged?: LoggingFields
  stage: <K extends keyof LoggingFields>(field: K, value: LoggingFields[K]) => void
  /** Asks first when a changed Run Log Level meets an open Test. */
  applyDialog?: ApplyDefaultsDialogProps
}

function changedLevels(saved: LoggingFields, staged: LoggingFields): Partial<LogLevelApiResponse> {
  return {
    ...(staged.level !== saved.level && { level: staged.level }),
    ...(staged.runLevel !== saved.runLevel && { run_level: staged.runLevel }),
  }
}

export function useLoggingSettings(active: boolean): UseLoggingSettingsResult {
  const [saved, setSaved] = useState<LoggingFields | undefined>()
  const { dialog, request } = useApplyDefaults()

  const keep = useCallback((levels: LogLevelApiResponse) => {
    setSaved({ level: levels.level, runLevel: levels.run_level })
    useWorkbenchDefaultsStore.getState().set({ runLogLevel: levels.run_level })
  }, [])
  const send = useCallback(async (update: Partial<LogLevelApiResponse>) => keep(await setLogLevel(update)), [keep])

  const { staged, dirty, saving, stage, cancel, save } = useStagedFields({
    saved,
    toUpdate: changedLevels,
    send,
    failureTitle: 'Could Not Save Logging Settings',
  })
  const { status, error, retry } = useActivationRead(active, dirty, fetchLogLevel, keep)

  const saveOrAsk = () => {
    if (staged?.runLevel === saved?.runLevel) save().catch(alreadyReported)
    else request(save)
  }

  return {
    status,
    error,
    retry,
    staged: status === 'loaded' ? staged : undefined,
    dirty,
    saving,
    stage,
    cancel,
    save: saveOrAsk,
    applyDialog: dialog,
  }
}
