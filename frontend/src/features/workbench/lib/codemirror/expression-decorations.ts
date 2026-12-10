/**
 * Expression Decorations Module
 *
 * Shared CodeMirror 6 decoration marks and highlighter plugin used by
 * expression editors and template editors for consistent highlighting
 * and validation display.
 *
 * Provides:
 * - Decoration marks for expression highlighting, unknown variables, and invalid functions
 * - createExpressionHighlighter: highlights the names and strings of a document that is an expression
 * - createTemplateHighlighter: highlights only {{ expr }} regions, same marks
 */

import { Decoration, type DecorationSet, ViewPlugin, type ViewUpdate, EditorView } from '@codemirror/view'
import { RangeSetBuilder } from '@codemirror/state'
import { PYTHON_KEYWORD_SET } from '@/features/workbench/lib/python-builtins'

// ============================================
// Decoration Marks
// ============================================

/** Cyan highlight for a variable name in an expression field and for a whole {{ }} region in a template */
export const expressionMark = Decoration.mark({ class: 'cm-expression' })

/** Amber wavy underline for unknown/unresolved variables */
export const unknownVariableMark = Decoration.mark({ class: 'cm-unknown-variable' })

/** Red wavy underline for invalid function calls */
export const invalidFunctionMark = Decoration.mark({ class: 'cm-invalid-function' })

// ============================================
// Types
// ============================================

/**
 * Unified issue for decorations - merges local and backend validation formats.
 * Positions are character offsets within the document.
 */
export interface DecorationIssue {
  from: number
  to: number
  severity: 'warning' | 'error'
}

// ============================================
// Highlighter Plugin
// ============================================

/** Map a severity to the corresponding decoration mark */
function markForSeverity(severity: DecorationIssue['severity']): Decoration {
  return severity === 'warning' ? unknownVariableMark : invalidFunctionMark
}

/**
 * Convert issues into clamped decoration ranges.
 * Shared by both expression and template highlighters.
 */
function issueRanges(
  issues: DecorationIssue[],
  docLength: number
): { from: number; to: number; mark: Decoration }[] {
  const ranges: { from: number; to: number; mark: Decoration }[] = []
  for (const issue of issues) {
    const from = Math.min(issue.from, docLength)
    const to = Math.min(issue.to, docLength)
    if (from < to) {
      ranges.push({ from, to, mark: markForSeverity(issue.severity) })
    }
  }
  return ranges
}

/** Create a ViewPlugin with a custom buildDecorations function */
function _createHighlighterPlugin(
  buildFn: (view: EditorView) => DecorationSet,
) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = buildFn(view)
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = buildFn(update.view)
        }
      }
    },
    {
      decorations: (v) => v.decorations,
    }
  )
}

// The start of a string literal or a name; the rest of an expression is plain text.
const EXPRESSION_TOKEN_START = /["']|(?<!\w)[A-Za-z_]\w*/g
const LINE_TERMINATORS = new Set(['\n', '\r', '\u2028', '\u2029'])

/** End of the string literal opened at `start`; an open literal runs to the end, or to a backslash that escapes nothing. */
function stringTokenEnd(doc: string, start: number): number {
  const quote = doc[start]
  let i = start + 1
  while (i < doc.length) {
    const c = doc[i]
    if (c === quote) return i + 1
    if (c === '\\') {
      if (i + 1 >= doc.length || LINE_TERMINATORS.has(doc[i + 1])) return i
      i += 1
    }
    i += 1
  }
  return i
}

/** The expression mark of each token kind; the kind picks its syntax color in the theme. */
const tokenMarks = {
  variable: expressionMark,
  function: Decoration.mark({ class: 'cm-expression', attributes: { 'data-token': 'function' } }),
  keyword: Decoration.mark({ class: 'cm-expression', attributes: { 'data-token': 'keyword' } }),
  string: Decoration.mark({ class: 'cm-expression', attributes: { 'data-token': 'string' } }),
}

const CALL_OPEN = /\s*\(/y

function tokenMark(doc: string, token: string, end: number): Decoration {
  if (token.startsWith('"') || token.startsWith("'")) return tokenMarks.string
  if (PYTHON_KEYWORD_SET.has(token)) return tokenMarks.keyword
  CALL_OPEN.lastIndex = end
  return CALL_OPEN.test(doc) ? tokenMarks.function : tokenMarks.variable
}

/** The names and string literals of an expression, which carry their syntax color (REQ-5.2.1.8). */
function expressionTokenRanges(doc: string): { from: number; to: number; mark: Decoration }[] {
  const ranges: { from: number; to: number; mark: Decoration }[] = []
  EXPRESSION_TOKEN_START.lastIndex = 0
  for (let match = EXPRESSION_TOKEN_START.exec(doc); match; match = EXPRESSION_TOKEN_START.exec(doc)) {
    const from = match.index
    const isString = match[0] === '"' || match[0] === "'"
    const to = isString ? stringTokenEnd(doc, from) : from + match[0].length
    EXPRESSION_TOKEN_START.lastIndex = to
    ranges.push({ from, to, mark: tokenMark(doc, doc.slice(from, to), to) })
  }
  return ranges
}


/** Highlights names and string literals; plain text keeps the foreground color; issues drawn over their clamped range. */
export function createExpressionHighlighter(issues: DecorationIssue[]) {
  return _createHighlighterPlugin((view) => {
    const doc = view.state.doc.toString()
    if (doc.length === 0) return Decoration.none
    const ranges = [...expressionTokenRanges(doc), ...issueRanges(issues, doc.length)]
    ranges.sort((a, b) => a.from - b.from || a.to - b.to)
    const builder = new RangeSetBuilder<Decoration>()
    for (const r of ranges) builder.add(r.from, r.to, r.mark)
    return builder.finish()
  })
}

// ============================================
// Template Highlighter
// ============================================

/**
 * Create a template highlighter ViewPlugin factory.
 *
 * Finds all {{ expr }} regions in the document and:
 * - Highlights expression content (between {{ and }}) with expressionMark
 * - Applies validation issue decorations (same marks as expression highlighter)
 *
 * Issues must have document-level positions (caller maps expression-local
 * offsets to document positions).
 */
export function createTemplateHighlighter(issues: DecorationIssue[]) {
  return _createHighlighterPlugin((view) => {
    const doc = view.state.doc.toString()
    if (doc.length === 0) return Decoration.none

    // Collect all decoration ranges, then sort by position
    // (RangeSetBuilder requires sorted, non-overlapping additions)
    const ranges: { from: number; to: number; mark: Decoration }[] = []

    // Highlight entire {{ expr }} regions including delimiters
    let searchFrom = 0
    while (searchFrom < doc.length) {
      const openIdx = doc.indexOf('{{', searchFrom)
      if (openIdx === -1) break
      const closeIdx = doc.indexOf('}}', openIdx + 2)
      if (closeIdx === -1) break
      const regionStart = openIdx
      const regionEnd = closeIdx + 2
      searchFrom = regionEnd
      if (regionStart < regionEnd) {
        ranges.push({ from: regionStart, to: regionEnd, mark: expressionMark })
      }
    }

    // Add issue decorations (reuse shared range mapper)
    ranges.push(...issueRanges(issues, doc.length))

    // Sort by position (required by RangeSetBuilder)
    ranges.sort((a, b) => a.from - b.from || a.to - b.to)

    const builder = new RangeSetBuilder<Decoration>()
    for (const r of ranges) {
      builder.add(r.from, r.to, r.mark)
    }
    return builder.finish()
  })
}
