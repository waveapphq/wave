/** Shared environment selection and the one Recent list every Environment picker shows (REQ-5.2.1.28). */

import { useCallback, useEffect, useMemo, useState } from 'react'

export interface EnvironmentRef {
  id: string
  name: string
}

export const RECENT_ENVIRONMENTS_KEY = 'wave_recently_run_environments'
/** Held clicks beside runs, which nothing can tell apart, so it is dropped unread. */
const PICKED_ENVIRONMENTS_KEY = 'wave_recent_environments'
export const MAX_RECENT_ENVIRONMENTS = 5

function readRecentEnvironments(): EnvironmentRef[] {
  localStorage.removeItem(PICKED_ENVIRONMENTS_KEY)
  const stored = localStorage.getItem(RECENT_ENVIRONMENTS_KEY)
  if (!stored) return []
  try {
    return JSON.parse(stored) as EnvironmentRef[]
  } catch {
    return []
  }
}

function writeRecentEnvironments(list: EnvironmentRef[]): void {
  localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify(list))
}

export interface RecentEnvironmentsState {
  recentEnvironments: EnvironmentRef[]
  /** Moves the Environment of a started run to the front of Recent. */
  recordRecent: (envId: string) => void
}

/** The stored Recent list, pruned only once `loaded`, so a failed read never wipes it. */
export function useRecentEnvironments(
  availableEnvironments: EnvironmentRef[],
  loaded: boolean,
): RecentEnvironmentsState {
  const [recentEnvironments, setRecentEnvironments] = useState(readRecentEnvironments)

  useEffect(() => {
    if (!loaded) return
    const availableIds = new Set(availableEnvironments.map((e) => e.id))
    setRecentEnvironments((prev) => {
      const valid = prev.filter((recent) => availableIds.has(recent.id))
      if (valid.length === prev.length) return prev
      writeRecentEnvironments(valid)
      return valid
    })
  }, [availableEnvironments, loaded])

  const recordRecent = useCallback(
    (envId: string) => {
      const env = availableEnvironments.find((e) => e.id === envId)
      if (!env) return
      setRecentEnvironments((prev) => {
        const updated = [{ id: env.id, name: env.name }, ...prev.filter((e) => e.id !== envId)].slice(
          0,
          MAX_RECENT_ENVIRONMENTS,
        )
        writeRecentEnvironments(updated)
        return updated
      })
    },
    [availableEnvironments],
  )

  return { recentEnvironments, recordRecent }
}

export interface EnvironmentSelectState {
  environments: EnvironmentRef[]
  recentEnvironments: EnvironmentRef[]
  /** Null while the list does not hold the picked one. */
  selectedEnvironmentId: string | null
  /** Sets the selection only: a pick is no use of an Environment until its run starts. */
  selectEnvironment: (envId: string | null) => void
  /** Sets the selection a dialog opens with, such as a Re-run's Environment. */
  presetEnvironment: (envId: string | null) => void
  /** Puts the Environment of a run that started at the top of Recent. */
  recordRecent: (envId: string) => void
}

export function useEnvironmentSelect(environments: EnvironmentRef[]): EnvironmentSelectState {
  const [pickedId, setSelectedEnvironmentId] = useState<string | null>(null)
  // A pick that the list no longer holds, or does not hold yet, is none.
  const selectedEnvironmentId = environments.some((env) => env.id === pickedId) ? pickedId : null
  // A dialog cannot tell an unread list from an answer, so only the Workbench prunes.
  const { recentEnvironments: stored, recordRecent } = useRecentEnvironments(environments, false)
  // Only environments that still exist show, under their current names.
  const recentEnvironments = useMemo(() => {
    const byId = new Map(environments.map((env) => [env.id, env]))
    return stored.flatMap((recent) => {
      const env = byId.get(recent.id)
      return env ? [{ id: env.id, name: env.name }] : []
    })
  }, [stored, environments])

  return {
    environments,
    recentEnvironments,
    selectedEnvironmentId,
    selectEnvironment: setSelectedEnvironmentId,
    presetEnvironment: setSelectedEnvironmentId,
    recordRecent,
  }
}
