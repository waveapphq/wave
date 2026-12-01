/**
 * AST Visitor Extractors
 *
 * Public API functions for extracting information from Python expressions
 * using tree-sitter AST parsing.
 */

import type {
  IdentifierInfo,
  FunctionCallInfo,
  MethodCallInfo,
  LocalScope,
  KeywordArgumentInfo,
  BinaryOpInfo,
} from './types'
import {
  visitExpression,
  isMethodBeingCalled,
  isAttributeAccess,
  extractForClauseVariables,
  extractLambdaParams,
  getChainDepth,
  getBaseObjectName,
} from './helpers'

/**
 * Extract all identifiers from a Python expression.
 * Excludes Python keywords, literals, function names, and method names.
 */
export function extractIdentifiers(expression: string): IdentifierInfo[] {
  const identifiers: IdentifierInfo[] = []

  visitExpression(expression, (node) => {
    if (node.type !== 'identifier') return

    // Skip method names being called (e.g., 'upper' in items[0].upper())
    if (isMethodBeingCalled(node)) return

    // Skip attributes (but include the base object)
    if (isAttributeAccess(node)) return

    identifiers.push({
      name: node.text,
      startIndex: node.startIndex,
      endIndex: node.endIndex,
    })
  })

  return identifiers
}

/**
 * Extract all function calls from a Python expression.
 * Does not include method calls (obj.method()).
 */
export function extractFunctionCalls(expression: string): FunctionCallInfo[] {
  const calls: FunctionCallInfo[] = []

  visitExpression(expression, (node) => {
    if (node.type !== 'call') return

    const funcNode = node.childForFieldName('function')

    // Only direct function calls (identifier), not method calls (attribute)
    if (funcNode?.type !== 'identifier') return

    const argsNode = node.childForFieldName('arguments')
    let argCount = 0
    if (argsNode) {
      // Count actual arguments, not punctuation
      for (const child of argsNode.children) {
        if (
          child.type !== '(' &&
          child.type !== ')' &&
          child.type !== ',' &&
          child.isNamed
        ) {
          argCount++
        }
      }
    }

    calls.push({
      name: funcNode.text,
      startIndex: node.startIndex,
      endIndex: node.endIndex,
      argumentCount: argCount,
    })
  })

  return calls
}

/**
 * Extract all method calls from a Python expression.
 */
export function extractMethodCalls(expression: string): MethodCallInfo[] {
  const methods: MethodCallInfo[] = []

  visitExpression(expression, (node) => {
    if (node.type !== 'call') return

    const funcNode = node.childForFieldName('function')
    if (funcNode?.type !== 'attribute') return

    const objNode = funcNode.childForFieldName('object')
    const attrNode = funcNode.childForFieldName('attribute')!

    const methodName = attrNode.text
    const objectName = objNode?.type === 'identifier' ? objNode.text : ''
    const chainDepth = getChainDepth(funcNode)

    const argsNode = node.childForFieldName('arguments')
    let argCount = 0
    if (argsNode) {
      for (const child of argsNode.children) {
        if (
          child.type !== '(' &&
          child.type !== ')' &&
          child.type !== ',' &&
          child.isNamed
        ) {
          argCount++
        }
      }
    }

    methods.push({
      objectName: chainDepth > 0 ? getBaseObjectName(funcNode) : objectName,
      methodName,
      startIndex: node.startIndex,
      endIndex: node.endIndex,
      methodStartIndex: attrNode.startIndex,
      argumentCount: argCount,
      chainDepth,
    })
  })

  return methods
}

// Comprehension types that share the same extraction pattern
const COMPREHENSION_TYPES = new Set([
  'list_comprehension',
  'dictionary_comprehension',
  'set_comprehension',
])

/** Extract for-clause variables from a comprehension or generator node */
function extractForClauseVarsFromNode(node: { children: { type: string }[] }): string[] {
  const variables: string[] = []
  for (const child of node.children) {
    if (child.type === 'for_in_clause') {
      variables.push(...extractForClauseVariables(child as Parameters<typeof extractForClauseVariables>[0]))
    }
  }
  return variables
}

/**
 * Extract local scopes (comprehensions, lambdas) and their variables.
 */
export function extractLocalScopes(expression: string): LocalScope[] {
  const scopes: LocalScope[] = []

  visitExpression(expression, (node) => {
    if (COMPREHENSION_TYPES.has(node.type)) {
      scopes.push({
        type: 'comprehension',
        variables: extractForClauseVarsFromNode(node),
        startIndex: node.startIndex,
        endIndex: node.endIndex,
      })
      return
    }

    if (node.type === 'generator_expression') {
      scopes.push({
        type: 'generator',
        variables: extractForClauseVarsFromNode(node),
        startIndex: node.startIndex,
        endIndex: node.endIndex,
      })
      return
    }

    // Lambda expression
    // Note: tree-sitter has both 'lambda' keyword node and 'lambda' expression node.
    // Only the expression node has the 'parameters' field and isNamed === true.
    if (node.type === 'lambda' && node.isNamed) {
      const paramsNode = node.childForFieldName('parameters')
      const variables: string[] = paramsNode ? extractLambdaParams(paramsNode) : []
      scopes.push({
        type: 'lambda',
        variables,
        startIndex: node.startIndex,
        endIndex: node.endIndex,
      })
    }
  })

  return scopes
}

/**
 * Extract keyword argument names from function calls.
 */
export function extractKeywordArguments(expression: string): KeywordArgumentInfo[] {
  const kwargs: KeywordArgumentInfo[] = []

  visitExpression(expression, (node) => {
    if (node.type !== 'keyword_argument') return

    const nameNode = node.childForFieldName('name')!

    kwargs.push({
      name: nameNode.text,
      startIndex: node.startIndex,
      endIndex: node.endIndex,
    })
  })

  return kwargs
}

/**
 * Extract all binary operations from a Python expression.
 * Binary operations include arithmetic (+, -, *, /, //, %, **),
 * bitwise (&, |, ^, <<, >>), and comparison operators.
 */
export function extractBinaryOperations(expression: string): BinaryOpInfo[] {
  const operations: BinaryOpInfo[] = []

  visitExpression(expression, (node) => {
    if (node.type !== 'binary_operator') return

    const leftNode = node.childForFieldName('left')!
    const rightNode = node.childForFieldName('right')!
    const operatorNode = node.childForFieldName('operator')!

    operations.push({
      operator: operatorNode.text,
      leftNode,
      rightNode,
      startIndex: node.startIndex,
      endIndex: node.endIndex,
    })
  })

  return operations
}
