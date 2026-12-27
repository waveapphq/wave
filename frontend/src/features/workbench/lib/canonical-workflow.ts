/**
 * Canonical workflow transform: one definition of the
 * persistence shape shared by save payloads, run-current payloads, derived
 * dirty, and history surgery, plus the order-stable structural equality used
 * for snapshot comparison.
 */

import {
  foldLocalDefinitionIntoDraft,
  type LocalDefinitionBody,
} from '@/features/functions/lib/edit-mode-draft'
import type { WorkflowVariable } from '@/features/workbench/stores/workflow-store'
import { rewriteNodes } from '@/features/workbench/lib/node-tree'
import { foldNested } from '@/lib/nested-walk'
import { secureRandomId } from '@/lib/utils'
import { isElementTypes, type ElementTypes } from '@/lib/variable-validation'

interface CanonicalNodeShape {
  data: Record<string, unknown>
  selected?: boolean
  dragging?: boolean
  measured?: { width?: number; height?: number }
}

interface BodyShape {
  workflow?: { nodes?: unknown[]; edges?: unknown[] }
  [key: string]: unknown
}

function isSharedFunction(data: Record<string, unknown>): boolean {
  return data.nodeType === 'function' && data.functionLifecycle === 'shared'
}

/** One node on its way to the persistence shape: its own fields done, its body (if it saves one) still open. */
interface CanonicalStep {
  rest: { data?: unknown }
  data: Record<string, unknown> | null
  bodyKey: 'draft' | 'localDefinition' | null
}

function canonicalStep(node: CanonicalNodeShape): CanonicalStep {
  const { selected: _selected, dragging: _dragging, measured: _measured, ...rest } = node
  if (!rest.data || typeof rest.data !== 'object') return { rest, data: null, bodyKey: null }
  const { hasNewerVersion: _hnv, ...data } = rest.data
  const shared = isSharedFunction(data)
  if (shared) {
    const stamp = data.localDefinition
    delete data.localDefinition
    if (data.editMode && stamp && typeof stamp === 'object') {
      data.draft = foldLocalDefinitionIntoDraft(
        data.draft as Record<string, unknown> | undefined,
        stamp as LocalDefinitionBody,
      )
    }
  }
  const bodyKey = shared ? 'draft' : 'localDefinition'
  const body = data[bodyKey]
  return { rest, data, bodyKey: body && typeof body === 'object' ? bodyKey : null }
}

function stepBody({ data, bodyKey }: CanonicalStep): BodyShape | null {
  return data && bodyKey ? (data[bodyKey] as BodyShape) : null
}

/**
 * Reduce a node tree to its persistence shape at every depth:
 * strip selection/drag/measure residue and `hasNewerVersion`; fold an
 * edit-mode Shared's transient working body into its draft; drop the
 * drill-stamped transient body of a non-edit Shared; keep (and canonicalize
 * inside) the persisted `localDefinition` of Local Functions.
 */
export function canonicalizeNodes<T extends CanonicalNodeShape>(nodes: readonly T[]): T[] {
  return nodes.map((root) =>
    foldNested<CanonicalStep, T>(
      canonicalStep(root),
      (step) => ((stepBody(step)?.workflow?.nodes ?? []) as CanonicalNodeShape[]).map(canonicalStep),
      (step, inner) => {
        const { rest, data, bodyKey } = step
        if (!data) return rest as T
        const body = stepBody(step)
        if (!body || !bodyKey) return { ...rest, data } as T
        const edges = canonicalizeEdges((body.workflow?.edges ?? []) as object[])
        return { ...rest, data: { ...data, [bodyKey]: { ...body, workflow: { ...body.workflow, nodes: inner, edges } } } } as T
      },
    ),
  )
}

/** Strip transient UI residue (`selected`) from edges. */
export function canonicalizeEdges<T extends object>(edges: readonly T[]): T[] {
  return edges.map((edge) => {
    const { selected: _selected, ...rest } = edge as T & { selected?: boolean }
    return rest as T
  })
}

/**
 * Targeted shared-drill stamp removal. Strips the transient `localDefinition`
 * from Shared instances at any depth, folding an edit-mode node's working
 * body into its draft first so edits survive. `only` limits the strip to the
 * given ids; `keep` strips every stamped Shared EXCEPT the given ids.
 */
