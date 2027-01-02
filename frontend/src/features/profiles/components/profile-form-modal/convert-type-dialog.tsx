/**
 * ConvertTypeDialog - Confirmation dialog for converting profile type to custom
 *
 * Shown when a declared parameter of a typed profile is renamed, retyped or deleted (REQ-4.7.4).
 */

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'

export interface ConvertTypeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentType: string
  onConfirm: () => void
  onCancel: () => void
}

export function ConvertTypeDialog({
  open,
  onOpenChange,
  currentType,
  onConfirm,
  onCancel,
}: Readonly<ConvertTypeDialogProps>) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Convert to Custom Type?</DialogTitle>
          <DialogDescription>
            {`Renaming, retyping or deleting a ${currentType} parameter converts this profile to the custom type. Its values and secret settings stay as they are.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={onConfirm}
          >
            Convert to Custom
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
