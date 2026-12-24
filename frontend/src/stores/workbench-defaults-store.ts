/** The saved defaults of the runtime and console options and Run Log Level, read once at startup (REQ-4.7.17). */

import { create } from 'zustand'
import {
  ADMIN_NOT_ENABLED_MESSAGE,
  fetchLogLevel,
  fetchWorkbenchDefaults,
  type WorkbenchDefaultsApiResponse,
} from '@/features/settings/api/admin'
import { toFailureDetail } from '@/lib/failure-detail'
import type { LogLevel } from '@/lib/log-levels'
import type { DisplaySettings } from '@/types/console'

/** The Runtime Options but Log Level, whose default is Run Log Level. */
export interface RuntimeToggles {
  resetStateOnRun: boolean
  pauseOnErrors: boolean
  pauseOnFirstBlock: boolean
}

/** The console's Display Options; the width of the Source column is no option of the menu. */
export type DisplayOptions = Omit<DisplaySettings, 'sourceWidth'>

export interface WorkbenchDefaults {
  runLogLevel: LogLevel
  runtimeOptions: RuntimeToggles
  console: DisplayOptions
}

interface WorkbenchDefaultsState extends WorkbenchDefaults {
  /** Whether the defaults have their answer: the read returned, or failed and left the shipped ones. */
  hydrated: boolean
  /** Why the last hydrate failed. */
  loadError?: string
  set: (partial: Partial<WorkbenchDefaults>) => void
  /** Reads the defaults. Rejects with the reason the read failed. */
  hydrate: () => Promise<void>
}

/** The two groups as the app names their fields. */
export function readWorkbenchDefaults(saved: WorkbenchDefaultsApiResponse): Omit<WorkbenchDefaults, 'runLogLevel'> {
  return {
    runtimeOptions: {
      resetStateOnRun: saved.runtime_options.reset_state_on_run,
      pauseOnErrors: saved.runtime_options.pause_on_errors,
      pauseOnFirstBlock: saved.runtime_options.pause_on_first_block,
    },
    console: {
      showTimestamps: saved.console.timestamps,
      showLevel: saved.console.level,
      showSource: saved.console.source,
      showSystemLogs: saved.console.system_logs,
      fontSize: saved.console.text_size,
    },
  }
}

export const useWorkbenchDefaultsStore = create<WorkbenchDefaultsState>()((setState) => ({
  runLogLevel: 'INFO',
  runtimeOptions: { resetStateOnRun: false, pauseOnErrors: false, pauseOnFirstBlock: false },
  console: { showTimestamps: true, showLevel: true, showSource: true, showSystemLogs: true, fontSize: 12 },
  hydrated: false,
  loadError: undefined,

  set: (partial) => setState(partial),

  hydrate: async () => {
    const [levels, saved] = await Promise.all([fetchLogLevel(), fetchWorkbenchDefaults()])
    setState({
      runLogLevel: levels.run_level,
      ...readWorkbenchDefaults(saved),
      hydrated: true,
      loadError: undefined,
    })
  },
}))

let hydrationInFlight: Promise<void> | undefined

/** Starts the one read an app start needs; a failure keeps the shipped defaults and is reported once through `report`. */
export function startWorkbenchDefaultsHydration(report: (reason: string) => void): void {
  if (hydrationInFlight) return
  hydrationInFlight = useWorkbenchDefaultsStore
    .getState()
    .hydrate()
    .catch((error: unknown) => {
      const reason = toFailureDetail(error).message
      useWorkbenchDefaultsStore.setState({ loadError: reason, hydrated: true })
      // The capability being switched off is an answer, so nothing went wrong to report.
      if (reason !== ADMIN_NOT_ENABLED_MESSAGE) report(reason)
    })
    .finally(() => {
      hydrationInFlight = undefined
    })
}
