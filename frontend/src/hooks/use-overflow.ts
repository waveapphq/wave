/** Whether an element's content is wider than the element, measured per `contentToken`, on resize and after fonts load. */

import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

export interface OverflowOptions {
  keepNaturalWidth?: boolean
}

/** `target` is a ref, or the element itself where the caller swaps it. */
export function useOverflow(
  target: RefObject<HTMLElement | null> | HTMLElement | null,
  contentToken: string,
  { keepNaturalWidth = false }: OverflowOptions = {},
): boolean {
  const [measured, setMeasured] = useState({ token: contentToken, overflows: false })
  const naturalWidthRef = useRef(0)

  useLayoutEffect(() => {
    const el = target && 'current' in target ? target.current : target
    if (!el) return
    let watching = true
    let overflowing = false
    const measure = () => {
      if (!watching) return
      if (!keepNaturalWidth || !overflowing) naturalWidthRef.current = el.scrollWidth
      overflowing = naturalWidthRef.current > el.clientWidth + 1
      const overflows = overflowing
      setMeasured((prev) =>
        prev.token === contentToken && prev.overflows === overflows ? prev : { token: contentToken, overflows },
      )
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(el)
    // A font swap changes the text width without resizing the element.
    globalThis.addEventListener('resize', measure)
    document.fonts?.ready.then(measure, measure)
    return () => {
      watching = false
      observer?.disconnect()
      globalThis.removeEventListener('resize', measure)
    }
  }, [target, contentToken, keepNaturalWidth])

  return measured.token === contentToken && measured.overflows
}
