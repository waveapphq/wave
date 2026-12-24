/** REQ-3.1.3.19: every walk over a list or map passes a very deep value. */

import { describe, expect, it } from 'vitest'
import { pythonLiteral } from '@/lib/python-literal-text'
import { plainJsonText, realizeNestedText } from '@/lib/variable-format'
import { serializeArrayForCode } from '@/lib/variable-validation'
import { canonicalEqual } from '@/features/workbench/lib/canonical-workflow'
import { sortedDeep } from '@/features/workbench/lib/catalog-request'
import { DEEP_LEVELS, nest, unwrap } from '../utils/deep-trees'

const deepValue = (innermost: unknown) => nest(innermost, (inner, level) => (level % 2 === 0 ? { k: inner } : [inner]))
const step = (value: Record<string, unknown> | unknown[]) => (Array.isArray(value) ? value[0] : value.k)
const HALF = DEEP_LEVELS / 2

describe('nested values', () => {
  it('compares two values to the bottom', () => {
    expect(canonicalEqual(deepValue(1), deepValue(1))).toBe(true)
    expect(canonicalEqual(deepValue(1), deepValue(2))).toBe(false)
  })

  it('sorts the keys at the bottom', () => {
    const value = deepValue({ b: 1, a: 2 })
    const sorted = () => sortedDeep(value)
    expect(sorted).not.toThrow()
    expect(Object.keys(unwrap(sorted(), step) as object)).toEqual(['a', 'b'])
  })

  it('writes the value as compact JSON', () => {
    expect(plainJsonText(deepValue(1)) === `${'{"k":['.repeat(HALF)}1${']}'.repeat(HALF)}`).toBe(true)
  })

  it('writes the value as a Python literal', () => {
    expect(pythonLiteral(deepValue(1)) === `${"{'k': [".repeat(HALF)}1${']}'.repeat(HALF)}`).toBe(true)
  })

  it('reads JSON text held at the bottom', () => {
    expect(unwrap(realizeNestedText(deepValue('[1]')), step)).toEqual([1])
  })

  it('writes the value on one line of the Code view', () => {
    const value = deepValue(1)
    const line = () => serializeArrayForCode([value], ['map'], 'line')
    expect(line).not.toThrow()
    expect(line() === `[${'{"k": ['.repeat(HALF)}1${']}'.repeat(HALF)}]`).toBe(true)
  })
})
