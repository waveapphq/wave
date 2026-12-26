/**
 * Toast Component
 *
 * REQ-5.2.1.6: Reusable UI component library
 * REQ-5.2.1.7: Modern design system with consistent styling
 * REQ-5.2.1.19: Toast notifications for user feedback
 *
 * Toasts lie in one pile that opens into a stack; errors and warnings stay until closed.
 */

import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useConnectionStatus } from '@/services/connection-monitor'
import {
  addToast,
  layOutPile,
  leaveById,
  stackOrder,
  staysOpen,
  type CardPlace,
  type PileToast,
} from '@/lib/toast-pile'
import {
  CheckCircleIcon,
  AlertCircleIcon,
  AlertTriangleIcon,
  InfoIcon,
  XIcon,
} from './icon'
import { isPlainClick, openPage } from '@/lib/route-utils'
import type { ToastAction, ToastOptions, ToastVariant } from '@/lib/toast-options'

const DEFAULT_DURATION_MS = 5000
const FADE_OUT_MS = 200

export interface ToastProps extends HTMLAttributes<HTMLDivElement> {
  id: string
  title?: string
  message: string
  variant: ToastVariant
  /** How long a success or info toast stays; an error or warning stays until closed. */
  duration?: number
  onDismiss: (id: string) => void
  action?: ToastAction
  /** Holds the time left, and its bar, where they are. */
  paused?: boolean
  /** Fades out: no longer announced nor counted as open. */
  leaving?: boolean
}

interface ToastContextValue {
  /** The open toasts in the order they came. */
  toasts: PileToast[]
  toast: (options: ToastOptions) => void
  success: (message: string, title?: string) => void
  error: (message: string, title?: string) => void
  warning: (message: string, title?: string) => void
  info: (message: string, title?: string) => void
  dismiss: (id: string) => void
}

export const ToastContext = createContext<ToastContextValue | null>(null)

/** Every card on screen: the open toasts and the ones that still fade out. */
const CardsContext = createContext<PileToast[]>([])

export function useToast() {
  const context = useContext(ToastContext)
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider')
  }
  return context
}

const variantClasses: Record<ToastVariant, string> = {
  success: 'toast-success',
  error: 'toast-error',
  warning: 'toast-warning',
  info: 'toast-info',
}

const variantIcons: Record<ToastVariant, typeof CheckCircleIcon> = {
  success: CheckCircleIcon,
  error: AlertCircleIcon,
  warning: AlertTriangleIcon,
  info: InfoIcon,
}

