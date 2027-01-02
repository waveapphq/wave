/**
 * Variable Updates Hook
 *
 * Processes real-time variable change events forwarded from useWorkbenchRun.
 * No own WebSocket connection - events arrive via registerVariableHandler.
 * Every variable_changed event lands in the runtime values map: the
 * panel monitors all variables, not a curated watch subset.
 *
 * REQ-3.1.3.12: Auto-refresh watched variables on change
 * REQ-3.2.2.18: Live variable values display
 */

import { startTransition, useEffect, useRef, useState, useCallback } from 'react'

import type { WorkbenchCurrentEdit, WorkbenchSessionVariableEntry } from '@/features/workbench/api/workbench'
import { scopedVariableKey } from '@/features/workbench/lib/variable-scope-key'

// ===========================================================================
// Types
// ===========================================================================

export interface VariableUpdate {
  /** The variable's key in its scope: the bare name at the root canvas (REQ-3.1.3.12). */
  path: string
  value: unknown
  type: 'string' | 'integer' | 'float' | 'boolean' | 'array' | 'map' | 'table'
  timestamp: number
}

interface VariableChangeMessage {
  type: 'variable_changed'
  /** Variable name/path */
  path: string
  value: unknown
  var_type: string
  /** Node ids of the Function instance that holds the variable; empty or absent at the root canvas. */
  function_path?: string[]
}

/** One variable scope of a recovered session as the variables read gives it. */
export interface RecoveredVariableScope {
  /** Node ids of the Function instance; empty for the Test scope. */
  functionPath: string[]
  variables: Record<string, WorkbenchSessionVariableEntry>
}

/** Session recovery's read of every variable scope, sent down the variable event path (REQ-3.2.1.6). */
export interface SessionVariablesRestoredMessage {
  type: 'session_variables_restored'
  scopes: RecoveredVariableScope[]
}

/** A Current expression or template edit the session holds, by its scoped key. */
export interface RestoredCurrentEdit extends WorkbenchCurrentEdit {
  key: string
  varType: string
}

export interface UseVariableUpdatesOptions {
  /** Execution session ID - used to clear state on session change */
  sessionId: string | null
  /** Register handler with useWorkbenchRun to receive variable events */
  registerVariableHandler: (handler: ((payload: unknown) => void) | null) => void
  /** Callback when variable value changes */
  onVariableChange?: (update: VariableUpdate) => void
  /** Callback with the Current edits a recovered session holds */
  onCurrentEditsRestored?: (edits: RestoredCurrentEdit[]) => void
}

export interface UseVariableUpdatesReturn {
  /** Current variable values keyed by scope (`scopedVariableKey`): a root value by its bare name. */
  values: Map<string, unknown>
  /** Paths of variables that recently changed (for highlight animation) */
  recentlyChangedPaths: Set<string>
  /** Drop a variable's value: its source was re-armed, so it holds none until a run evaluates it. */
  forget: (path: string) => void
}

// ===========================================================================
// Constants
// ===========================================================================

const RECENTLY_CHANGED_DURATION_MS = 300

// ===========================================================================
// Hook
// ===========================================================================

export function useVariableUpdates(
  options: UseVariableUpdatesOptions
): UseVariableUpdatesReturn {
  const {
    sessionId,
    registerVariableHandler,
    onVariableChange,
    onCurrentEditsRestored,
  } = options

  const [values, setValues] = useState<Map<string, unknown>>(new Map())
  const [recentlyChangedPaths, setRecentlyChangedPaths] = useState<Set<string>>(new Set())

  const recentlyChangedTimeoutRefs = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const onVariableChangeRef = useRef(onVariableChange)
  onVariableChangeRef.current = onVariableChange
  const onCurrentEditsRestoredRef = useRef(onCurrentEditsRestored)
  onCurrentEditsRestoredRef.current = onCurrentEditsRestored

  const markRecentlyChanged = useCallback((path: string) => {
    setRecentlyChangedPaths((prev) => {
      const next = new Set(prev)
      next.add(path)
      return next
    })

    const existingTimeout = recentlyChangedTimeoutRefs.current.get(path)
    if (existingTimeout) {
      clearTimeout(existingTimeout)
    }

    const timeout = setTimeout(() => {
      setRecentlyChangedPaths((prev) => {
        const next = new Set(prev)
        next.delete(path)
        return next
      })
      recentlyChangedTimeoutRefs.current.delete(path)
    }, RECENTLY_CHANGED_DURATION_MS)

    recentlyChangedTimeoutRefs.current.set(path, timeout)
  }, [])

  // The values the session gave come back as live values; no change cue.
  const restoreSessionVariables = useCallback((scopes: RecoveredVariableScope[]) => {
    const given = new Map<string, unknown>()
    const edits: RestoredCurrentEdit[] = []
    for (const { functionPath, variables } of scopes) {
      for (const [name, entry] of Object.entries(variables)) {
        const key = scopedVariableKey(name, functionPath)
        if (entry.given) given.set(key, entry.value)
        if (entry.currentEdit) edits.push({ ...entry.currentEdit, key, varType: entry.type })
      }
    }
    setValues((prev) => new Map([...prev, ...given]))
    onCurrentEditsRestoredRef.current?.(edits)
  }, [])

  const handleVariableEvent = useCallback(
    (payload: unknown) => {
      const data = payload as Record<string, unknown>

      if (data.type === 'session_variables_restored') {
        restoreSessionVariables((data as unknown as SessionVariablesRestoredMessage).scopes)
      } else if (data.type === 'variable_changed') {
        const msg = data as unknown as VariableChangeMessage
        const key = scopedVariableKey(msg.path, msg.function_path)

        // A transition, so a burst of changes re-renders the panel once (REQ-3.2.2.15).
        startTransition(() => {
          setValues((prev) => {
            const next = new Map(prev)
            next.set(key, msg.value)
            return next
          })
          markRecentlyChanged(key)
        })

        const update: VariableUpdate = {
          path: key,
          value: msg.value,
          type: msg.var_type as VariableUpdate['type'],
          timestamp: Date.now(),
        }
        onVariableChangeRef.current?.(update)
      }
    },
    [markRecentlyChanged, restoreSessionVariables],
  )

  const forget = useCallback((path: string) => {
    setValues((prev) => {
      if (!prev.has(path)) return prev
      const next = new Map(prev)
      next.delete(path)
      return next
    })
  }, [])

  useEffect(() => {
    registerVariableHandler(handleVariableEvent)
    return () => {
      registerVariableHandler(null)
    }
  }, [registerVariableHandler, handleVariableEvent])

  // Clear runtime values only on Reset (sessionId -> null). Successive
  // session transitions between non-null ids preserve the prior values:
  // ad-hoc runs inherit backend variables and the panel should not reset
  // to definition defaults; a follow-up Run All re-emits change events as
  // it executes, replacing stale values almost immediately. The
  // null-first-session transition still must NOT clear (events can arrive
  // before the sessionId state propagates).
  const prevSessionIdRef = useRef<string | null>(sessionId)
  useEffect(() => {
    if (prevSessionIdRef.current !== null && sessionId === null) {
      setValues(new Map())
      setRecentlyChangedPaths(new Set())
    }
    prevSessionIdRef.current = sessionId
  }, [sessionId])

  useEffect(() => {
    return () => {
      recentlyChangedTimeoutRefs.current.forEach((timeout) => clearTimeout(timeout))
      recentlyChangedTimeoutRefs.current.clear()
    }
  }, [])

  return {
    values,
    recentlyChangedPaths,
    forget,
  }
}
