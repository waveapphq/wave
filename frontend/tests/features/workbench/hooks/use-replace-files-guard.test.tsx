/** ARTIF-17: a run that would delete files waits for the file window. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useReplaceFilesGuard } from '@/features/workbench/hooks/use-replace-files-guard'
import { useCanvasOptionsStore } from '@/features/workbench/stores/canvas-options-store'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

const listSessionArtifacts = vi.hoisted(() => vi.fn())
vi.mock('@/features/workbench/api/workbench', () => ({ workbenchApi: { listSessionArtifacts } }))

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
})
