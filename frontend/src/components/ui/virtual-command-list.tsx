/** A cmdk list that draws only the rows in view above 50 rows; keys still reach every row (SQL-12, OS-13). */

import { Fragment, useLayoutEffect, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { defaultRangeExtractor, useVirtualizer, type Range, type Virtualizer } from '@tanstack/react-virtual'

import { CommandList } from '@/components/ui/command'

/** A list of more rows than this draws only the rows in view. */
export const VIRTUAL_ROWS_ABOVE = 50

const NAVIGATION_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End'])

/** What a row spreads onto its CommandItem, so the list can place and measure it. */
export interface VirtualRowProps {
  'data-index': number
  /** Above 50 rows only the drawn rows exist, so each tells a screen reader the list's full size and its place. */
  'aria-setsize'?: number
  'aria-posinset'?: number
  ref?: Ref<HTMLDivElement>
  style?: CSSProperties
}

export interface VirtualCommandListState {
  count: number
  /** The active row, the one cmdk highlights and Enter picks. */
  active: number
  /** cmdk's controlled value: the active row's value. */
  value: string
  onValueChange: (value: string) => void
  /** Moves the active row on the arrow keys, Home and End; any other key passes through. */
  onKeyDown: (event: KeyboardEvent) => void
  listRef: Ref<HTMLDivElement>
  /** The list's id and its active row's id for aria-controls and aria-activedescendant; undefined until drawn. */
  listId: string | undefined
  activeId: string | undefined
  virtualizer: Virtualizer<HTMLDivElement, Element> | null
}

/** The keyboard cursor and the row window of a list whose rows carry `values`, each its own; a new `resetKey` (the typed text) moves the cursor to the first row. */
export function useVirtualCommandList(
  values: readonly string[],
  resetKey: string,
  estimateSize: number,
): VirtualCommandListState {
  const count = values.length
  // State, not a ref: a list that mounts after its owner (in a popover) must render the owner again.
  const [listElement, setListElement] = useState<HTMLDivElement | null>(null)
  const [cursor, setCursor] = useState({ resetKey, index: 0, previous: 0 })
  const current = cursor.resetKey === resetKey
  const last = Math.max(count - 1, 0)
  const active = current ? Math.min(cursor.index, last) : 0
  const previous = current ? Math.min(cursor.previous, last) : 0
  const virtual = count > VIRTUAL_ROWS_ABOVE
  const virtualizer = useVirtualizer({
    count,
    enabled: virtual,
    getScrollElement: () => listElement,
    estimateSize: () => estimateSize,
    // A row not laid out yet measures 0 and keeps its estimate.
    measureElement: (element) => element.getBoundingClientRect().height || estimateSize,
    overscan: 8,
    // Keep the active and the previous row drawn: cmdk jumps to the first row when its highlighted row unmounts.
    rangeExtractor: (range: Range) =>
      [...new Set([...defaultRangeExtractor(range), previous, active])].sort((a, b) => a - b),
  })

  // cmdk sets row ids, so read the active row's id after drawing; the virtualizer draws late, so drawn rows are a dependency.
  const drawnRows = virtual ? virtualizer.getVirtualItems().length : count
  const [activeId, setActiveId] = useState<string | undefined>(undefined)
  useLayoutEffect(() => {
    setActiveId(listElement?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.id || undefined)
  }, [listElement, active, drawnRows])

  const moveTo = (index: number) => {
    setCursor({ resetKey, index, previous: active })
    if (virtual) {
      virtualizer.scrollToIndex(index, { align: 'auto' })
    } else {
      listElement?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' })
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (count === 0 || !NAVIGATION_KEYS.has(event.key) || event.nativeEvent.isComposing) return
    event.preventDefault()
    if (event.key === 'Home') moveTo(0)
    else if (event.key === 'End') moveTo(count - 1)
    else if (event.key === 'ArrowDown') moveTo(Math.min(active + 1, count - 1))
    else moveTo(Math.max(active - 1, 0))
  }

  return {
    count,
    active,
    value: values[active] ?? '',
    onValueChange: (value) => {
      const index = values.indexOf(value)
      if (index >= 0) setCursor({ resetKey, index, previous: active })
    },
    onKeyDown,
    listRef: setListElement,
    listId: listElement?.id || undefined,
    activeId: listElement === null ? undefined : activeId,
    virtualizer: virtual ? virtualizer : null,
  }
}

/** The list: `children` (an empty line, a header) first, then every row, or above 50 only the rows in view. */
export function VirtualCommandList({
  list,
  renderRow,
  children,
}: Readonly<{
  list: VirtualCommandListState
  renderRow: (index: number, rowProps: VirtualRowProps) => ReactNode
  children?: ReactNode
}>) {
  const { virtualizer } = list
  return (
    <CommandList ref={list.listRef}>
      {children}
      {virtualizer === null ? (
        Array.from({ length: list.count }, (_, index) => (
          <Fragment key={index}>{renderRow(index, { 'data-index': index })}</Fragment>
        ))
      ) : (
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((row) => (
            <Fragment key={row.key}>
              {renderRow(row.index, {
                'data-index': row.index,
                'aria-setsize': list.count,
                'aria-posinset': row.index + 1,
                ref: virtualizer.measureElement,
                style: { position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${row.start}px)` },
              })}
            </Fragment>
          ))}
        </div>
      )}
    </CommandList>
  )
}
