/** Environment selection and the one shared Recent environments list (REQ-5.2.1.37), last 5 (LISTRUN-6). */

import { useCallback, useMemo, useState } from 'react'

export interface EnvironmentRef {
  id: string
  name: string
}

export const RECENT_ENVIRONMENTS_KEY = 'wave_recent_environments'
export const MAX_RECENT_ENVIRONMENTS = 5

/** The stored Recent list; an unreadable one reads as empty. */
export function readRecentEnvironments(): EnvironmentRef[] {
  const stored = localStorage.getItem(RECENT_ENVIRONMENTS_KEY)
  if (!stored) return []
  try {
    return JSON.parse(stored) as EnvironmentRef[]
  } catch {
    return []
  }
}

export function writeRecentEnvironments(recents: EnvironmentRef[]): void {
  localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify(recents))
}

/** The list with this environment moved to the front, stored and returned. */
export function addRecentEnvironment(recents: EnvironmentRef[], env: EnvironmentRef): EnvironmentRef[] {
  const updated = [
    { id: env.id, name: env.name },
    ...recents.filter((recent) => recent.id !== env.id),
  ].slice(0, MAX_RECENT_ENVIRONMENTS)
  writeRecentEnvironments(updated)
  return updated
}

export interface EnvironmentSelectState {
  environments: EnvironmentRef[]
  recentEnvironments: EnvironmentRef[]
  selectedEnvironmentId: string | null
  selectEnvironment: (envId: string | null) => void
}

export function useEnvironmentSelect(environments: EnvironmentRef[]): EnvironmentSelectState {
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<string | null>(null)
  const [storedRecents, setStoredRecents] = useState(readRecentEnvironments)

  // Only environments that still exist show, under their current names.
  const recentEnvironments = useMemo(() => {
    const byId = new Map(environments.map((env) => [env.id, env]))
    return storedRecents.flatMap((recent) => {
      const env = byId.get(recent.id)
      return env ? [{ id: env.id, name: env.name }] : []
    })
  }, [environments, storedRecents])

  const selectEnvironment = useCallback((envId: string | null) => {
    setSelectedEnvironmentId(envId)
    if (!envId) return
    const env = environments.find((e) => e.id === envId)
    if (env) setStoredRecents((prev) => addRecentEnvironment(prev, env))
  }, [environments])

  return { environments, recentEnvironments, selectedEnvironmentId, selectEnvironment }
}
