/**
 * Expression Completion Module
 *
 * Shared autocomplete completion source used by both the inline expression editor
 * (CodeMirror) and the modal expression editor for consistent autocomplete behavior.
 *
 * This module provides:
 * - Smart cursor placement after function/method/variable insertion
 * - Section headers for autocomplete dropdown grouping
 * - A factory that creates a CompletionSource with variable/builtin/method completions
 */

import { CompletionContext, CompletionResult, Completion } from '@codemirror/autocomplete'
import { EditorView } from '@codemirror/view'
import { EditorSelection } from '@codemirror/state'
import { hasRequiredParams, getTypeBeforeDot, tableColumns, type AvailableVariable } from './type-inference'
import {
  ALLOWED_BUILTINS,
  FIELD_ALLOWED_BUILTINS,
  PYTHON_BUILTINS,
  getMethodsForType,
  getFieldMethodsForType,
  type PythonBuiltin,
} from '@/features/workbench/lib/python-builtins'

// Re-export AvailableVariable for convenience
export type { AvailableVariable } from './type-inference'

// ============================================
// Apply Functions (smart cursor placement)
// ============================================

/**
 * Create an apply function for callable completions (functions or methods).
 * Inserts `name()` with cursor positioned inside parens (if hasParams=true)
 * or after closing paren (if hasParams=false).
 */
export function createCallableApply(name: string, hasParams: boolean) {
  return (view: EditorView, _completion: Completion, from: number, to: number) => {
    const sel = view.state.selection.main
    const replaceFrom = sel.empty ? from : Math.min(from, sel.from)
    const replaceTo = sel.empty ? to : Math.max(to, sel.to)
    const insertText = `${name}()`
    const cursorPos = replaceFrom + name.length + (hasParams ? 1 : 2)

    view.dispatch({
      changes: { from: replaceFrom, to: replaceTo, insert: insertText },
      selection: EditorSelection.cursor(cursorPos),
    })
  }
}

/**
 * Create an apply function for variables.
 * Inserts the variable name and positions cursor after it.
 */
export function createVariableApply(name: string) {
  return (view: EditorView, _completion: Completion, from: number, to: number) => {
    const sel = view.state.selection.main
    const replaceFrom = sel.empty ? from : Math.min(from, sel.from)
    const replaceTo = sel.empty ? to : Math.max(to, sel.to)
    view.dispatch({
      changes: { from: replaceFrom, to: replaceTo, insert: name },
      selection: EditorSelection.cursor(replaceFrom + name.length),
    })
  }
}

// ============================================
// Section Headers
// ============================================

/**
 * Create a styled section header element for autocomplete dropdown.
 * Returns an HTMLElement with class 'cm-completionSection'.
 */
export function createSectionHeader(name: string): HTMLElement {
  const header = document.createElement('div')
  header.className = 'cm-completionSection'
  header.textContent = name
  return header
}

// ============================================
// Completion Source Factory
// ============================================

// ============================================
// Core Completion Logic (shared by all modes)
// ============================================

/**
 * Core completion logic shared between expression mode (entire document is
 * an expression) and template mode (only text between {{ }} is an expression).
 *
 * @param exprContent - The expression text before the cursor
 * @param pos - Cursor position in the document (for replacement offsets)
 * @param exprStartOffset - Where the expression starts in the document
 * @param variables - Available variables
 * @param isFieldExpression - If true, excludes mutating methods and constructors
 * @param showInfo - If true, includes description in the info panel
 */
/** Build dotted profile field completions for dot context */
function _buildDottedFieldOptions(
  dottedVars: AvailableVariable[],
  showInfo: boolean,
): Completion[] {
  const fieldsSection = { name: 'Fields', rank: 0, header: () => createSectionHeader('Fields') }
  return dottedVars.map((v) => ({
    label: v.name,
    type: 'variable' as const,
    detail: v.source ? `${v.type} \u2190 ${v.source}` : v.type,
    info: showInfo ? v.description : undefined,
    section: fieldsSection,
    apply: createVariableApply(v.name),
  }))
}

