/**
 * Validation handler for complex expressions.
 *
 * Handles operators, comprehensions, nested expressions, and other
 * compound Python expressions that don't fit simple classification.
 */

import type { ValidationIssue } from './types'
import type { ValidationContext } from './validation-context'
import { validateBinaryOperations } from './type-inference'
import { validateFunctionCalls, validateMethodCalls, validateIdentifiers } from './shared-validators'

/**
 * Validate a complex expression (operators, comprehensions, nested expressions).
 */
export function validateComplexExpression(
  trimmed: string,
  from: number,
  to: number,
  ctx: ValidationContext,
): ValidationIssue[] {
  // Validate function calls
  const funcIssue = validateFunctionCalls(trimmed, from, to, ctx)
  if (funcIssue) return [funcIssue]

  // Validate method calls (with arg count checking for complex expressions)
  const methodIssue = validateMethodCalls(trimmed, from, to, ctx, { checkArgCount: true })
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
