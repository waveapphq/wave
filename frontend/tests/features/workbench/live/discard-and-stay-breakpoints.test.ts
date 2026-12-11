// Discard and Stay keeps the breakpoints on Blocks the saved test still has (06 Breakpoint Ownership).

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useTestClose } from '@/features/workbench/live/use-test-close'
import { useLoadTest } from '@/features/workbench/live/use-load-test'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { createSimpleRouterWrapper } from '../../../utils/router-test-utils'

vi.mock('@/components/ui/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui/toast')>()),
  useToast: () => ({ error: vi.fn(), warning: vi.fn(), success: vi.fn(), info: vi.fn() }),
}))

const mockFetchTest = vi.fn()
const mockFetchTestWorkflow = vi.fn()
vi.mock('@/features/tests/api/crud', () => ({
  fetchTest: (...args: unknown[]) => mockFetchTest(...args),
  fetchTestWorkflow: (...args: unknown[]) => mockFetchTestWorkflow(...args),
  updateTest: vi.fn(),
}))
vi.mock('@/features/tests/api/validation', () => ({
  validateTest: vi.fn().mockResolvedValue({ fatal: false, errors: [], warnings: [] }),
  fixTest: vi.fn(),
}))
vi.mock('@/features/settings/api/global-variables/crud', () => ({
  fetchSystemVariables: vi.fn().mockResolvedValue({}),
}))
vi.mock('@/features/workbench/lib/tree-sitter-init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/workbench/lib/tree-sitter-init')>()),
  initializeTreeSitter: vi.fn().mockResolvedValue(undefined),
}))

const block = (id: string, y: number) => ({ id, type: 'block', position: { x: 0, y }, data: { label: id } })

const localFunction = {
  id: 'fn1',
  type: 'block',
  position: { x: 0, y: 200 },
  data: {
    label: 'Local',
    nodeType: 'function',
    localDefinition: { workflow: { nodes: [block('inner-1', 0)], edges: [] }, variables: [] },
  },
}

const SAVED_WORKFLOW = { nodes: [block('n1', 0), localFunction], edges: [] }

function useDiscardAndStay() {
  const { loadTest } = useLoadTest(vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn())
  return useTestClose({
    executionActive: false,
    pendingEditTestId: null,
    setPendingEditTestId: vi.fn(),
    loadTest,
    clearDraft: vi.fn(),
    resetWorkbenchRun: vi.fn(),
    setIsDirectSaving: vi.fn(),
    saveAndCloseModeRef: { current: false },
    setShowSaveDialog: vi.fn(),
    setValidationErrors: vi.fn(),
    setValidationFatal: vi.fn(),
    setValidationMode: vi.fn(),
    setShowValidationErrorDialog: vi.fn(),
    closeFunctionView: vi.fn(),
  })
}

describe('Discard and Stay - breakpoints', () => {
  beforeEach(() => {
    useWorkflowStore.getState().reset()
    mockFetchTest.mockResolvedValue({ id: 'test-1', name: 'My Test', version: '1', variables: {} })
    mockFetchTestWorkflow.mockResolvedValue(SAVED_WORKFLOW)
  })

  it('keeps the breakpoints on Blocks still in the saved test and drops one on a Block the edit added', async () => {
    const store = useWorkflowStore.getState()
    store.setNodes([...SAVED_WORKFLOW.nodes, block('added', 400)] as Parameters<typeof store.setNodes>[0])
    store.setEditingTest('test-1', 'My Test')
    store.setBreakpoints(['n1', 'inner-1', 'added'])
    expect([...useWorkflowStore.getState().breakpoints].sort()).toEqual(['added', 'inner-1', 'n1'])

    const { result } = renderHook(() => useDiscardAndStay(), { wrapper: createSimpleRouterWrapper(['/workbench']) })
    await act(async () => {
      await result.current.handleDiscardAndStay()
    })

    expect([...useWorkflowStore.getState().breakpoints].sort()).toEqual(['inner-1', 'n1'])
    expect(useWorkflowStore.getState().nodes.map((n) => n.id)).toEqual(['n1', 'fn1'])
    expect(useWorkflowStore.getState().editingTestId).toBe('test-1')
  })
})