export function stripSharedDrillStamps<T extends CanonicalNodeShape & { id: string }>(
  nodes: readonly T[],
  target: { only?: ReadonlySet<string>; keep?: ReadonlySet<string> },
): T[] {
  return rewriteNodes(nodes, (node) => {
    const data = node.data
    const shouldStrip = target.only ? target.only.has(node.id) : !target.keep?.has(node.id)
    if (!isSharedFunction(data) || !data.localDefinition || !shouldStrip) return node
    const { localDefinition: stamp, ...restData } = data
    if (restData.editMode) {
      restData.draft = foldLocalDefinitionIntoDraft(
        restData.draft as Record<string, unknown> | undefined,
        stamp as LocalDefinitionBody,
      )
    }
    return { ...node, data: restData }
  })
}

/**
 * Order-stable structural equality: key-order insensitive, value- and
 * array-order sensitive. Keys holding `undefined` compare as absent.
 */
export function canonicalEqual(a: unknown, b: unknown): boolean {
  const open: Array<[unknown, unknown]> = [[a, b]]
  for (let pair = open.pop(); pair; pair = open.pop()) {
    const [left, right] = pair
    if (Object.is(left, right)) continue
    const inner = innerPairs(left, right)
    if (!inner) return false
    for (const next of inner) open.push(next)
  }
  return true
}

/** The values two lists or records hold at each place, or null when the two cannot be equal. */
function innerPairs(a: unknown, b: unknown): Array<[unknown, unknown]> | null {
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return null
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return null
    return a.map((item, index) => [item, b[index]])
  }
  const left = Object.entries(a).filter(([, value]) => value !== undefined)
  const right = new Map(Object.entries(b).filter(([, value]) => value !== undefined))
  if (left.length !== right.size || !left.every(([key]) => right.has(key))) return null
  return left.map(([key, value]) => [value, right.get(key)])
}

// ---------------------------------------------------------------------------
// Stored variable shape: the one place the canvas `isSecret` and the stored `secret` meet
// ---------------------------------------------------------------------------

/** One variable as the backend stores it: a Test keys these by name, a Function body lists them with their name. */
export interface VariableEntry {
  /** Absent when the variable is declared but was never given a value. */
  value?: unknown
  type: string
  isExpression?: boolean
  /** Template string value kind (REQ-3.1.3.15). Mutually exclusive with isExpression. */
  isTemplate?: boolean
  /** The stored secret flag; the canvas calls it `isSecret`. */
  secret?: boolean
  /** Array / map literal only: each element's declared type (REQ-3.1.3.19). */
  elementTypes?: ElementTypes
}

/** A Function body's local variable as stored (REQ-3.1.2.1). */
export type FunctionVariableEntry = VariableEntry & { name: string }

type Rec = Record<string, unknown>

function isRec(value: unknown): value is Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** An array / map literal with a value stores its element types (REQ-3.1.3.19). */
function carriesElementTypes(v: WorkflowVariable): boolean {
  return (
    v.elementTypes !== undefined &&
    (v.type === 'array' || v.type === 'map') &&
    v.value !== undefined &&
    !v.isExpression
  )
}

/** The stored entry of a canvas variable. */
export function storedVariableEntry(v: WorkflowVariable): VariableEntry {
  // No value key means the variable holds null, so nothing invents an initial value.
  const entry: VariableEntry = v.value === undefined ? { type: v.type } : { value: v.value, type: v.type }
  if (v.isExpression) entry.isExpression = true
  if (v.isTemplate) entry.isTemplate = true
  if (v.isSecret) entry.secret = true
  if (carriesElementTypes(v)) entry.elementTypes = v.elementTypes
  return entry
}

/** A fresh canvas id for a loaded variable. */
export function newVariableId(name: string): string {
  return `var-${name}-${Date.now()}-${secureRandomId(7)}`
}

/** The canvas variable of a stored entry. */
export function canvasVariable(id: string, name: string, stored: Rec & { type: string }): WorkflowVariable {
  const variable: WorkflowVariable = { id, name, type: stored.type as WorkflowVariable['type'] }
  // No value key means the declaration holds null.
  if ('value' in stored) variable.value = stored.value
  if (stored.isExpression) variable.isExpression = true
  if (stored.isTemplate) variable.isTemplate = true
  if (stored.secret) variable.isSecret = true
  if (isElementTypes(stored.elementTypes)) variable.elementTypes = stored.elementTypes
  return variable
}

/** A Function body's local variables in their stored list shape. */
export function storedFunctionVariables(variables: readonly WorkflowVariable[]): FunctionVariableEntry[] {
  return variables.map((v) => ({ name: v.name, ...storedVariableEntry(v) }))
}

