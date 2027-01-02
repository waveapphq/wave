// The marks a Block takes while an edge is dragged, and during a run.

import { beforeEach, describe, expect, it } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { useCanvasNodes } from '@/features/workbench/common/canvas/workflow-canvas/use-canvas-nodes'

const idle = {
  proximitySourceId: null,
  relocProximityTargetId: null,
  newConnProximityTargetId: null,
  cycleDetectedNodeId: null,
  isExecuting: false,
}

function dataOf(params: Partial<Parameters<typeof useCanvasNodes>[0]>) {
  const { allNodes } = renderHook(() => useCanvasNodes({ ...idle, ...params })).result.current
  return Object.fromEntries(allNodes.filter((n) => n.id !== 'start-node').map((n) => [n.id, n.data]))
}

const A = { label: 'A', elementType: 'log' }
const B = { label: 'B', elementType: 'log' }

beforeEach(() => {
  useWorkflowStore.setState({
    nodes: [
      { id: 'a', type: 'workflowNode', data: A, position: { x: 0, y: 0 } },
      { id: 'b', type: 'workflowNode', data: B, position: { x: 0, y: 100 } },
    ],
    edges: [],
    selectedNodeIds: [],
  })
})

describe('useCanvasNodes', () => {
  it.each([
    ['an existing edge', { relocProximityTargetId: 'b' }],
    ['a new edge', { newConnProximityTargetId: 'b' }],
  ])('marks the Block an edge is dragged near: %s', (_name, params) => {
    expect(dataOf({})).toEqual({ a: A, b: B })
    expect(dataOf(params)).toEqual({ a: A, b: { ...B, proximityTarget: true } })
  })

  it('marks the Block that would close a loop', () => {
    expect(dataOf({ cycleDetectedNodeId: 'b' })).toEqual({ a: A, b: { ...B, proximityCycleDetected: true } })
  })

  it('marks the source and the running canvas', () => {
    expect(dataOf({ proximitySourceId: 'a' })).toEqual({ a: { ...A, proximitySource: true }, b: B })
    expect(dataOf({ isExecuting: true })).toEqual({
      a: { ...A, isExecuting: true },
      b: { ...B, isExecuting: true },
    })
  })
})
