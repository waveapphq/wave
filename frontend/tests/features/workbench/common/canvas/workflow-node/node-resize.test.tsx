/** A Block resize drag opens and closes one Resize block step; the resizer sets no height (REQ-3.1.1.1). */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render } from '@testing-library/react'

type ResizerProps = {
  onResizeStart?: (...args: unknown[]) => void
  onResizeEnd?: (...args: unknown[]) => void
  minHeight?: number
  maxHeight?: number
}
const resizers = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }))

vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@xyflow/react')>()
  const capture = (props: Record<string, unknown>) => {
    resizers.props.push(props)
    return <div data-testid="block-resizer" />
  }
  return { ...actual, NodeResizer: capture, NodeResizeControl: capture }
})

const mockWorkflowStore = {
  selectedNodeIds: [] as string[],
  skippedNodeIds: [] as string[],
  nodeIssues: new Map() as Map<string, unknown[]>,
  pulseValidationNodeIds: new Set() as Set<string>,
  edges: [] as Array<{ id: string; source: string; target: string }>,
  nodes: [] as Array<{ id: string; data: Record<string, unknown> }>,
  variables: [] as Array<{ name: string; type: string }>,
  setNodes: vi.fn(),
  selectNode: vi.fn(),
  openConfigModal: vi.fn(),
  hasBreakpoint: vi.fn().mockReturnValue(false),
  breakpoints: new Set<string>(),
  pausedNodeId: null as string | null,
  startResizeOperation: vi.fn(),
  endResizeOperation: vi.fn(),
  drillPath: [] as Array<{ nodeId: string; label: string }>,
  pushDrill: vi.fn(),
  popDrillOne: vi.fn(),
  popDrillTo: vi.fn(),
  clearDrill: vi.fn(),
}

vi.mock('@/components/ui/toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/toast')>()
  const { use } = await import('react')
  const fallback = { error: vi.fn() }
  return { ...actual, useToast: () => use(actual.ToastContext) ?? fallback }
})

vi.mock('@/features/workbench/stores/workflow-store', () => ({
  useWorkflowStore: Object.assign(
    (selector?: (state: typeof mockWorkflowStore) => unknown) =>
      selector ? selector(mockWorkflowStore) : mockWorkflowStore,
    { getState: () => mockWorkflowStore },
  ),
}))

vi.mock('@/features/workbench/stores/execution-store', () => ({
  useBlockExecutionStatus: () => undefined,
  useBlockResultSkipped: () => false,
}))

vi.mock('@/features/functions/api/functions-api', async (orig) => {
  const actual = await orig<typeof import('@/features/functions/api/functions-api')>()
  return { ...actual, getFunction: vi.fn(), getFunctionVersion: vi.fn() }
})

async function renderSelectedBlock() {
  const { ReactFlowProvider } = await import('@xyflow/react')
  const { WorkflowNode } = await import('@/features/workbench/common/canvas/workflow-node')
  render(
    <ReactFlowProvider>
      <WorkflowNode id="block-1" selected data={{ label: 'Log', elementType: 'log' }} />
    </ReactFlowProvider>,
  )
}

describe('WorkflowNode - resize step (REQ-3.1.1.1)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resizers.props = []
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('opens the resize step on pointer down and closes it on release', async () => {
    await renderSelectedBlock()
    expect(resizers.props.length).toBeGreaterThan(0)
    const handle = resizers.props.at(-1) as ResizerProps

    handle.onResizeStart?.({}, { x: 0, y: 0, width: 240, height: 108 })
    expect(mockWorkflowStore.startResizeOperation).toHaveBeenCalledWith('block-1')
    expect(mockWorkflowStore.endResizeOperation).not.toHaveBeenCalled()

    handle.onResizeEnd?.({}, { x: 0, y: 0, width: 300, height: 108 })
    expect(mockWorkflowStore.endResizeOperation).toHaveBeenCalledTimes(1)
  })

  it('gives the resizer no height range', async () => {
    await renderSelectedBlock()
    expect(resizers.props.length).toBeGreaterThan(0)

    for (const props of resizers.props as ResizerProps[]) {
      expect(props.minHeight).toBeUndefined()
      expect(props.maxHeight).toBeUndefined()
    }
  })

  it.each([
    ['a Block', { label: 'Log', elementType: 'log' }, 160],
    ['a Function Block', { label: 'Greet', elementType: 'function', nodeType: 'function' }, 192],
  ])('stops the width drag of %s at its minimum and at 360 px on the left and right controls', async (_kind, data, minWidth) => {
    const { ReactFlowProvider } = await import('@xyflow/react')
    const { WorkflowNode } = await import('@/features/workbench/common/canvas/workflow-node')
    render(
      <ReactFlowProvider>
        <WorkflowNode id="block-1" selected data={data as never} />
      </ReactFlowProvider>,
    )

    expect(resizers.props.map((props) => props.position).sort()).toEqual(['left', 'right'])
    for (const props of resizers.props) {
      expect(props.minWidth).toBe(minWidth)
      expect(props.maxWidth).toBe(360)
    }
  })

  it('stops the width drag at the handle-row minimum when it is wider than the type minimum (REQ-5.2.7.4)', async () => {
    const { computeNodeMinWidth, detectNodeModes, toOutputModes } = await import('@/features/workbench/common/canvas/workflow-node/node-width')
    const sources = ['a', 'b', 'c']
    mockWorkflowStore.nodes = [
      { id: 'block-1', data: { label: 'Log', elementType: 'log' } },
      ...sources.map((source) => ({ id: source, data: { label: source, elementType: 'log' } })),
    ]
    mockWorkflowStore.edges = sources.map((source) => ({ id: `e-${source}`, source, target: 'block-1' }))
    try {
      // A Log Block has no output lanes, so its handle row is set by its three inputs.
      const handleRowMinimum = computeNodeMinWidth(sources.length, toOutputModes(detectNodeModes('log', undefined)))
      expect(handleRowMinimum).toBeGreaterThan(160)
      await renderSelectedBlock()
      expect(resizers.props.length).toBeGreaterThan(0)

      for (const props of resizers.props) {
        expect(props.minWidth).toBe(handleRowMinimum)
      }
    } finally {
      mockWorkflowStore.nodes = []
      mockWorkflowStore.edges = []
    }
  })

  it.each(['pointerup', 'pointercancel'])('closes the resize step on %s when the press changed no size', async (release) => {
    vi.useFakeTimers()
    // Release any resize step an earlier test opened and left open.
    globalThis.dispatchEvent(new Event('pointerup'))
    vi.runAllTimers()
    vi.clearAllMocks()
    await renderSelectedBlock()
    expect(resizers.props.length).toBeGreaterThan(0)
    const handle = resizers.props.at(-1) as ResizerProps

    handle.onResizeStart?.({}, { x: 0, y: 0, width: 240, height: 108 })
    expect(mockWorkflowStore.startResizeOperation).toHaveBeenCalledTimes(1)
    expect(mockWorkflowStore.endResizeOperation).not.toHaveBeenCalled()

    globalThis.dispatchEvent(new Event(release))
    vi.runAllTimers()
    expect(mockWorkflowStore.endResizeOperation).toHaveBeenCalledTimes(1)

    globalThis.dispatchEvent(new Event('pointerup'))
    vi.runAllTimers()
    expect(mockWorkflowStore.endResizeOperation).toHaveBeenCalledTimes(1)
  })
})
