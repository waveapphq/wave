/**
 * Shared Canvas State Hook
 *
 * Provides localStorage-persisted state management for canvas pages
 * including environment selection and the shared Recent list (REQ-5.2.1.28).
 */

import { useState, useCallback, useEffect } from 'react'
import { RECENT_ENVIRONMENTS_KEY, useRecentEnvironments } from '@/hooks/use-environment-select'

// Storage keys
export const STORAGE_KEYS = {
  SELECTED_ENV: 'wave_selected_environment',
  REMEMBER_SELECTION: 'wave_remember_env_selection',
  RECENT_ENVS: RECENT_ENVIRONMENTS_KEY,
}

// State initializers
function initRememberSelection(): boolean {
  const stored = localStorage.getItem(STORAGE_KEYS.REMEMBER_SELECTION)
  return stored === 'true'
}

function initSelectedEnvironment(): string | null {
  const remember = localStorage.getItem(STORAGE_KEYS.REMEMBER_SELECTION) === 'true'
  if (remember) {
    return localStorage.getItem(STORAGE_KEYS.SELECTED_ENV)
  }
  return null
}

// Shared hook for canvas page state with localStorage persistence
export function useCanvasState(
  availableEnvironments: { id: string; name: string }[],
  // Only a successful read is an answer: an empty list from a FAILED read must
  // never reach the pruning below, which would wipe the stored recents.
  environmentsLoaded: boolean = true
) {
  // Initialize from localStorage using named functions
  const [rememberSelection, setRememberSelection] = useState(initRememberSelection)
  const [selectedEnvironment, setSelectedEnvironment] = useState(initSelectedEnvironment)
  const { recentEnvironments, recordRecent } = useRecentEnvironments(availableEnvironments, environmentsLoaded)

  // A selected environment that no longer exists is dropped once the list answers.
  useEffect(
    function validateSelectedAgainstAvailable() {
      if (!environmentsLoaded || !selectedEnvironment) return
      const stillExists = availableEnvironments.some(function checkExists(e) {
        return e.id === selectedEnvironment
      })
      if (!stillExists) {
        setSelectedEnvironment(null)
        localStorage.removeItem(STORAGE_KEYS.SELECTED_ENV)
      }
    },
    [availableEnvironments, selectedEnvironment, environmentsLoaded]
  )

  // Wrapper to persist environment selection and track recents
  const handleSelectEnvironment = useCallback(
    function handleSetSelectedEnvironment(env: string | null) {
      setSelectedEnvironment(env)
      if (rememberSelection && env) {
        localStorage.setItem(STORAGE_KEYS.SELECTED_ENV, env)
      } else if (!rememberSelection) {
        localStorage.removeItem(STORAGE_KEYS.SELECTED_ENV)
      }

      if (env) recordRecent(env)
    },
    [rememberSelection, recordRecent]
  )

  // Wrapper to persist remember selection preference
  const handleRememberSelection = useCallback(
    function handleSetRememberSelection(remember: boolean) {
      setRememberSelection(remember)
      localStorage.setItem(STORAGE_KEYS.REMEMBER_SELECTION, String(remember))
      if (remember && selectedEnvironment) {
        localStorage.setItem(STORAGE_KEYS.SELECTED_ENV, selectedEnvironment)
      } else if (!remember) {
        localStorage.removeItem(STORAGE_KEYS.SELECTED_ENV)
      }
    },
    [selectedEnvironment]
  )

  return {
    selectedEnvironment,
    setSelectedEnvironment: handleSelectEnvironment,
    recentEnvironments,
    rememberSelection,
    setRememberSelection: handleRememberSelection,
  }
}
