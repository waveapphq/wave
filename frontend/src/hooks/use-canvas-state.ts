/**
 * Shared Canvas State Hook
 *
 * Provides localStorage-persisted state management for canvas pages
 * including environment selection and recent environments.
 */

import { useState, useCallback, useEffect } from 'react'

// Storage keys
export const STORAGE_KEYS = {
  SELECTED_ENV: 'wave_selected_environment',
  REMEMBER_SELECTION: 'wave_remember_env_selection',
  RECENT_ENVS: 'wave_recent_environments',
}

// Max recent environments to track
const MAX_RECENT_ENVS = 3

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

function initRecentEnvironments(): { id: string; name: string }[] {
  const stored = localStorage.getItem(STORAGE_KEYS.RECENT_ENVS)
  if (stored) {
    try {
      return JSON.parse(stored)
    } catch {
      return []
    }
  }
  return []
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
  const [recentEnvironments, setRecentEnvironments] = useState(initRecentEnvironments)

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
            localStorage.setItem(STORAGE_KEYS.RECENT_ENVS, JSON.stringify([]))
          }
          return []
        }

        const availableIds = new Set(availableEnvironments.map(function getId(e) { return e.id }))
        const validRecents = prev.filter(function isValid(recent) {
          return availableIds.has(recent.id)
        })

        // If any were removed, update localStorage
        if (validRecents.length !== prev.length) {
          localStorage.setItem(STORAGE_KEYS.RECENT_ENVS, JSON.stringify(validRecents))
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

      // Track recent environments (last 3 used)
      if (env) {
        const envId = env
        const envData = availableEnvironments.find(function findEnv(e) {
          return e.id === envId
        })
        if (envData) {
          setRecentEnvironments(function updateRecentEnvs(
            prev: { id: string; name: string }[]
          ) {
            // Remove if already in list, add to front
            const filtered = prev.filter(function excludeEnv(e) {
              return e.id !== envId
            })
            const updated = [envData, ...filtered].slice(0, MAX_RECENT_ENVS)
            localStorage.setItem(STORAGE_KEYS.RECENT_ENVS, JSON.stringify(updated))
            return updated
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
