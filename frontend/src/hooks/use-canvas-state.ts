/**
 * Shared Canvas State Hook
 *
 * The Workbench's chosen Environment, kept for the session, and the Recent list (REQ-5.2.1.28).
 */

import { useState, useCallback, useEffect } from 'react'
import { useRecentEnvironments } from '@/hooks/use-environment-select'

const CHOSEN_ENVIRONMENT_KEY = 'wave_chosen_environment'
/** Outlived the browser session, so a choice in them is dropped unread. */
const UNUSED_KEYS = ['wave_selected_environment', 'wave_remember_env_selection']

function readChosenEnvironment(): string | null {
  for (const key of UNUSED_KEYS) localStorage.removeItem(key)
  return sessionStorage.getItem(CHOSEN_ENVIRONMENT_KEY)
}

export function useCanvasState(
  availableEnvironments: { id: string; name: string }[],
  // Only a successful read is an answer: an empty list from a FAILED read must
  // never reach the pruning below, which would wipe the stored recents.
  environmentsLoaded: boolean = true
) {
  const [selectedEnvironment, setSelectedEnvironment] = useState(readChosenEnvironment)
  const { recentEnvironments, recordRecent } = useRecentEnvironments(availableEnvironments, environmentsLoaded)

  const chooseEnvironment = useCallback((envId: string | null) => {
    setSelectedEnvironment(envId)
    if (envId === null) sessionStorage.removeItem(CHOSEN_ENVIRONMENT_KEY)
    else sessionStorage.setItem(CHOSEN_ENVIRONMENT_KEY, envId)
  }, [])

  // A chosen Environment that no longer exists is dropped once the list answers.
  useEffect(() => {
    if (!environmentsLoaded || !selectedEnvironment) return
    if (!availableEnvironments.some((env) => env.id === selectedEnvironment)) chooseEnvironment(null)
  }, [availableEnvironments, selectedEnvironment, environmentsLoaded, chooseEnvironment])

  return { selectedEnvironment, setSelectedEnvironment: chooseEnvironment, recentEnvironments, recordRecent }
}
