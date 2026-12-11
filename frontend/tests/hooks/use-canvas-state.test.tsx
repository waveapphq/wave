// useCanvasState: the Environment selection and recent environments kept in localStorage.

import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useCanvasState, STORAGE_KEYS } from '@/hooks/use-canvas-state'

function clearStorage(): void {
  for (const key of Object.values(STORAGE_KEYS)) {
    localStorage.removeItem(key)
  }
}

// Reusable stable environment references so changes in tests reflect real
// (reference-stable) prop updates rather than spurious new arrays on every
// render, which would retrigger the hook's validation effect without bound.
const ENVS_ONE = [{ id: 'env-1', name: 'One' }]
const ENVS_TWO = [
  { id: 'env-1', name: 'One' },
  { id: 'env-2', name: 'Two' },
]

describe('STORAGE_KEYS', () => {
  beforeEach(clearStorage)

  it('exposes stable localStorage key names', () => {
    expect(STORAGE_KEYS.SELECTED_ENV).toBe('wave_selected_environment')
    expect(STORAGE_KEYS.REMEMBER_SELECTION).toBe('wave_remember_env_selection')
    expect(STORAGE_KEYS.RECENT_ENVS).toBe('wave_recent_environments')
  })

  it('holds no key for debug options', () => {
    expect(Object.keys(STORAGE_KEYS)).toEqual(['SELECTED_ENV', 'REMEMBER_SELECTION', 'RECENT_ENVS'])
  })
})

describe('useCanvasState - initializers', () => {
  beforeEach(clearStorage)

  it('defaults rememberSelection to false and env null', () => {
    const { result } = renderHook(() => useCanvasState(ENVS_ONE))
    expect(result.current.rememberSelection).toBe(false)
    expect(result.current.selectedEnvironment).toBeNull()
  })

  it('returns the environment state alone', () => {
    const { result } = renderHook(() => useCanvasState(ENVS_ONE))
    expect(result.current.recentEnvironments).toEqual([])
    expect(Object.keys(result.current).sort()).toEqual([
      'recentEnvironments',
      'rememberSelection',
      'selectedEnvironment',
      'setRememberSelection',
      'setSelectedEnvironment',
    ])
  })

  it('hydrates the remembered env from localStorage', () => {
    localStorage.setItem(STORAGE_KEYS.REMEMBER_SELECTION, 'true')
    localStorage.setItem(STORAGE_KEYS.SELECTED_ENV, 'env-1')
    const { result } = renderHook(() => useCanvasState(ENVS_ONE))
    expect(result.current.rememberSelection).toBe(true)
    expect(result.current.selectedEnvironment).toBe('env-1')
  })

  it('hydrates recent environments from localStorage', () => {
    localStorage.setItem(
      STORAGE_KEYS.RECENT_ENVS,
      JSON.stringify([{ id: 'env-1', name: 'One' }]),
    )
    const { result } = renderHook(() => useCanvasState(ENVS_ONE))
    expect(result.current.recentEnvironments).toEqual([{ id: 'env-1', name: 'One' }])
  })

  it('ignores malformed recent-envs JSON and defaults to []', () => {
    localStorage.setItem(STORAGE_KEYS.RECENT_ENVS, 'not-json')
    const { result } = renderHook(() => useCanvasState(ENVS_ONE))
    expect(result.current.recentEnvironments).toEqual([])
  })
})

describe('useCanvasState - recents survive a failed environments read', () => {
  beforeEach(clearStorage)

  const STORED = [
    { id: 'env-1', name: 'One' },
    { id: 'env-9', name: 'Gone' },
  ]
  const NO_ENVS: { id: string; name: string }[] = []

  it('keeps stored recents when the environments read has not answered', () => {
    localStorage.setItem(STORAGE_KEYS.RECENT_ENVS, JSON.stringify(STORED))
    localStorage.setItem(STORAGE_KEYS.REMEMBER_SELECTION, 'true')
    localStorage.setItem(STORAGE_KEYS.SELECTED_ENV, 'env-1')

    const { result } = renderHook(() => useCanvasState(NO_ENVS, false))

    expect(result.current.recentEnvironments).toEqual(STORED)
    expect(localStorage.getItem(STORAGE_KEYS.RECENT_ENVS)).toBe(JSON.stringify(STORED))
    expect(localStorage.getItem(STORAGE_KEYS.SELECTED_ENV)).toBe('env-1')
  })

  it('clears stored recents when the backend answers with no environments', () => {
    localStorage.setItem(STORAGE_KEYS.RECENT_ENVS, JSON.stringify(STORED))

    const { result } = renderHook(() => useCanvasState(NO_ENVS, true))

    expect(result.current.recentEnvironments).toEqual([])
    expect(localStorage.getItem(STORAGE_KEYS.RECENT_ENVS)).toBe('[]')
  })

  it('prunes only the recents the answered list no longer has', () => {
    localStorage.setItem(STORAGE_KEYS.RECENT_ENVS, JSON.stringify(STORED))

    const { result } = renderHook(() => useCanvasState(ENVS_ONE, true))

    expect(result.current.recentEnvironments).toEqual([{ id: 'env-1', name: 'One' }])
    expect(localStorage.getItem(STORAGE_KEYS.RECENT_ENVS)).toBe(
      JSON.stringify([{ id: 'env-1', name: 'One' }]),
    )
  })
})

