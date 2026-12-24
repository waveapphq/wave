import type { ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

export interface EditModeNoticeProps {
  open: boolean
  testId: string
  title: string
  children: ReactNode
  /** OK, Escape and the backdrop, so the notice never traps the user. */
  onAcknowledge: () => void
}

/** OK-only notice about Functions left in edit mode. */
export function EditModeNotice({
  open,
  testId,
  title,
  children,
  onAcknowledge,
}: Readonly<EditModeNoticeProps>) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onAcknowledge()
      }}
    >
      <DialogContent data-testid={testId} hideCloseButton>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-warning" aria-hidden="true" />
            {title}
          </DialogTitle>
          <DialogDescription>{children}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="default" onClick={onAcknowledge}>
            OK
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
