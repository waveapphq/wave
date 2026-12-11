/**
 * Validation handlers for identifier-based expression types.
 *
 * Handles:
 * - simple_variable: bare identifier (e.g., "my_var")
 * - method_call: variable with method chain (e.g., "my_var.upper()")
 */

import {
  ALLOWED_METHOD_NAMES,
  FIELD_ALLOWED_METHOD_NAMES,
  getMethodNamesForType,
  getFieldMethodNamesForType,
  getMethodReturnType,
  validateMethodArgCount,
} from '../python-builtins'

import {
  extractIdentifiers,
  extractMethodCalls,
} from '../ast-visitor'

import type { MethodCallInfo } from '../ast-visitor/types'

import type { ValidationIssue } from './types'
import type { ExpressionType } from './syntax-checks'
import type { ValidationContext } from './validation-context'
import { PYTHON_LITERALS } from './security'
import { findSimilarVariable } from './similarity'
import {
  invalidMethodMessage,
  methodArgCountMessage,
  unknownVariableMessage,
} from './messages'
import { validateBinaryOperations } from './type-inference'
import { isKnownIdentifier, collectLocalNames } from './validation-helpers'
import { validateFunctionCalls } from './shared-validators'

// ============================================
// Simple variable validation
// ============================================

/**
 * Validate a simple variable expression (bare identifier).
 */
export function validateSimpleVariable(
  classification: Extract<ExpressionType, { type: 'simple_variable' }>,
  from: number,
  to: number,
  ctx: ValidationContext,
): ValidationIssue[] {
  const issues: ValidationIssue[] = []

  if (
    !ctx.availableVariableNames.has(classification.name) &&
    !PYTHON_LITERALS.has(classification.name)
  ) {
    // Check if variable exists (skip Python literals like True/False/None)
    const suggestion = findSimilarVariable(classification.name, ctx.availableVariableNames)
    issues.push({
      type: 'unknown_variable',
      from,
      to,
      message: unknownVariableMessage(classification.name, suggestion),
      identifier: classification.name,
      suggestion,
    })
  }

  return issues
}

// ============================================
// Method call validation
// ============================================

/**
 * Check if the base variable of a method call is valid.
 * Returns an issue if the base is a keyword or unknown, or null if OK.
 */
function checkMethodCallBase(
  classification: Extract<ExpressionType, { type: 'method_call' }>,
  from: number,
  to: number,
  ctx: ValidationContext,
): ValidationIssue | null {
  if (!ctx.availableVariableNames.has(classification.base)) {
    const suggestion = findSimilarVariable(classification.base, ctx.availableVariableNames)
    return {
      type: 'unknown_variable',
      from,
      to,
      message: unknownVariableMessage(classification.base, suggestion),
      identifier: classification.base,
      suggestion,
    }
  }

  return null
}

/**
 * Validate a single method call in the chain for validity, field-expression restrictions, and argument count.
 * Returns an issue if the method is invalid, or null if OK.
 */
function validateSingleMethodCall(
  methodName: string,
  argumentCount: number,
  currentType: string | undefined,
  from: number,
  to: number,
  ctx: ValidationContext,
): ValidationIssue | null {
  const allowedMethods = currentType
    ? getMethodNamesForType(currentType)
    : ALLOWED_METHOD_NAMES

  if (!allowedMethods.has(methodName)) {
    return {
      type: 'invalid_function',
      from,
      to,
      message: invalidMethodMessage(methodName, currentType),
      identifier: methodName,
    }
  }

  if (ctx.isFieldExpression) {
    const fieldAllowed = currentType
      ? getFieldMethodNamesForType(currentType)
      : FIELD_ALLOWED_METHOD_NAMES
    if (!fieldAllowed.has(methodName)) {
      return {
        type: 'blocked_function',
        from,
        to,
        message: `Method '${methodName}' modifies data and is not allowed in field expressions`,
        identifier: methodName,
      }
    }
  }

  if (currentType) {
    const argValidation = validateMethodArgCount(methodName, argumentCount, currentType)
    if (!argValidation.valid) {
      return {
        type: 'invalid_function',
        from,
        to,
        message: methodArgCountMessage(methodName, argValidation.expected, argumentCount),
        identifier: methodName,
      }
    }
  }

  return null
}

