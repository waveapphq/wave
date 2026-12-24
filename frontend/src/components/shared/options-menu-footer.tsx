/** The last row of an options menu: Manage Defaults, and Restore Defaults while an option differs (REQ-5.2.1.42). */

import { Undo2 } from 'lucide-react'
import { SettingsLinkButton } from '@/components/shared/settings-link-button'
import { ConditionalTooltip, ICON_TOOLTIP_SIDE_OFFSET } from '@/components/ui/tooltip'

const DEFAULTS_PAGE = '/settings/general/workbench'
const RESTORE_LABEL = 'Restore Defaults'

export interface OptionsMenuFooterProps {
  /** An option of the menu differs from its default. */
  changed: boolean
  onRestore?: () => void
  /** Closes the menu. */
  onClose: () => void
}

export function OptionsMenuFooter({ changed, onRestore, onClose }: Readonly<OptionsMenuFooterProps>) {
  return (
    <div className="flex border-t p-1">
      <SettingsLinkButton
        label="Manage Defaults"
        path={DEFAULTS_PAGE}
        onClose={onClose}
        data-testid="manage-defaults"
        className={changed ? 'pr-0' : undefined}
      />
      {changed ? (
        <ConditionalTooltip content={RESTORE_LABEL} side="bottom" sideOffset={ICON_TOOLTIP_SIDE_OFFSET}>
          <button
            type="button"
            data-testid="restore-defaults"
            aria-label={RESTORE_LABEL}
            onClick={onRestore}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Undo2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          </button>
        </ConditionalTooltip>
      ) : null}
    </div>
  )
}
