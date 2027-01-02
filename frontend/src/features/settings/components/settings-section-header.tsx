/** Settings section header: title, optional subtitle and actions slot (SETTINGS-7, SETTINGS-17), Cancel and Save disabled until a change (NET-1, SETTINGS-18). */

import type { ReactNode } from 'react'
import { Save } from 'lucide-react'
import { Button } from '@/components/ui/button'

export interface SettingsSectionHeaderProps {
  title: string
  subtitle?: string
  subtitleTestId?: string
  /** Header actions of a section that does not stage edits, such as Import or New. */
  actions?: ReactNode
  dirty?: boolean
  saving?: boolean
  /** Disables Save alone, for a staged value that cannot be saved. */
  saveDisabled?: boolean
  onCancel?: () => void
  onSave?: () => void
}

export function SettingsSectionHeader({
  title,
  subtitle,
  subtitleTestId,
  actions,
  dirty = false,
  saving = false,
  saveDisabled = false,
  onCancel,
  onSave,
}: Readonly<SettingsSectionHeaderProps>) {
  const showActions = onCancel !== undefined && onSave !== undefined
  const header = (
    <div className="flex items-center justify-between gap-6">
      <h2 className="min-w-0 text-lg font-semibold">{title}</h2>
      {showActions && (
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="secondary" size="sm" disabled={saving || !dirty} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={!dirty || saveDisabled}
            loading={saving}
            leftIcon={<Save className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={onSave}
          >
            Save
          </Button>
        </div>
      )}
      {!showActions && actions !== undefined && (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      )}
    </div>
  )
  if (subtitle === undefined) return header
  return (
    <div className="space-y-1">
      {header}
      <p data-testid={subtitleTestId} className="text-sm text-muted-foreground">
        {subtitle}
      </p>
    </div>
  )
}
