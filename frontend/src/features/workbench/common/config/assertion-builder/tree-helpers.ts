/**
 * Assertion Builder - Tree Manipulation Helpers (interleaved format)
 */

import { foldNested, nothingInside } from '@/lib/nested-walk'
import type {
  AssertionItem,
  AssertionGroup,
  LiteralAssertion,
  ExpressionAssertion,
  OperatorItem,
} from './types'

/** Non-operator assertion item that can be added to a group or list */
type AssertionContent = LiteralAssertion | ExpressionAssertion | AssertionGroup

// ===========================================================================
// Shared helpers
// ===========================================================================

function andOperator(): OperatorItem {
  return { type: 'operator' as const, value: 'and' as const }
}

function hasNonOperatorItems(items: AssertionItem[]): boolean {
  return items.some((it) => it.type !== 'operator')
}

// ===========================================================================
// Core tree operations
// ===========================================================================

/**
 * Append an assertion item to a list, inserting an AND operator before it
 * if there are already assertion (non-operator) items in the list.
 */
export function appendWithOperator(
  items: AssertionItem[],
  newItem: AssertionContent,
): AssertionItem[] {
  if (hasNonOperatorItems(items)) {
    return [...items, andOperator(), newItem]
  }
  return [...items, newItem]
}

/** The list with every group's items passed through `rewrite` where it gives new ones, else through the groups inside. */
function rewriteGroups(
  items: AssertionItem[],
  rewrite: (group: AssertionGroup) => AssertionItem[] | null,
): AssertionItem[] {
  interface Step {
    item: AssertionItem
    rewritten: AssertionItem[] | null
  }
  const stepOf = (item: AssertionItem): Step => ({ item, rewritten: item.type === 'group' ? rewrite(item) : null })
  return items.map((root) =>
    foldNested<Step, AssertionItem>(
      stepOf(root),
      ({ item, rewritten }) => (item.type === 'group' && !rewritten ? item.items.map(stepOf) : nothingInside()),
      ({ item, rewritten }, inner) => (item.type === 'group' ? { ...item, items: rewritten ?? inner } : item),
    ),
  )
}

export function addToGroup(
  items: AssertionItem[],
  groupId: string,
  newItem: AssertionContent,
): AssertionItem[] {
  return rewriteGroups(items, (group) => (group.id === groupId ? appendWithOperator(group.items, newItem) : null))
}

/** The items with the list its group `path` leads to passed through `edit`; a path past a non-group changes nothing. */
function editListAt(
  items: AssertionItem[],
  path: number[],
  edit: (list: AssertionItem[]) => AssertionItem[],
): AssertionItem[] {
  const lists = [items]
  for (const index of path) {
    const item = lists[lists.length - 1][index]
    if (item?.type !== 'group') return items
    lists.push(item.items)
  }
  let edited = edit(lists[lists.length - 1])
  for (let level = path.length - 1; level >= 0; level -= 1) {
    const next = [...lists[level]]
    next[path[level]] = { ...(next[path[level]] as AssertionGroup), items: edited }
    edited = next
  }
  return edited
}

/** The list without one item and its adjacent operator: the one after a first item, else the one before. */
function withoutItem(items: AssertionItem[], idx: number): AssertionItem[] {
  const operatorAt = idx === 0 ? 1 : idx - 1
  const hasOperator = items[operatorAt]?.type === 'operator'
  return items.filter((_, index) => index !== idx && !(hasOperator && index === operatorAt))
}

/** Remove an assertion item at a given path, along with its adjacent operator. */
export function removeAtPath(items: AssertionItem[], path: number[]): AssertionItem[] {
  return editListAt(items, path.slice(0, -1), (list) => withoutItem(list, path[path.length - 1]))
}

/**
 * Remove a group by ID, along with its adjacent operator.
 */
export function removeGroupById(items: AssertionItem[], groupId: string): AssertionItem[] {
  const without = (list: AssertionItem[]) => {
    const idx = list.findIndex((it) => it.type === 'group' && it.id === groupId)
    return idx === -1 ? null : withoutItem(list, idx)
  }
  return without(items) ?? rewriteGroups(items, (group) => without(group.items))
}

export function updateAtPath(
  items: AssertionItem[],
  path: number[],
  updated: AssertionItem,
): AssertionItem[] {
  return editListAt(items, path.slice(0, -1), (list) =>
    list.map((item, index) => (index === path[path.length - 1] ? updated : item)),
  )
}

// ===========================================================================
// Move helpers - find neighbors
// ===========================================================================

function findAdjacentAssertionIndex(items: AssertionItem[], idx: number, direction: 'up' | 'down'): number {
  if (direction === 'up') {
    let prev = idx - 1
    while (prev >= 0 && items[prev].type === 'operator') prev--
    return prev
  }
  let next = idx + 1
  while (next < items.length && items[next].type === 'operator') next++
  return next
}

