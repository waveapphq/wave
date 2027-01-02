/** The description chevron is one Undo step, at the root and inside a drilled Local Function (REQ-5.2.1.24). */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ReactFlowProvider } from '@xyflow/react'

import { WorkflowNode } from '@/features/workbench/common/canvas/workflow-node/node'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

vi.mock('@/components/ui/toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/toast')>()
  const { use } = await import('react')
  const fallback = { error: vi.fn() }
  return { ...actual, useToast: () => use(actual.ToastContext) ?? fallback }
})

vi.mock('@/features/functions/api/functions-api', async (orig) => {
  const actual = await orig<typeof import('@/features/functions/api/functions-api')>()
  return { ...actual, getFunction: vi.fn(), getFunctionVersion: vi.fn() }
})

type StoreNodes = Parameters<ReturnType<typeof useWorkflowStore.getState>['setNodes']>[0]

const LONG = 'A long description that runs past the two lines the card shows'

function block(id: string, expanded: boolean) {
  return {
    id,
    type: 'workflowNode',
    position: { x: 0, y: 0 },
    data: { label: id, elementType: 'log', description: LONG, descriptionExpanded: expanded },
  }
}

function dataOf(id: string): Record<string, unknown> {
  const node = useWorkflowStore.getState().getActiveNodes().find((n) => n.id === id)
  return (node?.data ?? {}) as Record<string, unknown>
}

function renderNode(id: string) {
  const data = dataOf(id)
  return render(
    <ReactFlowProvider>
      <WorkflowNode id={id} data={data as never} />
    </ReactFlowProvider>,
  )
}

const scrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight')
const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 999 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 10 })
  useWorkflowStore.getState().reset()
})

afterEach(() => {
  cleanup()
  if (scrollHeight) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', scrollHeight)
  if (clientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', clientHeight)
  useWorkflowStore.getState().reset()
})

function seedRoot(nodes: ReturnType<typeof block>[]): void {
  act(() => {
    useWorkflowStore.getState().setNodes(nodes as unknown as StoreNodes)
    useWorkflowStore.getState().markSaved()
  })
}

describe('Description chevron - undo and redo', () => {
  it('records an expand as one step, and Undo and Redo name it', async () => {
    seedRoot([block('n1', false), block('n2', false)])
    expect(useWorkflowStore.getState().isDirty).toBe(false)
    renderNode('n1')

    await userEvent.setup().click(screen.getByTestId('node-description-chevron'))
    expect(dataOf('n1').descriptionExpanded).toBe(true)
    expect(dataOf('n2').descriptionExpanded).toBe(false)
    expect(useWorkflowStore.getState().isDirty).toBe(true)

    act(() => useWorkflowStore.getState().undo())
    expect(useWorkflowStore.getState().lastAnnouncement).toBe('Undone: Expand description')
    expect(dataOf('n1').descriptionExpanded).toBeFalsy()
    expect(useWorkflowStore.getState().isDirty).toBe(false)

    act(() => useWorkflowStore.getState().redo())
    expect(useWorkflowStore.getState().lastAnnouncement).toBe('Redone: Expand description')
    expect(dataOf('n1').descriptionExpanded).toBe(true)
  })

  it('records a collapse as one step, and Undo and Redo name it', async () => {
    seedRoot([block('n1', true)])
    renderNode('n1')

    await userEvent.setup().click(screen.getByTestId('node-description-chevron'))
    expect(dataOf('n1').descriptionExpanded).toBeFalsy()

    act(() => useWorkflowStore.getState().undo())
    expect(useWorkflowStore.getState().lastAnnouncement).toBe('Undone: Collapse description')
    expect(dataOf('n1').descriptionExpanded).toBe(true)

    act(() => useWorkflowStore.getState().redo())
    expect(useWorkflowStore.getState().lastAnnouncement).toBe('Redone: Collapse description')
  })

  it('toggles on Enter and Space and ignores other keys', async () => {
    const { fireEvent } = await import('@testing-library/react')
    seedRoot([block('n1', false)])
    renderNode('n1')
    const chevron = screen.getByTestId('node-description-chevron')

    fireEvent.keyDown(chevron, { key: 'Enter' })
    expect(dataOf('n1').descriptionExpanded).toBe(true)
    fireEvent.keyDown(chevron, { key: ' ' })
    expect(dataOf('n1').descriptionExpanded).toBe(false)
    fireEvent.keyDown(chevron, { key: 'a' })
    fireEvent.keyDown(chevron, { key: 'Escape' })
    expect(dataOf('n1').descriptionExpanded).toBe(false)

    act(() => useWorkflowStore.getState().undo())
    expect(useWorkflowStore.getState().lastAnnouncement).toBe('Undone: Collapse description')
  })

  it('toggles a Block inside a drilled Local Function and keeps the Function body', async () => {
    const fn = {
      id: 'fn1',
      type: 'workflowNode',
      position: { x: 0, y: 0 },
      data: {
        label: 'Greet',
        elementType: 'function',
        nodeType: 'function',
        functionLifecycle: 'local',
        localDefinition: {
          workflow: { nodes: [block('inner', false)], edges: [] },
          inputs: [],
          outputs: [],
          variables: [],
        },
      },
    }
    act(() => {
      useWorkflowStore.getState().setNodes([fn, block('root-block', false)] as unknown as StoreNodes)
      useWorkflowStore.getState().markSaved()
      useWorkflowStore.getState().pushDrill('fn1')
    })
    expect(useWorkflowStore.getState().drillPath).toHaveLength(1)
    renderNode('inner')

    await userEvent.setup().click(screen.getByTestId('node-description-chevron'))

    expect(dataOf('inner').descriptionExpanded).toBe(true)
    expect(useWorkflowStore.getState().getActiveNodes().map((n) => n.id)).toEqual(['inner'])
    expect(useWorkflowStore.getState().nodes.map((n) => n.id)).toEqual(['fn1', 'root-block'])

    act(() => useWorkflowStore.getState().undo())
    expect(useWorkflowStore.getState().lastAnnouncement).toBe('Undone: Expand description')
    expect(dataOf('inner').descriptionExpanded).toBeFalsy()
  })
})
