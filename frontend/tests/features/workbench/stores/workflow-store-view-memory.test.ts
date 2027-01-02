/** Workflow store: the view kept per scope and the view request of each drill (REQ-3.1.1.1). */

import { describe, it, expect, beforeEach } from 'vitest'

import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { EMPTY_VIEW_MEMORY } from '@/features/workbench/lib/view-memory'

type StoreState = ReturnType<typeof useWorkflowStore.getState>

const HAND_VIEW = { x: 120, y: -30, zoom: 0.7 }
const FN_VIEW = { x: -15, y: 40, zoom: 1.1 }

function localFn(id: string, label: string, innerNodes: unknown[] = []) {
  return {
    id,
    type: 'workflowNode',
    position: { x: 0, y: 0 },
    data: {
      label,
      nodeType: 'function',
      functionLifecycle: 'local',
      localDefinition: { workflow: { nodes: innerNodes, edges: [] }, inputs: [], outputs: [], variables: [] },
    },
  }
}

function sharedFn(id: string, label: string) {
  return {
    id,
    type: 'workflowNode',
    position: { x: 0, y: 0 },
    data: { label, nodeType: 'function', functionLifecycle: 'shared' },
  }
}

const EMPTY_BODY = { workflow: { nodes: [], edges: [] }, inputs: [], outputs: [], variables: [] }

function reset(overrides: Partial<StoreState> = {}): void {
  useWorkflowStore.setState({
    nodes: [localFn('fn-outer', 'Outer', [localFn('fn-inner', 'Inner')]), sharedFn('fn-shared', 'Library')] as never,
    edges: [],
    drillPath: [],
    editingTestId: 'test-a',
    functionViewMode: null,
    canvasGeneration: 1,
    isCanvasReady: true,
    fitViewRequested: false,
    fitViewOptions: null,
    viewMemory: EMPTY_VIEW_MEMORY,
    ...overrides,
  } as Partial<StoreState>)
}

function store(): StoreState {
  return useWorkflowStore.getState()
}

beforeEach(() => {
  reset()
})

describe('Workflow Store - setViewport keeps the shown view', () => {
  it('records the view while the canvas is shown and no fit is pending', () => {
    store().setViewport(HAND_VIEW)

    expect(store().recallView()).toEqual(HAND_VIEW)
  })

  it('records no view while the canvas is not ready', () => {
    reset({ isCanvasReady: false })

    store().setViewport(HAND_VIEW)

    expect(store().viewport).toEqual(HAND_VIEW)
    expect(store().recallView()).toBeNull()
  })

  it('records no view while a fit is pending', () => {
    store().requestFitView({ duration: 0 })

    store().setViewport(HAND_VIEW)

    expect(store().viewport).toEqual(HAND_VIEW)
    expect(store().recallView()).toBeNull()
  })
})

describe('Workflow Store - rememberView and recallView', () => {
  it('gives back the view remembered on the current scope', () => {
    store().rememberView(HAND_VIEW)

    expect(store().recallView()).toEqual(HAND_VIEW)
  })

  it('keeps each drill scope view apart from the root view', () => {
    store().rememberView(HAND_VIEW)
    store().pushDrill('fn-outer')
    store().acknowledgeFitView()

    expect(store().recallView()).toBeNull()

    store().rememberView(FN_VIEW)
    store().popDrillOne()

    expect(store().recallView()).toEqual(HAND_VIEW)
  })

  it('remembers the view of the current scope even while a fit is pending', () => {
    store().requestFitView()

    store().rememberView(HAND_VIEW)

    expect(store().recallView()).toEqual(HAND_VIEW)
  })
})