/** Build type-specific method completions for dot context */
function _buildMethodOptions(
  exprType: string,
  isFieldExpression: boolean,
  showInfo: boolean,
): Completion[] {
  const methods = isFieldExpression ? getFieldMethodsForType(exprType) : getMethodsForType(exprType)
  if (methods.length === 0) return []

  const methodsSection = {
    name: 'Methods',
    rank: 1,
    header: () => createSectionHeader(`Methods for ${exprType}`),
  }
  const options: Completion[] = []
  for (const m of methods) {
    for (const sig of m.signatures) {
      options.push({
        label: m.name,
        type: 'method',
        detail: sig,
        info: showInfo ? m.description : undefined,
        section: methodsSection,
        apply: createCallableApply(m.name, hasRequiredParams(sig)),
      })
    }
  }
  return options
}

/** Handle dot-context completions (methods and dotted profile fields) */
function _getDotCompletions(
  exprContent: string,
  pos: number,
  exprStartOffset: number,
  variables: AvailableVariable[],
  isFieldExpression: boolean,
  showInfo: boolean,
  dotContext: RegExpExecArray,
): CompletionResult | null {
  const methodPrefix = dotContext[1]
  const beforeDot = exprContent.slice(0, exprContent.lastIndexOf('.'))

  const dottedPrefix = exprContent.toLowerCase()
  const dottedVars = variables.filter(
    (v) => v.name.includes('.') && v.name.toLowerCase().startsWith(dottedPrefix)
  )

  const exprType = getTypeBeforeDot(beforeDot, variables)

  const options: Completion[] = [
    ..._buildDottedFieldOptions(dottedVars, showInfo),
    ...(exprType ? _buildMethodOptions(exprType, isFieldExpression, showInfo) : []),
  ]

  if (options.length === 0) return null

  const completionFrom = dottedVars.length > 0 ? exprStartOffset : pos - methodPrefix.length
  return { from: completionFrom, options }
}

/** The builtin catalog a context may offer. A script is not sandboxed, an expression is. */
function _selectBuiltins(isFieldExpression: boolean, includeBlocked: boolean): PythonBuiltin[] {
  if (isFieldExpression) return FIELD_ALLOWED_BUILTINS
  return includeBlocked ? PYTHON_BUILTINS : ALLOWED_BUILTINS
}

/** Build top-level completions (variables + builtins) */
function _getTopLevelCompletions(
  from: number,
  variables: AvailableVariable[],
  isFieldExpression: boolean,
  showInfo: boolean,
  includeBlocked: boolean,
): CompletionResult {
  const options: Completion[] = []
  const variablesSection = { name: 'Variables', rank: 0, header: () => createSectionHeader('Variables') }
  const namespacesSection = { name: 'Namespaces', rank: 1, header: () => createSectionHeader('Namespaces') }
  const profilesSection = { name: 'Profiles', rank: 2, header: () => createSectionHeader('Profiles') }
  const functionsSection = { name: 'Functions', rank: 3, header: () => createSectionHeader('Functions') }

  const seenNames = new Set<string>()
  variables.forEach((v) => {
    if (v.name.includes('.')) return
    if (seenNames.has(v.name)) return
    seenNames.add(v.name)
    const isProfile = v.source?.startsWith('Profile:')
    const isNamespace =
      v.source?.startsWith('System') ||
      v.source === 'Suite' || v.source?.startsWith('Suite:') ||
      v.source === 'Regression' || v.source?.startsWith('Regression:')
    let section = variablesSection
    if (isNamespace) section = namespacesSection
    else if (isProfile) section = profilesSection
    options.push({
      label: v.name,
      type: 'variable',
      detail: v.source ? `${v.type} \u2190 ${v.source}` : v.type,
      info: showInfo ? v.description : undefined,
      section,
      apply: createVariableApply(v.name),
    })
  })

  const builtins = _selectBuiltins(isFieldExpression, includeBlocked)
  builtins.forEach((b) => {
    options.push({
      label: b.name,
      type: 'function',
      detail: b.signature,
      info: showInfo ? b.description : undefined,
      section: functionsSection,
      apply: createCallableApply(b.name, hasRequiredParams(b.signature)),
    })
  })

  return { from, options }
}

