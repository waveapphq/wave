/** Test data nested one level at a time, deeper than the call stack holds. */

/** More levels than a function that calls itself once per level survives. */
export const DEEP_LEVELS = 12_000

/** `levels` wrappers around `innermost`, built from the inside out. */
export function nest<T>(innermost: T, wrap: (inner: T, level: number) => T, levels = DEEP_LEVELS): T {
  let value = innermost
  for (let level = levels - 1; level >= 0; level -= 1) value = wrap(value, level)
  return value
}

/** Follows `step` for `levels` levels. */
export function unwrap(value: unknown, step: (value: never) => unknown, levels = DEEP_LEVELS): unknown {
  let inner = value
  for (let level = 0; level < levels; level += 1) inner = step(inner as never)
  return inner
}

export interface DeepNode {
  id: string
  type: string
  position: { x: number; y: number }
  data: Record<string, unknown>
}

/** A Block of a Function body. */
export function leafBlock(id: string, data: Record<string, unknown> = {}): DeepNode {
  return { id, type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: id, ...data } }
}

/** A Local Function Block `fn-<level>` around each level, the leaf in the innermost body. */
export function deepFunction(leaf: DeepNode, data: Record<string, unknown> = {}, levels = DEEP_LEVELS): DeepNode {
  return nest(
    leaf,
    (inner, level) =>
      leafBlock(`fn-${level}`, {
        nodeType: 'function',
        functionLifecycle: 'local',
        ...data,
        localDefinition: { inputs: [], outputs: [], variables: [], workflow: { nodes: [inner], edges: [] } },
      }),
    levels,
  )
}

/** The node one Function body further in. */
export function innerNode(node: DeepNode): DeepNode {
  const body = node.data.localDefinition as { workflow: { nodes: DeepNode[] } }
  return body.workflow.nodes[0]
}
