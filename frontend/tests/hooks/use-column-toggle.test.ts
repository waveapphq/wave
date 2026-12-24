/** REQ-5.2.1.50: the columns of a detail page's table, kept for the browser session under the table's key. */

import { beforeEach, describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useColumnToggle } from '@/hooks/use-column-toggle'
import { useLayoutSessionStore } from '@/stores/layout-session-store'

const SPECS = [
  { id: 'name', label: 'Name' },
  { id: 'status', label: 'Status' },
]
const show = (key = 'suites.detail') => renderHook(() => useColumnToggle(key, SPECS, ['name', 'status']))

describe('useColumnToggle', () => {
  beforeEach(() => {
    sessionStorage.clear()
    useLayoutSessionStore.setState(useLayoutSessionStore.getInitialState(), true)
  })

  it('starts with the default columns', () => {
    const { result } = show()
    expect(result.current.columnDefs).toEqual([
      { id: 'name', label: 'Name', visible: true },
      { id: 'status', label: 'Status', visible: true },
    ])
    expect(result.current.columnVisibility).toEqual({ name: true, status: true })
  })

  it('hides and shows a column, kept under the key of its table', () => {
    const { result, unmount } = show()
    act(() => result.current.handleColumnToggle('status', false))
    expect(result.current.columnVisibility).toEqual({ name: true, status: false })
    expect(useLayoutSessionStore.getState().values['suites.detail.columns']).toEqual(['name'])
    unmount()
    expect(show().result.current.columnVisibility.status).toBe(false)
    expect(show('regressions.detail').result.current.columnVisibility.status).toBe(true)
    const again = show()
    act(() => again.result.current.handleColumnToggle('status', true))
    expect(again.result.current.columnVisibility.status).toBe(true)
  })
})