/** True when the end of `text` sits inside a string literal; a `#` comment runs to its line's end. */
function endsInsideString(text: string): boolean {
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (c === '#') {
      const lineEnd = text.indexOf('\n', i)
      if (lineEnd === -1) return false
      i = lineEnd + 1
    } else if (c === '"' || c === "'") {
      const quote = text.startsWith(c.repeat(3), i) ? c.repeat(3) : c
      const end = stringLiteralEnd(text, i + quote.length, quote)
      if (end === -1) return true
      i = end
    } else {
      i += 1
    }
  }
  return false
}

/** Index just past the string literal whose body starts at `start`, or -1 when it is still open at the end; a newline ends a one-quote string. */
function stringLiteralEnd(text: string, start: number, quote: string): number {
  let i = start
  while (i < text.length) {
    if (text[i] === '\\') i += 2
    else if (text.startsWith(quote, i)) return i + quote.length
    else if (text[i] === '\n' && quote.length === 1) return i + 1
    else i += 1
  }
  return -1
}

const WORD_CHAR = /\w/
const SPACE_CHAR = /\s/
const DIGIT_CHAR = /\d/
const NOT_BRACKET = /[^[\]]/
const NOT_COMMA_OR_PAREN = /[^,()]/

/** Start of the run of `chars` that ends at `end`. */
function runStartBefore(text: string, end: number, chars: RegExp): number {
  let i = end
  while (i > 0 && chars.test(text[i - 1])) i--
  return i
}

/** The word that ends at `end`, or null; a word no variable can be named, such as `2t`, finds no table. */
function nameBefore(text: string, end: number): string | null {
  const start = runStartBefore(text, end, WORD_CHAR)
  return start < end ? text.slice(start, end) : null
}

/** The table name of `t[<row>][` when the `[` before the quote ends one, else null. */
function rowColumnTable(text: string, quoteAt: number): string | null {
  if (text[quoteAt - 1] !== '[' || text[quoteAt - 2] !== ']') return null
  const rowStart = runStartBefore(text, quoteAt - 2, NOT_BRACKET)
  return text[rowStart - 1] === '[' ? nameBefore(text, rowStart - 1) : null
}

/** The table name and method of `t.col(` or `t.cell(<row>, ` before the quote, else null. */
function callColumnTable(text: string, quoteAt: number): string | null {
  const argStart = runStartBefore(text, quoteAt, SPACE_CHAR)
  let callOpen = argStart - 1
  let method = '.col'
  if (text[callOpen] === ',') {
    callOpen = runStartBefore(text, callOpen, NOT_COMMA_OR_PAREN) - 1
    method = '.cell'
  }
  if (text[callOpen] !== '(' || !text.startsWith(method, callOpen - method.length)) return null
  return nameBefore(text, callOpen - method.length)
}

/** A column place of a table variable (REQ-3.1.3.13): `t[<row>]["`, `t.col("` and `t.cell(<row>, "`, each with the typed prefix. */
interface ColumnPlace {
  table: string
  quote: string
  prefix: string
  closer: string
}

function findColumnPlace(exprContent: string): ColumnPlace | null {
  const prefixStart = runStartBefore(exprContent, exprContent.length, WORD_CHAR)
  const quoteAt = prefixStart - 1
  const quote = exprContent[quoteAt]
  if (quote !== '"' && quote !== "'") return null
  const prefix = exprContent.slice(prefixStart)
  const rowTable = rowColumnTable(exprContent, quoteAt)
  if (rowTable !== null) return { table: rowTable, quote, prefix, closer: ']' }
  const callTable = callColumnTable(exprContent, quoteAt)
  return callTable === null ? null : { table: callTable, quote, prefix, closer: ')' }
}

