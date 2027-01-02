/** The console of a run that can still write, holding part of the lines the server keeps (REQ-3.4.2.7, REQ-3.7.2.6). */

import { useState, useCallback, useDeferredValue, useMemo, useRef, useEffect } from 'react'
import { useExecutionStore } from '@/features/workbench/stores/execution-store'
import { useLogSubscription } from '@/features/workbench/hooks/use-log-subscription'
import type { ConsoleLogActions } from '@/components/shared/console/console-log-buttons'
import { ConsolePanelHeader } from '@/components/shared/console/console-panel-header'
import { ConsoleContent } from '@/components/shared/console/content'
import { formatEntryForCopy } from '@/components/shared/console/log-entry'
import { downloadLog } from '@/components/shared/console/log-download'
import { isAtLeast, LOG_LEVELS, type LogLevel } from '@/lib/log-levels'
import { cn } from '@/lib/utils'
import type { LogEntry, LogFilter } from '@/types/console'
import { WORKBENCH_CONSOLE, type ConsoleSurface } from './console-surface'

// ============================================================================
// Types
// ============================================================================

interface ConsolePanelProps {
  /** Session ID for log subscription (from workbench run) */
  sessionId?: string | null
  /** What the downloads are named after: the Test, Function or execution. */
  name?: string | null
  surface?: ConsoleSurface
  /** Collapsed state, held by the caller */
  collapsed: boolean
  /** Callback when collapse state changes */
  onCollapsedChange?: (collapsed: boolean) => void
  /** Additional class names */
  className?: string
}

const EVERY_LINE: LogFilter = { level: 'DEBUG', errorsOnly: false, systemLogs: true }
const START_LEVEL: LogLevel = 'INFO'

function lowerOf(a: LogLevel | null, b: LogLevel | null): LogLevel | null {
  if (a === null || b === null) return a ?? b
  return isAtLeast(a, b) ? b : a
}

function ignoreFailedRead(): void {
  // The console works on what it holds; the next scroll or press reads again.
}

// ============================================================================
// Component
// ============================================================================