export const Toast = forwardRef<HTMLDivElement, ToastProps>(
  (
    {
      id,
      title,
      message,
      variant,
      duration = DEFAULT_DURATION_MS,
      onDismiss,
      action,
      paused = false,
      leaving = false,
      className = '',
      ...props
    },
    ref
  ) => {
    const remainingTimeRef = useRef(duration)
    const onDismissRef = useRef(onDismiss)
    onDismissRef.current = onDismiss
    const timed = !staysOpen(variant)

    useEffect(() => {
      if (!timed || paused || leaving) return
      const startedAt = Date.now()
      const timer = setTimeout(() => onDismissRef.current(id), remainingTimeRef.current)
      return () => {
        clearTimeout(timer)
        remainingTimeRef.current = Math.max(0, remainingTimeRef.current - (Date.now() - startedAt))
      }
    }, [id, timed, paused, leaving])

    const handleAction = () => {
      action?.onClick?.()
      if (action?.dismissOnAction !== false) onDismiss(id)
    }

    // The toasts stand outside the router, so a plain click is handed to it; any other is the browser's.
    const handleLinkClick = (event: MouseEvent<HTMLAnchorElement>) => {
      if (!isPlainClick(event)) return
      event.preventDefault()
      openPage(event.currentTarget.getAttribute('href')!)
      handleAction()
    }

    const IconComponent = variantIcons[variant]
    const isError = variant === 'error'
    // A toast that fades out is no longer announced.
    const announced = leaving
      ? {}
      : ({
          role: isError ? 'alert' : 'status',
          'aria-live': isError ? 'assertive' : 'polite',
          'data-toast': true,
        } as const)

    const toastClasses = [
      'toast',
      variantClasses[variant],
      'relative',
      'flex',
      'items-start',
      'gap-3',
      'p-4',
      'rounded-lg',
      'max-w-[400px]',
      'min-w-[320px]',
      'border',
      'overflow-hidden',
      'transition-[opacity,transform]',
      leaving ? 'toast-exit' : 'toast-enter',
      'duration-300',
      'ease-out',
      'motion-reduce:transition-none',
      className,
    ]
      .filter(Boolean)
      .join(' ')

    return (
      <div ref={ref} {...announced} data-paused={paused} className={toastClasses} {...props}>
        {/* Icon */}
        <span data-toast-icon={variant} className="flex-shrink-0 mt-0.5">
          <IconComponent size={18} />
        </span>

        {/* Content */}
        <div data-toast-content className="flex-1 min-w-0 break-words">
          {title && <div className="font-semibold">{title}</div>}
          <div className={title ? 'text-sm text-muted' : 'text-sm font-medium'}>{message}</div>

          {/* Action button */}
          {action?.href !== undefined && (
            <a
              href={action.href}
              onClick={handleLinkClick}
              className="mt-2 inline-block text-sm font-medium text-primary hover:underline"
            >
              {action.label}
            </a>
          )}
          {action?.onClick && (
            <button
              type="button"
              onClick={handleAction}
              className="mt-2 text-sm font-medium text-primary hover:underline"
            >
              {action.label}
            </button>
          )}
        </div>

        {/* Dismiss button */}
        <button
          type="button"
          onClick={() => onDismiss(id)}
          aria-label="Dismiss notification"
          className="toast-close flex-shrink-0 p-1 -m-1 rounded hover:bg-subtle text-muted hover:text-default min-w-5 min-h-5"
        >
          <XIcon size={16} />
        </button>

        {/* The time left */}
        {timed && (
          <div
            data-toast-bar
            aria-hidden="true"
            className="toast-bar"
            style={
              {
                '--toast-duration': `${duration}ms`,
                animationPlayState: paused || leaving ? 'paused' : 'running',
              } as React.CSSProperties
            }
          />
        )}
      </div>
    )
  }
)

Toast.displayName = 'Toast'

export interface ToastProviderProps {
  children: ReactNode
}

export function ToastProvider({ children }: Readonly<ToastProviderProps>) {
  const [cards, setCards] = useState<PileToast[]>([])
  const keyCounterRef = useRef(0)

  const toastFn = useCallback((options: ToastOptions) => {
    keyCounterRef.current += 1
    const key = keyCounterRef.current
    const added: PileToast = { ...options, key, id: options.id ?? `toast-${key}`, leaving: false }
    setCards((current) => addToast(current, added))
  }, [])

  const success = useCallback(
    (message: string, title?: string) => {
      toastFn({ message, title, variant: 'success' })
    },
    [toastFn]
  )

  const error = useCallback(
    (message: string, title?: string) => {
      toastFn({ message, title, variant: 'error' })
    },
    [toastFn]
  )

  const warning = useCallback(
    (message: string, title?: string) => {
      toastFn({ message, title, variant: 'warning' })
    },
    [toastFn]
  )

  const info = useCallback(
    (message: string, title?: string) => {
      toastFn({ message, title, variant: 'info' })
    },
    [toastFn]
  )

  const dismiss = useCallback((id: string) => {
    setCards((current) => leaveById(current, id))
  }, [])

  // A toast that leaves stays for its fade.
  const goneKeys = cards.filter((toast) => toast.leaving).map((toast) => toast.key).join(' ')
  useEffect(() => {
    if (goneKeys === '') return
    const gone = new Set(goneKeys.split(' ').map(Number))
    const timer = setTimeout(
      () => setCards((current) => current.filter((toast) => !gone.has(toast.key))),
      FADE_OUT_MS,
    )
    return () => clearTimeout(timer)
  }, [goneKeys])

  const toasts = useMemo(() => cards.filter((toast) => !toast.leaving), [cards])
  const contextValue = useMemo(
    (): ToastContextValue => ({ toasts, toast: toastFn, success, error, warning, info, dismiss }),
    [toasts, toastFn, success, error, warning, info, dismiss]
  )

  return (
    <ToastContext.Provider value={contextValue}>
      <CardsContext value={cards}>{children}</CardsContext>
    </ToastContext.Provider>
  )
}