describe('useCanvasState - a remembered Environment the list no longer has', () => {
  beforeEach(clearStorage)

  const NO_ENVS: { id: string; name: string }[] = []

  it('keeps it while the list has not answered and clears it once the answered list lacks it', () => {
    localStorage.setItem(STORAGE_KEYS.REMEMBER_SELECTION, 'true')
    localStorage.setItem(STORAGE_KEYS.SELECTED_ENV, 'env-9')

    const { result, rerender } = renderHook(
      ({ envs, loaded }: { envs: { id: string; name: string }[]; loaded: boolean }) => useCanvasState(envs, loaded),
      { initialProps: { envs: NO_ENVS, loaded: false } },
    )
    expect(result.current.selectedEnvironment).toBe('env-9')
    expect(localStorage.getItem(STORAGE_KEYS.SELECTED_ENV)).toBe('env-9')

    rerender({ envs: ENVS_TWO, loaded: true })

    expect(result.current.selectedEnvironment).toBeNull()
    expect(localStorage.getItem(STORAGE_KEYS.SELECTED_ENV)).toBeNull()
  })

  it('keeps a remembered Environment the answered list still has', () => {
    localStorage.setItem(STORAGE_KEYS.REMEMBER_SELECTION, 'true')
    localStorage.setItem(STORAGE_KEYS.SELECTED_ENV, 'env-2')

    const { result } = renderHook(() => useCanvasState(ENVS_TWO, true))

    expect(result.current.selectedEnvironment).toBe('env-2')
    expect(localStorage.getItem(STORAGE_KEYS.SELECTED_ENV)).toBe('env-2')
  })
})

describe('useCanvasState - persistence wrappers', () => {
  beforeEach(clearStorage)

  it('persists selected environment when remember=true and tracks recents', () => {
    const { result } = renderHook(() => useCanvasState(ENVS_TWO))

    act(() => result.current.setRememberSelection(true))
    act(() => result.current.setSelectedEnvironment('env-1'))

    expect(localStorage.getItem(STORAGE_KEYS.SELECTED_ENV)).toBe('env-1')
    expect(result.current.recentEnvironments.map((r) => r.id)).toEqual(['env-1'])
  })

  it('clears stored env on remember=false and on null selection', () => {
    const { result } = renderHook(() => useCanvasState(ENVS_ONE))
    act(() => result.current.setRememberSelection(true))
    act(() => result.current.setSelectedEnvironment('env-1'))
    act(() => result.current.setRememberSelection(false))
    expect(localStorage.getItem(STORAGE_KEYS.SELECTED_ENV)).toBeNull()

    act(() => result.current.setSelectedEnvironment(null))
    expect(localStorage.getItem(STORAGE_KEYS.SELECTED_ENV)).toBeNull()
  })

  it('dedups the recents list when the same env is re-selected', () => {
    const { result } = renderHook(() => useCanvasState(ENVS_TWO))
    act(() => result.current.setSelectedEnvironment('env-1'))
    act(() => result.current.setSelectedEnvironment('env-2'))
    act(() => result.current.setSelectedEnvironment('env-1'))
    // env-1 moved to the front, env-2 still in second place; no duplicates.
    expect(result.current.recentEnvironments.map((r) => r.id)).toEqual(['env-1', 'env-2'])
  })

  it('keeps the last 5 used environments in Recent, newest first (REQ-5.2.1.28)', () => {
    const envs = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `env-${n}`, name: `Env ${n}` }))
    const { result } = renderHook(() => useCanvasState(envs))
    act(() => result.current.setSelectedEnvironment('env-1'))
    expect(result.current.recentEnvironments.map((r) => r.id)).toEqual(['env-1'])

    for (const env of envs.slice(1)) {
      act(() => result.current.setSelectedEnvironment(env.id))
    }

    expect(result.current.recentEnvironments.map((r) => r.id)).toEqual([
      'env-6', 'env-5', 'env-4', 'env-3', 'env-2',
    ])
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.RECENT_ENVS) ?? '[]')).toHaveLength(5)
  })

  it('writes the current env to localStorage when remember is toggled on after a prior selection', () => {
    const { result } = renderHook(() => useCanvasState(ENVS_ONE))
    act(() => result.current.setSelectedEnvironment('env-1'))
    // Prior state: env selected but remember=false. Toggling on should
    // persist the current selection.
    act(() => result.current.setRememberSelection(true))
    expect(localStorage.getItem(STORAGE_KEYS.SELECTED_ENV)).toBe('env-1')
  })
})
