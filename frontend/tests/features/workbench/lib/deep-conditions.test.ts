/** REQ-3.5.1.5: every walk over nested condition groups passes a very deep one. */

import { describe, expect, it } from 'vitest'
import {
  addToGroup,
  moveAtPath,
  removeAtPath,
  removeGroupById,
  updateAtPath,
} from '@/features/workbench/common/config/assertion-builder/tree-helpers'
import type {
  AssertionGroup,
  AssertionItem,
  LiteralAssertion,
} from '@/features/workbench/common/config/assertion-builder/types'
import { normalizeConditionLists } from '@/features/workbench/common/element-config/save-logic'
import { blockReads } from '@/features/workbench/lib/saved-block-fields'
import { conditionListComplete } from '@/features/workbench/lib/validation/condition-checks'
import { controlFindings } from '@/features/workbench/lib/validation/control-checks'
import { nest, unwrap } from '../../../utils/deep-trees'

// A finding names its whole place, so the walks that write one get fewer levels.
const PLACE_LEVELS = 6_000

const row = (id: string, patch: Partial<LiteralAssertion> = {}): AssertionItem =>
  ({ id, type: 'literal', variable: 'count', operator: 'equals', reference_value: '1', ...patch }) as AssertionItem

function deepGroup(items: AssertionItem[], levels?: number): AssertionItem[] {
  return nest(items, (inner, level) => [{ id: `g-${level}`, type: 'group', items: inner } as AssertionItem], levels)
}

const itemsIn = (items: AssertionItem[]) => (items[0] as AssertionGroup).items
const innermost = (items: AssertionItem[], levels?: number) => unwrap(items, itemsIn, levels) as AssertionItem[]
const and = { type: 'operator', value: 'and' } as AssertionItem
const pathTo = (index: number) => [...Array.from({ length: PLACE_LEVELS }, () => 0), index]

describe('nested condition groups', () => {
  it('adds, removes and changes rows in the innermost group', () => {
    const tree = deepGroup([row('a'), and, row('b')], PLACE_LEVELS)
    const last = `g-${PLACE_LEVELS - 1}`
    const added = () => addToGroup(tree, last, row('c') as LiteralAssertion)
    expect(added).not.toThrow()
    expect(innermost(added(), PLACE_LEVELS)).toHaveLength(5)
    expect(innermost(removeAtPath(tree, pathTo(0)), PLACE_LEVELS)).toHaveLength(1)
    const changed = updateAtPath(tree, pathTo(0), row('z'))
    expect((innermost(changed, PLACE_LEVELS)[0] as LiteralAssertion).id).toBe('z')
    const moved = moveAtPath(tree, pathTo(0), 'down')
    expect((innermost(moved, PLACE_LEVELS)[0] as LiteralAssertion).id).toBe('b')
  })

  it('removes the innermost group', () => {
    const tree = deepGroup([row('a')], PLACE_LEVELS)
    const removed = () => removeGroupById(tree, `g-${PLACE_LEVELS - 1}`)
    expect(removed).not.toThrow()
    expect(unwrap(removed(), itemsIn, PLACE_LEVELS - 1) as AssertionItem[]).toHaveLength(0)
  })

  it('drops a compare value its operator hides in the innermost group', () => {
    const values = { assertions: deepGroup([row('a', { operator: 'is_null' } as Partial<LiteralAssertion>)]) }
    const saved = () => normalizeConditionLists('assert', values).assertions as AssertionItem[]
    expect(saved).not.toThrow()
    expect('reference_value' in innermost(saved())[0]).toBe(false)
  })

  it('copies only the branch whose hidden compare value goes', () => {
    const branch = (id: string, item: AssertionItem) => ({ id, type: 'if', label: '', conditions: [item] })
    const hidden = row('b', { operator: 'is_null' } as Partial<LiteralAssertion>)
    const values = { branches: [branch('branch_0', row('a')), branch('branch_1', hidden)] }
    const before = structuredClone(values)
    const saved = normalizeConditionLists('if-else', values).branches as typeof values.branches
    expect(saved[1].conditions).toEqual([{ id: 'b', type: 'literal', variable: 'count', operator: 'is_null' }])
    expect(saved[0]).toBe(values.branches[0])
    expect(values).toEqual(before)
  })

  it('finds a complete list complete', () => {
    expect(conditionListComplete(deepGroup([row('a')]))).toBe(true)
  })

  it('names the variable of the innermost row', () => {
    const data = { elementType: 'assert', config: { values: { assertions: deepGroup([row('a')], PLACE_LEVELS) } } }
    expect([...blockReads({ id: 'block', data } as never)]).toEqual(['count'])
  })

  it('reports an empty variable in the innermost row', () => {
    const values = { assertions: deepGroup([row('a', { variable: '' })], PLACE_LEVELS) }
    const check = () => controlFindings('assert', values, [])
    expect(check).not.toThrow()
    const findings = check()
    expect(findings).toHaveLength(1)
    expect(findings[0].field.endsWith('.items.0.variable')).toBe(true)
  })
})
