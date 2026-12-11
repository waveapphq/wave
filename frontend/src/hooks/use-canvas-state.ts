/**
 * Shared Canvas State Hook
 *
 * Provides localStorage-persisted state management for canvas pages
 * including environment selection and recent environments.
 */

import { useState, useCallback, useEffect } from 'react'
import {
  addRecentEnvironment,
  readRecentEnvironments,
  RECENT_ENVIRONMENTS_KEY,
  writeRecentEnvironments,
} from '@/hooks/use-environment-select'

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
  const [recentEnvironments, setRecentEnvironments] = useState(readRecentEnvironments)

  // Validate recents against available environments when environments change
  // This removes deleted environments from the recents list
  useEffect(
    function validateRecentsAgainstAvailable() {
      // Wait until environments have finished loading before validating
      // This distinguishes "not loaded yet" from "loaded but empty"
      if (!environmentsLoaded) return

      setRecentEnvironments(function filterValidRecents(prev) {
        // If no environments exist, clear all recents
        if (availableEnvironments.length === 0) {
          if (prev.length > 0) {
            writeRecentEnvironments([])
          }
          return []
        }

        const availableIds = new Set(availableEnvironments.map(function getId(e) { return e.id }))
        const validRecents = prev.filter(function isValid(recent) {
          return availableIds.has(recent.id)
        })

        // If any were removed, update localStorage
        if (validRecents.length !== prev.length) {
          writeRecentEnvironments(validRecents)
        }

        return validRecents
      })

      // Also validate selected environment
      if (selectedEnvironment) {
        const stillExists = availableEnvironments.some(function checkExists(e) {
          return e.id === selectedEnvironment
        })
        if (!stillExists) {
          setSelectedEnvironment(null)
          localStorage.removeItem(STORAGE_KEYS.SELECTED_ENV)
        }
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

      // Track recent environments, shared with every Run dialog (REQ-5.2.1.37), last 5 (LISTRUN-6)
      if (env) {
        const envData = availableEnvironments.find(function findEnv(e) {
          return e.id === env
        })
        if (envData) {
          setRecentEnvironments(function updateRecentEnvs(prev) {
            return addRecentEnvironment(prev, envData)
          })
        }
      }
    },
    [rememberSelection, availableEnvironments]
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
