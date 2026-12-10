/** useCanvasFitView: a fit asked for before a newer test load never lifts the loading cover (REQ-3.1.1.12.4). */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'

import { useCanvasFitView } from '@/features/workbench/common/canvas/workflow-canvas/use-canvas-fitview'
import { useLoadTest } from '@/features/workbench/live/use-load-test'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

const flow = {
  fitView: vi.fn(),
  fitBounds: vi.fn(),
  setViewport: vi.fn(),
  getNodes: vi.fn(() => []),
  getNodesBounds: vi.fn(),
  getViewport: vi.fn(() => ({ x: 0, y: 0, zoom: 1 })),
}

vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  useReactFlow: () => flow,
  useStoreApi: () => ({ getState: () => ({ width: 1000, height: 600, minZoom: 0.25, maxZoom: 2 }) }),
}))

const never = () => new Promise<never>(() => {})

vi.mock('@/features/tests/api/crud', () => ({
  fetchTest: vi.fn(() => never()),
  fetchTestWorkflow: vi.fn(() => never()),
}))
vi.mock('@/features/tests/api/validation', () => ({ validateTest: vi.fn(() => never()) }))
vi.mock('@/features/settings/api/global-variables/crud', () => ({ fetchSystemVariables: vi.fn(() => never()) }))
vi.mock('@/features/workbench/lib/tree-sitter-init', () => ({ initializeTreeSitter: vi.fn(() => never()) }))

let frames: FrameRequestCallback[] = []

function flushFrames(): void {
  for (let round = 0; round < 5; round += 1) {
    const due = frames
    frames = []
    due.forEach((callback) => callback(0))
  }
}

function mountCanvasAndLoader() {
  return renderHook(() => {
    useCanvasFitView()
    return useLoadTest(vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn())
  })
}

beforeEach(() => {
  frames = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.push(callback)
    return frames.length
  })
  useWorkflowStore.getState().reset()
  useWorkflowStore.getState().clearEditingTest()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useCanvasFitView - a fit asked before a newer load', () => {
  it('lifts the cover for a fit that no load overtook', () => {
    mountCanvasAndLoader()
    act(() => useWorkflowStore.getState().requestFitView({ padding: 0.2, duration: 0 }))
    act(() => flushFrames())

    expect(useWorkflowStore.getState().isCanvasReady).toBe(true)
  })

  it('keeps the cover up through the load when the fit would fit the canvas', () => {
    const { result } = mountCanvasAndLoader()
    act(() => useWorkflowStore.getState().requestFitView())
    expect(useWorkflowStore.getState().isCanvasReady).toBe(false)

    act(() => { void result.current.loadTest('running-test') })
    act(() => flushFrames())

    expect(useWorkflowStore.getState().isCanvasReady).toBe(false)
  })

  it('keeps the cover up through the load when the fit would bring back a remembered view', () => {
    act(() => useWorkflowStore.getState().rememberView({ x: 40, y: 40, zoom: 0.8 }))
    const { result } = mountCanvasAndLoader()
    act(() => useWorkflowStore.getState().requestFitView({ padding: 0.2, duration: 0 }))
    expect(useWorkflowStore.getState().recallView()).toEqual({ x: 40, y: 40, zoom: 0.8 })

    act(() => { void result.current.loadTest('running-test') })
    act(() => flushFrames())

    expect(useWorkflowStore.getState().isCanvasReady).toBe(false)
  })
})

function flushOneFrame(): void {
  const due = frames
  frames = []
  due.forEach((callback) => callback(0))
}

describe('useCanvasFitView - a second fit asked while the first waits for paint', () => {
  it('runs both, so the canvas ends at the second fit even after the first one acknowledged', () => {
    act(() => useWorkflowStore.getState().rememberView({ x: 40, y: 40, zoom: 0.8 }))
    mountCanvasAndLoader()
    act(() => useWorkflowStore.getState().requestFitView({ padding: 0.2, duration: 0 }))
    act(() => flushOneFrame())
    act(() => useWorkflowStore.getState().requestFitView())
    act(() => flushOneFrame())
    act(() => flushOneFrame())
    expect(flow.setViewport).toHaveBeenCalledWith({ x: 40, y: 40, zoom: 0.8 }, { duration: 0 })
    expect(useWorkflowStore.getState().fitViewRequested).toBe(false)
    expect(flow.fitView).not.toHaveBeenCalled()

    act(() => flushOneFrame())

    expect(flow.fitView).toHaveBeenCalledWith({ padding: 0.2, duration: 200 })
    expect(flow.fitView.mock.invocationCallOrder[0]).toBeGreaterThan(flow.setViewport.mock.invocationCallOrder[0])
    expect(useWorkflowStore.getState().isCanvasReady).toBe(true)
  })
})
