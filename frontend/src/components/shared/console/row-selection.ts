/** The selected console text, each end kept as a line and a place in it, so it outlives its row (REQ-3.4.2.7). */

import { formatEntryForCopy } from '@/components/shared/console/log-entry'
import { formatTimestamp } from '@/lib/timestamp-format'
import { useTimezoneStore } from '@/stores/timezone-store'
import type { DisplaySettings, LogEntry } from '@/types/console'

interface RowPoint {
  entryId: string
  column: string
  /** Characters into the column as it is drawn. */
  offset: number
}

export interface RowSelection {
  anchor: RowPoint
  focus: RowPoint
  /** Where the page held the start; out of the page once its row left the screen. */
  anchorNode: Node | null
  /** The drawn line the browser moved a lost start to when the selection was extended. */
  standInId: string | null
}

const ROW = '[data-entry-id]'

function elementOf(node: Node | null): Element | null | undefined {
  return node instanceof Element ? node : node?.parentElement
}

/** The line and place a selection end stands at, or null when it stands in no row. */
function pointAt(list: Element, node: Node | null, offset: number): RowPoint | null {
  const element = elementOf(node)
  const row = element?.closest(ROW)
  if (!node || !element || !row || !list.contains(row)) return null
  const entryId = row.getAttribute('data-entry-id') as string
  const cell = element.closest('[data-column]')
  if (cell) {
    const before = document.createRange()
    before.selectNodeContents(cell)
    before.setEnd(node, offset)
    return { entryId, column: cell.getAttribute('data-column') as string, offset: before.toString().length }
  }
  // Between two columns: the end belongs to the row's start or to its end.
  const atStart = offset === 0
  return atStart ? { entryId, column: 'start', offset: 0 } : { entryId, column: 'message', offset: Infinity }
}

/** True when `point` is where the browser put the start of `held` after its row left the screen. */
function isStandIn(list: Element, held: RowSelection, point: RowPoint): boolean {
  if (list.contains(held.anchorNode)) return false
  if (held.standInId === point.entryId) return true
  const drawn = Array.from(list.querySelectorAll(ROW), (row) => row.getAttribute('data-entry-id'))
  return point.entryId === drawn[0] || point.entryId === drawn.at(-1)
}

/** The selection as the page has it now; an end whose row was taken off the screen keeps its place. */
export function readSelection(list: Element, held: RowSelection | null): RowSelection | null {
  const selection = globalThis.getSelection()
  if (!selection || selection.rangeCount === 0) return null
  const anchor = pointAt(list, selection.anchorNode, selection.anchorOffset)
  const focus = pointAt(list, selection.focusNode, selection.focusOffset)
  if (selection.isCollapsed && anchor) return null
  const lost = (node: Node | null) => node !== null && list.contains(node)
  const to = focus ?? (lost(selection.focusNode) ? held?.focus : undefined)
  if (!to) return null
  if (held && (anchor ? isStandIn(list, held, anchor) : lost(selection.anchorNode))) {
    return { ...held, focus: to, standInId: anchor?.entryId ?? held.standInId }
  }
  return anchor && { anchor, focus: to, anchorNode: selection.anchorNode, standInId: null }
}

/** Where a point stands in the line's text as Copy Row gives it. */
function placeInText(entry: LogEntry, point: RowPoint, settings: DisplaySettings): number {
  const text = formatEntryForCopy(entry, settings)
  const message = text.length - entry.message.length
  if (point.column === 'message') return Math.min(text.length, message + point.offset)
  if (point.column === 'start') return 0
  const time = settings.showTimestamps
    ? formatTimestamp(entry.timestamp, 'time', useTimezoneStore.getState().mode).length
    : 0
  if (point.column === 'timestamp') return Math.min(time, point.offset)
  const level = settings.showTimestamps ? time + 1 : 0
  if (point.column === 'level') return level + point.offset
  const source = settings.showLevel ? level + entry.level.padEnd(5).length + 1 : level
  // The drawn source is padded on the left; its text stands in brackets.
  const padding = Math.max(0, settings.sourceWidth - entry.source.length)
  return source + 1 + Math.min(entry.source.length, Math.max(0, point.offset - padding))
}

export interface SelectedRows {
  rows: LogEntry[]
  text: string
}

/** The selected lines, first to last, and exactly the selected text. */
export function selectedRows(
  entries: readonly LogEntry[],
  selection: RowSelection | null,
  settings: DisplaySettings,
): SelectedRows | null {
  if (!selection) return null
  const placed = [selection.anchor, selection.focus].map((point) => {
    const index = entries.findIndex((entry) => entry.id === point.entryId)
    return { index, at: index === -1 ? 0 : placeInText(entries[index], point, settings) }
  })
  if (placed.some(({ index }) => index === -1)) return null
  const [from, to] = placed.sort((a, b) => a.index - b.index || a.at - b.at)
  // A triple click ends before the first character of the next row.
  const last = to.at === 0 && to.index > from.index ? to.index - 1 : to.index
  const rows = entries.slice(from.index, last + 1)
  const lines = rows.map((entry) => formatEntryForCopy(entry, settings))
  if (last === to.index) lines[lines.length - 1] = lines[lines.length - 1].slice(0, to.at)
  lines[0] = lines[0].slice(from.at)
  const text = lines.join('\n')
  return text === '' ? null : { rows, text }
}
