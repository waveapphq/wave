/**
 * Workflow Store - library-View mode actions.
 *
 * Covers enterFunctionView / exitFunctionView / setFunctionViewVersion: the
 * standalone-Function-view state that boots the read-only workbench from the
 * Functions library detail page. (use-function-view.test.tsx mocks the store,
 * so the real actions are exercised here.)
 *
 * REQ scope: REQ-3.2.1.1.
 */

import { describe, it, expect, beforeEach } from 'vitest'

import { useWorkflowStore, type FunctionBodyBaseline } from '@/features/workbench/stores/workflow-store'

beforeEach(() => {
  useWorkflowStore.getState().reset()
})

describe('workflow-store - functionViewMode', () => {
  it('starts null', () => {
    expect(useWorkflowStore.getState().functionViewMode).toBeNull()
  })

  it('enterFunctionView sets the mode', () => {
    useWorkflowStore.getState().enterFunctionView({
      functionId: 'fn-1',
      version: '1.2.0',
      editable: false,
    })
    expect(useWorkflowStore.getState().functionViewMode).toEqual({
      functionId: 'fn-1',
      version: '1.2.0',
      editable: false,
    })
  })

  it('exitFunctionView clears the mode', () => {
    useWorkflowStore.getState().enterFunctionView({
      functionId: 'fn-1',
      version: '1.2.0',
      editable: true,
    })
    useWorkflowStore.getState().exitFunctionView()
    expect(useWorkflowStore.getState().functionViewMode).toBeNull()
  })

  it('setFunctionViewVersion updates the version in place', () => {
    useWorkflowStore.getState().enterFunctionView({
      functionId: 'fn-1',
      version: '1.2.0',
      editable: false,
    })
    useWorkflowStore.getState().setFunctionViewVersion('1.3.0')
    expect(useWorkflowStore.getState().functionViewMode).toEqual({
      functionId: 'fn-1',
      version: '1.3.0',
      editable: false,
    })
  })

  it('setFunctionViewVersion is a no-op when not in View mode', () => {
    useWorkflowStore.getState().setFunctionViewVersion('9.9.9')
    expect(useWorkflowStore.getState().functionViewMode).toBeNull()
  })

  it('reset clears functionViewMode', () => {
    useWorkflowStore.getState().enterFunctionView({
      functionId: 'fn-1',
      version: '1.2.0',
      editable: false,
    })
    useWorkflowStore.getState().reset()
    expect(useWorkflowStore.getState().functionViewMode).toBeNull()
  })
})

