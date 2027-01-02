/**
 * Operator type compatibility checks for expression validation.
 *
 * Validates that binary operators are used with compatible types
 * (e.g., str + int is an error, int + float is OK).
 */

import type { PythonType } from '../python-builtins'
import { operatorTypeMessage } from './messages'

// ============================================
// Type and Operator Rules
// ============================================

/**
 * Inferred type for a node - either a PythonType or 'unknown'
 */
export type InferredType = PythonType | 'unknown'

/** Numeric Python types for operator validation; bool is an int subtype in arithmetic. */
export const NUMERIC_TYPES = new Set(['int', 'float', 'bool'])

/**
 * Operators and the types they support on the left side.
 */
export const OPERATOR_LEFT_TYPES: Record<string, Set<string>> = {
  '+': new Set(['int', 'float', 'bool', 'str', 'list']),
  '-': new Set(['int', 'float', 'bool']),
  '*': new Set(['int', 'float', 'bool', 'str', 'list']),  // str/list can multiply by int
  '/': new Set(['int', 'float', 'bool']),
  '//': new Set(['int', 'float', 'bool']),
  '%': new Set(['int', 'float', 'bool', 'str']),          // str % for formatting
  '**': new Set(['int', 'float', 'bool']),
}

/**
 * Check type compatibility for the '+' operator.
 * str + str, list + list, int + int, int + float are OK.
 * str + int and int + str are common mistakes with a helpful message.
 */
function checkPlusCompatibility(leftType: InferredType, rightType: InferredType): string | null {
  // Same type is always OK
  if (leftType === rightType) return null
  // int + float and float + int are OK
  if (NUMERIC_TYPES.has(leftType) && NUMERIC_TYPES.has(rightType)) return null
  return operatorTypeMessage('+', leftType, rightType)
}

/**
 * Check type compatibility for the '*' operator.
 * Numeric types can multiply. str * int and list * int are repetition.
 */
function checkMultiplyCompatibility(leftType: InferredType, rightType: InferredType): string | null {
  if (NUMERIC_TYPES.has(leftType) && NUMERIC_TYPES.has(rightType)) return null
  if ((leftType === 'str' || leftType === 'list') && rightType === 'int') return null
  if (leftType === 'int' && (rightType === 'str' || rightType === 'list')) return null
  return operatorTypeMessage('*', leftType, rightType)
}

/**
 * Check type compatibility for arithmetic operators (-, /, //, **, %).
 * Validates left type support, numeric right operand, and modulo formatting.
 */
function checkArithmeticCompatibility(
  operator: string,
  leftType: InferredType,
  rightType: InferredType
): string | null {
  const supportedTypes = OPERATOR_LEFT_TYPES[operator]
  if (!supportedTypes) {
    return null
  }

  if (!supportedTypes.has(leftType)) {
    return operatorTypeMessage(operator, leftType, rightType)
  }

  if (operator === '-' || operator === '/' || operator === '//' || operator === '**') {
    if (!NUMERIC_TYPES.has(rightType)) {
      return operatorTypeMessage(operator, leftType, rightType)
    }
  }

  if (operator === '%') {
    if (leftType === 'str') return null
    if (!NUMERIC_TYPES.has(rightType)) {
      return operatorTypeMessage(operator, leftType, rightType)
    }
  }

  return null
}

/**
 * Check if a binary operation is type-compatible.
 * Returns null if valid, or an error message if invalid.
 */
export function checkOperatorTypeCompatibility(
  operator: string,
  leftType: InferredType,
  rightType: InferredType
): string | null {
  // If either type is unknown, we can't validate
  if (leftType === 'unknown' || rightType === 'unknown') {
    return null
  }

  if (operator === '+') {
    return checkPlusCompatibility(leftType, rightType)
  }

  if (operator === '*') {
    return checkMultiplyCompatibility(leftType, rightType)
  }

  return checkArithmeticCompatibility(operator, leftType, rightType)
}
