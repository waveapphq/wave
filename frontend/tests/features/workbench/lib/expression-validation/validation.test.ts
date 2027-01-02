// @vitest-environment node

// Field expression marks on the Workbench's own variable types; REQ-3.1.3.13

import '../../../../utils/tree-sitter-setup'
import { describe, it, expect, vi } from 'vitest'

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
    ['a bare name', 'nme'],
    ['a function argument', 'len(nme)'],
    ['a parenthesis inside a string', 'len(nme + "(")'],
    ['a method base', 'nme.upper()'],
    ['an operator', 'nme + "x"'],
  ])('offers the near name with one wording in %s', (_place, expression) => {
    expect(marks(expression)).toEqual(["Variable 'nme' is not defined. Did you mean 'name'?"])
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

describe('a comprehension target that is neither a name nor an unpack pattern', () => {
  it.each([
    ['a subscript', '[v for row[0] in items]', ["Variable 'v' is not defined", "Variable 'row' is not defined"]],
    ['a subscript with a text key', '[x for row["k"] in items]', ["Variable 'x' is not defined", "Variable 'row' is not defined"]],
    ['an attribute', '[x for obj.attr in items]', ["Variable 'x' is not defined", "Variable 'obj' is not defined"]],
    ['a subscript beside a name in a tuple', '[b for row[0], b in items]', ["Variable 'row' is not defined"]],
    ['an attribute beside a name in a tuple', '[k for k, o.x in items]', ["Variable 'o' is not defined"]],
    ['an attribute on a known variable', '[count for name.x in items]', []],
  ])('binds no name from %s', (_target, expression, expected) => {
    expect([...marks(expression)].sort()).toEqual([...expected].sort())
  })

  it('gives a doubled comma in the target only the syntax mark', () => {
    expect(marks('[a for a,, b in items]')).toEqual(['Invalid Python syntax'])
  })
})

describe('an expression checked before the Python parser is loaded', () => {
  it('gets no syntax mark', async () => {
    expect(marks('count +')).toEqual(['Invalid Python syntax'])
    vi.resetModules()
    // The grammar is there and the parser is not yet
    vi.doMock('@/features/workbench/lib/tree-sitter-init', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@/features/workbench/lib/tree-sitter-init')>()),
      isInitialized: () => true,
      getParser: () => null,
    }))
    const beforeLoad = await import('@/features/workbench/lib/expression-validation')

    expect(beforeLoad.validateExpressions('count +', NAMES, TYPES, true)).toEqual([])
    vi.doUnmock('@/features/workbench/lib/tree-sitter-init')
    vi.resetModules()
  })
})
