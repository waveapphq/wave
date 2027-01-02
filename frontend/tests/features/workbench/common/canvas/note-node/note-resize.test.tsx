/** A Note resize drag opens and closes one Resize note step (REQ-3.1.1.1). */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'

type ResizerProps = { onResizeStart?: (...args: unknown[]) => void; onResizeEnd?: (...args: unknown[]) => void }
const resizers = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }))

vi.mock('@xyflow/react', () => {
  const capture = (props: Record<string, unknown>) => {
    resizers.props.push(props)
    return <div data-testid="note-resizer" />
  }
  return {
    Handle: ({ 'data-testid': testId, ...props }: Record<string, unknown>) => (
      <div data-testid={testId as string} {...props} />
    ),
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
    NodeResizer: capture,
    NodeResizeControl: capture,
    useUpdateNodeInternals: () => vi.fn(),
  }
})

const mockStore = {
  selectNode: vi.fn(),
  selectedNodeIds: [] as string[],
  updateNode: vi.fn(),
  commitHistory: vi.fn(),
  deleteSelected: vi.fn(),
  duplicate: vi.fn(),
  copy: vi.fn(),
  cut: vi.fn(),
  unlinkNode: vi.fn(),
  startResizeOperation: vi.fn(),
  endResizeOperation: vi.fn(),
  edges: [] as Array<{ id: string; source: string; target: string; targetHandle?: string }>,
  nodes: [] as unknown[],
  variables: [] as unknown[],
  drillPath: [] as unknown[],
}

vi.mock('@/features/workbench/stores/workflow-store', () => ({
  useWorkflowStore: Object.assign(
    (selector: (s: typeof mockStore) => unknown) => selector(mockStore),
    { getState: () => mockStore },
  ),
}))

vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DropdownMenuItem: ({ children }: { children: ReactNode }) => <div role="menuitem">{children}</div>,
  DropdownMenuSeparator: () => <hr />,
}))

vi.mock('@/components/ui/context-menu', () => ({
  ContextMenu: ({ children }: { children: ReactNode }) => <>{children}</>,
  ContextMenuTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  ContextMenuContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ContextMenuItem: ({ children }: { children: ReactNode }) => <div role="menuitem">{children}</div>,
  ContextMenuSeparator: () => <hr />,
}))

async function renderSelectedNote() {
  const { NoteNode } = await import('@/features/workbench/common/canvas/note-node/note-node')
  render(
    <NoteNode
      id="note-1"
      type="noteNode"
      data={{ label: 'Note', config: { values: { text: 'My note', color: 'yellow' } } }}
      selected
      positionAbsoluteX={0}
      positionAbsoluteY={0}
      dragging={false}
      isConnectable
      zIndex={0}
      deletable
      draggable
      selectable
    />,
  )
}

describe('NoteNode - resize step (REQ-3.1.1.1)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resizers.props = []
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('opens the resize step on pointer down and closes it on release', async () => {
    await renderSelectedNote()
    expect(screen.getAllByTestId('note-resizer').length).toBeGreaterThan(0)
    const handle = resizers.props.at(-1) as ResizerProps

    handle.onResizeStart?.({}, { x: 0, y: 0, width: 200, height: 120 })
    expect(mockStore.startResizeOperation).toHaveBeenCalledWith('note-1')
    expect(mockStore.endResizeOperation).not.toHaveBeenCalled()

    handle.onResizeEnd?.({}, { x: 0, y: 0, width: 260, height: 180 })
    expect(mockStore.endResizeOperation).toHaveBeenCalledTimes(1)
  })

  it.each(['pointerup', 'pointercancel'])('closes the resize step on %s when the press changed no size', async (release) => {
    vi.useFakeTimers()
    // Release any resize step an earlier test opened and left open.
    globalThis.dispatchEvent(new Event('pointerup'))
    vi.runAllTimers()
    vi.clearAllMocks()
    await renderSelectedNote()
    expect(screen.getAllByTestId('note-resizer').length).toBeGreaterThan(0)
    const handle = resizers.props.at(-1) as ResizerProps

    handle.onResizeStart?.({}, { x: 0, y: 0, width: 200, height: 120 })
    expect(mockStore.startResizeOperation).toHaveBeenCalledTimes(1)
    expect(mockStore.endResizeOperation).not.toHaveBeenCalled()

    globalThis.dispatchEvent(new Event(release))
    vi.runAllTimers()
    expect(mockStore.endResizeOperation).toHaveBeenCalledTimes(1)

    globalThis.dispatchEvent(new Event('pointerup'))
    vi.runAllTimers()
    expect(mockStore.endResizeOperation).toHaveBeenCalledTimes(1)
  })
})
