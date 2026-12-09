// When the shared expression suggestion list opens while typing and on Ctrl+Space; REQ-3.1.3.13

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EditorState } from '@codemirror/state'
import { CompletionContext, type CompletionResult } from '@codemirror/autocomplete'

vi.mock('@/features/workbench/api/python-tools', () => ({
  completePython: vi.fn(() => Promise.resolve({ items: [] })),
}))

import {
  createExpressionCompletionSource,
  createTemplateCompletionSource,
  type AvailableVariable,
} from '@/features/workbench/lib/codemirror/expression-completion'
import { createPythonServerCompletionSource } from '@/features/workbench/lib/codemirror/python-server-completion'

const VARIABLES: AvailableVariable[] = [
  { name: 'name', type: 'string' },
  { name: 'count', type: 'integer' },
  { name: 'customers', type: 'table' },
]

/** `explicit` false is a typed character; true is Ctrl+Space. */
function contextAt(doc: string, explicit: boolean): CompletionContext {
  return new CompletionContext(EditorState.create({ doc }), doc.length, explicit)
}

const typed = (doc: string) => createExpressionCompletionSource(VARIABLES, true)(contextAt(doc, false))
const asked = (doc: string) => createExpressionCompletionSource(VARIABLES, true)(contextAt(doc, true))
const typedInTemplate = (doc: string) => createTemplateCompletionSource(VARIABLES, true)(contextAt(doc, false))
const askedInTemplate = (doc: string) => createTemplateCompletionSource(VARIABLES, true)(contextAt(doc, true))

const labelsOf = (result: CompletionResult | null) => result?.options.map((option) => option.label) ?? []

describe('the expression field list while typing', () => {
  it.each([
    ['a name being typed', 'na'],
    ['a name inside a call', 'len(na'],
    ['a name that ends in a digit', 'count + item1'],
  ])('opens on %s', (_place, doc) => {
    expect(labelsOf(typed(doc))).toContain('name')
  })

  it('opens after a dot', () => {
    expect(labelsOf(typed('name.'))).toContain('upper')
  })

  it.each([
    ['after a space', 'name '],
    ['after a closing quote and a space', 'name + "a" '],
    ['after a closing quote', 'name + "a"'],
    ['inside a double-quoted string', 'name + "na'],
    ['inside a single-quoted string', "name + 'hello wor"],
    ['after a digit', 'count + 1'],
    ['after an operator', 'count +'],
    ['after an opening parenthesis', 'len('],
  ])('stays closed %s', (_place, doc) => {
    expect(asked(doc)).not.toBeNull()

    expect(typed(doc)).toBeNull()
  })

  it('lists nothing at a table column place whose value is not known', () => {
    expect(labelsOf(asked('customers'))).toContain('customers')

    expect(typed('customers[0]["')).toBeNull()
  })
})

describe('the expression field list on Ctrl+Space', () => {
  it.each([
    ['after a space', 'name '],
    ['inside a string', 'name + "na'],
    ['after a digit', 'count + 1'],
  ])('opens %s', (_place, doc) => {
    expect(labelsOf(asked(doc))).toContain('name')
  })
})

describe('the {{ }} template body list', () => {
  it('opens on a name being typed', () => {
    expect(labelsOf(typedInTemplate('Hello {{ na'))).toContain('name')
  })

  it.each([
    ['after a space', 'Hello {{ name '],
    ['right after the opening braces', 'Hello {{'],
    ['inside a string', 'Hello {{ name + "na'],
    ['after an operator', 'Hello {{ count +'],
  ])('stays closed %s', (_place, doc) => {
    expect(askedInTemplate(doc)).not.toBeNull()

    expect(typedInTemplate(doc)).toBeNull()
  })
})

describe("the Python editor's name catalog", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const pythonSource = () => createPythonServerCompletionSource([{ name: 'threshold', type: 'integer' }], 'python3')

  it('opens on a name being typed', async () => {
    expect(labelsOf(await pythonSource()(contextAt('total = thr', false)))).toContain('threshold')
  })

  it.each([
    ['after a space', 'total = threshold '],
    ['after a digit', 'total = 1'],
    ['inside a string', 'label = "thr'],
  ])('offers no catalog name %s', async (_place, doc) => {
    expect(labelsOf(await pythonSource()(contextAt(doc, true)))).toContain('threshold')

    expect(labelsOf(await pythonSource()(contextAt(doc, false)))).toEqual([])
  })
})
