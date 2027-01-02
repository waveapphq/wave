/** The console's text size as minus, number and plus in one box, 10 to 18 pixels (REQ-3.4.2.7). */

import type { ReactNode } from 'react'
import { Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'

const MIN_SIZE = 10
const MAX_SIZE = 18

function StepButton({
  label,
  disabled,
  onClick,
  children,
}: Readonly<{ label: string; disabled: boolean; onClick: () => void; children: ReactNode }>) {
  return (
    <Button
      variant="ghost"
      size="icon-2xs"
      // The box around the buttons cuts off what is drawn outside them.
      className="rounded-none focus-visible:-outline-offset-2"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}

export interface TextSizeStepperProps {
  value: number
  onChange: (size: number) => void
  disabled?: boolean
  id?: string
  'aria-describedby'?: string
}

export function TextSizeStepper({
  value,
  onChange,
  disabled = false,
  id,
  'aria-describedby': describedBy,
}: Readonly<TextSizeStepperProps>) {
  // The box's line is an inset outline, so it takes no room from the 24px buttons (REQ-5.2.1.6).
  return (
    <fieldset
      id={id}
      aria-label="Text Size"
      aria-describedby={describedBy}
      className="flex h-6 min-w-0 items-stretch overflow-hidden rounded-md outline outline-1 -outline-offset-1 outline-input"
    >
      <StepButton label="Decrease text size" disabled={disabled || value <= MIN_SIZE} onClick={() => onChange(value - 1)}>
        <Minus className="h-3 w-3" aria-hidden="true" />
      </StepButton>
      <span
        data-testid="font-size-display"
        className="flex w-8 items-center justify-center border-l border-r border-input text-xs tabular-nums"
      >
        {value}
      </span>
      <StepButton label="Increase text size" disabled={disabled || value >= MAX_SIZE} onClick={() => onChange(value + 1)}>
        <Plus className="h-3 w-3" aria-hidden="true" />
      </StepButton>
    </fieldset>
  )
}
