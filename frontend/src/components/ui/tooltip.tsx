/**
 * The one WAVE tooltip - REQ-5.2.1.17
 *
 * Every hover hint in the product comes from this component. It fixes the
 * surface, arrow, stacking, Escape, close-on-leave, keyboard-only focus and
 * not-shown-on-touch; a call site chooses only delay, side/align, the wide
 * variant, and whether there is content at all.
 */

import * as React from 'react'
import * as RadixTooltip from '@radix-ui/react-tooltip'
import { cn, detectTouchDevice } from '@/lib/utils'

/**
 * System-wide tooltip timings:
 * - ENABLED (500): hover hints on functional controls. Long enough that a
 *   quick mouse sweep does not flash a tooltip on every icon.
 * - DISABLED (100): explanations for controls whose click does nothing; the
 *   user is asking "why didn't that work?" so the answer must surface fast.
 */
export const ENABLED_TOOLTIP_DELAY_MS = 500
export const DISABLED_TOOLTIP_DELAY_MS = 100

let handingFocusBack = false

/** Hand focus back to the control that opened a closing window, with no hint on it (SHELL-7b). */
export function handFocusBack(opener: HTMLElement): void {
  handingFocusBack = true
  try {
    opener.focus()
  } finally {
    handingFocusBack = false
  }
}

const WINDOW_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'

// The element that held focus last: a window that closed leaves it detached from the page.
let lastFocus: Element | null = null
// The controls that had focus when focus moved into a window: the ones a closing window hands focus back to.
const openers = new WeakSet<Element>()
// The opener a closing window just handed focus to, until focus moves on.
let handedBackTo: Element | null = null

function windowOf(element: Element | null): Element | null {
  return element?.closest(WINDOW_SELECTOR) ?? null
}

function onFocusIn(target: Element): void {
  const closedWindow = lastFocus !== null && !lastFocus.isConnected && windowOf(lastFocus) !== null
  handedBackTo = closedWindow && openers.delete(target) ? target : null
  const enteredWindow = windowOf(target)
  if (lastFocus !== null && enteredWindow !== null && enteredWindow !== windowOf(lastFocus)) openers.add(lastFocus)
  lastFocus = target
}

let listening = false

// Installed once, by the first hint on the page, so a module that imports the tooltip still loads without a page.
function listenForReturnedFocus(): void {
  if (listening) return
  listening = true
  // A focusin always targets an element.
  document.addEventListener('focusin', (event) => onFocusIn(event.target as Element), true)
  // A closing window can leave focus on the page body, where no focusin fires: a Tab moves focus from where it is now.
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Tab') lastFocus = document.activeElement
    },
    true,
  )
}

/** Focus on this element comes back from a window that just closed, whatever closed it (SHELL-7b). */
function isFocusHandedBack(target: EventTarget): boolean {
  return handingFocusBack || target === handedBackTo
}

/** Focus opens the hint only from the keyboard, never on focus a closing window hands back (SHELL-7b). */
function keepClosedUnlessKeyboardFocus(event: React.FocusEvent): void {
  if (isFocusHandedBack(event.target) || !event.target.matches(':focus-visible')) event.preventDefault()
}

/** Offset that sets the arrow of a bottom tooltip against an icon-only toolbar button's edge. */
export const ICON_TOOLTIP_SIDE_OFFSET = -4

export interface ConditionalTooltipProps {
  /** Tooltip body. Empty (undefined / null / '') renders the trigger unwrapped. */
  content: React.ReactNode
  /** A single trigger node, rendered unchanged. */
  children: React.ReactElement
  /** When true, uses the faster disabled-state delay. */
  disabled?: boolean
  /** Explicit hover delay override; falls back to the system constants. */
  delayMs?: number
  side?: React.ComponentProps<typeof RadixTooltip.Content>['side']
  align?: React.ComponentProps<typeof RadixTooltip.Content>['align']
  sideOffset?: number
  /** Wrap and cap the width for content of unbounded length: at 30vw, or 'fixed' at 26rem so a reason keeps its line count on any screen. */
  wide?: boolean | 'fixed'
  /** Controlled open, so code can show the hint on a key press. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** The body holds a control: the pointer can enter it and Tab reaches it (SHELL-7e). */
  interactive?: boolean
  /** The body as plain text, for a screen reader, where the body holds a control. */
  contentLabel?: string
}

