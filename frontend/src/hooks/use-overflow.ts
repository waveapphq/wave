/** Whether an element's content is wider than the element, measured per `contentToken` and on resize. */

import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

export interface OverflowOptions {
  keepNaturalWidth?: boolean
}

export function useOverflow(
  ref: RefObject<HTMLElement | null>,
  contentToken: string,
  { keepNaturalWidth = false }: OverflowOptions = {},
): boolean {
  const [measured, setMeasured] = useState({ token: contentToken, overflows: false })
  const naturalWidthRef = useRef(0)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let overflowing = false
    const measure = () => {
      if (!keepNaturalWidth || !overflowing) naturalWidthRef.current = el.scrollWidth
      overflowing = naturalWidthRef.current > el.clientWidth + 1
      const overflows = overflowing
      setMeasured((prev) =>
        prev.token === contentToken && prev.overflows === overflows ? prev : { token: contentToken, overflows },
      )
    }
    measure()
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure)
      observer.observe(el)
      return () => observer.disconnect()
    }
  }, [ref, contentToken, keepNaturalWidth])

  return measured.token === contentToken && measured.overflows
}
