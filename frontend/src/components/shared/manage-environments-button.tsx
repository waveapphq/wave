/** The Manage Environments row under every Environment picker's list (REQ-5.2.1.42). */

import type { KeyboardEvent } from 'react'
import { SettingsLinkButton } from '@/components/shared/settings-link-button'

const ENVIRONMENTS_PAGE = '/settings/environments'

/** Marks a picker's root; its search field and rows call moveEnvironmentFocus on a key press. */
export const ENV_PICKER_ATTR = { 'data-env-picker': '' } as const
/** Marks an Environment row, or Manage Environments, as an arrow-key stop. */
export const ENV_OPTION_ATTR = { 'data-env-option': '' } as const

/** Arrow keys move focus over the picker's rows, Manage Environments last, and back to its search box (REQ-5.2.1.42). */
export function moveEnvironmentFocus(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  // Every row and search field that calls this sits under a picker root.
  const root = event.currentTarget.closest('[data-env-picker]')!
  const options = Array.from(root.querySelectorAll<HTMLElement>('[data-env-option]'))
  const index = options.indexOf(event.currentTarget)
  if (index === -1 && event.key === 'ArrowUp') return
  event.preventDefault()
  if (index === 0 && event.key === 'ArrowUp') {
    root.querySelector('input')!.focus()
    return
  }
  const next = event.key === 'ArrowDown' ? Math.min(index + 1, options.length - 1) : index - 1
  options[next].focus()
}

export interface ManageEnvironmentsButtonProps {
  /** Closes the picker before Settings, Environments opens in the same tab. */
  onClose: () => void
  className?: string
}

export function ManageEnvironmentsButton({ onClose, className }: Readonly<ManageEnvironmentsButtonProps>) {
  return (
    <SettingsLinkButton
      label="Manage Environments"
      path={ENVIRONMENTS_PAGE}
      onClose={onClose}
      data-testid="manage-environments"
      {...ENV_OPTION_ATTR}
      onKeyDown={moveEnvironmentFocus}
      className={className}
    />
  )
}
