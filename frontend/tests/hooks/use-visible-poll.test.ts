/** useVisiblePoll keeps its ticks going after a failed one and schedules none once stopped (REQ-5.2.1.35). */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useVisiblePoll } from '@/hooks/use-visible-poll'

const INTERVAL_MS = 5000

describe('useVisiblePoll', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps ticking after a tick rejects', async () => {
    const tick = vi.fn<(signal: AbortSignal) => Promise<unknown>>()
    tick.mockRejectedValueOnce(new Error('read failed')).mockResolvedValue(undefined)
    renderHook(() => useVisiblePoll(tick, { intervalMs: INTERVAL_MS, immediate: true }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(tick).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(INTERVAL_MS)
    })

    expect(tick).toHaveBeenCalledTimes(2)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(INTERVAL_MS)
    })
    expect(tick).toHaveBeenCalledTimes(3)
  })

  it('schedules no tick after the ticks stop while one is still in flight', async () => {
    let settle: () => void = () => {}
    const signals: AbortSignal[] = []
    const tick = vi.fn((signal: AbortSignal) => {
      signals.push(signal)
      return new Promise<void>((resolve) => {
        settle = resolve
      })
    })
    const { rerender } = renderHook(({ enabled }) => useVisiblePoll(tick, { intervalMs: INTERVAL_MS, immediate: true, enabled }), {
      initialProps: { enabled: true },
    })
    expect(tick).toHaveBeenCalledTimes(1)

    rerender({ enabled: false })
    expect(signals[0].aborted).toBe(true)
    await act(async () => {
      settle()
      await Promise.resolve()
    })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3)
    })
    expect(tick).toHaveBeenCalledTimes(1)
  })
})