/** A card's padding and border around its content. */
const CARD_FRAME = 34
/** The cards stand still once their longest move or fade is over. */
const CARDS_MOVE_MS = 300

/** The pointer or the keyboard focus on the toasts, read from the container's own events. */
function useEngaged(containerRef: React.RefObject<HTMLDivElement | null>, empty: boolean) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  // The last card goes from under the pointer with no event of its own.
  if (empty && hovered) setHovered(false)
  if (empty && focused) setFocused(false)

  useEffect(() => {
    const container = containerRef.current!
    const enter = () => setHovered(true)
    const leave = () => setHovered(false)
    const focusIn = (event: FocusEvent) => {
      if ((event.target as Element).matches(':focus-visible')) setFocused(true)
    }
    const focusOut = (event: FocusEvent) => {
      if (!container.contains(event.relatedTarget as Node | null)) setFocused(false)
    }
    // A press on a toast is no press outside an open window, which would close it.
    const keepWindowsOpen = (event: Event) => event.stopPropagation()
    container.addEventListener('pointerenter', enter)
    container.addEventListener('pointerleave', leave)
    container.addEventListener('focusin', focusIn)
    container.addEventListener('focusout', focusOut)
    container.addEventListener('pointerdown', keepWindowsOpen)
    return () => {
      container.removeEventListener('pointerenter', enter)
      container.removeEventListener('pointerleave', leave)
      container.removeEventListener('focusin', focusIn)
      container.removeEventListener('focusout', focusOut)
      container.removeEventListener('pointerdown', keepWindowsOpen)
    }
  }, [containerRef])

  return { engaged: hovered || focused, focused }
}

/** The height each card needs for its own text. */
function useCardHeights(containerRef: React.RefObject<HTMLDivElement | null>): ReadonlyMap<number, number> {
  const [heights, setHeights] = useState<ReadonlyMap<number, number>>(new Map())
  useLayoutEffect(() => {
    const cards = containerRef.current!.querySelectorAll<HTMLElement>('[data-card]')
    const measured = new Map(
      Array.from(cards, (card) => [
        Number(card.dataset.card),
        card.querySelector<HTMLElement>('[data-toast-content]')!.offsetHeight + CARD_FRAME,
      ]),
    )
    const changed =
      measured.size !== heights.size || [...measured].some(([key, height]) => heights.get(key) !== height)
    if (changed) setHeights(measured)
  })
  return heights
}

/** Answers true once no card has moved for as long as a move takes. */
function useStill(moves: string): boolean {
  const [stillAfter, setStillAfter] = useState(moves)
  useEffect(() => {
    const timer = setTimeout(() => setStillAfter(moves), CARDS_MOVE_MS)
    return () => clearTimeout(timer)
  }, [moves])
  return stillAfter === moves
}

/** What an open stack keeps until it closes: its area never gets smaller, so the pointer stays on it. */
interface HeldArea {
  width: number
  height: number
}

const NO_AREA: HeldArea = { width: 0, height: 0 }

function cardStyle({ right, bottom, height, zIndex }: CardPlace): React.CSSProperties {
  return { zIndex, height, transform: `translate(${-right}px, ${-bottom}px)` }
}

export type ToastContainerProps = HTMLAttributes<HTMLDivElement>

