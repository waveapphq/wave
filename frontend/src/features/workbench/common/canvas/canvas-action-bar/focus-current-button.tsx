/**
 * FocusCurrentButton - centers the canvas on the currently executing block.
 */

import { type ReactNode } from 'react'
import { Focus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ConditionalTooltip, ICON_TOOLTIP_SIDE_OFFSET } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

const LABEL = 'Focus Current'

export interface FocusCurrentButtonProps {
  onFocusCurrent?: () => void
  disabled?: boolean
  /** Icon alone, with the label as its name and tooltip (REQ-3.2.1.3). */
  iconOnly?: boolean
}

export function FocusCurrentButton({
  onFocusCurrent,
  disabled = false,
  iconOnly = false,
}: Readonly<FocusCurrentButtonProps>): ReactNode {
  return (
    <ConditionalTooltip content={iconOnly ? LABEL : undefined} side="bottom" sideOffset={ICON_TOOLTIP_SIDE_OFFSET}>
      <Button
        data-testid="action-focus-current-button"
        variant="default"
        size="sm"
        onClick={onFocusCurrent}
        disabled={disabled}
        aria-label={iconOnly ? LABEL : undefined}
        className={cn('h-8 gap-1.5', iconOnly && 'w-8 p-0')}
      >
        <Focus className="h-4 w-4" />
        {!iconOnly && <span className="text-sm">{LABEL}</span>}
      </Button>
    </ConditionalTooltip>
  )
}
