/** Canvas size changes: a user resize marks the test changed, React Flow measuring never does (REQ-3.1.1.1). */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { NodeChange } from '@xyflow/react'

vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@xyflow/react')>()
  return {
    applyNodeChanges: actual.applyNodeChanges,
    applyEdgeChanges: actual.applyEdgeChanges,
    useReactFlow: () => ({ screenToFlowPosition: (p: { x: number; y: number }) => p }),
  }
})

interface MockNode {
  id: string
  type: string
  position: { x: number; y: number }
  width?: number
  height?: number
  data: Record<string, unknown>
}

const mockState = {
  nodes: [] as MockNode[],
  edges: [] as unknown[],
  variables: [] as unknown[],
  drillPath: [] as unknown[],
  selectedNodeIds: [] as string[],
  selectedEdgeIds: [] as string[],
  openConfigNodeIds: [] as string[],
  setNodes: vi.fn(),
  setEdges: vi.fn(),
  setViewport: vi.fn(),
  setSelectedEdges: vi.fn(),
  setSelectedNodes: vi.fn(),
  clearSelection: vi.fn(),
  requestDeleteSelected: vi.fn(),
  disconnectSelected: vi.fn(),
  chainSelect: vi.fn(),
  openConfigModal: vi.fn(),
  startDragOperation: vi.fn(),
  endDragOperation: vi.fn(),
  startResizeOperation: vi.fn(),
  endResizeOperation: vi.fn(),
  pushSharedDrill: vi.fn(),
  requestDrill: vi.fn((run: () => void) => run()),
  setDigInPending: vi.fn(),
  clearDigInPending: vi.fn(),
  digInPendingNodeId: null as string | null,
}

vi.mock('@/features/workbench/stores/workflow-store', () => ({
  MAX_OPEN_CONFIG_SHEETS: 10,
  useWorkflowStore: Object.assign(
    (selector: (state: typeof mockState) => unknown) => selector(mockState),
    { getState: () => mockState },
  ),
  useWorkflowStoreInstance: () => ({ getState: () => mockState }),
}))

vi.mock('@/features/functions/api/functions-api', () => ({
  getFunction: vi.fn(),
  getFunctionVersion: vi.fn(),
}))

vi.mock('@/features/functions/canvas/inner-workflow', () => ({
  walkActiveSubtree: () => ({ nodes: mockState.nodes, edges: mockState.edges }),
}))

vi.mock('@/features/functions/canvas/use-drill-handler', () => ({
  useDrillHandler: () => ({ pushDrill: vi.fn() }),
}))

import { ToastContext } from '@/components/ui/toast'
import { useCanvasInteractions } from '@/features/workbench/common/canvas/workflow-canvas/use-canvas-interactions'

const BLOCK: MockNode = {
  id: 'block-1', type: 'workflowNode', position: { x: 0, y: 0 }, width: 240, data: { label: 'Log' },
}
const NOTE: MockNode = {
  id: 'note-1', type: 'noteNode', position: { x: 0, y: 200 }, width: 200, height: 120, data: { label: 'Note' },
}

function wrapper({ children }: Readonly<{ children: ReactNode }>) {
  const toast = { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }
  return <ToastContext.Provider value={toast as never}>{children}</ToastContext.Provider>
}

function nodesChange() {
  const wrapperRef = { current: document.createElement('div') }
  const { result } = renderHook(
    () => useCanvasInteractions({ isExecuting: false, reactFlowWrapperRef: wrapperRef }),
    { wrapper },
  )
  return (changes: NodeChange[]) => result.current.onNodesChange(changes)
}

function lastWrite(): { nodes: MockNode[]; options: { skipDirty?: boolean } | undefined } {
  const call = mockState.setNodes.mock.calls.at(-1) as [MockNode[], { skipDirty?: boolean } | undefined]
  return { nodes: call[0], options: call[1] }
}

/** The change a resize handle sends on each pointer move. */
function userResize(id: string, width: number, height: number, setAttributes: true | 'width' = 'width'): NodeChange {
  return { id, type: 'dimensions', resizing: true, setAttributes, dimensions: { width, height } }
}

/** The change React Flow sends when it measures a drawn node. */
function measure(id: string, width: number, height: number): NodeChange {
  return { id, type: 'dimensions', dimensions: { width, height } }
}

describe('useCanvasInteractions - size changes (REQ-3.1.1.1)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockState.nodes = [BLOCK, NOTE]
  })

  it('marks the test changed when the user widens a Block', () => {
    const onNodesChange = nodesChange()

    onNodesChange([userResize('block-1', 300, 108)])

    const { nodes, options } = lastWrite()
    expect(nodes.find((n) => n.id === 'block-1')?.width).toBe(300)
    expect(options?.skipDirty).toBeFalsy()
  })

  it('marks the test changed when the user resizes a Note', () => {
    const onNodesChange = nodesChange()

    onNodesChange([userResize('note-1', 260, 180, true)])

    const { nodes, options } = lastWrite()
    expect(nodes.find((n) => n.id === 'note-1')).toMatchObject({ width: 260, height: 180 })
    expect(options?.skipDirty).toBeFalsy()
  })

  it('marks the test changed when the user moves a Block', () => {
    const onNodesChange = nodesChange()

    onNodesChange([{ id: 'block-1', type: 'position', position: { x: 40, y: 20 }, dragging: true }])

    const { nodes, options } = lastWrite()
    expect(nodes.find((n) => n.id === 'block-1')?.position).toEqual({ x: 40, y: 20 })
    expect(options?.skipDirty).toBe(false)
  })

  it('never marks the test changed when React Flow measures a node', () => {
    const onNodesChange = nodesChange()

    onNodesChange([measure('block-1', 240, 108), measure('note-1', 200, 120)])

    expect(lastWrite().options?.skipDirty).toBe(true)
  })

  it('stores no Block height from a resize, while a Note keeps its height', () => {
    const onNodesChange = nodesChange()
    expect(mockState.nodes.find((n) => n.id === 'block-1')).not.toHaveProperty('height')

    onNodesChange([userResize('block-1', 300, 73, true), userResize('note-1', 260, 180, true)])

    const { nodes } = lastWrite()
    expect(nodes.find((n) => n.id === 'block-1')?.height).toBeUndefined()
    expect(nodes.find((n) => n.id === 'block-1')?.width).toBe(300)
    expect(nodes.find((n) => n.id === 'note-1')?.height).toBe(180)
  })
})
