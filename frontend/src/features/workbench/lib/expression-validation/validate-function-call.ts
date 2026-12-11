/**
 * Validation handler for function call expressions.
 *
 * Handles expressions like "len(my_var)", "sorted(data, key=lambda x: x)".
 */

import type { ValidationIssue } from './types'
import type { ValidationContext } from './validation-context'
import { validateBinaryOperations } from './type-inference'
import { validateFunctionCalls, validateMethodCalls, validateIdentifiers } from './shared-validators'

/**
 * Validate a function call expression (e.g., "len(my_var)").
 */
export function validateFunctionCall(
  trimmed: string,
  from: number,
  to: number,
  ctx: ValidationContext,
): ValidationIssue[] {
  // The outer call comes first in tree order, so its own mark wins over a nested one
  const funcIssue = validateFunctionCalls(trimmed, from, to, ctx)
  if (funcIssue) return [funcIssue]

  // Validate method calls (no arg count checking for function call expressions)
  const methodIssue = validateMethodCalls(trimmed, from, to, ctx)
  if (methodIssue) return [methodIssue]

  // Type check binary operations if we have type information
  if (ctx.variableTypes && ctx.variableTypes.size > 0) {
    const typeError = validateBinaryOperations(trimmed, ctx.availableVariableNames, ctx.variableTypes)
    if (typeError) {
      return [{
        type: 'invalid_function',
        from,
        to,
        message: typeError,
        identifier: 'type',
      }]
    }
  }

  return validateIdentifiers(trimmed, from, to, ctx)
}
