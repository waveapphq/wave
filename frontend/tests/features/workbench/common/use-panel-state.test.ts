import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { usePanelState } from '@/features/workbench/common/use-panel-state'
import { useLayoutSessionStore } from '@/stores/layout-session-store'

describe('usePanelState', () => {
  // Each test starts as a new tab: no layout choice kept (SHELL-9).
  beforeEach(() => {
    sessionStorage.clear()
    useLayoutSessionStore.setState({ values: {} })
  })

  it('starts a new tab with the console closed and the Variable Manager open', () => {
    const { result } = renderHook(() => usePanelState())

    expect(result.current.consoleCollapsed).toBe(true)
    expect(result.current.varManagerCollapsed).toBe(false)
    expect(result.current.consolePanelRef.current).toBeNull()
    expect(result.current.varManagerPanelRef.current).toBeNull()
  })

  describe('handleConsoleCollapsedChange', () => {
    it('sets consoleCollapsed to true and calls ref.collapse()', () => {
      const { result } = renderHook(() => usePanelState())

      const mockCollapse = vi.fn()
      const mockResize = vi.fn()
      ;(result.current.consolePanelRef as React.RefObject<unknown>).current = {
        collapse: mockCollapse,
        resize: mockResize,
      }

      act(() => {
        result.current.handleConsoleCollapsedChange(true)
      })

      expect(result.current.consoleCollapsed).toBe(true)
      expect(mockCollapse).toHaveBeenCalledOnce()
      expect(mockResize).not.toHaveBeenCalled()
    })

    it('sets consoleCollapsed to false and calls ref.resize(200) before any drag', () => {
      const { result } = renderHook(() => usePanelState())

      const mockCollapse = vi.fn()
      const mockResize = vi.fn()
      ;(result.current.consolePanelRef as React.RefObject<unknown>).current = {
        collapse: mockCollapse,
        resize: mockResize,
      }

      act(() => {
        result.current.handleConsoleCollapsedChange(false)
      })

      expect(result.current.consoleCollapsed).toBe(false)
      expect(mockResize).toHaveBeenCalledWith(200)
      expect(mockCollapse).not.toHaveBeenCalled()
    })
  })

  describe('handleVarManagerCollapsedChange', () => {
    it('sets varManagerCollapsed to true and calls ref.collapse()', () => {
      const { result } = renderHook(() => usePanelState())

      const mockCollapse = vi.fn()
      const mockResize = vi.fn()
      ;(result.current.varManagerPanelRef as React.RefObject<unknown>).current = {
        collapse: mockCollapse,
        resize: mockResize,
      }

      act(() => {
        result.current.handleVarManagerCollapsedChange(true)
      })

      expect(result.current.varManagerCollapsed).toBe(true)
      expect(mockCollapse).toHaveBeenCalledOnce()
      expect(mockResize).not.toHaveBeenCalled()
    })

    it('sets varManagerCollapsed to false and calls ref.resize(320)', () => {
      const { result } = renderHook(() => usePanelState())

      const mockCollapse = vi.fn()
      const mockResize = vi.fn()
      ;(result.current.varManagerPanelRef as React.RefObject<unknown>).current = {
        collapse: mockCollapse,
        resize: mockResize,
      }

      act(() => {
        result.current.handleVarManagerCollapsedChange(false)
      })

      expect(result.current.varManagerCollapsed).toBe(false)
      expect(mockResize).toHaveBeenCalledWith(320)
      expect(mockCollapse).not.toHaveBeenCalled()
    })
  })

  describe('refs not set (null)', () => {
    it('does not error when consolePanelRef is null', () => {
      const { result } = renderHook(() => usePanelState())

      expect(result.current.consolePanelRef.current).toBeNull()

      act(() => {
        result.current.handleConsoleCollapsedChange(true)
      })
      expect(result.current.consoleCollapsed).toBe(true)

      act(() => {
        result.current.handleConsoleCollapsedChange(false)
      })
      expect(result.current.consoleCollapsed).toBe(false)
    })

    it('does not error when varManagerPanelRef is null', () => {
      const { result } = renderHook(() => usePanelState())

      expect(result.current.varManagerPanelRef.current).toBeNull()

      act(() => {
        result.current.handleVarManagerCollapsedChange(true)
      })
      expect(result.current.varManagerCollapsed).toBe(true)

      act(() => {
        result.current.handleVarManagerCollapsedChange(false)
      })
      expect(result.current.varManagerCollapsed).toBe(false)
    })
  })
})

describe('usePanelState - the Console kept for the browser session (REQ-5.2.1.50, SHELL-9)', () => {
  it('is open again after leaving and returning in the same tab', () => {
    const first = renderHook(() => usePanelState())
    expect(first.result.current.consoleCollapsed).toBe(true)
    act(() => {
      first.result.current.handleConsoleCollapsedChange(false)
    })
    expect(first.result.current.consoleCollapsed).toBe(false)
    first.unmount()

    const back = renderHook(() => usePanelState())

    expect(back.result.current.consoleCollapsed).toBe(false)
  })

  it('is closed again once closed before leaving', () => {
    const first = renderHook(() => usePanelState())
    act(() => {
      first.result.current.handleConsoleCollapsedChange(false)
    })
    act(() => {
      first.result.current.handleConsoleCollapsedChange(true)
    })
    first.unmount()

    const back = renderHook(() => usePanelState())

    expect(back.result.current.consoleCollapsed).toBe(true)
  })
})

describe('usePanelState - the Variable Manager kept for the browser session (REQ-5.2.1.50, SHELL-9)', () => {
  beforeEach(() => {
    sessionStorage.clear()
    useLayoutSessionStore.setState({ values: {} })
  })

  it('starts collapsed again after leaving and returning in the same tab', () => {
    const first = renderHook(() => usePanelState())
    expect(first.result.current.varManagerCollapsed).toBe(false)
    act(() => {
      first.result.current.handleVarManagerCollapsedChange(true)
    })
    first.unmount()

    const back = renderHook(() => usePanelState())

    expect(back.result.current.varManagerCollapsed).toBe(true)
  })

  it('starts expanded again once expanded before leaving', () => {
    const first = renderHook(() => usePanelState())
    act(() => {
      first.result.current.handleVarManagerCollapsedChange(true)
    })
    act(() => {
      first.result.current.handleVarManagerCollapsedChange(false)
    })
    first.unmount()

    const back = renderHook(() => usePanelState())

    expect(back.result.current.varManagerCollapsed).toBe(false)
  })

  it('a new tab starts expanded', () => {
    const { result } = renderHook(() => usePanelState())
    expect(result.current.varManagerCollapsed).toBe(false)
  })
})
