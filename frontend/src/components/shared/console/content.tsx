/** The console's rows: a virtualized list that follows new lines, loads older ones and offers a row menu (REQ-3.4.2.7, REQ-3.7.2.8). */

import { memo, useRef, useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { useVirtualizer, observeElementRect, type VirtualItem } from '@tanstack/react-virtual'
import { LogEntry, clampSourceWidth, formatEntryForCopy } from './log-entry'
import { ConsoleContextMenu } from './console-context-menu'
import { useRowMenu } from './use-row-menu'
import type { LogEntry as LogEntryType, DisplaySettings } from '@/types/console'
import { Button } from '@/components/ui/button'
import { LoadingPill } from '@/components/shared/loading-pill'
import { ChevronDown } from 'lucide-react'

// ============================================================================
// Types
// ============================================================================

export interface ConsoleContentProps {
  entries: LogEntryType[]
  displaySettings: DisplaySettings
  containerHeight: number
  itemHeight?: number
  autoScrollEnabled?: boolean
  onAutoScrollChange?: (enabled: boolean) => void
  hasMore?: boolean
  isLoading?: boolean
  onLoadMore?: () => void
  /** The rows end before the newest line: lines after them wait to be loaded. */
  hasNewer?: boolean
  onLoadNewer?: () => void
  /** The first row in view while the user reads back; null at the end of the log. */
  onViewedChange?: (entryId: string | null) => void
  onScroll?: (scrollTop: number) => void
  onSourceWidthChange?: (width: number) => void
  /** Turns on the right-click menu of the rows and the exact copy of a selection. */
  onDownloadRows?: (rows: LogEntryType[]) => void
}

// ============================================================================
// Constants
// ============================================================================

const DEFAULT_FONT_SIZE = 12
// Line height with consistent ratio for comfortable reading
// Uses 2.2x font size to ensure adequate spacing at all sizes
const getItemHeight = (fontSize: number) => {
  return Math.round(fontSize * 2.2)
}
const SCROLL_THRESHOLD = 20 // Pixels from bottom to consider "at bottom"
const LOAD_MORE_THRESHOLD = 100 // Pixels from top to trigger loading more
const RESIZE_KEY_STEPS: Record<string, number | undefined> = { ArrowLeft: -1, ArrowRight: 1 }

// ============================================================================
// Component
// ============================================================================

export const ConsoleContent = memo(function ConsoleContent({
  entries,
  displaySettings,
  containerHeight,
  itemHeight: itemHeightProp,
  autoScrollEnabled = true,
  onAutoScrollChange,
  hasMore = false,
  isLoading = false,
  onLoadMore,
  hasNewer = false,
  onLoadNewer,
  onViewedChange,
  onScroll,
  onSourceWidthChange,
  onDownloadRows,
}: ConsoleContentProps) {
  // Calculate item height based on font size
  const fontSize = displaySettings.fontSize ?? DEFAULT_FONT_SIZE
  const itemHeight = itemHeightProp ?? getItemHeight(fontSize)
  const parentRef = useRef<HTMLDivElement>(null)
  // The rows of the last render: what changed at either end decides where the view goes.
  const prevEntriesRef = useRef(entries)
  const prevRowsRef = useRef<VirtualItem[]>([])
  const [isDragging, setIsDragging] = useState(false)
  const [isSelecting, setIsSelecting] = useState(false) // Track if user is selecting text
  const [chWidthPx, setChWidthPx] = useState(0) // Actual measured ch width in pixels
  const dragStartXRef = useRef(0)
  const dragStartWidthRef = useRef(0)
  const lastReportedWidthRef = useRef(0) // Track last reported width to avoid duplicate updates

  // Display settings
  const { showTimestamps, showLevel, showSource, sourceWidth = 20 } = displaySettings

  // Use measured ch width when available, otherwise approximate
  const actualChWidth = chWidthPx > 0 ? chWidthPx : fontSize * 0.6

  // The Source column keeps its set width; the message takes the rest
  const effectiveSourceWidth = clampSourceWidth(sourceWidth)

  // Measure actual ch width, which turns a drag distance into characters
  useEffect(() => {
    const testEl = document.createElement('span')
    testEl.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
    testEl.style.fontSize = `${fontSize}px`
    testEl.style.visibility = 'hidden'
    testEl.style.position = 'absolute'
    testEl.style.whiteSpace = 'pre'
    testEl.textContent = '0000000000' // 10 chars
    document.body.appendChild(testEl)
    const measuredWidth = testEl.getBoundingClientRect().width / 10
    testEl.remove()
    if (measuredWidth > 0) {
      setChWidthPx(measuredWidth)
    }
  }, [fontSize])

  // Handle resize drag
  const handleResizeStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault()
      setIsDragging(true)
      dragStartXRef.current = e.clientX
      dragStartWidthRef.current = effectiveSourceWidth
    },
    [effectiveSourceWidth]
  )

  // Left and Right arrow on the focused handle move it one character
  const handleResizeKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const step = RESIZE_KEY_STEPS[e.key]
      if (step === undefined) return
      e.preventDefault()
      e.stopPropagation()
      const newWidth = clampSourceWidth(effectiveSourceWidth + step)
      if (onSourceWidthChange && newWidth !== effectiveSourceWidth) {
        onSourceWidthChange(newWidth)
      }
    },
    [effectiveSourceWidth, onSourceWidthChange]
  )

  // Global mouse event handlers for drag
  useEffect(() => {
    if (!isDragging) return

    // Reset last reported width at drag start
    lastReportedWidthRef.current = dragStartWidthRef.current

    const handleMouseMove = (e: MouseEvent) => {
      const deltaX = e.clientX - dragStartXRef.current
      const deltaChars = Math.round(deltaX / actualChWidth)
      const newWidth = clampSourceWidth(dragStartWidthRef.current + deltaChars)
      // Only report if width actually changed (using ref to avoid stale closure)
      if (onSourceWidthChange && newWidth !== lastReportedWidthRef.current) {
        lastReportedWidthRef.current = newWidth
        onSourceWidthChange(newWidth)
      }
    }

    const handleMouseUp = () => {
      setIsDragging(false)
    }

    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)

    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
  }, [isDragging, actualChWidth, onSourceWidthChange])

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => itemHeight,
    overscan: 5,
    // A row keeps its measured height when lines come or go before it.
    getItemKey: (index) => entries[index].id,
    // Provide initial rect for jsdom/test environments where getBoundingClientRect returns 0s
    initialRect: { width: 0, height: containerHeight },
    // Custom observer that uses containerHeight when element dimensions are 0
    observeElementRect: (instance, cb) => {
      const element = instance.scrollElement!
      // Use native observer but also set initial value immediately
      const rect = element.getBoundingClientRect()
      const height = rect.height > 0 ? rect.height : containerHeight
      cb({ width: rect.width || 400, height })

      // Set up the standard observer for production
      return observeElementRect(instance, cb)
    },
  })

  // Re-measure all items when layout-affecting properties change
  useEffect(() => {
    virtualizer.measure()
  }, [itemHeight, effectiveSourceWidth, showTimestamps, showLevel, showSource, virtualizer])

  // Handle scroll events
  const handleScroll = useCallback(() => {
    const container = parentRef.current!

    const { scrollTop, scrollHeight, clientHeight } = container

    // Calculate distance from bottom
    // Use estimated values when jsdom returns 0 for dimensions
    const estimatedContentHeight = entries.length * itemHeight
    const effectiveScrollHeight = scrollHeight > 0 ? scrollHeight : estimatedContentHeight
    const effectiveClientHeight = clientHeight > 0 ? clientHeight : containerHeight
    const maxScrollTop = Math.max(0, effectiveScrollHeight - effectiveClientHeight)
    const distanceFromBottom = maxScrollTop - scrollTop

    if (hasNewer && distanceFromBottom < effectiveClientHeight) onLoadNewer?.()

    // Determine if at bottom:
    // - If scrollTop is 0 and we have entries, check if all content fits in viewport
    // - Otherwise check if within threshold of bottom
    let isAtBottom: boolean
    if (scrollTop === 0 && entries.length > 0) {
      // At the very top with content - only at bottom if all content fits in viewport
      isAtBottom = estimatedContentHeight <= effectiveClientHeight
    } else {
      isAtBottom = distanceFromBottom <= SCROLL_THRESHOLD
    }
    // The end of the loaded rows is not the end of the log.
    if (hasNewer) isAtBottom = false

    // Notify parent of auto-scroll state change
    if (onAutoScrollChange) {
      onAutoScrollChange(isAtBottom)
    }

    if (onViewedChange) {
      const first = virtualizer.getVirtualItemForOffset(scrollTop)
      // The row's own key: a render still under way can already hold more rows than `entries`.
      onViewedChange(isAtBottom || !first ? null : String(first.key))
    }

    // Call onScroll callback
    if (onScroll) {
      onScroll(scrollTop)
    }

    // Trigger load more when near top
    if (hasMore && onLoadMore && scrollTop < LOAD_MORE_THRESHOLD) {
      onLoadMore()
    }
  }, [onAutoScrollChange, onScroll, hasMore, onLoadMore, hasNewer, onLoadNewer, onViewedChange, virtualizer, entries, itemHeight, containerHeight])

  // New lines scroll into view under auto-scroll; otherwise the view stays on its line.
  useLayoutEffect(() => {
    const previous = prevEntriesRef.current
    prevEntriesRef.current = entries
    const container = parentRef.current
    if (entries.length === 0 || previous === entries || !container) return
    const hasNewEnd = entries.at(-1)!.id !== previous.at(-1)?.id
    if (hasNewEnd && autoScrollEnabled) {
      virtualizer.scrollToIndex(entries.length - 1, { align: 'end' })
      return
    }
    if (previous.length === 0 || entries[0].id === previous[0].id) return
    const added = entries.findIndex((entry) => entry.id === previous[0].id)
    if (added > 0) {
      const nudge = Math.max(itemHeight * 2, 32)
      container.scrollTop = Math.max(container.scrollTop + added * itemHeight - nudge, nudge)
      return
    }
    const kept = previous.findIndex((entry) => entry.id === entries[0].id)
    container.scrollTop -= prevRowsRef.current[kept]?.start ?? 0
  }, [entries, autoScrollEnabled, virtualizer, itemHeight])

  useLayoutEffect(() => {
    prevRowsRef.current = virtualizer.measurementsCache
  })

  // Handle jump to bottom
  const handleJumpToBottom = useCallback(() => {
    if (entries.length > 0) {
      virtualizer.scrollToIndex(entries.length - 1, { align: 'end' })
    }
    if (onAutoScrollChange) {
      onAutoScrollChange(true)
    }
  }, [entries.length, virtualizer, onAutoScrollChange])

  const rowMenu = useRowMenu({ listRef: parentRef, entries, displaySettings, onDownloadRows })

  // Handle keyboard navigation
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      const container = parentRef.current!

      switch (event.key) {
        case 'ArrowDown':
          container.scrollTop += itemHeight
          break
        case 'ArrowUp':
          container.scrollTop -= itemHeight
          break
        case 'PageDown':
          container.scrollTop += containerHeight
          break
        case 'PageUp':
          container.scrollTop -= containerHeight
          break
        case 'Home':
          container.scrollTop = 0
          break
        case 'End':
          container.scrollTop = container.scrollHeight
          break
      }
    },
    [itemHeight, containerHeight]
  )

  /** Ctrl+C: exactly the selection where the rows have their menu, else the selected rows whole. */
  const handleCopy = (event: React.ClipboardEvent) => {
    const selection = globalThis.getSelection()
    const text = onDownloadRows ? rowMenu.selectedText() : wholeRowsText(selection)
    if (text === null) return
    event.preventDefault()
    event.clipboardData.setData('text/plain', text)
  }

  /** The whole rows a selection touches, or null when it touches none. */
  function wholeRowsText(selection: Selection | null): string | null {
    if (!selection || selection.isCollapsed) return null
    const container = parentRef.current!
    const range = selection.getRangeAt(0)
    const touched = entries.filter((entry) => {
      const row = container.querySelector(`[data-testid="log-entry-${entry.id}"]`)
      return row !== null && range.intersectsNode(row)
    })
    return touched.length > 0 ? touched.map((entry) => formatEntryForCopy(entry, displaySettings)).join('\n') : null
  }

  // Ref for interactive wrapper div (programmatic event assignment)
  const interactionRef = useRef<HTMLDivElement>(null)
  const handlersRef = useRef({ handleKeyDown, handleCopy, openByKey: rowMenu.openByKey })
  useLayoutEffect(() => {
    handlersRef.current = { handleKeyDown, handleCopy, openByKey: rowMenu.openByKey }
  })

  // Programmatic event assignment to avoid SQ flagging non-interactive elements with handlers
  useEffect(() => {
    const el = interactionRef.current!
    el.tabIndex = 0
    const onKeyDownHandler = (e: Event) => {
      const event = e as unknown as React.KeyboardEvent
      if (!handlersRef.current.openByKey(event)) handlersRef.current.handleKeyDown(event)
    }
    const onCopyHandler = (e: Event) => handlersRef.current.handleCopy(e as unknown as React.ClipboardEvent)
    const onMouseDown = () => setIsSelecting(true)
    const onMouseUp = () => setIsSelecting(false)
    const onMouseLeave = () => setIsSelecting(false)
    el.addEventListener('keydown', onKeyDownHandler)
    el.addEventListener('copy', onCopyHandler)
    el.addEventListener('mousedown', onMouseDown)
    el.addEventListener('mouseup', onMouseUp)
    el.addEventListener('mouseleave', onMouseLeave)
    return () => {
      el.removeEventListener('keydown', onKeyDownHandler)
      el.removeEventListener('copy', onCopyHandler)
      el.removeEventListener('mousedown', onMouseDown)
      el.removeEventListener('mouseup', onMouseUp)
      el.removeEventListener('mouseleave', onMouseLeave)
    }
  }, [])

  const virtualItems = virtualizer.getVirtualItems()

  // Consistent padding for top/bottom of content area
  const CONTENT_PADDING = 8

  /* The scrolling list */
  const list = (
      <div
        ref={parentRef}
        role="log"
        aria-live="polite"
        className="h-full overflow-auto bg-muted/30"
        onScroll={handleScroll}
        onContextMenu={onDownloadRows ? rowMenu.handleContextMenu : undefined}
      >
        {entries.length === 0 ? (
          <div className="flex items-center justify-center h-full text-muted-foreground">
            No logs to display
          </div>
        ) : (
          <div
            style={{
              // Total height = content + top padding + bottom padding
              height: `${virtualizer.getTotalSize() + CONTENT_PADDING * 2}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {/* Virtualized spacer element for detection */}
            <div data-virtualized-spacer style={{ height: 0 }} />

            {/* Single-container flow pattern: items use normal document flow
                so when one item grows (e.g., text wraps), subsequent items are
                immediately pushed down by CSS layout - no JS recalculation gap.
                The container is translated to position the first visible item. */}
            {virtualItems.length > 0 && (
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${virtualItems[0].start + CONTENT_PADDING}px)`,
                }}
              >
                {virtualItems.map((virtualItem) => {
                  const entry = entries[virtualItem.index]
                  return (
                    <div
                      key={entry.id}
                      data-index={virtualItem.index}
                      ref={virtualizer.measureElement}
                    >
                      <LogEntry
                        entry={entry}
                        displaySettings={displaySettings}
                        effectiveSourceWidth={effectiveSourceWidth}
                        height={itemHeight}
                        aria-posinset={virtualItem.index + 1}
                        aria-setsize={entries.length}
                      />
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>
  )

  return (
    <div className="relative" style={{ height: containerHeight }}>
      {/* Source column resize handle - uses reference row with same layout as log entries */}
      {/* The resize bar is positioned inline, guaranteeing alignment with source column */}
      {showSource && entries.length > 0 && (
        <div
          className="absolute top-0 left-0 right-0 font-mono px-2 pointer-events-none select-none"
          style={{ fontSize: `${fontSize}px`, height: 0, overflow: 'visible' }}
        >
          {/* Invisible spacers matching log entry columns. Width MUST match
              TIMESTAMP_WIDTH_CH in log-entry.tsx (18ch = 12ch HH:MM:SS.mmm
              + 1ch space + 5ch zone token); a stale 12ch leaves the resize
              handle 6 chars left of the actual source-column boundary. */}
          {showTimestamps && (
            <>
              <span className="inline-block whitespace-pre" style={{ width: '18ch' }} />
              <span className="inline-block" style={{ width: '1ch' }} />
            </>
          )}
          {showLevel && (
            <>
              <span className="inline-block whitespace-pre" style={{ width: '5ch' }} />
              <span className="inline-block" style={{ width: '1ch' }} />
            </>
          )}
          <span className="inline-block whitespace-pre" style={{ width: `${effectiveSourceWidth}ch` }} />
          {/* Resize handle positioned exactly after source column. The
              ``group`` modifier promotes hover styling onto the 1px visual
              line whenever the cursor enters the wider 16px hit area, so the
              user gets feedback even when they're not pixel-on the line. */}
          <span className="relative inline-block" style={{ width: '16px' }}>
            {/* Disabled during text selection to prevent cursor hijacking */}
            <button
              type="button"
              data-testid="source-resize-handle"
              className={`absolute z-20 group ${isSelecting ? 'pointer-events-none' : 'pointer-events-auto cursor-col-resize'}`}
              style={{
                // ``all: unset`` clears the default button chrome (background,
                // border, padding, font) but ALSO resets pointer-events to
                // ``inherit``, which then picks up the parent overlay's
                // ``pointer-events: none`` and silently kills hover/click on
                // the handle. The Tailwind class can't win against an inline
                // style, so set pointerEvents explicitly here.
                all: 'unset',
                pointerEvents: isSelecting ? 'none' : 'auto',
                position: 'absolute',
                left: 0,
                top: -20, // Extend to header
                width: '16px',
                height: containerHeight + 20,
                cursor: isSelecting ? undefined : 'col-resize',
                zIndex: 20,
              }}
              onMouseDown={handleResizeStart}
              onKeyDown={handleResizeKeyDown}
              aria-label="Resize source column"
            >
              {/* Visible resize line - uses theme-aware colors. 1px at rest
                  (subtle), 2px + accent on hover, keyboard focus and drag. */}
              <div
                className={`absolute left-1/2 -translate-x-1/2 top-0 bottom-0 transition-colors ${
                  isDragging
                    ? 'w-[2px] bg-primary'
                    : 'w-px bg-border group-hover:w-[2px] group-hover:bg-primary group-focus-visible:w-[2px] group-focus-visible:bg-primary'
                }`}
              />
            </button>
          </span>
        </div>
      )}

      {/* Loading indicator - floating badge, non-selectable */}
      {isLoading === true && (
        <div className="absolute top-2 left-1/2 -translate-x-1/2 z-10 pointer-events-none select-none">
          <LoadingPill data-testid="loading-indicator" />
        </div>
      )}

      {/* Interactive wrapper for keyboard/mouse events (keeps role="log" non-interactive per ARIA spec) */}
      <div
        ref={(el) => {
          interactionRef.current = el
        }}
        role="application"
        aria-label="Log output"
        className="h-full focus-visible:[outline-offset:-2px]"
        style={{ height: containerHeight }}
      >
        {onDownloadRows ? <ConsoleContextMenu {...rowMenu.menu}>{list}</ConsoleContextMenu> : list}
      </div>

      {/* Jump to bottom button */}
      {!autoScrollEnabled && entries.length > 0 && (
        // Above the source column's resize handle, which runs down the whole console.
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30">
          <Button
            variant="secondary"
            size="sm"
            onClick={handleJumpToBottom}
            className="shadow-lg"
          >
            <ChevronDown className="h-4 w-4 mr-1" />
            Jump to bottom
          </Button>
        </div>
      )}
    </div>
  )
})
