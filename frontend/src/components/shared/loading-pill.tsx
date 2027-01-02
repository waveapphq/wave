/** The floating "Loading…" chip a list shows while more of it loads; each caller places it. */

import type { HTMLAttributes } from 'react'
import { Loader2 } from 'lucide-react'

import { cn } from '@/lib/utils'

export function LoadingPill({ className, ...props }: Readonly<HTMLAttributes<HTMLDivElement>>) {
  return (
    <div
      {...props}
      className={cn(
        'flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground shadow-lg',
        className,
      )}
    >
      <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
      Loading…
    </div>
  )
}
