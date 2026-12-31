/** Whether any run goes, asked of the server at once and then every 1.5 seconds (REQ-5.2.1.28). */

import { useCallback, useState } from 'react'
import { fetchRunInProgress } from '@/features/executions/api/executions'
import { useVisiblePoll } from '@/hooks/use-visible-poll'

const READ_INTERVAL_MS = 1500

export interface RunInProgressState {
  /** The last answer; false before the first one, so nothing is held back by a read that failed. */
  inProgress: boolean
  /** A refused start said that a run goes, which the next read keeps or takes back. */
  reportInProgress: () => void
}

export function useRunInProgress(enabled: boolean): RunInProgressState {
  const [inProgress, setInProgress] = useState(false)
  const read = useCallback(async (signal: AbortSignal) => {
    const answer = await fetchRunInProgress()
    if (!signal.aborted) setInProgress(answer)
  }, [])
  useVisiblePoll(read, { intervalMs: READ_INTERVAL_MS, immediate: true, enabled })
  const reportInProgress = useCallback(() => setInProgress(true), [])
  return { inProgress, reportInProgress }
}
