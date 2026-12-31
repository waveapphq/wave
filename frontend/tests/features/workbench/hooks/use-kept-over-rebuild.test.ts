/** useKeptOverRebuild: what a part of the page shows outlives a rebuild of the page content, and nothing else does (REQ-5.2.1.4). */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

import { useKeptOverRebuild, type RebuildSlot } from '@/features/workbench/hooks/use-kept-over-rebuild'
import { _resetConnectionMonitor, reportFailure, reportSuccess } from '@/services/connection-monitor'

const restore = vi.fn()

function mount(slot: RebuildSlot<string> | null, shown: string | null) {
  return renderHook(({ value }) => useKeptOverRebuild(slot, () => value, restore), { initialProps: { value: shown } })
}

/** An outage and its end, after which the page content is built anew. */
function endAnOutage(): void {
  reportFailure(true)
  reportSuccess()
}

beforeEach(() => {
  _resetConnectionMonitor()
  restore.mockClear()
})

describe('useKeptOverRebuild', () => {
  it('hands the latest value to the next mount after an outage, once', () => {
    const slot: RebuildSlot<string> = { kept: null }
    const first = mount(slot, 'at first')
    first.rerender({ value: 'at last' })
    endAnOutage()
    first.unmount()
    expect(slot.kept).toBe('at last')

    const second = mount(slot, null)
    expect(restore).toHaveBeenCalledExactlyOnceWith('at last')
    expect(slot.kept).toBeNull()

    second.unmount()
    mount(slot, null)
    expect(restore).toHaveBeenCalledTimes(1)
  })

  it('keeps nothing when a person leaves the page', () => {
    const slot: RebuildSlot<string> = { kept: null }
    const { unmount } = mount(slot, 'shown')

    unmount()

    expect(slot.kept).toBeNull()
    mount(slot, null)
    expect(restore).not.toHaveBeenCalled()
  })

  it('restores nothing when there was nothing to keep', () => {
    const slot: RebuildSlot<string> = { kept: null }
    const { unmount } = mount(slot, null)
    endAnOutage()

    unmount()
    mount(slot, null)

    expect(restore).not.toHaveBeenCalled()
  })

  it('reads and restores nothing without a slot', () => {
    const read = vi.fn(() => 'shown')
    const { unmount } = renderHook(() => useKeptOverRebuild(null, read, restore))
    endAnOutage()

    unmount()
    renderHook(() => useKeptOverRebuild(null, read, restore))

    expect(read).not.toHaveBeenCalled()
    expect(restore).not.toHaveBeenCalled()
  })
})
