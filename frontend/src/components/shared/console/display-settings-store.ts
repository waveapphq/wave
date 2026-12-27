/** The console display settings this browser keeps: the Source width and a report's Logs panel columns (REQ-3.4.2.7, RVIEW-9). */

import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { DisplaySettings } from '@/types/console'

export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  showTimestamps: true,
  showLevel: true,
  showSource: true,
  sourceWidth: 20,
  showSystemLogs: true,
  fontSize: 12,
}

type KeptSettings = Pick<DisplaySettings, 'showTimestamps' | 'showLevel' | 'showSource' | 'sourceWidth'>

interface DisplaySettingsStore {
  settings: KeptSettings
  updateSettings: (changes: Partial<KeptSettings>) => void
}

/** The kept settings of a stored payload; what else it holds is not read. */
function keptSettings(stored: Partial<KeptSettings> | undefined): KeptSettings {
  const { showTimestamps, showLevel, showSource, sourceWidth } = { ...DEFAULT_DISPLAY_SETTINGS, ...stored }
  return { showTimestamps, showLevel, showSource, sourceWidth }
}

export const useDisplaySettingsStore = create<DisplaySettingsStore>()(
  persist(
    (set) => ({
      settings: keptSettings(undefined),

      updateSettings: (changes) => {
        set((state) => ({ settings: { ...state.settings, ...changes } }))
      },
    }),
    {
      name: 'wave-console-display-settings',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ settings: state.settings }),
      merge: (persistedState, currentState) => ({
        ...currentState,
        settings: keptSettings((persistedState as Partial<DisplaySettingsStore> | undefined)?.settings),
      }),
    }
  )
)
