/** What a reset, a close or a new run does to the files of the open Test or Function (ARTIF-17). */

import type { ReactNode } from 'react'
import { Check, Trash2 } from 'lucide-react'
import { countText } from '@/lib/pluralize'

function SchemeRow({ icon, scheme, children }: Readonly<{ icon: ReactNode; scheme: string; children: ReactNode }>) {
  return (
    <div className="flex items-center gap-2 px-3 py-2 [&+&]:border-t [&+&]:border-border">
      {icon}
      <code translate="no" className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-xs">
        {scheme}
      </code>
      {children}
    </div>
  )
}

/** Shows nothing when no file goes. */
export function FileLossRows({ count }: Readonly<{ count: number }>) {
  if (count < 1) return null
  return (
    <div data-testid="file-loss-rows" className="rounded-md border border-border text-left">
      <SchemeRow icon={<Trash2 className="h-4 w-4 shrink-0 text-error" aria-hidden="true" />} scheme="artifact://">
        <span className="text-xs text-warning">{countText(count, 'file')} will be permanently deleted</span>
      </SchemeRow>
      <SchemeRow icon={<Check className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />} scheme="testdata://">
        <span className="text-xs text-muted-foreground">Remains intact</span>
      </SchemeRow>
    </div>
  )
}
