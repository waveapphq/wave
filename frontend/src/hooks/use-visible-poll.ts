/** Runs serial reads every `intervalMs` while the page is visible. */

import { useEffect, useState } from 'react'

export const POLL_INTERVAL_MS = 5000

function getIsVisible(): boolean {
  return document.visibilityState !== 'hidden'
}

export interface VisiblePollOptions {
  intervalMs?: number
  /** Run the first tick at once instead of one interval after the start. */
  immediate?: boolean
  /** False stops the ticks; true again starts them over. */
  enabled?: boolean
}

/** `tick` gets a signal that aborts when the ticks stop; returns whether the page is visible. */
export function useVisiblePoll(
  tick: (signal: AbortSignal) => Promise<unknown>,
  { intervalMs = POLL_INTERVAL_MS, immediate = false, enabled = true }: VisiblePollOptions = {},
): boolean {
  const [isVisible, setIsVisible] = useState<boolean>(getIsVisible)

  useEffect(() => {
    const handler = () => setIsVisible(getIsVisible())
    document.addEventListener('visibilitychange', handler)
    return () => document.removeEventListener('visibilitychange', handler)
  }, [])

  useEffect(() => {
    if (!isVisible || !enabled) return

    const controller = new AbortController()
    let timer: ReturnType<typeof globalThis.setTimeout> | null = null

    const runTick = (): void => {
      const startedAt = Date.now()
      tick(controller.signal)
        .catch(() => undefined)
        .finally(() => {
          if (controller.signal.aborted) return
          const delay = Math.max(0, intervalMs - (Date.now() - startedAt))
          timer = globalThis.setTimeout(runTick, delay)
        })
    }

    if (immediate) {
      runTick()
    } else {
      timer = globalThis.setTimeout(runTick, intervalMs)
    }

    return () => {
      controller.abort()
      if (timer !== null) globalThis.clearTimeout(timer)
    }
  }, [isVisible, enabled, tick, intervalMs, immediate])

  return isVisible
}

/** Keeps the previous value when a re-read answered the same, so nothing re-renders. */
export function keepIfUnchanged<T>(prev: T, next: T): T {
  return JSON.stringify(prev) === JSON.stringify(next) ? prev : next
}
