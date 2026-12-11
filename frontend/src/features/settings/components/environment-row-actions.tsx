/**
 * EnvironmentRowActions Component
 *
 * REQ-5.2.1.42: Settings and preferences screen - Environment row actions
 *
 * Row actions for environment table:
 * - SETTINGS-11: Actions: Edit (pencil) + kebab (Duplicate, Delete)
 *
 * Delete is dimmed on the built-in Local (REQ-4.7.10).
 */

import { useId } from 'react'
import { Pencil, MoreVertical, Copy, Trash2, Download } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { ConditionalTooltip } from '@/components/ui/tooltip'
import { LOCAL_DELETE_REASON, LOCAL_ENVIRONMENT_ID } from '@/features/settings/api/environments/types'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

// The trigger sits 13 px inside the menu (border, padding, item padding); this offset keeps the arrow clear of the menu's edge.
const DELETE_REASON_SIDE_OFFSET = 15

// ============================================================================
// Types
// ============================================================================

export interface EnvironmentRowActionsProps {
  environmentId: string
  environmentName: string
  usage: number
  onEdit: (id: string) => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
  onExport?: (id: string) => void
  className?: string
}

// ============================================================================
// Component
// ============================================================================

export function EnvironmentRowActions({
  environmentId,
  environmentName,
  onEdit,
  onDuplicate,
  onDelete,
  onExport,
  className,
}: Readonly<EnvironmentRowActionsProps>) {
  const handleEditClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    onEdit(environmentId)
  }

  const handleDuplicateClick = () => {
    onDuplicate(environmentId)
  }

  const canDelete = environmentId !== LOCAL_ENVIRONMENT_ID
  const deleteReasonId = useId()

  const handleDeleteClick = () => {
    if (canDelete) onDelete(environmentId)
  }

  return (
    <div
      data-testid="environment-row-actions"
      className={cn('flex items-center gap-1', className)}
    >
      <Button
        variant="ghost"
        size="icon"
        data-testid="action-edit"
        type="button"
        aria-label={`Edit ${environmentName}`}
        onClick={handleEditClick}
        className="h-8 w-8"
      >
        <Pencil className="h-4 w-4" data-testid="icon-pencil" />
      </Button>

      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            data-testid="action-menu-trigger"
            type="button"
            aria-haspopup="menu"
            className="h-8 w-8"
            onClick={(e) => e.stopPropagation()}
          >
            <MoreVertical className="h-4 w-4" data-testid="icon-more-vertical" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" data-testid="action-menu-content">
          {onExport && (
            <DropdownMenuItem onClick={() => onExport(environmentId)}>
              <Download className="mr-2 h-4 w-4" data-testid="icon-download" />
              Export
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={handleDuplicateClick}>
            <Copy className="mr-2 h-4 w-4" data-testid="icon-copy" />
            Duplicate
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={handleDeleteClick}
            disabled={!canDelete}
            aria-describedby={canDelete ? undefined : deleteReasonId}
            // A disabled menu item swallows pointer events; keep it hoverable so its reason shows.
            className={cn('text-error', !canDelete && 'opacity-50 data-[disabled]:pointer-events-auto')}
          >
            <ConditionalTooltip
              content={canDelete ? undefined : LOCAL_DELETE_REASON}
              disabled
              side="left"
              sideOffset={DELETE_REASON_SIDE_OFFSET}
            >
              <span className="inline-flex items-center gap-2">
                <Trash2 className="mr-2 h-4 w-4" data-testid="icon-trash" />
                Delete
              </span>
            </ConditionalTooltip>
            {/* Hidden from the item's name; read as its description. */}
            {!canDelete && <span id={deleteReasonId} hidden>{LOCAL_DELETE_REASON}</span>}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
