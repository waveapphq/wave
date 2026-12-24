/** PYRUN-13, PYRUN-14: every walk over a script or an expression passes a very deep one. */

import { describe, expect, it } from 'vitest'
import '../../../utils/tree-sitter-setup'
import {
  extractForClauseVariables,
  parseExpression,
  visitExpression,
} from '@/features/workbench/lib/ast-visitor/helpers'
import { checkPythonScript } from '@/features/workbench/lib/python-script-validation/check-script'
import { namesInText } from '@/features/workbench/lib/saved-block-fields'
import { DEEP_LEVELS, nest } from '../../../utils/deep-trees'

const brackets = (inner: string, levels = DEEP_LEVELS) => `${'['.repeat(levels)}${inner}${']'.repeat(levels)}`
const NO_INPUTS = { names: [], types: {} }

describe('nested scripts and expressions', () => {
  it('visits the innermost name of an expression', () => {
    const seen: string[] = []
    const visit: Parameters<typeof visitExpression>[1] = (node) => {
      if (node.type === 'identifier') seen.push(node.text)
    }
    const text = brackets('deep')
    expect(() => visitExpression(text, visit)).not.toThrow()
    expect(seen).toEqual(['deep'])
  })

  it('reads the innermost name a for clause binds', () => {
    const root = parseExpression(`[0 for ${brackets('deep')} in rows]`)
    const clause = root?.descendantsOfType('for_in_clause')[0]
    expect(clause && extractForClauseVariables(clause)).toEqual(['deep'])
  })

  it('warns about an unknown name at the bottom of a script', () => {
    const root = parseExpression(`x = ${brackets('missing')}\n`)
    expect(root?.hasError).toBe(false)
    expect(checkPythonScript(root!, NO_INPUTS).map((warning) => warning.line)).toEqual([1])
  })

  it('binds the innermost name of an assignment', () => {
    const root = parseExpression(`${brackets('deep')} = rows()\ndef rows():\n    return deep\n`)
    expect(checkPythonScript(root!, NO_INPUTS)).toHaveLength(0)
  })

  it('reads the innermost name of nested f-strings', () => {
    // Python 3.12 lets a placeholder hold the quote of its own string.
    const text = nest('deep', (inner) => `f"{${inner}}"`, 3_000)
    expect(namesInText(text, 'expression')).toEqual(['deep'])
  })
})