// ===========================================================================
// Move helpers - into neighboring group
// ===========================================================================

/** Move an item into a neighboring group (append at end) */
function moveIntoGroupAppend(items: AssertionItem[], idx: number, target: AssertionGroup): AssertionItem[] {
  const moved = items[idx]
  const result = removeAtPath(items, [idx])
  return result.map((it) => {
    if (it.type === 'group' && it.id === target.id) {
      return { ...it, items: appendWithOperator(it.items, moved as AssertionContent) }
    }
    return it
  })
}

/** Move an item into a neighboring group (prepend at start) */
function moveIntoGroupPrepend(items: AssertionItem[], idx: number, target: AssertionGroup): AssertionItem[] {
  const moved = items[idx]
  const result = removeAtPath(items, [idx])
  return result.map((it) => {
    if (it.type === 'group' && it.id === target.id) {
      const hasChildren = hasNonOperatorItems(it.items)
      return hasChildren
        ? { ...it, items: [moved, andOperator(), ...it.items] }
        : { ...it, items: [moved, ...it.items] }
    }
    return it
  })
}

// ===========================================================================
// Move helpers - flat swap
// ===========================================================================

function moveUp(items: AssertionItem[], idx: number): AssertionItem[] {
  const prevIdx = findAdjacentAssertionIndex(items, idx, 'up')
  const prevItem = items[prevIdx]
  if (prevItem.type === 'group') {
    return moveIntoGroupAppend(items, idx, prevItem)
  }

  const copy = [...items]
  ;[copy[idx], copy[prevIdx]] = [copy[prevIdx], copy[idx]]
  return copy
}

function moveDown(items: AssertionItem[], idx: number): AssertionItem[] {
  const nextIdx = findAdjacentAssertionIndex(items, idx, 'down')
  const nextItem = items[nextIdx]
  if (nextItem.type === 'group') {
    return moveIntoGroupPrepend(items, idx, nextItem)
  }

  const copy = [...items]
  ;[copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]]
  return copy
}

// ===========================================================================
// Move helpers - boundary escape (pop out of group)
// ===========================================================================

function popOutAboveGroup(items: AssertionItem[], groupIdx: number, childIdx: number): AssertionItem[] {
  const group = items[groupIdx] as AssertionGroup
  const moved = group.items[childIdx]
  const newGroupItems = removeAtPath(group.items, [childIdx])
  const result = [...items]
  result[groupIdx] = { ...group, items: newGroupItems }

  const needsOperator =
    hasNonOperatorItems(result.slice(0, groupIdx)) ||
    hasNonOperatorItems(newGroupItems)

  if (needsOperator) {
    result.splice(groupIdx, 0, moved, andOperator())
  } else {
    result.splice(groupIdx, 0, moved)
  }
  return result
}

function popOutBelowGroup(items: AssertionItem[], groupIdx: number, childIdx: number): AssertionItem[] {
  const group = items[groupIdx] as AssertionGroup
  const moved = group.items[childIdx]
  const newGroupItems = removeAtPath(group.items, [childIdx])
  const result = [...items]
  result[groupIdx] = { ...group, items: newGroupItems }

  const needsOperator =
    hasNonOperatorItems(result.slice(groupIdx + 1)) ||
    hasNonOperatorItems(newGroupItems)

  if (needsOperator) {
    result.splice(groupIdx + 1, 0, andOperator(), moved)
  } else {
    result.splice(groupIdx + 1, 0, moved)
  }
  return result
}

// ===========================================================================
// Main move function
// ===========================================================================

function moveInList(items: AssertionItem[], idx: number, direction: 'up' | 'down'): AssertionItem[] {
  return direction === 'up' ? moveUp(items, idx) : moveDown(items, idx)
}

/** Moves an item inside its group; the first one going up and the last one going down leave the group. */
function moveInGroup(
  items: AssertionItem[],
  groupIdx: number,
  childIdx: number,
  direction: 'up' | 'down',
): AssertionItem[] {
  const group = items[groupIdx] as AssertionGroup
  if (direction === 'up' && !hasNonOperatorItems(group.items.slice(0, childIdx))) {
    return popOutAboveGroup(items, groupIdx, childIdx)
  }
  if (direction === 'down' && !hasNonOperatorItems(group.items.slice(childIdx + 1))) {
    return popOutBelowGroup(items, groupIdx, childIdx)
  }
  return editListAt(items, [groupIdx], (list) => moveInList(list, childIdx, direction))
}

/** Moves an assertion up or down past its neighbor; operators stay in place. */
export function moveAtPath(
  items: AssertionItem[],
  path: number[],
  direction: 'up' | 'down',
): AssertionItem[] {
  const childIdx = path[path.length - 1]
  if (path.length === 1) return moveInList(items, childIdx, direction)
  const groupIdx = path[path.length - 2]
  return editListAt(items, path.slice(0, -2), (list) => moveInGroup(list, groupIdx, childIdx, direction))
}
