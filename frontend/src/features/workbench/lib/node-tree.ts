/** The Blocks of a workflow with the Blocks inside its Function bodies, at any depth. */

import { foldNested, nestedItems, nothingInside } from '@/lib/nested-walk'

interface TreeNode {
  id: string
  data?: unknown
}

/** The Blocks of a Function Block's loaded body, or null when it holds none. */
export function bodyNodes<N extends TreeNode>(node: N): N[] | null {
  const data = node.data as { localDefinition?: { workflow?: { nodes?: N[] } } } | undefined
  const nodes = data?.localDefinition?.workflow?.nodes
  return Array.isArray(nodes) ? nodes : null
}

/** Every Block, a Function before the Blocks of its body. */
export function allNodes<N extends TreeNode>(nodes: readonly N[]): Generator<N, void, void> {
  return nestedItems<N>(nodes, (node) => bodyNodes(node) ?? nothingInside())
}

/** The node with its body's Blocks replaced. */
function withBodyNodes<N extends TreeNode>(node: N, inner: N[]): N {
  const data = node.data as { localDefinition: { workflow: Record<string, unknown> } }
  const { localDefinition } = data
  return {
    ...node,
    data: {
      ...data,
      localDefinition: { ...localDefinition, workflow: { ...localDefinition.workflow, nodes: inner } },
    },
  }
}

interface RewriteStep<N> {
  after: N
  inner: N[] | null
}

/** Rewrites every Block, then its body where `opens` allows; an unchanged part keeps its reference. */
export function rewriteNodes<N extends TreeNode>(
  nodes: readonly N[],
  rewrite: (node: N) => N,
  opens: (node: N) => boolean = () => true,
): N[] {
  const stepOf = (node: N): RewriteStep<N> => {
    const after = rewrite(node)
    return { after, inner: opens(node) ? bodyNodes(after) : null }
  }
  const next = nodes.map((node) =>
    foldNested<RewriteStep<N>, N>(
      stepOf(node),
      (step) => step.inner?.map(stepOf) ?? nothingInside(),
      ({ after, inner }, results) =>
        inner?.some((node, index) => node !== results[index]) ? withBodyNodes(after, results) : after,
    ),
  )
  return next.some((node, index) => node !== nodes[index]) ? next : (nodes as N[])
}
