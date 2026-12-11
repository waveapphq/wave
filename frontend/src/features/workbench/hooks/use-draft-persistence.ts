/**
 * useDraftPersistence Hook
 *
 * V-SAVE-03: Draft persistence verification
 *
 * Provides localStorage persistence for workflow canvas drafts.
 * Features:
 * - Auto-save draft state to localStorage
 * - Restore exact state on return to Workbench
 * - Clear draft on save success or discard
 * - Handle browser refresh gracefully
 * - One draft per saved test, keyed by its id, with the saved version it started from (REQ-5.2.1.22)
 */

import { useState, useCallback, useEffect } from 'react'

// ===========================================================================
// Types
// ===========================================================================

export interface WorkflowNode {
  id: string
  type: string
  position: { x: number; y: number }
  data: Record<string, unknown>
  width?: number
  height?: number
}

export interface WorkflowEdge {
  id: string
  source: string
  target: string
  sourceHandle?: string
  targetHandle?: string
  animated?: boolean
  label?: string
}

export interface ViewportState {
  x: number
  y: number
  zoom: number
}

export interface WorkflowVariable {
  id: string
  name: string
  /** Absent when the variable is declared but was never given a value. */
  value?: unknown
  type: 'string' | 'integer' | 'float' | 'boolean' | 'array' | 'map' | 'table'
  isSecret?: boolean
}

export interface DraftState {
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  viewport: ViewportState
  testId: string | null
  testName: string | null
  isDirty: boolean
  variables: WorkflowVariable[]
  /** A saved test's draft: the ETag of the saved version the edits started from. */
  baseVersion?: string
}

export interface UseDraftPersistenceOptions {
  /** Debounce delay in ms for auto-save (default: 500) */
  debounceMs?: number
  /** Whether auto-save is enabled (default: true) */
  autoSave?: boolean
}

export interface UseDraftPersistenceReturn {
  /** Current draft state from localStorage */
  draft: DraftState | null
  /** Whether a draft exists */
  hasDraft: boolean
  /** Save draft to localStorage */
  saveDraft: (state: DraftState) => void
  /** Clear the unsaved-test draft from localStorage */
  clearDraft: () => void
}

// ===========================================================================
// Constants
// ===========================================================================

const DRAFT_STORAGE_KEY = 'wave-workbench-draft'
const DEFAULT_DEBOUNCE_MS = 500

// ===========================================================================
// Helper Functions
// ===========================================================================

/** The browser-storage key of a saved test's draft, or of the unsaved-test draft. */
function draftKey(testId: string | null): string {
  return testId === null ? DRAFT_STORAGE_KEY : `${DRAFT_STORAGE_KEY}:${testId}`
}

/** The saved version each open saved test was read or last saved at. */
const savedVersions = new Map<string, string>()

/** One debounced write at a time, so a clear withdraws it before it lands. */
let pendingWrite: { timer: ReturnType<typeof setTimeout> } | null = null

function cancelPendingWrite(): void {
  if (pendingWrite === null) return
  clearTimeout(pendingWrite.timer)
  pendingWrite = null
}

/** The version a test read or write names: its ETag, else its updated_at when the ETag header is not readable. */
export function savedVersionOf(test: { etag?: string; updated_at?: string }): string | undefined {
  return test.etag ?? test.updated_at
}

/** Records the version of a saved test a later draft of it starts from; none forgets it. */
export function noteSavedVersion(testId: string, version: string | undefined): void {
  if (version === undefined) savedVersions.delete(testId)
  else savedVersions.set(testId, version)
}

function loadDraftFromStorage(key: string): DraftState | null {
  try {
    const stored = localStorage.getItem(key)
    if (stored) {
      return JSON.parse(stored) as DraftState
    }
  } catch (error) {
    console.warn('Failed to load draft from localStorage:', error)
  }
  return null
}

/** The draft of unsaved edits a saved test left behind, if any. */
export function readTestDraft(testId: string): DraftState | null {
  return loadDraftFromStorage(draftKey(testId))
}

function saveDraftToStorage(state: DraftState): boolean {
  try {
    const version = state.testId === null ? undefined : savedVersions.get(state.testId)
    const stored = version === undefined ? state : { ...state, baseVersion: version }
    localStorage.setItem(draftKey(state.testId), JSON.stringify(stored))
    return true
  } catch (error) {
    console.warn('Failed to save draft to localStorage:', error)
    return false
  }
}

function clearDraftFromStorage(key: string): boolean {
  cancelPendingWrite()
  try {
    localStorage.removeItem(key)
    return true
  } catch (error) {
    console.warn('Failed to clear draft from localStorage:', error)
    return false
  }
}

/** Drops a saved test's draft: on its save, on Discard, on Keep saved version, when it is deleted. */
export function clearTestDraft(testId: string): void {
  clearDraftFromStorage(draftKey(testId))
}

// ===========================================================================
// Hook
// ===========================================================================

export function useDraftPersistence(
  options: UseDraftPersistenceOptions = {}
): UseDraftPersistenceReturn {
  const { debounceMs = DEFAULT_DEBOUNCE_MS, autoSave = true } = options

  const [draft, setDraft] = useState<DraftState | null>(() => {
    // Load draft from localStorage on initial render
    return loadDraftFromStorage(DRAFT_STORAGE_KEY)
  })

  // Clean up debounce timer on unmount
  useEffect(() => {
    return () => cancelPendingWrite()
  }, [])

  // Only the unsaved-test draft is handed back by this hook.
  const saveDraft = useCallback(
    (state: DraftState) => {
      const write = () => {
        if (saveDraftToStorage(state) && state.testId === null) setDraft(state)
      }
      cancelPendingWrite()
      if (!autoSave) {
        write()
        return
      }
      const timer = setTimeout(() => {
        pendingWrite = null
        write()
      }, debounceMs)
      pendingWrite = { timer }
    },
    [autoSave, debounceMs]
  )

  // Clear the unsaved-test draft from localStorage
  const clearDraft = useCallback(() => {
    if (clearDraftFromStorage(DRAFT_STORAGE_KEY)) {
      setDraft(null)
    }
  }, [])

  // Compute whether draft exists
  const hasDraft = draft !== null

  return {
    draft,
    hasDraft,
    saveDraft,
    clearDraft,
  }
}
