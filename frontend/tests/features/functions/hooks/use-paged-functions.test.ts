/** usePagedFunctions tests (REQ-5.2.1.38). */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'

const listFunctionsMock = vi.fn()
vi.mock('@/features/functions/api/functions-api', () => ({
  listFunctions: (...args: unknown[]) => listFunctionsMock(...args),
}))

import { usePagedFunctions } from '@/features/functions/hooks/use-paged-functions'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

function emptyPage() {
  return {
    functions: [],
    pagination: { page: 1, per_page: 25, total: 0, total_pages: 1 },
  }
}

beforeEach(() => {
  useWorkflowStore.getState().reset()
  listFunctionsMock.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('usePagedFunctions - unmount', () => {
  it('sends no read for a search still waiting for typing to stop when the list unmounts', async () => {
    listFunctionsMock.mockResolvedValue(emptyPage())
    const { result, unmount } = renderHook(() => usePagedFunctions(true))
    await waitFor(() => {
      expect(result.current.status).toBe('ready')
    })
    expect(listFunctionsMock).toHaveBeenCalledTimes(1)

    vi.useFakeTimers()
    act(() => {
      result.current.onQueryChange('ab')
    })
    expect(listFunctionsMock).toHaveBeenCalledTimes(1)
    unmount()

    await act(async () => {
      vi.advanceTimersByTime(600)
      await Promise.resolve()
    })
    expect(listFunctionsMock).toHaveBeenCalledTimes(1)
  })
})
