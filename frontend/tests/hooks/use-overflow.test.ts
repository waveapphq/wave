/** useOverflow with keepNaturalWidth compares a resize with the width the labeled content needed (REQ-3.2.1.3). */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useOverflow } from '@/hooks/use-overflow'

const LABELED_WIDTH = 500
const ICON_ONLY_WIDTH = 200

let resizeCallbacks: Array<() => void> = []
let scrollWidth = 0
let clientWidth = 0

function sizedElement(): HTMLElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => scrollWidth })
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => clientWidth })
  return el
}

function resizeTo(width: number): void {
  clientWidth = width
  act(() => {
    for (const callback of resizeCallbacks) callback()
  })
}

describe('useOverflow - keepNaturalWidth', () => {
  beforeEach(() => {
    resizeCallbacks = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resizeCallbacks.push(callback)
        }
        observe(): void {}
        disconnect(): void {}
      },
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps overflowing after a resize that leaves the element narrower than the labeled width', () => {
    scrollWidth = LABELED_WIDTH
    clientWidth = 300
    const ref = { current: sizedElement() }
    const { result } = renderHook(() => useOverflow(ref, 'paused', { keepNaturalWidth: true }))
    expect(result.current).toBe(true)
    scrollWidth = ICON_ONLY_WIDTH

    resizeTo(400)

    expect(result.current).toBe(true)
  })

  it('flips back to labels after a resize wider than the labeled width', () => {
    scrollWidth = LABELED_WIDTH
    clientWidth = 300
    const ref = { current: sizedElement() }
    const { result } = renderHook(() => useOverflow(ref, 'paused', { keepNaturalWidth: true }))
    expect(result.current).toBe(true)
    scrollWidth = ICON_ONLY_WIDTH

    resizeTo(600)

    expect(result.current).toBe(false)
  })
})
