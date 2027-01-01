/**
 * useRunMirror - follows the announced run in the Workbench (REQ-5.2.7.15).
 *
 * A run is shown to its real end, whoever holds the session.
 */

import { useEffect, useRef } from 'react'
import type { MirroredRun } from '@/features/workbench/api/ownership'
import { openEntityId } from '@/features/workbench/lib/workbench-place'
import { useLogStore } from '@/features/workbench/stores/log-store'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

export interface UseRunMirrorDeps {
  /** The announced run from the ownership slot, or null. */
  run: MirroredRun | null
  /** Whether this tab is a read-only mirror of the draft. */
  isMirroring: boolean
  /** True while the watcher browses freely; a browsing tab never attaches. */
  browsingAway?: boolean
  /** Nobody holds the session. */
  isHolderGone?: boolean
  /** The session of the run this tab shows, its own or one it follows already. */
  localSessionId: string | null
  /** The execution this tab came to follow, which it shows over any open Test. */
  followRun?: string | null
  /** Follow the announced run (converge test, read, listen). */
  attach: (run: MirroredRun) => void
  /** Leave the attached run; `announceEnded` once the run is no longer announced. */
  detach: (announceEnded: boolean) => void
}

export interface UseRunMirrorResult {
  /** The run this WATCHER is mirroring; null for a holder tab or when idle. */
  mirroredRun: MirroredRun | null
}

/** The run this effect follows, and whether it began to: a run already shown here only has to be left. */
interface Followed {
  sessionId: string
  attached: boolean
  /** The holder went during it, so whoever holds next changes nothing here either. */
  outlivesHolder?: boolean
}

export function useRunMirror({
  run,
  isMirroring,
  browsingAway = false,
  isHolderGone = false,
  localSessionId,
  followRun = null,
  attach,
  detach,
}: UseRunMirrorDeps): UseRunMirrorResult {
  const openId = useWorkflowStore(openEntityId)
  const followedRef = useRef<Followed | null>(null)
  // Left by browsing away: the page may still show it, but listens no more.
  const leftRef = useRef<string | null>(null)
  const attachRef = useRef(attach)
  attachRef.current = attach
  const detachRef = useRef(detach)
  detachRef.current = detach

  const isWatching = isMirroring && !browsingAway
  const isOpenHere = run !== null && (run.testId === openId || (followRun !== null && run.executionId === followRun))
  const isLeft = browsingAway && !isHolderGone && !followedRef.current?.outlivesHolder
  const goesOn = run !== null && !isLeft && followedRef.current?.sessionId === run.sessionId
  const target = run !== null && (isWatching || goesOn || (!isMirroring && isOpenHere)) ? run : null
  const targetSessionId = target?.sessionId ?? null

  useEffect(() => {
    const followed = followedRef.current
    if (target === null) {
      followedRef.current = null
      if (followed === null) return
      const announceEnded = run === null
      if (!announceEnded) leftRef.current = followed.sessionId
      // The end of a run this tab showed on its own comes to it on its own.
      if (followed.attached || !announceEnded) detachRef.current(announceEnded)
      return
    }
    if (followed !== null) detachRef.current(false)
    const isShown = localSessionId === target.sessionId && leftRef.current !== target.sessionId
    leftRef.current = null
    followedRef.current = { sessionId: target.sessionId, attached: !isShown }
    if (isShown) return
    const logStore = useLogStore.getState()
    // A tab that loaded into the run is already bound to it and holds its
    // backlog; clearing is only for switching away from another session.
    if (logStore.sessionId !== target.sessionId) {
      logStore.clearLogs()
      logStore.setSessionId(target.sessionId)
    }
    attachRef.current(target)
    // Keyed on the id: a run announced again arrives as a fresh object.
  }, [targetSessionId])

  useEffect(() => {
    if (browsingAway && isHolderGone && followedRef.current !== null) followedRef.current.outlivesHolder = true
  }, [browsingAway, isHolderGone])

  useEffect(
    () => () => {
      if (followedRef.current !== null) {
        detachRef.current(false)
        followedRef.current = null
      }
    },
    [],
  )

  return { mirroredRun: isWatching && run != null ? run : null }
}
