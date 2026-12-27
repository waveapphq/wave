/**
 * Copy-to-clipboard button (icon only, or icon plus visible text): Copy turns
 * into Check for two seconds with a screen-reader announcement; a failed copy
 * stays silent.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button, type ButtonSize } from '@/components/ui/button'
import { ConditionalTooltip, ICON_TOOLTIP_SIDE_OFFSET } from '@/components/ui/tooltip'
import { copyText } from '@/lib/clipboard'

const COPY_RESET_MS = 2000

interface CopyButtonChrome {
  /** The text, or a function that builds it on the click; null leaves the clipboard as it is. */
  value: string | (() => string | null)
  size?: ButtonSize
  className?: string
  /** Stamped on the button itself. */
  testId?: string
  /** Stamped on the transient check icon. */
  copiedTestId?: string
  /** What a screen reader hears after a successful copy. */
  announcement?: string
  /** Hover hint; empty renders the button unwrapped. */
  tooltip?: ReactNode
  /** Shown under the button while the cue is on; null while its text is not known yet. */
  copiedTooltip?: ReactNode
  /** `copiedTooltip` as plain text, where it holds a control: the hint then stays while the pointer or the focus is in it. */
  copiedTooltipLabel?: string
  disabled?: boolean
  /** Forces the cue off, so sibling buttons can show it one at a time. */
  copied?: boolean
  /** Fired on a successful copy, before the cue appears. */
  onCopied?: () => void
  /** Visible text beside the icon; it also names the button unless ariaLabel does. */
  text?: string
}

export type CopyButtonProps = CopyButtonChrome &
  (
    | { label: string; ariaLabel?: never }
    | { ariaLabel: string; label?: never }
    | { text: string; label?: never; ariaLabel?: never }
  )

export function CopyButton({
  value,
  label,
  ariaLabel,
  text,
  size,
  className,
  testId = 'copy-path-button',
  copiedTestId,
  announcement = 'Path copied',
  tooltip,
  copiedTooltip,
  copiedTooltipLabel,
  disabled,
  copied,
  onCopied,
}: Readonly<CopyButtonProps>) {
  const [selfCopied, setSelfCopied] = useState(false)
  // The hint outlives the check while the pointer or the focus is in it.
  const [hintStays, setHintStays] = useState(false)
  const [pressCount, setPressCount] = useState(0)
  const inTooltip = useRef(false)

  // The two seconds count from the press, or from the hint where its text comes later.
  const awaitsHint = copiedTooltip === null
  useEffect(() => {
    if (!selfCopied) return
    const timer = setTimeout(() => {
      setSelfCopied(false)
      setHintStays(inTooltip.current)
    }, COPY_RESET_MS)
    return () => clearTimeout(timer)
  }, [selfCopied, pressCount, awaitsHint])

  const cueIsOn = selfCopied || hintStays
  useEffect(() => {
    if (!cueIsOn) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // A hint closed under the pointer sends no leave.
      inTooltip.current = false
      setSelfCopied(false)
      setHintStays(false)
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [cueIsOn])

  const showsCue = copied ?? selfCopied
  const buttonSize = size ?? (text === undefined ? 'icon' : 'sm')
  const iconClass = buttonSize === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'

  const handleCopy = () => {
    // However the copy ends, the copied cue only appears on a real success.
    const showCopyResult = (copyResult: unknown): void => {
      if (copyResult !== true) return
      onCopied?.()
      setSelfCopied(true)
      setPressCount((count) => count + 1)
    }
    const copiedText = typeof value === 'function' ? value() : value
    if (copiedText === null) return
    copyText(copiedText).then(showCopyResult, showCopyResult)
  }

  const button = (
    <Button
      variant="ghost"
      size={buttonSize}
      className={className}
      aria-label={ariaLabel ?? text ?? `Copy path of ${label}`}
      data-testid={testId}
      data-copied={showsCue ? 'true' : undefined}
      disabled={disabled}
      onClick={handleCopy}
    >
      {showsCue ? (
        <Check className={iconClass} data-testid={copiedTestId} />
      ) : (
        <Copy className={iconClass} />
      )}
      {text}
      <output className="sr-only">{showsCue ? announcement : ''}</output>
    </Button>
  )

  if (copiedTooltip === undefined) return <ConditionalTooltip content={tooltip}>{button}</ConditionalTooltip>

  const setInside = (inside: boolean) => () => {
    inTooltip.current = inside
    if (!inside) setHintStays(false)
  }
  return (
    <ConditionalTooltip
      content={
        <span
          onPointerEnter={setInside(true)}
          onPointerLeave={setInside(false)}
          onFocus={setInside(true)}
          onBlur={setInside(false)}
        >
          {copiedTooltip}
        </span>
      }
      side="bottom"
      sideOffset={ICON_TOOLTIP_SIDE_OFFSET}
      open={(showsCue || hintStays) && !awaitsHint}
      interactive={copiedTooltipLabel !== undefined}
      contentLabel={copiedTooltipLabel}
    >
      {button}
    </ConditionalTooltip>
  )
}
