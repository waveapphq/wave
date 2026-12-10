/**
 * Types for expression validation.
 */

/** `not_validated` means the parser never loaded, so nothing was checked. */
export type ValidationIssueType =
  | 'unknown_variable'
  | 'invalid_function'
  | 'blocked_function'
  | 'not_validated'

export interface ValidationIssue {
  type: ValidationIssueType
  from: number
  to: number
  message: string
  identifier: string
  suggestion?: string // Suggested fix (e.g., similar variable name)
}

/** An operator type mark is underlined amber like an unknown name; other blocked or invalid code is red. */
export function decorationSeverity(issue: Pick<ValidationIssue, 'type' | 'identifier'>): 'warning' | 'error' {
  return issue.type === 'unknown_variable' || issue.identifier === 'type' ? 'warning' : 'error'
}
