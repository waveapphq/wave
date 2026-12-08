/** useCanvasFitView: an open point brings back the remembered view, Fit View always fits (REQ-3.1.1.1). */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'

import {
  keepsRememberedView,
  useCanvasFitView,
} from '@/features/workbench/common/canvas/workflow-canvas/use-canvas-fitview'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

const flow = {
  fitView: vi.fn(),
  fitBounds: vi.fn(),
  setViewport: vi.fn(),
  getNodes: vi.fn(),
  getNodesBounds: vi.fn(),
  getViewport: vi.fn(),
}

const flowState = { width: 1000, height: 600, minZoom: 0.25, maxZoom: 2 }

vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  useReactFlow: () => flow,
  useStoreApi: () => ({ getState: () => flowState }),
}))

vi.mock('@/features/workbench/stores/workflow-store')

const REMEMBERED = { x: 80, y: -20, zoom: 0.6 }
const AFTER = { x: 5, y: 6, zoom: 0.9 }
const BOUNDS = { x: 0, y: 0, width: 200, height: 100 }

const calls: string[] = []

const state = {
  fitViewRequested: true,
  fitViewOptions: null as Record<string, unknown> | null,
  acknowledgeFitView: vi.fn(() => calls.push('acknowledge')),
  setCanvasReady: vi.fn(),
  recallView: vi.fn(),
  rememberView: vi.fn(() => calls.push('remember')),
}

function setupStore(options: Record<string, unknown> | null, remembered: typeof REMEMBERED | null): void {
  state.fitViewOptions = options
  state.recallView.mockReturnValue(remembered)
  vi.mocked(useWorkflowStore).mockImplementation(((selector: (s: typeof state) => unknown) =>
    selector(state)) as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  calls.length = 0
  state.fitViewRequested = true
  flow.getNodes.mockReturnValue([{ id: 'start-node' }])
  flow.getNodesBounds.mockReturnValue({ x: 0, y: 0, width: 100, height: 44 })
  flow.getViewport.mockReturnValue(AFTER)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 0
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('keepsRememberedView', () => {
  it('keeps the remembered view for options with no bounds', () => {
    expect(keepsRememberedView({ duration: 0 })).toBe(true)
    expect(keepsRememberedView({ padding: 0.2, duration: 0 })).toBe(true)
  })

  it('always fits a request with no options or with bounds', () => {
    expect(keepsRememberedView(null)).toBe(false)
    expect(keepsRememberedView({ duration: 0, bounds: BOUNDS })).toBe(false)
  })
})

describe('useCanvasFitView - remembered view', () => {
  it('restores the remembered view with no animation instead of fitting', () => {
    setupStore({ padding: 0.2, duration: 0 }, REMEMBERED)

    renderHook(() => useCanvasFitView())

    expect(flow.setViewport).toHaveBeenCalledWith(REMEMBERED, { duration: 0 })
    expect(flow.fitView).not.toHaveBeenCalled()
  })

  it('fits when the scope has no remembered view', () => {
    setupStore({ padding: 0.2, duration: 0 }, null)

    renderHook(() => useCanvasFitView())

    expect(flow.fitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
    expect(flow.setViewport).not.toHaveBeenCalled()
  })

  it('fits on a menu or assistant request even with a remembered view', () => {
    setupStore(null, REMEMBERED)

    renderHook(() => useCanvasFitView())

    expect(flow.fitView).toHaveBeenCalledWith({ padding: 0.2, duration: 200 })
    expect(flow.setViewport).not.toHaveBeenCalled()
    expect(state.recallView).not.toHaveBeenCalled()
  })

  it('fits the bounds of a watched build even with a remembered view', () => {
    setupStore({ duration: 0, bounds: BOUNDS }, REMEMBERED)

    renderHook(() => useCanvasFitView())

    expect(flow.fitBounds).toHaveBeenCalled()
    expect(flow.setViewport).not.toHaveBeenCalledWith(REMEMBERED, { duration: 0 })
    expect(state.recallView).not.toHaveBeenCalled()
  })

  it('remembers the resulting view after acknowledging the request', () => {
    setupStore({ padding: 0.2, duration: 0 }, null)

    renderHook(() => useCanvasFitView())

    expect(state.setCanvasReady).toHaveBeenCalledWith(true)
    expect(state.rememberView).toHaveBeenCalledWith(AFTER)
    expect(calls).toEqual(['acknowledge', 'remember'])
  })

  it('does nothing while no fit is requested', () => {
    setupStore({ padding: 0.2, duration: 0 }, REMEMBERED)
    state.fitViewRequested = false

    renderHook(() => useCanvasFitView())

    expect(flow.setViewport).not.toHaveBeenCalled()
    expect(flow.fitView).not.toHaveBeenCalled()
    expect(state.rememberView).not.toHaveBeenCalled()
  })
})