/** Insert the column and close its quote and bracket, keeping any of them already typed after the cursor. */
function createColumnApply(name: string, suffix: string) {
  return (view: EditorView, _completion: Completion, from: number, to: number) => {
    const after = view.state.doc.sliceString(to, to + suffix.length)
    let kept = 0
    while (kept < suffix.length && after[kept] === suffix[kept]) kept++
    const insert = name + suffix.slice(kept)
    view.dispatch({
      changes: { from, to, insert },
      selection: EditorSelection.cursor(from + name.length + suffix.length),
    })
  }
}

/** Column list at a column place: null when the table value is unknown, undefined when no table variable is named. */
function _getColumnCompletions(
  place: ColumnPlace,
  pos: number,
  variables: AvailableVariable[],
): CompletionResult | null | undefined {
  const table = variables.find((v) => v.name === place.table && v.type === 'table')
  if (!table) return undefined
  const columns = tableColumns(table.value)
  if (columns.length === 0) return null
  const fieldsSection = { name: 'Fields', rank: 0, header: () => createSectionHeader('Fields') }
  return {
    from: pos - place.prefix.length,
    options: columns.map((column) => ({
      label: column.name,
      type: 'property',
      detail: column.type,
      section: fieldsSection,
      apply: createColumnApply(column.name, place.quote + place.closer),
    })),
  }
}

/**
 * If the cursor sits inside a Python f-string interpolation (`f'... {expr|}'`
 * or `f"... {expr|}"`), return just the slice from the opening `{` to the
 * cursor so that downstream completion logic operates on the embedded
 * expression instead of the whole f-string. Otherwise return the input
 * unchanged.
 */
