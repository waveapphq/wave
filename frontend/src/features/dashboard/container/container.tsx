/**
 * Dashboard Container
 *
 * Owns auto-refresh for the Dashboard through the shared 5 s poll.
 */

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { DashboardPage as DashboardPageComponent } from '@/features/dashboard/page'
import type { DashboardData } from '@/features/dashboard/page'
import { fetchDashboard } from '@/features/dashboard/api/dashboard'
import type { LiveStatus } from '@/features/dashboard/components/last-updated-indicator'
import { POLL_INTERVAL_MS, useVisiblePoll } from '@/hooks/use-visible-poll'

export function DashboardContainer(): ReactNode {
  const navigate = useNavigate()
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [liveStatus, setLiveStatus] = useState<LiveStatus>('live')
  const initialLoadDoneRef = useRef(false)

  const tick = useCallback(async (signal: AbortSignal): Promise<void> => {
    // Flips the pill as soon as a request stalls past the interval, before the abort surfaces.
    const watchdog = globalThis.setTimeout(() => {
      if (!signal.aborted) setLiveStatus('reconnecting')
    }, POLL_INTERVAL_MS)
    try {
      const nextData = await fetchDashboard({ timeout: POLL_INTERVAL_MS })
      if (signal.aborted) return
      setData(nextData)
      setLiveStatus('live')
      if (!initialLoadDoneRef.current) {
        initialLoadDoneRef.current = true
        setLoading(false)
        setError(null)
      }
    } catch (err) {
      if (signal.aborted) return
      // Only the first read's failure is a page error; later ones keep the last good data.
      if (!initialLoadDoneRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to load dashboard')
        setLoading(false)
        initialLoadDoneRef.current = true
        return
      }
      setLiveStatus('reconnecting')
    } finally {
      globalThis.clearTimeout(watchdog)
    }
  }, [])

  const isVisible = useVisiblePoll(tick, { immediate: true, enabled: error === null })

  const handleRetry = useCallback(() => {
    initialLoadDoneRef.current = false
    setError(null)
    setLoading(true)
  }, [])

  const handleNavigate = useCallback(
    (path: string) => {
      void navigate(path)
    },
    [navigate]
  )

  return (
    <DashboardPageComponent
      data={data ?? undefined}
      loading={loading}
      error={error ?? undefined}
      onRetry={handleRetry}
      onNavigate={handleNavigate}
      liveStatus={isVisible ? liveStatus : 'paused'}
    />
  )
}
