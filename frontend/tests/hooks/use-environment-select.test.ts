// useEnvironmentSelect: one Recent list of the last 5 Environments in this browser, shared by every window (REQ-5.2.1.28).

import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { RECENT_ENVIRONMENTS_KEY, useEnvironmentSelect } from '@/hooks/use-environment-select'
import { useCanvasState } from '@/hooks/use-canvas-state'

const SIX_ENVS = [
  { id: 'env-1', name: 'One' },
  { id: 'env-2', name: 'Two' },
  { id: 'env-3', name: 'Three' },
  { id: 'env-4', name: 'Four' },
  { id: 'env-5', name: 'Five' },
  { id: 'env-6', name: 'Six' },
]

function storedRecent(): Array<{ id: string; name: string }> {
  return JSON.parse(localStorage.getItem(RECENT_ENVIRONMENTS_KEY) ?? '[]') as Array<{ id: string; name: string }>
}

describe('useEnvironmentSelect - shared Recent', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('keeps the last 5 used Environments, newest first', () => {
    const { result } = renderHook(() => useEnvironmentSelect(SIX_ENVS))
    expect(result.current.recentEnvironments).toEqual([])

    for (const env of SIX_ENVS) {
      act(() => result.current.recordRecent(env.id))
    }

    expect(result.current.recentEnvironments.map((e) => e.id)).toEqual([
      'env-6', 'env-5', 'env-4', 'env-3', 'env-2',
    ])
    expect(storedRecent().map((e) => e.id)).toEqual(['env-6', 'env-5', 'env-4', 'env-3', 'env-2'])
  })

  it('a Run dialog opened after a reload shows the Recent list kept in this browser', () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([SIX_ENVS[2], SIX_ENVS[0]]))

    const { result } = renderHook(() => useEnvironmentSelect(SIX_ENVS))

    expect(result.current.recentEnvironments).toEqual([SIX_ENVS[2], SIX_ENVS[0]])
  })

  it('a run started from a Run dialog shows in the Workbench window', () => {
    const dialog = renderHook(() => useEnvironmentSelect(SIX_ENVS))
    act(() => dialog.result.current.recordRecent('env-4'))
    dialog.unmount()

    const workbench = renderHook(() => useCanvasState(SIX_ENVS))

    expect(workbench.result.current.recentEnvironments).toEqual([{ id: 'env-4', name: 'Four' }])
  })

  it('a choice in the Workbench window does not show in a Run dialog', () => {
    const workbench = renderHook(() => useCanvasState(SIX_ENVS))
    act(() => workbench.result.current.setSelectedEnvironment('env-5'))
    expect(workbench.result.current.selectedEnvironment).toBe('env-5')
    workbench.unmount()

    const dialog = renderHook(() => useEnvironmentSelect(SIX_ENVS))

    expect(dialog.result.current.recentEnvironments).toEqual([])
  })

  it('empties the Recent list stored before once, and fills it from started runs again', () => {
    localStorage.setItem('wave_recent_environments', JSON.stringify([SIX_ENVS[0], SIX_ENVS[1]]))

    const first = renderHook(() => useEnvironmentSelect(SIX_ENVS))
    expect(first.result.current.recentEnvironments).toEqual([])
    expect(localStorage.getItem('wave_recent_environments')).toBeNull()
    act(() => first.result.current.recordRecent('env-3'))
    first.unmount()

    const next = renderHook(() => useEnvironmentSelect(SIX_ENVS))
    expect(next.result.current.recentEnvironments).toEqual([SIX_ENVS[2]])
  })

  it('moves the Environment of a started run that is already in Recent to the front', () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([SIX_ENVS[0], SIX_ENVS[1]]))
    const { result } = renderHook(() => useEnvironmentSelect(SIX_ENVS))
    expect(result.current.recentEnvironments.map((e) => e.id)).toEqual(['env-1', 'env-2'])

    act(() => result.current.recordRecent('env-2'))

    expect(result.current.recentEnvironments.map((e) => e.id)).toEqual(['env-2', 'env-1'])
    expect(storedRecent().map((e) => e.id)).toEqual(['env-2', 'env-1'])
  })

  it('clearing the selection leaves Recent as it is', () => {
    const { result } = renderHook(() => useEnvironmentSelect(SIX_ENVS))
    act(() => result.current.recordRecent('env-1'))
    act(() => result.current.selectEnvironment('env-1'))
    expect(result.current.selectedEnvironmentId).toBe('env-1')

    act(() => result.current.selectEnvironment(null))

    expect(result.current.selectedEnvironmentId).toBeNull()
    expect(storedRecent().map((e) => e.id)).toEqual(['env-1'])
  })

  it('a pick in a Run dialog with no run started leaves Recent as it is', () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([SIX_ENVS[1]]))
    const { result } = renderHook(() => useEnvironmentSelect(SIX_ENVS))
    act(() => result.current.selectEnvironment('env-3'))
    expect(result.current.selectedEnvironmentId).toBe('env-3')

    expect(result.current.recentEnvironments).toEqual([SIX_ENVS[1]])
    expect(storedRecent()).toEqual([SIX_ENVS[1]])
  })

  it('recording an Environment that is not in the list leaves Recent as it is', () => {
    const seeded = JSON.stringify([SIX_ENVS[2], SIX_ENVS[0]])
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, seeded)
    const { result } = renderHook(() => useEnvironmentSelect(SIX_ENVS))
    expect(result.current.recentEnvironments).toEqual([SIX_ENVS[2], SIX_ENVS[0]])

    expect(() => act(() => result.current.recordRecent('env-unknown'))).not.toThrow()

    expect(result.current.recentEnvironments).toEqual([SIX_ENVS[2], SIX_ENVS[0]])
    expect(localStorage.getItem(RECENT_ENVIRONMENTS_KEY)).toBe(seeded)
  })
})
