/** Download logs: at once when nothing is filtered, else a menu with every line or the visible ones (REQ-3.4.2.7). */

import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ConditionalTooltip, ICON_TOOLTIP_SIDE_OFFSET } from '@/components/ui/tooltip'
import { countText } from '@/lib/pluralize'
import type { LogCounts } from '@/types/console'

const LABEL = 'Download logs'
export const HEADER_BUTTON_CLASS =
  'h-6 w-6 transition-[transform,background-color] duration-150 hover:bg-accent hover:scale-110 active:scale-95 disabled:hover:scale-100'

export interface ConsoleDownloadButtonProps {
  /** The filter hides some of the lines that were written. */
  filtered: boolean
  /** As of the menu's opening; null until the read answers. */
  counts: Pick<LogCounts, 'all' | 'visible'> | null
  disabled?: boolean
  onOpen?: () => void
  onDownloadAll: () => void
  onDownloadVisible: () => void
}

function DownloadItem({ label, count, onSelect }: Readonly<{ label: string; count?: number; onSelect: () => void }>) {
  return (
    <DropdownMenuItem onSelect={onSelect}>
      {label}
      {count === undefined ? null : (
        <span className="ml-auto text-xs text-muted-foreground">{countText(count, 'line')}</span>
      )}
    </DropdownMenuItem>
  )
}

export function ConsoleDownloadButton({
  filtered,
  counts,
  disabled = false,
  onOpen,
  onDownloadAll,
  onDownloadVisible,
}: Readonly<ConsoleDownloadButtonProps>) {
  const button = (
    <Button
      variant="ghost"
      size="icon"
      className={HEADER_BUTTON_CLASS}
      disabled={disabled}
      aria-label={LABEL}
      onClick={filtered ? undefined : onDownloadAll}
    >
      <Download className="h-4 w-4" />
    </Button>
  )
  if (!filtered) {
    return (
      <ConditionalTooltip content={LABEL} side="bottom" sideOffset={ICON_TOOLTIP_SIDE_OFFSET}>
        {button}
      </ConditionalTooltip>
    )
  }
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) onOpen?.()
      }}
    >
      <ConditionalTooltip content={LABEL} side="bottom" sideOffset={ICON_TOOLTIP_SIDE_OFFSET}>
        <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      </ConditionalTooltip>
      <DropdownMenuContent align="end" className="w-56">
        <DownloadItem label="Download All" count={counts?.all} onSelect={onDownloadAll} />
        <DownloadItem label="Download Visible" count={counts?.visible} onSelect={onDownloadVisible} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
