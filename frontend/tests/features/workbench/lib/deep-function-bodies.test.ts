/** REQ-3.1.2.4: every walk over nested Function bodies passes a very deep one. */

import { beforeEach, describe, expect, it } from 'vitest'
import {
  applyEdgesMutationAtPath,
  applyInputsMutationAtPath,
  applyMutationAtPath,
  applyVariablesMutationAtPath,
  findNodeDeepById,
} from '@/features/functions/canvas/inner-workflow'
import { indexNodeAncestors, type AncestorNode } from '@/features/functions/canvas/node-ancestors'
import {
  canonicalizeNodes,
  storedLocalFunctionBodies,
  stripSharedDrillStamps,
} from '@/features/workbench/lib/canonical-workflow'
import { instancesWithoutBody, visitScopes } from '@/features/workbench/lib/function-scope-rows'
import { changedMirrorNode } from '@/features/workbench/lib/mirror-change'
import {
  sharedFunctionIds,
  stampSharedFunctionContracts,
  unresolvedSharedPins,
} from '@/features/workbench/lib/shared-function-contracts'
import { computeNodeIssues } from '@/features/workbench/lib/validation/compute-node-issues'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { DEEP_LEVELS, deepFunction, innerNode, leafBlock, unwrap, type DeepNode } from '../../../utils/deep-trees'

// Each level's path holds every level above it, so these walks get fewer levels.
const PATH_LEVELS = 6_000

const shared = leafBlock('shared', {
  nodeType: 'function',
  functionLifecycle: 'shared',
  functionId: 'lib-1',
  functionVersion: '1.0.0',
})
const drillPath = Array.from({ length: PATH_LEVELS }, (_, level) => ({ nodeId: `fn-${level}`, label: `fn-${level}` }))
const leafOf = (nodes: readonly unknown[], levels = DEEP_LEVELS) => unwrap(nodes[0], innerNode, levels) as DeepNode

describe('nested Function bodies', () => {
  it('finds a Block at the bottom', () => {
    expect(findNodeDeepById([deepFunction(leafBlock('leaf'))], 'leaf')?.id).toBe('leaf')
  })

  it('indexes the Functions around the bottom Block', () => {
    const root = [deepFunction(leafBlock('leaf'), {}, PATH_LEVELS) as unknown as AncestorNode]
    const index = () => indexNodeAncestors(root)
    expect(index).not.toThrow()
    expect(index().get('leaf')?.length).toBe(PATH_LEVELS)
  })

  it('changes the Blocks, wires, variables and inputs of the innermost body', () => {
    const root = () => [deepFunction(leafBlock('leaf'), {}, PATH_LEVELS)]
    const bodyOf = (nodes: DeepNode[]) =>
      (unwrap(nodes[0], innerNode, PATH_LEVELS - 1) as DeepNode).data.localDefinition as {
        inputs: unknown[]
        variables: unknown[]
        workflow: { nodes: DeepNode[]; edges: unknown[] }
      }
    const changed = () => applyMutationAtPath(root(), drillPath, () => [leafBlock('other')])
    expect(changed).not.toThrow()
    expect(bodyOf(changed()).workflow.nodes[0].id).toBe('other')
    const wired = applyEdgesMutationAtPath(root(), drillPath, () => [{ id: 'wire' }])
    expect(bodyOf(wired).workflow.edges).toHaveLength(1)
    const declared = applyVariablesMutationAtPath(root(), drillPath, () => [{ name: 'x' }])
    expect(bodyOf(declared).variables).toHaveLength(1)
    const given = applyInputsMutationAtPath(root(), drillPath, () => [{ name: 'in' }])
    expect(bodyOf(given).inputs).toHaveLength(1)
  })

  it('writes the saved form of every body', () => {
    expect(leafOf(canonicalizeNodes([deepFunction(leafBlock('leaf'))])).id).toBe('leaf')
  })

  it('stores the variables of every body', () => {
    expect(leafOf(storedLocalFunctionBodies([deepFunction(leafBlock('leaf'))])).id).toBe('leaf')
  })

  it('drops the loaded body of a library Function at the bottom', () => {
    const opened = { ...shared, data: { ...shared.data, localDefinition: { workflow: { nodes: [], edges: [] } } } }
    const root = [deepFunction(opened)]
    const stripped = () => stripSharedDrillStamps(root, { only: new Set(['shared']) })
    expect(stripped).not.toThrow()
    expect(leafOf(stripped()).data.localDefinition).toBeUndefined()
  })

  it('visits every scope and lists the instances with no body', () => {
    const root = [deepFunction(shared, {}, PATH_LEVELS)]
    let visited = 0
    const count = () => {
      visited += 1
    }
    expect(() => visitScopes(root, [], null, count)).not.toThrow()
    expect(visited).toBe(PATH_LEVELS + 1)
    expect(instancesWithoutBody(root)[0]).toHaveLength(PATH_LEVELS + 1)
  })

  it('names the changed Block at the bottom', () => {
    const before = [deepFunction(leafBlock('leaf'))]
    const after = [deepFunction(leafBlock('leaf', { label: 'Renamed' }))]
    expect(changedMirrorNode(before, after)).toBe('leaf')
  })

  it('reads and stamps a library Function at the bottom', () => {
    const root = [deepFunction(shared)]
    expect(sharedFunctionIds(root)).toEqual(['lib-1'])
    expect(unresolvedSharedPins(root)).toEqual([{ functionId: 'lib-1', functionVersion: '1.0.0' }])
    const contract = { version: '1.0.0', inputs: [{ name: 'in', type: 'string' }], outputs: [] }
    const versions = new Map([['lib-1', new Map([['1.0.0', contract]])]]) as unknown as Parameters<
      typeof stampSharedFunctionContracts
    >[1]
    expect(leafOf(stampSharedFunctionContracts(root, versions)).data.resolvedInputs).toEqual(contract.inputs)
  })

  it('lights the outermost Function for a wrong Block at the bottom', () => {
    const broken = leafBlock('leaf', { ...shared.data, missingVersion: true })
    const nodes = [deepFunction(broken)] as unknown as Parameters<typeof computeNodeIssues>[0]
    const issues = () => computeNodeIssues(nodes, [])
    expect(issues).not.toThrow()
    expect(issues().get('fn-0')?.map((issue) => issue.code)).toEqual(['CONTAINS_INVALID_DESCENDANT'])
  })

  describe('on the canvas', () => {
    // The store checks the Blocks each time they change.
    const show = (leaf: DeepNode) => {
      const nodes = [deepFunction(leaf)] as never
      return () => useWorkflowStore.setState({ nodes })
    }

    beforeEach(() => {
      useWorkflowStore.getState().reset()
    })

    it('sees an edit-mode Function at the bottom', () => {
      const editing = leafBlock('leaf', { editMode: true })
      expect(show(editing)).not.toThrow()
      expect(useWorkflowStore.getState().hasEditModeNodes()).toBe(true)
    })

    it('makes a Function at the bottom local', () => {
      expect(show(shared)).not.toThrow()
      useWorkflowStore.getState().applyMakeLocal('shared', { label: 'Now local' })
      expect(leafOf(useWorkflowStore.getState().nodes).data.label).toBe('Now local')
    })

    it('opens a Function at the bottom for editing', () => {
      expect(show(shared)).not.toThrow()
      useWorkflowStore.getState().applyEditModeEntered('shared', { editMode: true }, false)
      expect(leafOf(useWorkflowStore.getState().nodes).data.editMode).toBe(true)
    })
  })
})
