/** VIEW-10: closing or leaving a changed library Function goes on only once it is published. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { publishThen } from '@/features/workbench/lib/publish-then'
import { useTestClose, type UseTestCloseParams } from '@/features/workbench/live/use-test-close'
import { useWorkflowStore, type NodeType } from '@/features/workbench/stores/workflow-store'
import type { SharedFunctionBody } from '@/features/functions/canvas/shared-function-body'
import { createSimpleRouterWrapper } from '../../../utils/router-test-utils'

const mockNavigate = vi.fn()
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => mockNavigate,
}))
vi.mock('@/components/ui/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui/toast')>()),
  useToast: () => ({ error: vi.fn() }),
}))

const ROOT = 'view-shared-root'
const BODY: SharedFunctionBody = { workflow: { nodes: [], edges: [] }, inputs: [], outputs: [], variables: [] }
const PUBLISHED = {
  label: 'Greet',
  elementType: 'function',
  nodeType: 'function',
  functionLifecycle: 'shared',
  functionId: 'fn-1',
  functionVersion: '1.0.0',
}
const store = () => useWorkflowStore.getState()

/** What the publish window does when the publish landed. */
const publish = () => store().applyEditModePublished(ROOT, { ...PUBLISHED, functionVersion: '1.1.0' })
/** What its Cancel does. */
const cancel = () => store().closePublishEditModeDialog()

/** The library Function opened on its own, in edit mode. */
beforeEach(() => {
  mockNavigate.mockReset()
  store().reset()
  store().enterFunctionView({ functionId: 'fn-1', version: '1.0.0', editable: false, name: 'Greet' })
  const root = { id: ROOT, type: 'workflowNode', position: { x: 0, y: 0 }, data: PUBLISHED } as NodeType
  store().setNodes([root], { skipDirty: true })
  store().pushSharedDrill(ROOT, BODY)
  store().applyEditModeEntered(ROOT, { ...PUBLISHED, editMode: true, draft: BODY }, false)
  expect(store().hasEditModeNodes()).toBe(true)
})

describe('publishThen', () => {
  it('opens the publish window of the Function and goes on once it is published', async () => {
    const next = vi.fn()
    const done = publishThen(next)
    expect(store().publishEditModeDialogNodeId).toBe(ROOT)
    await Promise.resolve()
    expect(next).not.toHaveBeenCalled()

    publish()
    await done

    expect(next).toHaveBeenCalledOnce()
  })

  it('waits through a change of the canvas while the publish window is open', async () => {
    const next = vi.fn()
    const done = publishThen(next)
    store().setNodes([...store().nodes], { skipDirty: true })
    await new Promise((resolve) => setTimeout(resolve))
    expect(store().publishEditModeDialogNodeId).toBe(ROOT)
    expect(next).not.toHaveBeenCalled()

    publish()
    await done

    expect(next).toHaveBeenCalledOnce()
  })

  it('does not go on after Cancel, also not when the Function is published later', async () => {
    const next = vi.fn()
    const done = publishThen(next)

    cancel()
    await done
    store().openPublishEditModeDialog(ROOT)
    publish()
    await Promise.resolve()

    expect(next).not.toHaveBeenCalled()
  })
})

describe('the ways out of a changed library Function', () => {
  function renderClose(pendingEditTestId: string | null) {
    const params: UseTestCloseParams = {
      executionActive: false,
      pendingEditTestId,
      setPendingEditTestId: vi.fn(),
      loadTest: vi.fn(async () => undefined),
      clearDraft: vi.fn(),
      resetWorkbenchRun: vi.fn(),
      setIsDirectSaving: vi.fn(),
      saveAndCloseModeRef: { current: false },
      setShowSaveDialog: vi.fn(),
      setValidationErrors: vi.fn(),
      setValidationFatal: vi.fn(),
      setValidationMode: vi.fn(),
      setShowValidationErrorDialog: vi.fn(),
    }
    const { result } = renderHook(() => useTestClose(params), { wrapper: createSimpleRouterWrapper(['/workbench']) })
    return { params, result }
  }
  const isOpen = () => store().functionViewMode?.functionId === 'fn-1' && store().nodes.length === 1

  it('Publish and Close closes the Function once it is published', async () => {
    const { params, result } = renderClose(null)
    await act(async () => result.current.handleSaveAndClose())
    expect(isOpen()).toBe(true)
    expect(params.resetWorkbenchRun).not.toHaveBeenCalled()

    await act(async () => publish())

    expect(store().nodes).toEqual([])
    expect(params.resetWorkbenchRun).toHaveBeenCalledOnce()
    expect(mockNavigate).toHaveBeenCalledExactlyOnceWith('/workbench')
  })

  it('Publish & Open New opens the waiting Test once the Function is published', async () => {
    const { params, result } = renderClose('test-2')
    await act(async () => result.current.handleSwitchTestSave())
    expect(isOpen()).toBe(true)
    expect(params.loadTest).not.toHaveBeenCalled()

    await act(async () => publish())

    expect(params.loadTest).toHaveBeenCalledExactlyOnceWith('test-2')
    expect(params.resetWorkbenchRun).toHaveBeenCalledOnce()
  })

  it.each([
    ['Publish and Close', null, 'handleSaveAndClose'],
    ['Publish & Open New', 'test-2', 'handleSwitchTestSave'],
  ] as const)('%s keeps the Function open when its publish window is canceled', async (_name, pending, handler) => {
    const { params, result } = renderClose(pending)
    await act(async () => result.current[handler]())
    expect(store().publishEditModeDialogNodeId).toBe(ROOT)

    await act(async () => cancel())

    expect(isOpen()).toBe(true)
    expect(store().hasEditModeNodes()).toBe(true)
    expect(params.resetWorkbenchRun).not.toHaveBeenCalled()
    expect(params.loadTest).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
  })
})
