// @vitest-environment node

// Field expression marks on the Workbench's own variable types; REQ-3.1.3.13

import '../../../../utils/tree-sitter-setup'
import { describe, it, expect } from 'vitest'

import { validateExpressions } from '@/features/workbench/lib/expression-validation'

// The types the Workbench hands a field: a String, an Integer, a List, a Boolean and a Map variable.
const TYPES = new Map([
  ['name', 'string'],
  ['count', 'integer'],
  ['items', 'array'],
  ['ready', 'boolean'],
  ['config', 'map'],
])
const NAMES = new Set(TYPES.keys())

/** The marks a Block window expression field shows for `expression`. */
const marks = (expression: string) =>
  validateExpressions(expression, NAMES, TYPES, true).map((issue) => issue.message)

describe('the unknown name mark', () => {
  it('marks an unknown name with no near name', () => {
    expect(marks('name')).toEqual([])
    expect(marks('zzq')).toEqual(["Variable 'zzq' is not defined"])
  })

  it.each([
    ['a bare name', 'nam'],
    ['a function argument', 'len(nam)'],
    ['a parenthesis inside a string', 'len(nam + "(")'],
    ['a method base', 'nam.upper()'],
    ['an operator', 'nam + "x"'],
  ])('offers the near name with one wording in %s', (_place, expression) => {
    expect(marks(expression)).toEqual(["Variable 'nam' is not defined. Did you mean 'name'?"])
  })

  it('names no near name with one wording when a parenthesis sits inside a string', () => {
    expect(marks('len(zzq + "(")')).toEqual(["Variable 'zzq' is not defined"])
  })
})

describe('the mutable data builder mark', () => {
  const builder = (fn: string) => `Function '${fn}' creates mutable data and is not allowed in field expressions`

  it('keeps the mark on a builder at the top of the field', () => {
    expect(marks('dict(config)')).toEqual([builder('dict')])
  })

  it.each([
    ['dict', 'len(dict(config))'],
    ['list', 'len(list(items))'],
    ['set', 'len(set(items))'],
    ['list', 'name.join(list(items))'],
  ])('marks %s inside %s as building mutable data', (fn, expression) => {
    expect(marks(expression)).toEqual([builder(fn)])
  })
})

describe('the Map operator mark', () => {
  it('marks + on a Map and a number', () => {
    expect(marks('config + 1')).toEqual(["Cannot use '+' with dict and int"])
  })

  it('marks * on a Map and a number', () => {
    expect(marks('config * 2')).toEqual(["Cannot use '*' with dict and int"])
  })
})

describe('the blocked builtin mark', () => {
  it('keeps the mark on a blocked builtin beside an operator', () => {
    expect(marks('count + hash(name)')).toEqual(["Function 'hash' is not supported in expression context"])
  })

  it('marks a blocked builtin inside a method argument', () => {
    expect(marks('name.strip(hash(count))')).toEqual([
      "Function 'hash' is not supported in expression context",
    ])
  })
})

describe('valid Python with no mark', () => {
  it.each([
    ['a join over a generator', '", ".join(str(x) for x in items)'],
    ['a method typed by its own receiver inside an argument', 'items.index(name.strip().lower())'],
    ['a nested unpack pattern', '[v for k, (a, v) in items]'],
    ['a starred unpack pattern', '[a for a, *rest in items if rest]'],
    ['a list unpack pattern', '[b for [a, b] in items]'],
    ['a Boolean plus a number', 'ready + 1'],
  ])('%s', (_case, expression) => {
    expect(marks(expression)).toEqual([])
  })
})
