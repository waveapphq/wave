/** ARTIF-17: a run that would delete files waits for the file window. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useReplaceFilesGuard } from '@/features/workbench/hooks/use-replace-files-guard'
import { useCanvasOptionsStore } from '@/features/workbench/stores/canvas-options-store'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

const { getCurrentSession, listSessionArtifacts } = vi.hoisted(() => ({
  getCurrentSession: vi.fn(),
  listSessionArtifacts: vi.fn(),
}))
vi.mock('@/features/workbench/api/workbench', () => ({ workbenchApi: { getCurrentSession, listSessionArtifacts } }))

const files = (count: number) => ({
  items: Array.from({ length: count }, (_, n) => ({ path: `out-${n}.txt`, name: `out-${n}.txt`, size_bytes: 1 })),
})

async function request(count: number, action: 'run' | 'debug' = 'run') {
  listSessionArtifacts.mockResolvedValue(files(count))
  const start = vi.fn()
  const { result } = renderHook(() => useReplaceFilesGuard())
  await act(async () => {
    await result.current.requestRun(start, action)
  })
  return { start, result }
}

describe('useReplaceFilesGuard', () => {
  beforeEach(() => {
    getCurrentSession.mockReset().mockResolvedValue(null)
    listSessionArtifacts.mockReset()
    useCanvasOptionsStore.getState().clear()
    useWorkflowStore.getState().reset()
  })

  it('starts at once without files', async () => {
    const { start, result } = await request(0)
    expect(start).toHaveBeenCalledTimes(1)
    expect(result.current.dialog.isOpen).toBe(false)
  })

  it('holds the run until the window is answered', async () => {
    const { start, result } = await request(3, 'debug')
    expect(start).not.toHaveBeenCalled()
    expect(result.current.dialog).toMatchObject({ isOpen: true, fileCount: 3, action: 'debug', entityKind: 'test' })
    act(() => result.current.dialog.onConfirm(false))
    expect(start).toHaveBeenCalledTimes(1)
    expect(result.current.dialog.isOpen).toBe(false)
    expect(useCanvasOptionsStore.getState().skipFileWindow).toBe(false)
  })

  it('starts nothing on Cancel', async () => {
    const { start, result } = await request(3)
    act(() => result.current.dialog.onCancel())
    expect(result.current.dialog.isOpen).toBe(false)
    expect(start).not.toHaveBeenCalled()
  })

  it('stops asking once the box was ticked, until the canvas closes', async () => {
    const { result } = await request(3)
    act(() => result.current.dialog.onConfirm(true))
    const again = await request(3)
    expect(again.start).toHaveBeenCalledTimes(1)
    act(() => useCanvasOptionsStore.getState().clear())
    const later = await request(3)
    expect(later.start).not.toHaveBeenCalled()
  })

  it('answers a Run window with the reason when the files cannot be read', async () => {
    listSessionArtifacts.mockRejectedValue(new Error('Backend unreachable'))
    const start = vi.fn()
    const { result } = renderHook(() => useReplaceFilesGuard())
    await act(async () => {
      await expect(result.current.requestStart(start)).resolves.toBe('Backend unreachable')
    })
    expect(start).not.toHaveBeenCalled()
    expect(result.current.dialog.isOpen).toBe(false)
  })

  it('names the Function that is open on its own', async () => {
    useWorkflowStore.setState({ functionViewMode: { functionId: 'fn-1', version: '1.0.0', name: 'Check' } as never })
    const { result } = await request(1)
    expect(result.current.dialog.entityKind).toBe('function')
  })
  const session = (lineage: { execution_id: string | null; parent_execution_id: string | null }) => ({
    session_id: 'session-1',
    status: 'passed',
    test_id: 'test-1',
    websocket_topic: 'workbench.session-1',
    ...lineage,
  })

  it.each([
    ['a tracked run', { execution_id: 'exec-1', parent_execution_id: null }],
    ['a Test run inside a tracked run', { execution_id: null, parent_execution_id: 'exec-suite' }],
  ])('starts with no question when the open session is %s', async (_whose, lineage) => {
    getCurrentSession.mockResolvedValue(session(lineage))
    const { start, result } = await request(1)
    expect(result.current.dialog.isOpen).toBe(false)
    expect(start).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['an untracked run left', session({ execution_id: null, parent_execution_id: null })],
    ['a reset kept, with no session open', null],
  ])('asks about a file %s', async (_whose, open) => {
    getCurrentSession.mockResolvedValue(open)
    const { start, result } = await request(1)
    expect(result.current.dialog).toMatchObject({ isOpen: true, fileCount: 1 })
    expect(start).not.toHaveBeenCalled()
  })
})
