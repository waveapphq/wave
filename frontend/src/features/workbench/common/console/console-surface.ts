/** What the live Workbench's console and the Execution page's console each bring to the shared panel (REQ-3.4.2.7). */

import { useMemo, useState } from 'react'
import { useDisplaySettingsStore } from '@/components/shared/console/display-settings-store'
import { getExecutionLogs } from '@/features/executions/api/executions'
import { workbenchApi } from '@/features/workbench/api/workbench'
import { executionLogPager, sessionLogPager, type LogPager } from '@/features/workbench/lib/log-pagers'
import { differs, useCanvasOptionsStore, useRuntimeOptions } from '@/features/workbench/stores/canvas-options-store'
import { useExecutionLogStore, useLogStore, type LogStoreHook } from '@/features/workbench/stores/log-store'
import type { LogLevel } from '@/lib/log-levels'
import { useWorkbenchDefaultsStore, type DisplayOptions } from '@/stores/workbench-defaults-store'
import type { ClearedConsole, DisplaySettings, LogCounts, LogEntry, LogFilter } from '@/types/console'

const SESSION_PAGE = 500
const EXECUTION_PAGE = 1000

export interface ConsoleDisplay {
  settings: DisplaySettings
  update: (changes: Partial<DisplaySettings>) => void
  /** An option of the menu differs from its default. */
  changed: boolean
  restore: () => void
}

/** The display settings over the options a surface holds; the source width is this browser's own. */
function useDisplay(changes: Partial<DisplayOptions>, change: (changes: Partial<DisplayOptions>) => void, restore: () => void): ConsoleDisplay {
  const defaults = useWorkbenchDefaultsStore((state) => state.console)
  const sourceWidth = useDisplaySettingsStore((state) => state.settings.sourceWidth)
  const updateKept = useDisplaySettingsStore((state) => state.updateSettings)
  return useMemo(() => {
    const options = { ...defaults, ...changes }
    return {
      settings: { ...options, sourceWidth },
      update: ({ sourceWidth: width, ...rest }) => {
        if (width !== undefined) updateKept({ sourceWidth: width })
        if (Object.keys(rest).length > 0) change(rest)
      },
      changed: differs(options, defaults),
      restore,
    }
  }, [defaults, changes, sourceWidth, updateKept, change, restore])
}

/** The Display Options of the open canvas, kept until it closes. */
function useCanvasDisplay(): ConsoleDisplay {
  return useDisplay(
    useCanvasOptionsStore((state) => state.displayChanges),
    useCanvasOptionsStore((state) => state.setDisplayOptions),
    useCanvasOptionsStore((state) => state.restoreDisplayOptions),
  )
}

/** The Display Options of a page, kept until it is left. */
export function usePageDisplay(): ConsoleDisplay {
  const [changes, setChanges] = useState<Partial<DisplayOptions>>({})
  const [{ change, restore }] = useState(() => ({
    change: (next: Partial<DisplayOptions>) => setChanges((current) => ({ ...current, ...next })),
    restore: () => setChanges({}),
  }))
  return useDisplay(changes, change, restore)
}

export interface KeptLines {
  lines: LogEntry[]
  hasMore: boolean
  errors: number
}

export interface ConsoleSurface {
  useLines: LogStoreHook
  useDisplay: () => ConsoleDisplay
  /** The level lines are being written at, where the surface sets it. */
  useWrittenLevel: () => LogLevel | null
  /** What Clear console left before a page load, where it outlives one. */
  storedCleared: () => ClearedConsole | null
  storeCleared: (cleared: ClearedConsole) => void
  readCounts: (sessionId: string | null, filter: LogFilter, from: number) => Promise<LogCounts>
  /** The newest lines a reset kept, for a page load with no run to subscribe to; null when there are none. */
  readKept?: (from: number) => Promise<KeptLines> | null
  /** Every line the filter lets through, first to last. */
  readPages: (sessionId: string | null, filter: LogFilter, from: number) => AsyncIterable<LogEntry[]>
  openPager: (sessionId: string | null, level: LogLevel, from: number) => LogPager
}

export const WORKBENCH_CONSOLE: ConsoleSurface = {
  useLines: useLogStore,
  useDisplay: useCanvasDisplay,
  useWrittenLevel: () => useRuntimeOptions().options.logLevel,
  storedCleared: () => useCanvasOptionsStore.getState().clearedConsole,
  storeCleared: (cleared) => useCanvasOptionsStore.getState().setClearedConsole(cleared),
  readCounts: (_sessionId, filter, from) => workbenchApi.getSessionLogs({ ...filter, from, offset: 0, limit: 1 }),
  readKept: (from) => (useCanvasOptionsStore.getState().keepsLines ? readKeptLines(from) : null),
  readPages: async function* readSessionPages(_sessionId, filter, from) {
    // The lines there are at the click: a run that goes on writes more behind them.
    let end = Infinity
    for (let offset = 0; offset < end; offset += SESSION_PAGE) {
      const page = await workbenchApi.getSessionLogs({ ...filter, from, offset, limit: SESSION_PAGE })
      end = Math.min(end, page.visible)
      yield page.lines.slice(0, end - offset)
    }
  },
  openPager: (_sessionId, level, from) => sessionLogPager(level, from),
}

async function readKeptLines(from: number): Promise<KeptLines> {
  const filter = { level: 'DEBUG' as const, errorsOnly: false, systemLogs: true, from }
  const { all } = await workbenchApi.getSessionLogs({ ...filter, offset: 0, limit: 1 })
  const offset = Math.max(0, all - SESSION_PAGE)
  const { lines, errors } = await workbenchApi.getSessionLogs({ ...filter, offset, limit: SESSION_PAGE })
  return { lines, errors, hasMore: offset > 0 }
}

/** The Execution page always shows a run, so its console always has an id. */
export const EXECUTION_CONSOLE: ConsoleSurface = {
  useLines: useExecutionLogStore,
  useDisplay: usePageDisplay,
  useWrittenLevel: () => null,
  storedCleared: () => null,
  // Leaving the page ends it.
  storeCleared: () => {},
  readCounts: (executionId, filter, from) => getExecutionLogs(executionId!, { ...filter, from, limit: 1 }),
  readPages: async function* readExecutionPages(executionId, filter, from) {
    const pages: LogEntry[][] = []
    let before: string | undefined
    do {
      const page = await getExecutionLogs(executionId!, { ...filter, from, limit: EXECUTION_PAGE, ...(before && { before }) })
      pages.push(page.entries)
      before = page.prev_cursor ?? undefined
    } while (before !== undefined)
    yield* pages.toReversed()
  },
  openPager: (executionId, level, from) => executionLogPager(executionId!, level, from),
}
