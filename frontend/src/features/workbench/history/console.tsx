/** The console of a finished run, which holds the whole log and filters it itself (REQ-3.4.2.7). */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ConsolePanelHeader } from '@/components/shared/console/console-panel-header'
import { ConsoleContent } from '@/components/shared/console/content'
import type { ConsoleLogActions } from '@/components/shared/console/console-log-buttons'
import { downloadLog } from '@/components/shared/console/log-download'
import { formatEntryForCopy } from '@/components/shared/console/log-entry'
import type { LogEntry } from '@/types/console'
import { isAtLeast, isErrorLevel, LOG_LEVELS, type LogLevel } from '@/lib/log-levels'
import type { HistoricalCanvasLog } from '@/features/executions/api/types'
import { usePageDisplay } from '@/features/workbench/common/console/console-surface'
import type { PanelSlotProps } from '@/features/workbench/common/shell'
import { alreadyReported } from '@/features/workbench/lib/already-reported'

/** The most lines one copy takes, as in the live console. */
const COPY_CAP = 10_000

function normalizeLevel(raw: string | undefined): LogLevel {
  const upper = (raw ?? 'INFO').toUpperCase()
  return LOG_LEVELS.find((level) => level === upper) ?? 'INFO'
}

/**
 * Turn the execution's raw `logs` slice into the `LogEntry[]` shape the
 * shared console primitives expect. Missing fields fall back to safe
 * defaults; `sequence` uses the entry's own `sequence` when present and
 * otherwise the array index so virtualization stays stable.
 */
export function buildLogEntries(raw: readonly HistoricalCanvasLog[]): LogEntry[] {
  return raw.map((entry, index) => ({
    id: entry.id ?? `hist-${index}`,
    timestamp: entry.timestamp ?? '',
    level: normalizeLevel(entry.level),
    message: entry.message ?? '',
    source: entry.source ?? '',
    blockId: entry.blockId,
    sequence: entry.sequence ?? index,
  }))
}

export interface HistoryConsoleProps extends PanelSlotProps {
  entries: LogEntry[]
  /** What the downloads are named after. */
  name?: string | null | (() => Promise<string | null>)
}

export function HistoryConsole({
  collapsed,
  onCollapsedChange,
  entries,
  name = null,
}: Readonly<HistoryConsoleProps>): ReactNode {
  // Null until a level is picked: Show stands at the lowest level the run wrote.
  const [pickedLevel, setPickedLevel] = useState<LogLevel | null>(null)
  const [errorFilterActive, setErrorFilterActive] = useState(false)
  const [autoScrollEnabled, setAutoScrollEnabled] = useState(true)
  const display = usePageDisplay()
  const displaySettings = display.settings

  const lowestLevel = useMemo(
    () => LOG_LEVELS.find((level) => entries.some((entry) => entry.level === level)) ?? 'INFO',
    [entries],
  )
  const levels = useMemo(() => LOG_LEVELS.filter((level) => isAtLeast(level, lowestLevel)), [lowestLevel])
  const minLevel = pickedLevel ?? lowestLevel

  const contentRef = useRef<HTMLDivElement>(null)
  const [contentHeight, setContentHeight] = useState(155)

  useEffect(() => {
    if (collapsed || !contentRef.current) return
    const el = contentRef.current
    const observer = new ResizeObserver((observed) => {
      for (const rect of observed) {
        const h = rect.contentRect.height
        if (h > 0) setContentHeight(h)
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [collapsed])

  const filteredEntries = useMemo(() => {
    if (errorFilterActive) {
      return entries.filter((e) => isErrorLevel(e.level))
    }
    return entries.filter(
      (e) => isAtLeast(e.level, minLevel) && (displaySettings.showSystemLogs || e.source !== 'SYSTEM'),
    )
  }, [entries, minLevel, errorFilterActive, displaySettings.showSystemLogs])

  const errorCount = useMemo(() => entries.filter((e) => isErrorLevel(e.level)).length, [entries])

  const save = async (lines: LogEntry[]) => {
    const fileName = typeof name === 'function' ? await name() : name
    await downloadLog({ name: fileName, pages: [lines], displaySettings })
  }
  const logActions: ConsoleLogActions = {
    copy: () => {
      const newest = filteredEntries.slice(-COPY_CAP)
      return { text: newest.map((entry) => formatEntryForCopy(entry, displaySettings)).join('\n'), count: newest.length }
    },
    readCounts: async () => ({ all: entries.length, visible: filteredEntries.length }),
    filtered: errorFilterActive || !displaySettings.showSystemLogs || minLevel !== lowestLevel,
    download: (part) => save(part === 'all' ? entries : filteredEntries),
  }

  // Clear is disabled on a historical run (the header forces it off via
  // `readOnly`), so the handler is a permanent no-op kept only because
  // `ConsolePanelHeader` takes `onClear` as a required prop.
  const handleClear = useCallback(() => {}, [])

  return (
    <div
      data-testid="console-panel"
      data-state={collapsed ? 'collapsed' : 'expanded'}
      className="flex flex-col border-t-2 bg-background h-full"
    >
      <ConsolePanelHeader
        sessionId={null}
        errorCount={errorCount}
        minLevel={minLevel}
        levels={levels}
        onMinLevelChange={setPickedLevel}
        errorFilterActive={errorFilterActive}
        onErrorFilterChange={setErrorFilterActive}
        onClear={handleClear}
        logActions={logActions}
        collapsed={collapsed}
        onCollapsedChange={onCollapsedChange}
        hasEntries={entries.length > 0}
        isExecuting={false}
        readOnly
        displaySettings={displaySettings}
        onDisplaySettingsChange={display.update}
        displayChanged={display.changed}
        onRestoreDisplay={display.restore}
      />

      {!collapsed && (
        <div ref={contentRef} className="flex-1 overflow-hidden">
          <ConsoleContent
            entries={filteredEntries}
            displaySettings={displaySettings}
            containerHeight={contentHeight}
            autoScrollEnabled={autoScrollEnabled}
            onAutoScrollChange={setAutoScrollEnabled}
            hasMore={false}
            isLoading={false}
            onSourceWidthChange={(sourceWidth) => display.update({ sourceWidth })}
            // The rows are held and the name read settles on its own, so nothing here fails.
            onDownloadRows={(rows) => {
              save(rows).catch(alreadyReported)
            }}
          />
        </div>
      )}
    </div>
  )
}
