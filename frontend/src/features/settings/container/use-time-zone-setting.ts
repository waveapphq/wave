/** Settings > General > Time Zone: how this browser shows timestamps, staged until Save; no server read. */

import { useCallback, useEffect, useMemo } from 'react'
import type { LocalPageState } from '@/features/settings/components/general-page'
import { useStagedFields } from '@/features/settings/container/use-staged-fields'
import { alreadyReported } from '@/features/workbench/lib/already-reported'
import type { TimezoneMode } from '@/lib/timestamp-format'
import { useTimezoneStore } from '@/stores/timezone-store'

export interface UseTimeZoneSettingResult extends LocalPageState {
  timezone: TimezoneMode
  stage: (mode: TimezoneMode) => void
}

const takeStaged = (_saved: { timezone: TimezoneMode }, staged: { timezone: TimezoneMode }) => staged.timezone
const setTimezone = (mode: TimezoneMode): Promise<void> => {
  useTimezoneStore.getState().setMode(mode)
  return Promise.resolve()
}

export function useTimeZoneSetting(): UseTimeZoneSettingResult {
  const savedMode = useTimezoneStore((state) => state.mode)
  useEffect(() => {
    useTimezoneStore.getState().initializeFromStorage()
  }, [])

  const saved = useMemo(() => ({ timezone: savedMode }), [savedMode])
  const { staged, dirty, saving, stage, cancel, save } = useStagedFields({
    saved,
    toUpdate: takeStaged,
    send: setTimezone,
    failureTitle: 'Could Not Save Time Zone',
  })

  return {
    status: 'loaded',
    // The browser holds the value from the start, so there is always one staged.
    timezone: staged!.timezone,
    dirty,
    saving,
    stage: useCallback((mode: TimezoneMode) => stage('timezone', mode), [stage]),
    cancel,
    save: () => {
      save().catch(alreadyReported)
    },
  }
}
