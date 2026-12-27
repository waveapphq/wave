/** The console rows' own selection, exact copy and right-click menu (REQ-3.4.2.7). */

import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { readSelection, selectedRows, type RowSelection, type SelectedRows } from '@/components/shared/console/row-selection'
import { formatEntryForCopy } from '@/components/shared/console/log-entry'
import { copyText } from '@/lib/clipboard'
import type { DisplaySettings, LogEntry } from '@/types/console'

interface MenuTarget {
  rows: LogEntry[]
  /** The selected text; empty when the menu acts on the clicked row. */
  selection: string
}

const NO_TARGET: MenuTarget = { rows: [], selection: '' }

function ignoreCopyOutcome(): void {
  // A failed copy is deliberately silent, as in the shared copy control.
}

function copySilently(text: string): void {
  copyText(text).then(ignoreCopyOutcome, ignoreCopyOutcome)
}

interface RowMenuInput {
  listRef: RefObject<HTMLElement | null>
  entries: LogEntry[]
  displaySettings: DisplaySettings
  /** Turns the menu and the exact copy on. */
  onDownloadRows?: (rows: LogEntry[]) => void
}

export function useRowMenu({ listRef, entries, displaySettings, onDownloadRows }: RowMenuInput) {
  const enabled = onDownloadRows !== undefined
  const selectionRef = useRef<RowSelection | null>(null)
  // A key opens the menu on the selection only, never on a row the browser picks.
  const openedByKey = useRef(false)
  const [target, setTarget] = useState(NO_TARGET)

  const selected = (): SelectedRows | null => {
    selectionRef.current = readSelection(listRef.current!, selectionRef.current)
    return selectedRows(entries, selectionRef.current, displaySettings)
  }

  // A layout effect, so the listener goes in the same step as the list it reads.
  useLayoutEffect(() => {
    if (!enabled) return
    const follow = () => {
      selectionRef.current = readSelection(listRef.current!, selectionRef.current)
    }
    document.addEventListener('selectionchange', follow)
    return () => document.removeEventListener('selectionchange', follow)
  }, [enabled, listRef])

  const handleContextMenu = (event: React.MouseEvent) => {
    const current = selected()
    const rowId = (event.target as Element).closest<HTMLElement>('[data-entry-id]')?.dataset.entryId
    if (current && (openedByKey.current || current.rows.some((row) => row.id === rowId))) {
      setTarget({ rows: current.rows, selection: current.text })
      return
    }
    const row = entries.find((entry) => entry.id === rowId)
    if (!row) {
      event.preventDefault()
      return
    }
    globalThis.getSelection()?.removeAllRanges()
    selectionRef.current = null
    setTarget({ rows: [row], selection: '' })
  }

  /** Shift+F10 and the menu key open the menu on the selection; true when the key was one of them. */
  const openByKey = (event: React.KeyboardEvent): boolean => {
    if (!enabled || !(event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) return false
    event.preventDefault()
    if (!selected()) return true
    const at = globalThis.getSelection()!.getRangeAt(0).getBoundingClientRect()
    openedByKey.current = true
    listRef.current!.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at.left, clientY: at.bottom }),
    )
    openedByKey.current = false
    return true
  }

  return {
    /** The selected text for Ctrl+C, or null to leave the copy to the browser. */
    selectedText: () => selected()?.text ?? null,
    openByKey,
    handleContextMenu,
    menu: {
      rowCount: target.rows.length,
      hasSelection: target.selection !== '',
      onCopySelection: () => copySilently(target.selection),
      onCopyRows: () => copySilently(target.rows.map((row) => formatEntryForCopy(row, displaySettings)).join('\n')),
      onDownloadRows: () => onDownloadRows?.(target.rows),
    },
  }
}