export function ConsolePanel({
  sessionId: propSessionId,
  name = null,
  surface = WORKBENCH_CONSOLE,
  collapsed,
  onCollapsedChange,
  className,
}: Readonly<ConsolePanelProps>) {
  // Content area ref for measuring available height (used by virtualized list)
  const contentRef = useRef<HTMLDivElement>(null)
  const [contentHeight, setContentHeight] = useState(155)

  // Use provided sessionId (from workbench run) - don't fall back to execution store
  // The execution store ID is different from the workbench session ID
  const activeSessionId = propSessionId ?? null
  const isExecuting = useExecutionStore((state) => {
    if (!state.activeExecutionId) return false
    return state.executions[state.activeExecutionId]?.status === 'running'
  })

  const { useLines } = surface
  const entries = useLines((state) => state.entries)
  const minLevel = useLines((state) => state.minLevel)
  const heldLowest = useLines((state) => state.lowestLevel) ?? null
  const errorCount = useLines((state) => state.errorCount)
  const errorFilterActive = useLines((state) => state.errorFilterActive)
  const autoScrollEnabled = useLines((state) => state.autoScrollEnabled)
  const pagination = useLines((state) => state.pagination)
  const pageStartId = useLines((state) => state.pageStartId) ?? null
  const gapAfterId = useLines((state) => state.gapAfterId) ?? null
  const clearedPlace = useLines((state) => state.cleared?.place) ?? 0
  const getFilteredEntries = useLines((state) => state.getFilteredEntries)

  // Log store actions
  const handleLevelSwitch = useLines((state) => state.handleLevelSwitch)
  const setErrorFilterActive = useLines((state) => state.setErrorFilterActive)
  const setAutoScrollEnabled = useLines((state) => state.setAutoScrollEnabled)
  const setSessionId = useLines((state) => state.setSessionId)

  const display = surface.useDisplay()
  const writtenLevel = surface.useWrittenLevel()

  // Show stands at the lowest level there is and follows it, until a higher one is picked.
  const lowestLevel = lowerOf(heldLowest, writtenLevel) ?? START_LEVEL
  const shownLevel = isAtLeast(minLevel, lowestLevel) ? minLevel : lowestLevel
  const levels = useMemo(() => LOG_LEVELS.filter((level) => isAtLeast(level, lowestLevel)), [lowestLevel])
  const handleShowChange = useCallback(
    (level: LogLevel) => handleLevelSwitch(level === lowestLevel ? EVERY_LINE.level : level),
    [handleLevelSwitch, lowestLevel],
  )

  // The error count and Errors only cover every line, so the server sends the errors for them.
  const readLevel: LogLevel = errorFilterActive ? 'ERROR' : minLevel
  const { requestMore } = useLogSubscription(activeSessionId, readLevel, useLines)

  // Update log store sessionId when session changes
  useEffect(() => {
    setSessionId(activeSessionId)
  }, [activeSessionId, setSessionId])

  // Lines of earlier runs may stand lower than any held one.
  useEffect(() => {
    const store = useLines.getState?.()
    if (!store) return
    const cleared = store.cleared ?? surface.storedCleared()
    if (cleared !== store.cleared) store.setCleared(cleared)
    const place = cleared?.place ?? 0
    if (activeSessionId === null) {
      if (store.entries.length > 0) return
      surface.readKept?.(place)?.then(({ lines, hasMore, errors }) => {
        const lineStore = useLines.getState()
        lineStore.addEntries(lines)
        // Counted from the cleared place already.
        lineStore.setErrorCount(errors + (cleared?.errors ?? 0))
        lineStore.setPaginationHasMore(hasMore)
      }, ignoreFailedRead)
      return
    }
    let current = true
    surface.readCounts(activeSessionId, EVERY_LINE, place).then(({ all, lowest_level: lowest }) => {
      if (current && all > 0 && lowest !== null) useLines.getState().setLowestLevel(lowest)
    }, ignoreFailedRead)
    return () => {
      current = false
    }
  }, [activeSessionId, surface, useLines])

  // Measure content area height via ResizeObserver for virtualized list
  useEffect(() => {
    if (collapsed || !contentRef.current) return

    const element = contentRef.current
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const height = entry.contentRect.height
        if (height > 0) {
          setContentHeight(height)
        }
      }
    })

    observer.observe(element)
    return () => observer.disconnect()
  }, [collapsed])

  // Lines arrive one event at a time; the list re-filters once per burst (REQ-3.2.2.15).
  const deferredEntries = useDeferredValue(entries)
  const showSystemLogs = display.settings.showSystemLogs
  const filteredEntries = useMemo(
    () => getFilteredEntries({ showSystemLogs }),
    // The deps name what getFilteredEntries reads from the store.
    [getFilteredEntries, deferredEntries, gapAfterId, minLevel, errorFilterActive, showSystemLogs],
  )

  const pager = useMemo(
    () => surface.openPager(activeSessionId, readLevel, clearedPlace),
    [surface, activeSessionId, readLevel, clearedPlace],
  )

  const loadByPlace = async (anchor: LogEntry) => {
    const store = useLines.getState()
    store.setPaginationLoading(true)
    try {
      const held = store.getFilteredEntries().length
      const { lines, hasMore } = await pager.older(anchor, held)
      useLines.getState().prependHistoricalEntries(lines)
      useLines.getState().setPaginationHasMore(hasMore)
      useLines.getState().setPaginationCursor(null)
    } finally {
      useLines.getState().setPaginationLoading(false)
    }
  }

  // Load more handler for pagination
  const handleLoadMore = () => {
    if (!pagination.hasMore || pagination.isLoading) return
    // Every line the server's filter lets through, the hidden system logs too, stands in the log.
    const anchor = entries.find((entry) => isAtLeast(entry.level, readLevel))
    const cursorFits = pagination.cursor !== null && (anchor === undefined || anchor.id === pageStartId)
    if (cursorFits || anchor === undefined) requestMore(pagination.cursor)
    else loadByPlace(anchor).catch(ignoreFailedRead)
  }

  const fillingGap = useRef(false)
  const handleLoadNewer = () => {
    const store = useLines.getState()
    const before = store.getFilteredEntries()
    const anchor = before.at(-1)
    if (fillingGap.current) return
    if (!anchor) {
      store.dropBeforeGap()
      return
    }
    fillingGap.current = true
    pager
      .newer(anchor)
      .then((lines) => useLines.getState().fillGap(lines), ignoreFailedRead)
      .finally(() => {
        fillingGap.current = false
      })
  }

  const handleAutoScrollChange = (enabled: boolean) => {
    // The newest lines are one step away: the part before the gap goes.
    if (enabled && gapAfterId !== null) useLines.getState().dropBeforeGap()
    setAutoScrollEnabled(enabled)
  }

  const handleClear = () => {
    const store = useLines.getState()
    // Clear console is disabled while the console holds no line.
    const last = store.entries.at(-1)!
    const before = store.cleared ?? { place: 0, errors: 0, until: Number.NEGATIVE_INFINITY }
    const until = Math.max(before.until, Date.parse(last.timestamp))
    const clear = (place: number, errors: number) => {
      const cleared = { place, errors, until }
      surface.storeCleared(cleared)
      return cleared
    }
    store.clearConsole(clear(before.place, before.errors + store.errorCount))
    surface.readCounts(activeSessionId, EVERY_LINE, before.place).then(({ all, errors }) => {
      useLines.getState().setCleared(clear(before.place + all, before.errors + errors))
    }, ignoreFailedRead)
  }

  const filter: LogFilter = { level: shownLevel, errorsOnly: errorFilterActive, systemLogs: showSystemLogs }
  const logActions: ConsoleLogActions = {
    copy: () => {
      const newest = getFilteredEntries({ showSystemLogs, part: 'newest' })
      return {
        text: newest.map((entry) => formatEntryForCopy(entry, display.settings)).join('\n'),
        count: newest.length,
      }
    },
    readCounts: () => surface.readCounts(activeSessionId, filter, clearedPlace),
    filtered: errorFilterActive || !showSystemLogs || shownLevel !== lowestLevel,
    download: (part) =>
      downloadLog({
        name,
        pages: surface.readPages(activeSessionId, part === 'all' ? EVERY_LINE : filter, clearedPlace),
        displaySettings: display.settings,
      }),
  }

  const saveRows = (rows: LogEntry[]) => {
    downloadLog({ name, pages: [rows], displaySettings: display.settings }).catch(ignoreFailedRead)
  }

  return (
    <div
      data-testid="console-panel"
      data-state={collapsed ? 'collapsed' : 'expanded'}
      className={cn(
        'flex flex-col border-t-2 bg-background h-full',
        className
      )}
    >
      {/* Header - always visible */}
      <ConsolePanelHeader
        sessionId={activeSessionId}
        errorCount={errorCount}
        minLevel={shownLevel}
        levels={levels}
        onMinLevelChange={handleShowChange}
        errorFilterActive={errorFilterActive}
        onErrorFilterChange={setErrorFilterActive}
        onClear={handleClear}
        logActions={logActions}
        collapsed={collapsed}
        onCollapsedChange={onCollapsedChange}
        hasEntries={entries.length > 0}
        isExecuting={isExecuting}
        displaySettings={display.settings}
        onDisplaySettingsChange={display.update}
        displayChanged={display.changed}
        onRestoreDisplay={display.restore}
      />

      {/* Content - only visible when expanded */}
      {!collapsed && (
        <div ref={contentRef} className="flex-1 overflow-hidden">
          <ConsoleContent
            entries={filteredEntries}
            displaySettings={display.settings}
            containerHeight={contentHeight}
            autoScrollEnabled={autoScrollEnabled}
            onAutoScrollChange={handleAutoScrollChange}
            hasMore={pagination.hasMore}
            isLoading={pagination.isLoading}
            onLoadMore={handleLoadMore}
            hasNewer={gapAfterId !== null}
            onLoadNewer={handleLoadNewer}
            onViewedChange={(id) => useLines.getState?.().setViewedId(id)}
            onSourceWidthChange={(sourceWidth) => display.update({ sourceWidth })}
            onDownloadRows={saveRows}
          />
        </div>
      )}
    </div>
  )
}
