/** The toast pile: its groups, limits and the place of each card, at rest and open (REQ-5.2.1.19). */

import type { ToastOptions, ToastVariant } from '@/lib/toast-options'

export interface PileToast extends Omit<ToastOptions, 'id'> {
  /** One per card: a caller may give the same id again while its last card fades out. */
  key: number
  id: string
  leaving: boolean
}

export interface CardPlace {
  /** Distance from the pile's corner, in pixels. */
  right: number
  bottom: number
  height: number
  zIndex: number
  hidden: boolean
  /** Lies over another card, so it casts a shadow on it. */
  over: boolean
  barShown: boolean
}

export interface PileLayout {
  places: Map<number, CardPlace>
  /** The line between the groups; null when only one group is there. */
  lineBottom: number | null
  height: number
}

const PER_GROUP = 5
const GAP = 8
const PEEK = 8
const CARDS_SEEN = 3
const LINE_HEIGHT = 1
const TOP_LAYER = 100

/** Errors and warnings stay until closed; info and success close by themselves. */
export function staysOpen(variant: ToastVariant): boolean {
  return variant === 'error' || variant === 'warning'
}

function leave(toasts: PileToast[], gone: PileToast | undefined): PileToast[] {
  return gone ? toasts.map((toast) => (toast === gone ? { ...toast, leaving: true } : toast)) : toasts
}

export function leaveById(toasts: PileToast[], id: string): PileToast[] {
  return toasts.map((toast) => (toast.id === id ? { ...toast, leaving: true } : toast))
}

/** Adds a toast: it takes the place of the same error or warning, and a full group loses one. */
export function addToast(toasts: PileToast[], added: PileToast): PileToast[] {
  const stays = staysOpen(added.variant)
  const same = toasts.find(
    (toast) =>
      stays &&
      !toast.leaving &&
      toast.variant === added.variant &&
      toast.title === added.title &&
      toast.message === added.message,
  )
  const kept = leave(toasts, same)
  const group = kept.filter((toast) => !toast.leaving && staysOpen(toast.variant) === stays)
  const pushedOut =
    group.length >= PER_GROUP ? (group.find((toast) => toast.variant === 'warning') ?? group[0]) : undefined
  return [...leave(kept, pushedOut), added]
}

/** From top to bottom: info and success, then errors and warnings, each oldest first. */
export function stackOrder(toasts: PileToast[]): PileToast[] {
  return [
    ...toasts.filter((toast) => !staysOpen(toast.variant)),
    ...toasts.filter((toast) => staysOpen(toast.variant)),
  ]
}

/** From front to back: newest first; an error or warning out of sight comes second. */
function restOrder(open: PileToast[]): PileToast[] {
  const order = open.toReversed()
  if (order.slice(0, CARDS_SEEN).some((toast) => staysOpen(toast.variant))) return order
  const waiting =
    order.find((toast) => toast.variant === 'error') ?? order.find((toast) => toast.variant === 'warning')
  if (!waiting) return order
  return [order[0], waiting, ...order.slice(1).filter((toast) => toast !== waiting)]
}

/** Places the open cards, given in the order they came. */
export function layOutPile(open: PileToast[], heights: ReadonlyMap<number, number>, isOpen: boolean): PileLayout {
  const heightOf = (toast: PileToast) => heights.get(toast.key) ?? 0
  const places = new Map<number, CardPlace>()
  const order = restOrder(open)
  const frontHeight = order.length > 0 ? heightOf(order[0]) : 0
  const seen = Math.min(CARDS_SEEN, order.length)
  for (const [rank, toast] of order.entries()) {
    const offset = Math.min(rank, CARDS_SEEN - 1) * PEEK
    places.set(toast.key, {
      right: offset,
      bottom: offset,
      height: frontHeight,
      zIndex: TOP_LAYER - rank,
      hidden: rank >= CARDS_SEEN,
      over: rank < seen - 1,
      barShown: rank === 0,
    })
  }
  if (!isOpen) return { places, lineBottom: null, height: frontHeight + Math.max(0, seen - 1) * PEEK }

  let bottom = 0
  let lineBottom: number | null = null
  let below: PileToast | undefined
  for (const toast of stackOrder(open).toReversed()) {
    if (below && staysOpen(below.variant) && !staysOpen(toast.variant)) {
      lineBottom = bottom
      bottom += LINE_HEIGHT + GAP
    }
    const height = heightOf(toast)
    const { zIndex } = places.get(toast.key)!
    places.set(toast.key, { right: 0, bottom, height, zIndex, hidden: false, over: false, barShown: true })
    bottom += height + GAP
    below = toast
  }
  return { places, lineBottom, height: bottom - GAP }
}
