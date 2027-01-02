/** Current bound profile names by id; an unreadable profile keeps its stored name (REQ-5.2.7.6). */

import { useEffect, useMemo, useState } from 'react'
import { fetchProfile } from '@/features/profiles/api/crud'

const NO_NAMES: ReadonlyMap<string, string> = new Map()

export function useCurrentProfileNames(profileIds: readonly string[]): ReadonlyMap<string, string> {
  // One key per set of ids, so a new array holding the same ids reads nothing again.
  const key = useMemo(() => [...new Set(profileIds)].sort((a, b) => a.localeCompare(b)).join('\n'), [profileIds])
  const [read, setRead] = useState<{ key: string; names: ReadonlyMap<string, string> }>({ key: '', names: NO_NAMES })

  useEffect(() => {
    if (key === '') return
    let current = true
    const names = new Map<string, string>()
    for (const id of key.split('\n')) {
      fetchProfile(id).then(
        (profile) => {
          if (!current) return
          names.set(id, profile.name)
          setRead({ key, names: new Map(names) })
        },
        () => {
          // A profile that cannot be read keeps the name its binding stored.
        },
      )
    }
    return () => {
      current = false
    }
  }, [key])

  return read.key === key ? read.names : NO_NAMES
}

/** A bound profile's name: its current one when read, else the name the binding stored. */
export function boundProfileName(
  names: ReadonlyMap<string, string>,
  binding: { profileId: string; profileName?: string },
): string {
  return names.get(binding.profileId) ?? binding.profileName ?? ''
}