/** A Function body's stored `variables` list as canvas variables; an entry of the browser draft keeps its own id. */
export function canvasFunctionVariables(
  stored: unknown,
  makeId: (name: string) => string = newVariableId,
): WorkflowVariable[] {
  if (!Array.isArray(stored)) return []
  return stored
    .filter((entry): entry is Rec & { name: string; type: string } => isRec(entry) && typeof entry.name === 'string')
    .map((entry) => canvasVariable(typeof entry.id === 'string' ? entry.id : makeId(entry.name), entry.name, entry))
}

type VariablesMap = (variables: unknown[]) => unknown[]

const toStoredVariables: VariablesMap = (variables) => storedFunctionVariables(variables as WorkflowVariable[])
/** The ids stay, so WAVE still finds the secrets it keeps for these locals after a reload (REQ-5.2.7.16). */
const toDraftVariables: VariablesMap = (variables) =>
  (variables as WorkflowVariable[]).map((v) => ({ id: v.id, name: v.name, ...storedVariableEntry(v) }))
const toCanvasVariables: VariablesMap = (variables) => canvasFunctionVariables(variables)

/** The stored bodies a workflow's Blocks hold: each Local Function's and each edit-mode draft's. */
const BODY_KEYS = ['localDefinition', 'draft'] as const

function workflowNodes(body: Rec): unknown[] {
  return isRec(body.workflow) && Array.isArray(body.workflow.nodes) ? body.workflow.nodes : []
}

function nodeBodies(node: unknown): Rec[] {
  const data = isRec(node) && isRec(node.data) ? node.data : {}
  return BODY_KEYS.map((key) => data[key]).filter(isRec)
}

/** The node with its bodies replaced, in the order `nodeBodies` lists them. */
function withNodeBodies(node: unknown, bodies: Iterator<Rec>): unknown {
  const held = nodeBodies(node)
  if (held.length === 0) return node
  const { data } = node as { data: Rec }
  const nextData: Rec = { ...data }
  for (const key of BODY_KEYS) if (isRec(data[key])) nextData[key] = bodies.next().value
  return { ...(node as Rec), data: nextData }
}

/** One Function body's locals and every nested body's locals passed through `mapVariables`. */
function mapBody(root: Rec, mapVariables: VariablesMap): Rec {
  return foldNested<Rec, Rec>(
    root,
    (body) => workflowNodes(body).flatMap(nodeBodies),
    (body, inner) => {
      const next = Array.isArray(body.variables) ? { ...body, variables: mapVariables(body.variables) } : body
      if (!isRec(next.workflow) || !Array.isArray(next.workflow.nodes)) return next
      const bodies = inner.values()
      const nodes = next.workflow.nodes.map((node) => withNodeBodies(node, bodies))
      return { ...next, workflow: { ...next.workflow, nodes } }
    },
  )
}

/** Every Local Function body and edit-mode draft in the tree, its locals passed through `mapVariables`, at any depth. */
function mapLocalFunctionVariables<T>(nodes: readonly T[], mapVariables: VariablesMap): T[] {
  return workflowNodes(mapBody({ workflow: { nodes } }, mapVariables)) as T[]
}

/** Nodes as a Test stores them: every Local Function's locals in the stored shape. */
export function storedLocalFunctionBodies<T>(nodes: readonly T[]): T[] {
  return mapLocalFunctionVariables(nodes, toStoredVariables)
}

/** Nodes as the browser draft holds them: every Local Function's locals in the stored shape with their canvas ids. */
export function draftLocalFunctionBodies<T>(nodes: readonly T[]): T[] {
  return mapLocalFunctionVariables(nodes, toDraftVariables)
}

/** Nodes as the canvas holds them: every Local Function's locals with an id and `isSecret`. */
export function canvasLocalFunctionBodies<T>(nodes: readonly T[], makeId: (name: string) => string = newVariableId): T[] {
  return mapLocalFunctionVariables(nodes, (variables) => canvasFunctionVariables(variables, makeId))
}

/** A Function body as the backend stores it, nested bodies included. */
export function storedFunctionBody<T extends object>(body: T): T {
  return mapBody(body as Rec, toStoredVariables) as T
}

/** A Function body as the canvas holds it, nested bodies included. */
export function canvasFunctionBody<T extends object>(body: T): T {
  return mapBody(body as Rec, toCanvasVariables) as T
}
