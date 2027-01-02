/** Carries what a part of the page shows over to its next mount when the page content is built anew after an outage. */

import { useEffect, useRef } from 'react'
import { useConnectionMonitor } from '@/services/connection-monitor'

/** Holds the value between the two mounts; one per part, outside of React. */
export interface RebuildSlot<T> {
  kept: T | null
}

const currentEpoch = (): number => useConnectionMonitor.getState().dataEpoch

/** `read` gives what to keep, null for nothing; `restore` gets it in the first effect of the next mount. No slot keeps nothing. */
export function useKeptOverRebuild<T>(
  slot: RebuildSlot<T> | null,
  read: () => T | null,
  restore: (kept: T) => void,
): void {
  const readRef = useRef(read)
  readRef.current = read
  const restoreRef = useRef(restore)
  restoreRef.current = restore

  useEffect(() => {
    if (slot === null) return
    const { kept } = slot
    slot.kept = null
    if (kept !== null) restoreRef.current(kept)
    const epoch = currentEpoch()
    return () => {
      // Leaving the page is no rebuild: the next visit starts from the server.
      if (currentEpoch() !== epoch) slot.kept = readRef.current()
    }
  }, [slot])
}
