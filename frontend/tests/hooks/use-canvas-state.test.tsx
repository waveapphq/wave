// useCanvasState: the Environment chosen in the Workbench, kept for the browser session, and the Recent list.

import { describe, it, expect } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useCanvasState } from '@/hooks/use-canvas-state'
import { RECENT_ENVIRONMENTS_KEY } from '@/hooks/use-environment-select'

// Reusable stable environment references so changes in tests reflect real
// (reference-stable) prop updates rather than spurious new arrays on every
// render, which would retrigger the hook's validation effect without bound.
const ENVS_ONE = [{ id: 'env-1', name: 'One' }]
const ENVS_TWO = [
  { id: 'env-1', name: 'One' },
  { id: 'env-2', name: 'Two' },
]
const NO_ENVS: { id: string; name: string }[] = []

/** Chooses an Environment in the Workbench of this tab, then leaves the page. */
function choose(envId: string | null) {
  const { result, unmount } = renderHook(() => useCanvasState(ENVS_TWO))
  act(() => result.current.setSelectedEnvironment(envId))
  expect(result.current.selectedEnvironment).toBe(envId)
  unmount()
}

describe('useCanvasState - initializers', () => {
  it('starts with no Environment chosen and no Recent', () => {
    const { result } = renderHook(() => useCanvasState(ENVS_ONE))
    expect(result.current.selectedEnvironment).toBeNull()
    expect(result.current.recentEnvironments).toEqual([])
  })

  it('offers no Remember selection', () => {
    const { result } = renderHook(() => useCanvasState(ENVS_ONE))
    expect(result.current).toHaveProperty('setSelectedEnvironment')

    expect(Object.keys(result.current).filter((key) => /remember/i.test(key))).toEqual([])
  })

  it('hydrates recent environments from localStorage', () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([{ id: 'env-1', name: 'One' }]))
    const { result } = renderHook(() => useCanvasState(ENVS_ONE))
    expect(result.current.recentEnvironments).toEqual([{ id: 'env-1', name: 'One' }])
  })

  it('ignores malformed recent-envs JSON and defaults to []', () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, 'not-json')
    const { result } = renderHook(() => useCanvasState(ENVS_ONE))
    expect(result.current.recentEnvironments).toEqual([])
  })
})

describe('useCanvasState - recents survive a failed environments read', () => {
  const STORED = [
    { id: 'env-1', name: 'One' },
    { id: 'env-9', name: 'Gone' },
  ]

  it('keeps stored recents when the environments read has not answered', () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify(STORED))

    const { result } = renderHook(() => useCanvasState(NO_ENVS, false))

    expect(result.current.recentEnvironments).toEqual(STORED)
    expect(localStorage.getItem(RECENT_ENVIRONMENTS_KEY)).toBe(JSON.stringify(STORED))
  })

  it('clears stored recents when the backend answers with no environments', () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify(STORED))

    const { result } = renderHook(() => useCanvasState(NO_ENVS, true))

    expect(result.current.recentEnvironments).toEqual([])
    expect(localStorage.getItem(RECENT_ENVIRONMENTS_KEY)).toBe('[]')
  })

  it('prunes only the recents the answered list no longer has', () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify(STORED))

    const { result } = renderHook(() => useCanvasState(ENVS_ONE, true))

    expect(result.current.recentEnvironments).toEqual([{ id: 'env-1', name: 'One' }])
    expect(localStorage.getItem(RECENT_ENVIRONMENTS_KEY)).toBe(
      JSON.stringify([{ id: 'env-1', name: 'One' }]),
    )
  })
})

describe('useCanvasState - the chosen Environment kept for the browser session (REQ-5.2.1.28)', () => {
  it('is chosen again after leaving the Workbench and returning', () => {
    choose('env-1')

    const { result } = renderHook(() => useCanvasState(ENVS_TWO))

    expect(result.current.selectedEnvironment).toBe('env-1')
  })

  it('is kept for the tab alone: a new tab starts with none chosen', () => {
    choose('env-1')
    const back = renderHook(() => useCanvasState(ENVS_TWO))
    expect(back.result.current.selectedEnvironment).toBe('env-1')
    back.unmount()

    // A new tab shares this browser's localStorage and has its own sessionStorage.
    sessionStorage.clear()
    const { result } = renderHook(() => useCanvasState(ENVS_TWO))

    expect(result.current.selectedEnvironment).toBeNull()
  })

  it('a cleared choice stays cleared', () => {
    choose('env-1')
    const back = renderHook(() => useCanvasState(ENVS_TWO))
    expect(back.result.current.selectedEnvironment).toBe('env-1')
    act(() => back.result.current.setSelectedEnvironment(null))
    back.unmount()

    const { result } = renderHook(() => useCanvasState(ENVS_TWO))

    expect(result.current.selectedEnvironment).toBeNull()
  })

  it('keeps it while the list has not answered and clears it once the answered list lacks it', () => {
    choose('env-2')

    const { result, rerender, unmount } = renderHook(
      ({ envs, loaded }: { envs: { id: string; name: string }[]; loaded: boolean }) => useCanvasState(envs, loaded),
      { initialProps: { envs: NO_ENVS, loaded: false } },
    )
    expect(result.current.selectedEnvironment).toBe('env-2')

    rerender({ envs: ENVS_ONE, loaded: true })
    expect(result.current.selectedEnvironment).toBeNull()
    unmount()

    expect(renderHook(() => useCanvasState(ENVS_TWO)).result.current.selectedEnvironment).toBeNull()
  })

  it('an old choice and tick stored in the browser are not used, and are removed', () => {
    localStorage.setItem('wave_remember_env_selection', 'true')
    localStorage.setItem('wave_selected_environment', 'env-1')

    const { result } = renderHook(() => useCanvasState(ENVS_TWO))

    expect(result.current.selectedEnvironment).toBeNull()
    expect(localStorage.getItem('wave_remember_env_selection')).toBeNull()
    expect(localStorage.getItem('wave_selected_environment')).toBeNull()
  })

  it('choosing Environments leaves Recent as it is', () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([ENVS_TWO[1]]))
    const { result } = renderHook(() => useCanvasState(ENVS_TWO))
    expect(result.current.recentEnvironments).toEqual([ENVS_TWO[1]])

    act(() => result.current.setSelectedEnvironment('env-1'))
    act(() => result.current.setSelectedEnvironment('env-2'))
    act(() => result.current.setSelectedEnvironment('env-1'))

    expect(result.current.recentEnvironments).toEqual([ENVS_TWO[1]])
    expect(JSON.parse(localStorage.getItem(RECENT_ENVIRONMENTS_KEY)!)).toEqual([ENVS_TWO[1]])
  })
})
