/** The right-click menu of the console's rows (REQ-3.4.2.7). */

import type { ReactNode } from 'react'
import { Copy, Download, TextSelect } from 'lucide-react'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu'

const ICON_CLASS = 'mr-2 h-4 w-4'

export interface ConsoleContextMenuProps {
  /** How many rows the menu acts on. */
  rowCount: number
  hasSelection: boolean
  onCopySelection: () => void
  onCopyRows: () => void
  onDownloadRows: () => void
  /** The scrolling list of rows, one element that takes the menu's handlers. */
  children: ReactNode
}

export function ConsoleContextMenu({
  rowCount,
  hasSelection,
  onCopySelection,
  onCopyRows,
  onDownloadRows,
  children,
}: Readonly<ConsoleContextMenuProps>) {
  const rows = rowCount > 1 ? 'Rows' : 'Row'
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        <ContextMenuItem disabled={!hasSelection} onSelect={onCopySelection}>
          <TextSelect className={ICON_CLASS} aria-hidden="true" />
          Copy Selection
        </ContextMenuItem>
        <ContextMenuItem onSelect={onCopyRows}>
          <Copy className={ICON_CLASS} aria-hidden="true" />
          Copy {rows}
        </ContextMenuItem>
        <ContextMenuItem onSelect={onDownloadRows}>
          <Download className={ICON_CLASS} aria-hidden="true" />
          Download {rows}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