export const ToastContainer = forwardRef<HTMLDivElement, ToastContainerProps>(
  ({ className = '', ...props }, ref) => {
    const { toasts: open, dismiss } = useToast()
    const cards = useContext(CardsContext)
    const offline = useConnectionStatus() !== 'online'
    const containerRef = useRef<HTMLDivElement>(null)
    useImperativeHandle(ref, () => containerRef.current!)

    const { engaged, focused } = useEngaged(containerRef, open.length === 0)
    const stackOpen = engaged && open.length > 1
    const heights = useCardHeights(containerRef)
    const { places, lineBottom, height } = layOutPile(open, heights, stackOpen)

    // A card fades out where it stood last.
    const lastPlacesRef = useRef<ReadonlyMap<number, CardPlace>>(places)
    const shownPlaces = new Map(
      cards.flatMap(({ key }) => {
        const place = places.get(key) ?? lastPlacesRef.current.get(key)
        return place ? [[key, place] as const] : []
      }),
    )
    useLayoutEffect(() => {
      lastPlacesRef.current = shownPlaces
    })

    const heldRef = useRef(NO_AREA)
    const held = stackOpen ? heldRef.current : NO_AREA
    const areaHeight = Math.max(held.height, height)
    const pileRef = useRef<HTMLDivElement>(null)
    useLayoutEffect(() => {
      heldRef.current = stackOpen ? { width: pileRef.current!.offsetWidth, height: areaHeight } : NO_AREA
    })

    const still = useStill(`${stackOpen} ${open.map((toast) => toast.key).join(' ')}`)
    const closeShown = open.length === 1 || (stackOpen && still)

    // The focus goes from a closed toast to the next X, or to the one above the last.
    const openKeys = stackOrder(open).map((toast) => toast.key).join(' ')
    useLayoutEffect(() => {
      const card = focused ? document.activeElement?.closest<HTMLElement>('[data-card][data-leaving]') : null
      if (!card) return
      const shown = Array.from(containerRef.current!.querySelectorAll<HTMLElement>('[data-card]'))
      const at = shown.indexOf(card)
      const isOpen = (other: HTMLElement) => other.dataset.leaving === undefined
      const next = shown.slice(at).find(isOpen) ?? shown.slice(0, at).findLast(isOpen)
      next?.querySelector<HTMLElement>('.toast-close')!.focus()
    }, [focused, openKeys])

    useEffect(() => {
      if (focused && still) document.activeElement?.scrollIntoView({ block: 'nearest' })
    }, [focused, still])

    const containerClasses = [
      'toast-container',
      'fixed',
      'right-0',
      // Offline, the toasts stand 12 px above the pill, which ends 66 px above the edge.
      offline ? 'bottom-[66px] pb-3 max-h-[calc(100vh-66px)]' : 'bottom-0 pb-4 max-h-screen',
      className,
    ]
      .filter(Boolean)
      .join(' ')

    return createPortal(
      <div
        ref={containerRef}
        // An open window hides the rest of the page from screen readers, but never a live region.
        aria-live="off"
        data-open={stackOpen}
        data-close={closeShown ? 'on' : 'off'}
        className={containerClasses}
        style={{ zIndex: 9999 }}
        {...props}
      >
        <div ref={pileRef} className="toast-pile" style={{ height: areaHeight, minWidth: held.width }}>
          {stackOrder(cards).map((toast) => {
            const place = shownPlaces.get(toast.key)
            // Came and left between two renders, so it was never on screen.
            if (!place) return null
            return (
              <div
                key={toast.key}
                data-card={toast.key}
                data-leaving={toast.leaving || undefined}
                data-hidden={place.hidden || undefined}
                data-over={place.over || undefined}
                data-bar={place.barShown ? 'on' : 'off'}
                inert={toast.leaving}
                className="toast-card"
                style={cardStyle(place)}
              >
                <Toast
                  id={toast.id}
                  title={toast.title}
                  message={toast.message}
                  variant={toast.variant}
                  duration={toast.duration}
                  action={toast.action}
                  onDismiss={dismiss}
                  paused={engaged}
                  leaving={toast.leaving}
                  className="h-full"
                />
              </div>
            )
          })}
          {lineBottom !== null && (
            <div data-toast-line className="toast-line" style={{ transform: `translateY(${-lineBottom}px)` }} />
          )}
        </div>
      </div>,
      document.body
    )
  }
)

ToastContainer.displayName = 'ToastContainer'
