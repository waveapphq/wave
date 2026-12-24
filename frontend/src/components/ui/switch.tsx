import * as React from "react"
import * as SwitchPrimitives from "@radix-ui/react-switch"

import { cn } from "@/lib/utils"

// Extended props interface to ensure name attribute is passed through
interface SwitchProps extends React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root> {
  name?: string
  /** 'sm' is 28 by 16 pixels, for a dense menu. */
  size?: 'default' | 'sm'
}

const ROOT_SIZE = { default: 'h-5 w-9', sm: 'h-4 w-7' }
const THUMB_SIZE = {
  default: 'h-4 w-4 data-[state=checked]:translate-x-4',
  sm: 'h-3 w-3 data-[state=checked]:translate-x-3',
}

const Switch = React.forwardRef<
  React.ComponentRef<typeof SwitchPrimitives.Root>,
  SwitchProps
>(({ className, name, size = 'default', ...props }, ref) => {
  // Use a callback ref to set name attribute directly on the DOM element
  // Radix doesn't forward name to the button, but we need it for form accessibility
  const combinedRef = React.useCallback(
    (node: HTMLButtonElement | null) => {
      if (node && name) {
        node.setAttribute('name', name)
      }
      // Forward to external ref
      if (typeof ref === 'function') {
        ref(node)
      } else if (ref) {
        ref.current = node
      }
    },
    [ref, name]
  )

  return (
    <SwitchPrimitives.Root
      className={cn(
        "peer inline-flex shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=unchecked]:bg-input",
        ROOT_SIZE[size],
        className
      )}
      name={name}
      {...props}
      ref={combinedRef}
    >
      <SwitchPrimitives.Thumb
        className={cn(
          "pointer-events-none block rounded-full bg-background shadow-lg ring-0 transition-transform data-[state=unchecked]:translate-x-0",
          THUMB_SIZE[size]
        )}
      />
    </SwitchPrimitives.Root>
  )
})
Switch.displayName = SwitchPrimitives.Root.displayName

export { Switch }