describe('workflow-store - View boot baseline', () => {
  /** The full View boot recipe (what use-function-view performs): reset, stage
   *  the synthetic root, drill into the resolved body, re-baseline. */
  function bootView(): void {
    const store = useWorkflowStore.getState()
    store.reset()
    store.enterFunctionView({ functionId: 'fn-1', version: '1.0.0', editable: false })
    store.setNodes(
      [
        {
          id: 'view-shared-root',
          type: 'workflowNode',
          position: { x: 0, y: 0 },
          data: {
            label: 'Greet User',
            elementType: 'function',
            nodeType: 'function',
            functionLifecycle: 'shared',
            functionId: 'fn-1',
            functionVersion: '1.0.0',
          },
        },
      ] as never,
      { skipDirty: true },
    )
    useWorkflowStore.getState().pushSharedDrill('view-shared-root', {
      workflow: {
        nodes: [
          {
            id: 'body-log',
            type: 'workflowNode',
            position: { x: 0, y: 0 },
            data: { label: 'log', nodeType: 'plugin' },
          },
        ] as never,
        edges: [] as never,
      },
      inputs: [],
      outputs: [],
      variables: [],
    })
    useWorkflowStore.getState().markSaved()
  }

  it('the baseline entry holds the loaded published body, not an empty canvas', () => {
    bootView()
    const state = useWorkflowStore.getState()
    expect(state.history).toHaveLength(1)
    expect(state.history[0].isInitialState).toBe(true)
    expect(state.history[0].nodes).not.toHaveLength(0)
    expect(state.canUndo()).toBe(false)
    expect(state.isDirty).toBe(false)
  })

  it('the first in-View undo floors at the published body, never a blank canvas', () => {
    bootView()
    const store = useWorkflowStore.getState()
    store.addNode({
      id: 'added-inner',
      type: 'workflowNode',
      position: { x: 10, y: 10 },
      data: { label: 'added', nodeType: 'plugin' },
    } as never)
    expect(useWorkflowStore.getState().canUndo()).toBe(true)

    useWorkflowStore.getState().undo()

    const state = useWorkflowStore.getState()
    expect(state.nodes).not.toHaveLength(0)
    expect(state.nodes.some((n) => n.id === 'view-shared-root')).toBe(true)
    expect(state.canUndo()).toBe(false)
  })
  describe('the changes of a Function opened on its own (VIEW-10)', () => {
    const ROOT = 'view-shared-root'
    const get = useWorkflowStore.getState
    const added = {
      id: 'added-inner',
      type: 'workflowNode',
      position: { x: 10, y: 10 },
      data: { label: 'added', nodeType: 'plugin' },
    } as never
    const bodyIds = () => get().getActiveNodes().map((node) => node.id)
    const rootData = () => get().nodes.find((node) => node.id === ROOT)!.data as Record<string, unknown>

    /** The View with the body it was published with as its baseline. */
    function openView() {
      bootView()
      const body = structuredClone(rootData().localDefinition) as FunctionBodyBaseline
      expect(body.workflow.nodes.map((node) => node.id)).toEqual(['body-log'])
      get().setFunctionViewBaseline({ nodeId: ROOT, body })
      return body
    }

    /** The same View once Edit was pressed. */
    function openEdited() {
      const body = openView()
      const upstreamLink = { functionId: 'fn-1', version: '1.0.0' }
      get().applyEditModeEntered(ROOT, { editMode: true, draft: structuredClone(body), upstreamLink })
      expect(get().hasEditModeNodes()).toBe(true)
      return body
    }

    it('has none while the Function is only read', () => {
      openView()
      get().commitHistory('Look around')
      expect(get().isDirty).toBe(false)
    })

    it('has none in edit mode while the body is only selected and measured', () => {
      openEdited()
      expect(get().isDirty).toBe(false)
      get().setSelectedNodes(['body-log'])
      get().setNodes(
        get().getActiveNodes().map((node) => ({ ...node, selected: true, measured: { width: 120, height: 62 } })),
      )
      get().commitHistory('Select')
      expect(get().getActiveNodes()[0]).toMatchObject({ measured: { width: 120, height: 62 } })
      expect(get().isDirty).toBe(false)
    })

    it.each<[string, () => () => void]>([
      ['a Block', () => (get().addNode(added), () => get().removeNode('added-inner'))],
      ['an input', () => (get().addInputParam({ name: 'who', type: 'string' }), () => get().removeInputParam('who'))],
      ['an output', () => (get().addOutputParam({ name: 'sum', type: 'string' }), () => get().removeOutputParam('sum'))],
      [
        'a variable',
        () => {
          const { id } = get().addVariable({ name: 'tries', type: 'integer', value: 1 })
          // As the delete window does: the removal and its history entry are two steps.
          return () => {
            get().removeVariable(id)
            get().commitHistory('Delete variable')
          }
        },
      ],
    ])('has one once %s was added, and none after that is taken back', (_what, change) => {
      openEdited()
      const takeBack = change()
      expect(get().isDirty).toBe(true)
      takeBack()
      expect(get().isDirty).toBe(false)
    })

    it('goes back to the published body, out of edit mode', () => {
      openEdited()
      get().addNode(added)
      expect(bodyIds()).toEqual(['body-log', 'added-inner'])
      get().revertFunctionView()
      expect(bodyIds()).toEqual(['body-log'])
      expect(rootData()).not.toHaveProperty('editMode')
      expect(rootData()).not.toHaveProperty('draft')
      expect(rootData()).not.toHaveProperty('upstreamLink')
      expect(get().isDirty).toBe(false)
    })

    it('leaves the Function open and nothing to undo after the changes are dropped', () => {
      openEdited()
      expect(get().isDirty).toBe(false)
      get().addNode(added)
      expect(get().isDirty).toBe(true)
      get().revertFunctionView()
      expect(get().isDirty).toBe(false)
      expect(get().drillPath.map((entry) => entry.nodeId)).toEqual([ROOT])
      expect(bodyIds()).toEqual(['body-log'])
      expect(get().hasEditModeNodes()).toBe(false)
      expect(get().canUndo()).toBe(false)
    })

    it('still has its changes when the edited body stands in the draft alone', () => {
      openEdited()
      get().addNode(added)
      get().popDrillTo(0)
      expect(rootData()).not.toHaveProperty('localDefinition')
      get().applyEditModeEntered(ROOT, rootData())
      expect(get().isDirty).toBe(true)
    })
  })
})