describe('Workflow Store - a drill asks for its scope view', () => {
  it('pushDrill requests the scope view with no animation', () => {
    store().pushDrill('fn-outer')

    expect(store().fitViewRequested).toBe(true)
    expect(store().fitViewOptions).toEqual({ duration: 0 })
  })

  it('pushSharedDrill requests the scope view with no animation', () => {
    store().pushSharedDrill('fn-shared', EMPTY_BODY as never)

    expect(store().drillPath).toEqual([{ nodeId: 'fn-shared', label: 'Library' }])
    expect(store().fitViewRequested).toBe(true)
    expect(store().fitViewOptions).toEqual({ duration: 0 })
  })

  it('popDrillOne requests the scope view with no animation', () => {
    store().pushDrill('fn-outer')
    store().acknowledgeFitView()

    store().popDrillOne()

    expect(store().fitViewRequested).toBe(true)
    expect(store().fitViewOptions).toEqual({ duration: 0 })
  })

  it('popDrillTo requests the scope view with no animation', () => {
    store().pushDrill('fn-outer')
    store().pushDrill('fn-inner')
    store().acknowledgeFitView()

    store().popDrillTo(1)

    expect(store().drillPath).toEqual([{ nodeId: 'fn-outer', label: 'Outer' }])
    expect(store().fitViewRequested).toBe(true)
    expect(store().fitViewOptions).toEqual({ duration: 0 })
  })

  it('clearDrill requests the scope view with no animation', () => {
    store().pushDrill('fn-outer')
    store().acknowledgeFitView()

    store().clearDrill()

    expect(store().fitViewRequested).toBe(true)
    expect(store().fitViewOptions).toEqual({ duration: 0 })
  })

  it('requests no view when popDrillOne, popDrillTo or clearDrill leave the root as it is', () => {
    store().popDrillOne()
    store().popDrillTo(0)
    store().clearDrill()

    expect(store().fitViewRequested).toBe(false)
  })

  it('requests no view when popDrillTo keeps the same drill path', () => {
    store().pushDrill('fn-outer')
    store().acknowledgeFitView()

    store().popDrillTo(1)

    expect(store().fitViewRequested).toBe(false)
  })

  it('requests no view when pushDrill or pushSharedDrill refuse the node', () => {
    store().pushDrill('fn-shared')
    store().pushSharedDrill('fn-outer', EMPTY_BODY as never)
    store().pushDrill('missing')

    expect(store().drillPath).toEqual([])
    expect(store().fitViewRequested).toBe(false)
  })
})

describe('Workflow Store - a drill opens at the view kept on its scope', () => {
  const START_VIEW = { x: 7, y: 8, zoom: 0.9 }

  beforeEach(() => {
    reset({ viewport: START_VIEW })
  })

  it('popDrillOne and pushDrill set the viewport to the view kept on the scope they open', () => {
    store().rememberView(HAND_VIEW)
    store().pushDrill('fn-outer')
    store().rememberView(FN_VIEW)

    store().popDrillOne()

    expect(store().viewport).toEqual(HAND_VIEW)

    store().pushDrill('fn-outer')

    expect(store().viewport).toEqual(FN_VIEW)
  })

  it('pushSharedDrill sets the viewport to the view kept on the Function it opens', () => {
    store().pushSharedDrill('fn-shared', EMPTY_BODY as never)
    store().rememberView(FN_VIEW)
    store().popDrillOne()
    store().rememberView(HAND_VIEW)

    store().pushSharedDrill('fn-shared', EMPTY_BODY as never)

    expect(store().viewport).toEqual(FN_VIEW)
  })

  it('popDrillTo sets the viewport to the view kept on the scope it opens', () => {
    store().pushDrill('fn-outer')
    store().rememberView(FN_VIEW)
    store().pushDrill('fn-inner')
    store().rememberView(HAND_VIEW)

    store().popDrillTo(1)

    expect(store().viewport).toEqual(FN_VIEW)
  })

  it('clearDrill sets the viewport to the view kept on the root', () => {
    store().rememberView(HAND_VIEW)
    store().pushDrill('fn-outer')
    store().pushDrill('fn-inner')
    store().rememberView(FN_VIEW)

    store().clearDrill()

    expect(store().viewport).toEqual(HAND_VIEW)
  })

  it('leaves the viewport as it is when the scope a drill opens has no kept view', () => {
    store().pushDrill('fn-outer')
    expect(store().viewport).toEqual(START_VIEW)

    store().pushDrill('fn-inner')
    expect(store().viewport).toEqual(START_VIEW)

    store().popDrillOne()
    expect(store().viewport).toEqual(START_VIEW)

    store().pushDrill('fn-inner')
    store().popDrillTo(0)
    expect(store().viewport).toEqual(START_VIEW)

    store().pushSharedDrill('fn-shared', EMPTY_BODY as never)
    expect(store().viewport).toEqual(START_VIEW)

    store().clearDrill()
    expect(store().viewport).toEqual(START_VIEW)
  })
})
