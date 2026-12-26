/** OnboardingNodeFlow: the empty canvas placeholder, linked from Start by a dashed edge. */

import { memo } from 'react'
import { Handle, Position } from '@xyflow/react'
import { cn } from '@/lib/utils'

type OnboardingNodeFlowProps = Record<string, never>

export const OnboardingNodeFlow = memo(function OnboardingNodeFlow() {
  return (
    <div
      data-testid="onboarding-placeholder"
      data-border="dashed"
      className={cn(
        'flex flex-col items-center gap-3 p-4',
        'rounded-lg border-2 border-dashed',
        'border-muted-foreground/30 bg-muted/20',
        // Fixed 220 px at x -110 centers it on x 0 under the 100 px Start, so the edge runs straight.
        'w-[220px]'
      )}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="w-3 h-3 !bg-muted-foreground/50 border-2 border-card opacity-0"
      />

      <p
        data-testid="onboarding-hint"
        className="text-sm text-muted-foreground text-center"
      >
        Drag a Block from the palette or press Ctrl+Space.
      </p>
    </div>
  )
})

export type { OnboardingNodeFlowProps }
