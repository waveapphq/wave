/** useCanvasFitView on the real React Flow: a fit still waiting to move the canvas is not remembered as the old view (REQ-3.1.1.1). */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render } from '@testing-library/react'
import { ReactFlow, ReactFlowProvider, useReactFlow, type Node, type ReactFlowInstance } from '@xyflow/react'

import { useCanvasFitView } from '@/features/workbench/common/canvas/workflow-canvas/use-canvas-fitview'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

const CANVAS = { width: 1000, height: 600 }
const NODE = { x: 400, y: 900, width: 120, height: 62 }
const UNMOVED = { x: 0, y: 0, zoom: 1 }
const MAX_FRAMES = 20

const nodes: Node[] = [
  {
    id: 'far-block',
    position: { x: NODE.x, y: NODE.y },
    data: { label: 'Far Block' },
    measured: { width: NODE.width, height: NODE.height },
  },
]

let frames: FrameRequestCallback[] = []
let flow: ReactFlowInstance

/** jsdom lays nothing out, so the canvas and the node get their sizes here. */
function sizeOf(element: HTMLElement): { width: number; height: number } {
  return element.classList.contains('react-flow__node') ? NODE : CANVAS
}

function flushFrame(): void {
  const due = frames
  frames = []
  act(() => due.forEach((callback) => callback(0)))
}

function flushFramesUntil(done: () => boolean): void {
  for (let frame = 0; frame < MAX_FRAMES && !done(); frame += 1) flushFrame()
}

function requestFit(): void {
  act(() => useWorkflowStore.getState().requestFitView({ duration: 0 }))
}

function Canvas() {
  flow = useReactFlow()
  useCanvasFitView()
  return <ReactFlow nodes={nodes} onViewportChange={useWorkflowStore.getState().setViewport} />
}

/** Where the middle of the node stands on the canvas. */
function nodeCenter(): { x: number; y: number } {
  const { x, y, zoom } = flow.getViewport()
  return { x: (NODE.x + NODE.width / 2) * zoom + x, y: (NODE.y + NODE.height / 2) * zoom + y }
}

beforeEach(() => {
  frames = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback))
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return sizeOf(this).width
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return sizeOf(this).height
  })
  useWorkflowStore.getState().reset()
  useWorkflowStore.getState().clearEditingTest()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('useCanvasFitView - a fit React Flow still has queued', () => {
  it('remembers the fitted view, not the unmoved one, so a second fit right after keeps the canvas fitted', () => {
    render(<ReactFlowProvider><Canvas /></ReactFlowProvider>)
    expect(flow.getViewport()).toEqual(UNMOVED)

    requestFit()
    flushFramesUntil(() => !useWorkflowStore.getState().fitViewRequested)
    expect(useWorkflowStore.getState().fitViewRequested).toBe(false)
    requestFit()
    flushFramesUntil(() => frames.length === 0)

    expect(flow.getViewport()).not.toEqual(UNMOVED)
    expect(nodeCenter().x).toBeCloseTo(CANVAS.width / 2)
    expect(nodeCenter().y).toBeCloseTo(CANVAS.height / 2)
    expect(useWorkflowStore.getState().recallView()).toEqual(flow.getViewport())
  })
})