function sliceFStringSegment(before: string): { content: string; offset: number } {
  // Find the latest unclosed f-string opener. Walk left over the input;
  // a match means there's an `f'` or `f"` whose matching quote hasn't been
  // typed yet. Quote style/length doesn't matter for our purposes.
  const fStringMatch = /\bf(['"])(?:\\.|(?!\1).)*$/.exec(before)
  if (!fStringMatch) return { content: before, offset: 0 }

  const fStringStart = fStringMatch.index + 2 // skip the `f` and the opening quote
  const inside = before.slice(fStringStart)
  const lastOpen = inside.lastIndexOf('{')
  if (lastOpen === -1) return { content: before, offset: 0 }

  const segment = inside.slice(lastOpen + 1)
  if (segment.includes('}')) return { content: before, offset: 0 } // brace already closed

  return { content: segment, offset: fStringStart + lastOpen + 1 }
}

/** The expression text up to the cursor, where it sits in the document, and whether Ctrl+Space asked. */
interface CompletionSpot {
  exprContent: string
  pos: number
  exprStartOffset: number
  explicit: boolean
}

/** What a completion source offers: the names in scope and the catalog options. */
interface CompletionCatalog {
  variables: AvailableVariable[]
  isFieldExpression: boolean
  showInfo: boolean
  includeBlocked: boolean
}

/** The word at the end of `text`; a word that starts with a digit is a number, not a name to filter by. */
function trailingWord(text: string): { name: string; isNumber: boolean } {
  const word = text.slice(runStartBefore(text, text.length, WORD_CHAR))
  const isNumber = DIGIT_CHAR.test(word.charAt(0))
  return { name: isNumber ? '' : word, isNumber }
}

/** While typing, the list opens only on a name or after a dot, never inside a string or on a number. */
function opensWhileTyping(text: string, word: { name: string; isNumber: boolean }): boolean {
  if (word.isNumber || endsInsideString(text)) return false
  return word.name !== '' || text.endsWith('.')
}

/** Where the list opens: anywhere on Ctrl+Space; while typing, only on a name, after a dot or at a column place (REQ-3.1.3.13). */
function _getCompletions(spot: CompletionSpot, catalog: CompletionCatalog): CompletionResult | null {
  const { exprContent, pos } = spot
  const { variables, isFieldExpression, showInfo } = catalog
  const columnPlace = findColumnPlace(exprContent)
  const columnResult = columnPlace ? _getColumnCompletions(columnPlace, pos, variables) : undefined
  if (columnResult !== undefined) return columnResult

  const word = trailingWord(exprContent)
  if (!spot.explicit && !opensWhileTyping(exprContent, word)) return null

  // Check for method context (after a dot)
  const dotContext = /\.(\w*)$/.exec(exprContent)
  if (dotContext) {
    return _getDotCompletions(exprContent, pos, spot.exprStartOffset, variables, isFieldExpression, showInfo, dotContext)
  }

  return _getTopLevelCompletions(pos - word.name.length, variables, isFieldExpression, showInfo, catalog.includeBlocked)
}

// ============================================
// Completion Source Factories
// ============================================

/** Options that change which catalog entries a completion source offers. */
export interface ExpressionCompletionOptions {
  /** Offer the builtins the expression engine blocks. A Python script is not sandboxed. */
  includeBlockedBuiltins?: boolean
}

/**
 * Create a CompletionSource for expression editing (entire document is an expression).
 *
 * Provides autocomplete completions based on:
 * - Available variables (with deduplication and scope info)
 * - Profile alias variables (grouped in a separate section)
 * - Python builtin functions (filtered by isFieldExpression)
 * - Type-specific methods after dot (e.g., str.upper(), list.append())
 * - Dotted profile field variables (e.g., my_srv.host after typing my_srv.)
 * - Method chain type tracing (e.g., endpoint.upper(). shows str methods)
 *
 * @param variables - Available variables in the expression context
 * @param isFieldExpression - If true, excludes mutating methods and constructors
 * @param showInfo - If true, includes description in the info panel (docs tooltip)
 * @param options - Catalog options; by default the blocked builtins stay hidden
 * @returns A CompletionSource function for CodeMirror autocompletion
 */
export function createExpressionCompletionSource(
  variables: AvailableVariable[],
  isFieldExpression: boolean,
  showInfo: boolean = false,
  options: ExpressionCompletionOptions = {}
): (context: CompletionContext) => CompletionResult | null {
  const includeBlocked = options.includeBlockedBuiltins === true
  return (context: CompletionContext): CompletionResult | null => {
    const { state, pos } = context
    const doc = state.doc.toString()
    const before = doc.slice(0, pos)
    const { content, offset } = sliceFStringSegment(before)
    return _getCompletions(
      { exprContent: content, pos, exprStartOffset: offset, explicit: context.explicit },
      { variables, isFieldExpression, showInfo, includeBlocked },
    )
  }
}

/**
 * Create a CompletionSource for template editing (only text inside {{ }} is
 * an expression). Uses the exact same completion logic as expression mode.
 *
 * Activates only when the cursor is inside an unclosed {{ }} marker.
 * Outside of {{ }}, returns null (no completions).
 *
 * @param variables - Available variables in the expression context
 * @param showInfo - If true, includes description in the info panel (docs tooltip)
 * @returns A CompletionSource function for CodeMirror autocompletion
 */
export function createTemplateCompletionSource(
  variables: AvailableVariable[],
  showInfo: boolean = false
): (context: CompletionContext) => CompletionResult | null {
  return (context: CompletionContext): CompletionResult | null => {
    const { state, pos } = context
    const doc = state.doc.toString()
    const before = doc.slice(0, pos)

    // Find the nearest unclosed {{ before cursor
    const openIdx = before.lastIndexOf('{{')
    if (openIdx === -1) return null

    // Check there's no }} between {{ and cursor (cursor must be inside the marker)
    const afterOpen = before.slice(openIdx + 2)
    if (afterOpen.includes('}}')) return null

    // Extract expression content between {{ and cursor
    const exprContent = afterOpen
    const exprStartOffset = openIdx + 2

    // Template mode always uses full builtins (not field-restricted)
    return _getCompletions(
      { exprContent, pos, exprStartOffset, explicit: context.explicit },
      { variables, isFieldExpression: false, showInfo, includeBlocked: false },
    )
  }
}
