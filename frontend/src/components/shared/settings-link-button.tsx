/** The gear row at the end of a menu that opens a Settings page in the same tab (REQ-5.2.1.42). */

import type { ComponentPropsWithoutRef } from 'react'
import { Settings } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { cn } from '@/lib/utils'

export interface SettingsLinkButtonProps extends Omit<ComponentPropsWithoutRef<'button'>, 'type' | 'onClick' | 'children'> {
  label: string
  /** The Settings page it opens. */
  path: string
  /** Closes the menu before the page opens. */
  onClose: () => void
}

export function SettingsLinkButton({ label, path, onClose, className, ...props }: Readonly<SettingsLinkButtonProps>) {
  const navigate = useNavigate()

  const handleClick = () => {
    onClose()
    void navigate(path)
  }

  return (
    <button
      type="button"
      {...props}
      onClick={handleClick}
      className={cn(
        'flex w-full items-center justify-start gap-2 whitespace-nowrap rounded-sm px-2 py-1.5 text-left text-sm text-muted-foreground',
        'hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </button>
  )
}