/** Walk one chain of calls on the same receiver, typing each call by the previous one's result. */
function validateChain(
  chain: MethodCallInfo[],
  receiverType: string | undefined,
  from: number,
  to: number,
  ctx: ValidationContext,
): ValidationIssue | null {
  let currentType = receiverType
  for (const methodCall of chain) {
    const issue = validateSingleMethodCall(
      methodCall.methodName,
      methodCall.argumentCount,
      currentType,
      from,
      to,
      ctx,
    )
    if (issue) return issue
    if (currentType) currentType = getMethodReturnType(methodCall.methodName, currentType)
  }
  return null
}

/** First invalid method in a call chain, each method typed by its own receiver, else null. */
function validateMethodChain(
  trimmed: string,
  from: number,
  to: number,
  ctx: ValidationContext,
): ValidationIssue | null {
  // The calls of one chain all start where its receiver starts
  const chains = new Map<number, MethodCallInfo[]>()
  for (const methodCall of extractMethodCalls(trimmed)) {
    const chain = chains.get(methodCall.startIndex)
    if (chain) chain.push(methodCall)
    else chains.set(methodCall.startIndex, [methodCall])
  }

  for (const chain of chains.values()) {
    chain.sort((a, b) => a.chainDepth - b.chainDepth)
    // A receiver that is no name has objectName '', which no variable carries
    const issue = validateChain(chain, ctx.variableTypes?.get(chain[0].objectName), from, to, ctx)
    if (issue) return issue
  }

  return null
}

/**
 * Validate identifiers in a method call expression against known variables and builtins.
 * Returns issues for any unknown identifiers (skipping the base variable).
 */
function validateMethodIdentifiers(
  classification: Extract<ExpressionType, { type: 'method_call' }>,
  trimmed: string,
  from: number,
  to: number,
  ctx: ValidationContext,
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const astIdentifiers = extractIdentifiers(trimmed)
  const { localVariables, kwargNames } = collectLocalNames(trimmed)
  const seenIdentifiers = new Set<string>()

  for (const idInfo of astIdentifiers) {
    const identifier = idInfo.name
    if (seenIdentifiers.has(identifier)) continue
    seenIdentifiers.add(identifier)

    if (identifier === classification.base) continue

    if (localVariables.has(identifier)) continue
    if (kwargNames.has(identifier)) continue

    if (!isKnownIdentifier(identifier, ctx)) {
      const suggestion = findSimilarVariable(identifier, ctx.availableVariableNames)
      issues.push({
        type: 'unknown_variable',
        from,
        to,
        message: unknownVariableMessage(identifier, suggestion),
        identifier,
        suggestion,
      })
    }
  }

  return issues
}

/**
 * Validate a method call expression (e.g., "my_var.upper().strip()").
 */
export function validateMethodCall(
  classification: Extract<ExpressionType, { type: 'method_call' }>,
  trimmed: string,
  from: number,
  to: number,
  ctx: ValidationContext,
): ValidationIssue[] {
  // Check base variable validity
  const baseIssue = checkMethodCallBase(classification, from, to, ctx)
  if (baseIssue) return [baseIssue]

  const funcIssue = validateFunctionCalls(trimmed, from, to, ctx)
  if (funcIssue) return [funcIssue]

  const chainIssue = validateMethodChain(trimmed, from, to, ctx)
  if (chainIssue) return [chainIssue]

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

  // Validate identifiers
  return validateMethodIdentifiers(classification, trimmed, from, to, ctx)
}
