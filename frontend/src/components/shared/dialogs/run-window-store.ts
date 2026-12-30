/** The Environment column's width in the Run window, kept for the browser session (REQ-5.2.1.50). */

import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

interface RunWindowState {
  /** Undefined until the line between the columns was moved. */
  environmentWidth?: number
  setEnvironmentWidth: (width: number) => void
}

export const useRunWindowStore = create<RunWindowState>()(
  persist(
    (set) => ({
      environmentWidth: undefined,
      setEnvironmentWidth: (width) => set({ environmentWidth: width }),
    }),
    { name: 'wave-run-window', storage: createJSONStorage(() => sessionStorage) },
  ),
)
