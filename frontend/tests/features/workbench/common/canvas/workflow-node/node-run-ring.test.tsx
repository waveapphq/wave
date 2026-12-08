/** Run state as a ring outside the Block card; the card keeps its idle layout (REQ-3.2.2.16, CANVAS-81). */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'

const mockWorkflowStore = {
  selectedNodeIds: [] as string[],
  skippedNodeIds: [] as string[],
  nodeIssues: new Map() as Map<string, unknown[]>,
  pulseValidationNodeIds: new Set() as Set<string>,
  edges: [
    { id: 'e-start-1', source: 'start-node', target: 'n1' },
  ] as Array<{ id: string; source: string; target: string }>,
  nodes: [] as Array<{ id: string; data: { elementType?: string } }>,
  selectNode: vi.fn(),
  openConfigModal: vi.fn(),
  hasBreakpoint: vi.fn().mockReturnValue(false),
  deleteSelected: vi.fn(),
  duplicate: vi.fn(),
  copy: vi.fn(),
  cut: vi.fn(),
  toggleBreakpoint: vi.fn(),
  toggleDisable: vi.fn(),
  toggleSkip: vi.fn(),
  unlinkNode: vi.fn(),
  setNodes: vi.fn(),
  startResizeOperation: vi.fn(),
  endResizeOperation: vi.fn(),
  breakpoints: new Set<string>(),
  pausedNodeId: null as string | null,
  mirrorActiveNodeId: null as string | null,
  mirrorLastChangeNodeId: null as string | null,
  mirrorChangeTick: 0,
  drillPath: [] as Array<{ nodeId: string; label: string }>,
  variables: [] as Array<{ id: string; name: string; value: unknown; type: string }>,
  pushDrill: vi.fn(),
  popDrillOne: vi.fn(),
  popDrillTo: vi.fn(),
  clearDrill: vi.fn(),
}

// Nodes render here without the app shell that provides the toast.
vi.mock('@/components/ui/toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/toast')>()
  const { use } = await import('react')
  const fallback = { error: vi.fn() }
  return { ...actual, useToast: () => use(actual.ToastContext) ?? fallback }
})

vi.mock('@/features/workbench/stores/workflow-store', () => {
  const hook = (selector?: (state: typeof mockWorkflowStore) => unknown) =>
    selector ? selector(mockWorkflowStore) : mockWorkflowStore
  ;(hook as unknown as { getState: () => typeof mockWorkflowStore }).getState = () => mockWorkflowStore
  return { useWorkflowStore: hook }
})

let mockBlockExecutionStatus: string | undefined = undefined
let mockBlockResultSkipped = false

vi.mock('@/features/workbench/stores/execution-store', () => ({
  useBlockExecutionStatus: () => mockBlockExecutionStatus,
  useBlockResultSkipped: () => mockBlockResultSkipped,
}))

const DESCRIPTION = 'Restart the service remotely'

async function renderBlock(selected = false) {
  const { WorkflowNode } = await import('@/features/workbench/common/canvas/workflow-node')
  return render(
    <ReactFlowProvider>
      <WorkflowNode
        id="n1"
        selected={selected}
        data={{ label: 'Restart', elementType: 'shell-script', description: DESCRIPTION }}
      />
    </ReactFlowProvider>,
  )
}

/** The classes of the card, its inner body and its status bar: the Block's layout. */
function layoutClasses() {
  return {
    card: screen.getByTestId('workflow-node-n1').className,
    body: screen.getByTestId('workflow-node-body-n1').className,
    statusBar: (screen.getByTestId('node-status-bar').parentElement as HTMLElement).className,
  }
}

function ring(): HTMLElement {
  return screen.getByTestId('node-run-ring-n1')
}

type RunState = {
  status?: string
  resultSkipped?: boolean
  paused?: boolean
  mirror?: boolean
}

function enter(state: RunState): void {
  mockBlockExecutionStatus = state.status
  mockBlockResultSkipped = !!state.resultSkipped
  mockWorkflowStore.pausedNodeId = state.paused ? 'n1' : null
  mockWorkflowStore.mirrorActiveNodeId = state.mirror ? 'n1' : null
}

async function idleLayout() {
  enter({})
  const view = await renderBlock()
  const idle = layoutClasses()
  view.unmount()
  return idle
}

const RING_STATES: Array<[string, RunState, string[]]> = [
  ['running', { status: 'running' }, ['border-2', 'border-[#3B82F6]', 'animate-execution-pulse']],
  ['passed', { status: 'success' }, ['border-2', 'border-[#22C55E]']],
  ['failed', { status: 'failed' }, ['border-2', 'border-[#EF4444]']],
  ['warning', { status: 'warning' }, ['border-2', 'border-[#F59E0B]']],
  ['stopped', { status: 'stopped' }, ['border-2', 'border-[#F59E0B]']],
  ['skipped after running', { status: 'skipped', resultSkipped: true }, ['border-2', 'border-[#F59E0B]']],
  ['paused', { paused: true }, ['border-[3px]', 'border-amber-500']],
  ['the watch-mode holder', { mirror: true }, ['border', 'border-violet-500']],
]

describe('Block run state ring (REQ-3.2.2.16)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    enter({})
    mockWorkflowStore.skippedNodeIds = []
  })

  it('draws no ring while the Block is idle', async () => {
    await renderBlock()

    expect(screen.queryByTestId('node-run-ring-n1')).not.toBeInTheDocument()
  })

  it.each(RING_STATES)('draws a decorative ring outside the card while %s', async (_name, state, ringClasses) => {
    enter(state)
    await renderBlock()

    expect(ring()).toHaveAttribute('aria-hidden', 'true')
    expect(ring()).toHaveClass(...ringClasses)
  })

  it.each(RING_STATES)('keeps the idle card, body and status bar classes while %s', async (_name, state, ringClasses) => {
    const idle = await idleLayout()
    enter(state)
    await renderBlock()

    expect(layoutClasses()).toEqual(idle)
    const card = screen.getByTestId('workflow-node-n1')
    for (const ringClass of ringClasses) expect(card).not.toHaveClass(ringClass)
  })

  it.each([
    ['pending', { status: 'pending' }, ['border-[#A1A1AA]', 'dark:border-[#3F3F46]']],
    ['skipped by structure (never ran)', { status: 'skipped' }, ['border-[#71717A]']],
  ] as Array<[string, RunState, string[]]>)('draws the neutral gray ring, not the amber skip ring, while %s', async (_name, state, grayClasses) => {
    enter(state)
    await renderBlock()

    expect(ring()).toHaveClass('border-2', ...grayClasses)
    expect(ring()).not.toHaveClass('border-[#F59E0B]')
  })

  it('pulses the ring, not the card, while running', async () => {
    enter({ status: 'running' })
    await renderBlock()

    expect(ring()).toHaveClass('animate-execution-pulse')
    expect(screen.getByTestId('workflow-node-n1')).not.toHaveClass('animate-execution-pulse')
  })

  it('shows no selection halo on a paused Block (CANVAS-81)', async () => {
    enter({ paused: true })
    await renderBlock(true)

    expect(screen.getByTestId('workflow-node-n1').className).not.toMatch(/outline-dashed/)
  })
})
