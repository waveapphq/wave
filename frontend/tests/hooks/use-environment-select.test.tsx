// useEnvironmentSelect: the one Recent environments list every Run dialog and the Workbench share (REQ-5.2.1.28), last 5 (LISTRUN-6).

import { describe, it, expect } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useEnvironmentSelect } from '@/hooks/use-environment-select'
import { useCanvasState } from '@/hooks/use-canvas-state'

const ENVS = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `env-${n}`, name: `Env ${n}` }))
const WITHOUT_ENV_1 = ENVS.slice(1)

describe('useEnvironmentSelect - shared recents', () => {
  it('shows a started run in the next Run dialog, after the first one is gone, and not a mere pick', () => {
    const first = renderHook(() => useEnvironmentSelect(ENVS))
    act(() => first.result.current.selectEnvironment('env-2'))
    expect(first.result.current.recentEnvironments).toEqual([])
    act(() => first.result.current.recordRecent('env-2'))
    expect(first.result.current.recentEnvironments.map((e) => e.id)).toEqual(['env-2'])
    first.unmount()

    const next = renderHook(() => useEnvironmentSelect(ENVS))

    expect(next.result.current.recentEnvironments.map((e) => e.id)).toEqual(['env-2'])
    expect(next.result.current.selectedEnvironmentId).toBeNull()
  })

  it('shows what a run started before used, not what the Workbench only chose', () => {
    const run = renderHook(() => useEnvironmentSelect(ENVS))
    act(() => run.result.current.recordRecent('env-3'))
    run.unmount()
    const workbench = renderHook(() => useCanvasState(ENVS))
    act(() => workbench.result.current.setSelectedEnvironment('env-5'))
    workbench.unmount()

    const dialog = renderHook(() => useEnvironmentSelect(ENVS))

    expect(dialog.result.current.recentEnvironments.map((e) => e.id)).toEqual(['env-3'])
  })

  it('gives the Workbench Environment window what a Run dialog used', () => {
    const dialog = renderHook(() => useEnvironmentSelect(ENVS))
    act(() => dialog.result.current.recordRecent('env-4'))
    dialog.unmount()

    const workbench = renderHook(() => useCanvasState(ENVS))

    expect(workbench.result.current.recentEnvironments.map((e) => e.id)).toEqual(['env-4'])
  })

  it('keeps the last 5, most recent first, without duplicates', () => {
    const { result } = renderHook(() => useEnvironmentSelect(ENVS))
    for (const env of ENVS) act(() => result.current.recordRecent(env.id))
    act(() => result.current.recordRecent('env-4'))

    expect(result.current.recentEnvironments.map((e) => e.id)).toEqual([
      'env-4', 'env-6', 'env-5', 'env-3', 'env-2',
    ])
  })

  it('drops an environment that no longer exists', () => {
    const first = renderHook(() => useEnvironmentSelect(ENVS))
    act(() => first.result.current.recordRecent('env-1'))
    act(() => first.result.current.recordRecent('env-2'))
    first.unmount()

    const next = renderHook(() => useEnvironmentSelect(WITHOUT_ENV_1))

    expect(next.result.current.recentEnvironments.map((e) => e.id)).toEqual(['env-2'])
  })

  it('selects the picked environment', () => {
    const { result } = renderHook(() => useEnvironmentSelect(ENVS))
    act(() => result.current.selectEnvironment('env-5'))

    expect(result.current.selectedEnvironmentId).toBe('env-5')
  })
})