/** Keyboard reach of a control inside a hint: Tab enters from the trigger and leaves to what follows it, Escape closes. */
function useKeyboardReach({ open, onOpenChange }: Pick<ConditionalTooltipProps, 'open' | 'onOpenChange'>) {
  const [selfOpen, setSelfOpen] = React.useState(false)
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  const contentRef = React.useRef<HTMLDivElement>(null)
  const isOpen = open ?? selfOpen

  const setOpen = (next: boolean) => {
    setSelfOpen(next)
    onOpenChange?.(next)
  }
  const isInside = (target: EventTarget | null) => contentRef.current?.contains(target as Node | null) === true
  // The body is drawn a second time, hidden, for screen readers; only the visible copy takes focus.
  const control = () => contentRef.current?.querySelector<HTMLElement>('button, a[href]')

  return {
    open: isOpen,
    setOpen,
    triggerProps: {
      ref: triggerRef,
      onKeyDown: (event: React.KeyboardEvent) => {
        const target = isOpen && event.key === 'Tab' && !event.shiftKey ? control() : null
        if (!target) return
        event.preventDefault()
        target.focus()
      },
      onBlur: (event: React.FocusEvent) => {
        if (isInside(event.relatedTarget)) event.preventDefault()
      },
    },
    contentProps: {
      ref: contentRef,
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.key !== 'Tab' && event.key !== 'Escape') return
        // Tab moves on from the trigger, where the browser takes it from here.
        triggerRef.current?.focus()
        if (event.shiftKey) event.preventDefault()
        if (event.key === 'Escape') setOpen(false)
      },
      onBlur: (event: React.FocusEvent) => {
        if (!isInside(event.relatedTarget) && event.relatedTarget !== triggerRef.current) setOpen(false)
      },
    },
  }
}

export function ConditionalTooltip({
  content,
  children,
  disabled = false,
  delayMs,
  side = 'top',
  align = 'center',
  sideOffset = 4,
  wide = false,
  open,
  onOpenChange,
  interactive = false,
  contentLabel,
}: Readonly<ConditionalTooltipProps>) {
  React.useEffect(listenForReturnedFocus, [])
  const reach = useKeyboardReach({ open, onOpenChange })
  if (content === undefined || content === null || content === '') {
    return children
  }
  if (detectTouchDevice()) {
    return children
  }
  const resolvedDelay = delayMs ?? (disabled ? DISABLED_TOOLTIP_DELAY_MS : ENABLED_TOOLTIP_DELAY_MS)
  return (
    <RadixTooltip.Provider
      delayDuration={resolvedDelay}
      skipDelayDuration={0}
      disableHoverableContent={!interactive}
    >
      <RadixTooltip.Root open={interactive ? reach.open : open} onOpenChange={interactive ? reach.setOpen : onOpenChange}>
        <RadixTooltip.Trigger asChild onFocus={keepClosedUnlessKeyboardFocus} {...(interactive ? reach.triggerProps : undefined)}>
          {children}
        </RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content
            data-slot="tooltip-content"
            aria-label={contentLabel}
            {...(interactive ? reach.contentProps : undefined)}
            side={side}
            align={align}
            sideOffset={sideOffset}
            className={cn(
              'z-[100] rounded-md px-2.5 py-[5px] text-xs text-popover-foreground shadow-md',
              'bg-[var(--color-bg-card)] dark:bg-popover',
              'border border-foreground/20 dark:border-white/15',
              'animate-in fade-in-0 zoom-in-95',
              'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
              'data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
              wide ? 'whitespace-normal break-words' : 'whitespace-nowrap',
              wide === true && 'max-w-[30vw]',
              wide === 'fixed' && 'max-w-[26rem]',
            )}
          >
            {content}
            <RadixTooltip.Arrow asChild>
              <span
                data-slot="tooltip-arrow"
                className={cn(
                  'z-[100] size-2.5 translate-y-[calc(-50%_-_1px)] rotate-45 rounded-[2px]',
                  'bg-[var(--color-bg-card)] dark:bg-popover',
                  'border-b border-r border-foreground/20 dark:border-white/15',
                )}
              />
            </RadixTooltip.Arrow>
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  )
}
