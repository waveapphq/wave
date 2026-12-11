/**
 * AST Visitor Helpers
 *
 * Internal helper functions for traversing and inspecting tree-sitter Python AST nodes.
 * These are not part of the public API - they are used by the extractor functions.
 */

import type Parser from 'web-tree-sitter'
import { getParser } from '../tree-sitter-init'

// ============================================
// Constants
// ============================================

export const PYTHON_LITERALS = new Set(['True', 'False', 'None'])

// ============================================
// Core Helpers
// ============================================

/**
 * Parse expression and return the root node.
 */
export function parseExpression(expression: string): Parser.SyntaxNode | null {
  const parser = getParser()
  if (!parser) {
    return null
  }
  const tree = parser.parse(expression)
  return tree.rootNode
}

/**
 * Recursively visit all nodes in the AST and call the visitor function.
 */
export function visitNodes(
  node: Parser.SyntaxNode,
  visitor: (node: Parser.SyntaxNode) => void
): void {
  visitor(node)
  for (const child of node.children) {
    visitNodes(child, visitor)
  }
}

/**
 * Parse the expression and visit all its nodes; visits none when no parser is loaded.
 */
export function visitExpression(
  expression: string,
  visitor: (node: Parser.SyntaxNode) => void
): void {
  const rootNode = parseExpression(expression)
  if (rootNode) visitNodes(rootNode, visitor)
}

/**
 * Compare two tree-sitter nodes for equality.
 * Tree-sitter nodes can't be compared with === directly.
 */
export function nodesEqual(
  a: Parser.SyntaxNode | null | undefined,
  b: Parser.SyntaxNode
): boolean {
  return a?.equals(b) === true
}

// ============================================
// Node Inspection Helpers
// ============================================

/**
 * Check if an identifier is a method being called.
 */
export function isMethodBeingCalled(node: Parser.SyntaxNode): boolean {
  const parent = node.parent

  // Method call: obj.method(...)
  // The method name is the 'attribute' field of an 'attribute' node
  // that is the 'function' of a 'call' node
  if (parent?.type === 'attribute') {
    const attrField = parent.childForFieldName('attribute')
    if (nodesEqual(attrField, node)) {
      const grandparent = parent.parent
      if (grandparent?.type === 'call') {
        const funcNode = grandparent.childForFieldName('function')
        return nodesEqual(funcNode, parent)
      }
    }
  }

  return false
}

/**
 * Check if an identifier is an attribute access (not method call).
 */
export function isAttributeAccess(node: Parser.SyntaxNode): boolean {
  const parent = node.parent

  if (parent?.type === 'attribute') {
    const attrField = parent.childForFieldName('attribute')
    return nodesEqual(attrField, node) && !isMethodBeingCalled(node)
  }

  return false
}

// ============================================
// Extraction Helpers
// ============================================

/**
 * Extract variables from a for_in_clause node.
 */
export function extractForClauseVariables(node: Parser.SyntaxNode): string[] {
  const variables: string[] = []
  const left = node.childForFieldName('left')
  if (left) collectPatternNames(left, variables)
  return variables
}

/** Patterns whose names a for target binds: a, b / (a, b) / [a, b] / *rest, nested at any depth */
const UNPACK_PATTERN_TYPES = new Set([
  'pattern_list',
  'tuple_pattern',
  'list_pattern',
  'list_splat_pattern',
])

function collectPatternNames(node: Parser.SyntaxNode, into: string[]): void {
  if (node.type === 'identifier') {
    into.push(node.text)
    return
  }
  if (!UNPACK_PATTERN_TYPES.has(node.type)) return
  for (const child of node.namedChildren) collectPatternNames(child, into)
}

/** Types that contain a nested identifier for *args or **kwargs */
const SPLAT_TYPES = new Set([
  'list_splat_pattern',
  'list_splat',
  'dictionary_splat_pattern',
  'dictionary_splat',
])

/** Extract identifiers from a splat node (*args or **kwargs) */
function extractSplatIdentifiers(node: Parser.SyntaxNode): string[] {
  const ids: string[] = []
  for (const subchild of node.children) {
    if (subchild.type === 'identifier') {
      ids.push(subchild.text)
    }
  }
  return ids
}

/**
 * Extract parameters from lambda parameters node.
 */
export function extractLambdaParams(paramsNode: Parser.SyntaxNode): string[] {
  const params: string[] = []

  for (const child of paramsNode.children) {
    if (child.type === 'identifier') {
      params.push(child.text)
    } else if (child.type === 'default_parameter') {
      const name = child.childForFieldName('name')
      if (name?.type === 'identifier') {
        params.push(name.text)
      }
    } else if (SPLAT_TYPES.has(child.type)) {
      params.push(...extractSplatIdentifiers(child))
    }
  }

  return params
}

// ============================================
// Method Chain Helpers
// ============================================

/**
 * Get the chain depth for a call's function node (how many calls before this one).
 */
export function getChainDepth(funcNode: Parser.SyntaxNode): number {
  let depth = 0

  // Walk down the function chain
  let func: Parser.SyntaxNode | null = funcNode
  while (func) {
    if (func.type === 'attribute') {
      const obj = func.childForFieldName('object')
      if (obj?.type === 'call') {
        depth++
        func = obj.childForFieldName('function')
      } else {
        break
      }
    } else {
      break
    }
  }

  return depth
}

/**
 * Get the base object name for a method chain, from the call's function node.
 */
export function getBaseObjectName(funcNode: Parser.SyntaxNode): string {
  // Walk down to find the base object
  let func: Parser.SyntaxNode | null = funcNode
  while (func) {
    if (func.type === 'attribute') {
      const obj = func.childForFieldName('object')
      if (obj?.type === 'call') {
        func = obj.childForFieldName('function')
      } else if (obj?.type === 'identifier') {
        return obj.text
      } else {
        // Base is something else (string literal, list, etc.)
        return ''
      }
    } else if (func.type === 'identifier') {
      return func.text
    } else {
      break
    }
  }
  return ''
}
