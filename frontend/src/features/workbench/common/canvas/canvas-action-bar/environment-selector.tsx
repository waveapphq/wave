/** The toolbar button that names the chosen Environment and opens the Environment window (REQ-5.2.1.28). */

import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'

interface EnvironmentSelectorProps {
  selectedEnvName: string | null
  onOpen: () => void
  /** Mirror lock: a watching viewer cannot change the run environment. */
  disabled?: boolean
}

export function EnvironmentSelector({
  selectedEnvName,
  onOpen,
  disabled,
}: Readonly<EnvironmentSelectorProps>): ReactNode {
  return (
    <Button
      data-testid="environment-selector"
      variant="outline"
      size="sm"
      disabled={disabled}
      onClick={onOpen}
      className="h-8 gap-1.5 min-w-[160px] justify-between"
    >
      <span className="text-sm truncate">{selectedEnvName || 'Select Environment'}</span>
    </Button>
  )
}
