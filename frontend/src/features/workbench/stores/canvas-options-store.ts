/** What the open canvas holds for itself, per tab, until it closes (REQ-3.2.1.2, REQ-4.7.17). */

import { useMemo } from 'react'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { LogLevel } from '@/lib/log-levels'
import type { ClearedConsole } from '@/types/console'
import {
  useWorkbenchDefaultsStore,
  type DisplayOptions,
  type RuntimeToggles,
  type WorkbenchDefaults,
} from '@/stores/workbench-defaults-store'

export interface RuntimeOptions extends RuntimeToggles {
  /** What the runs of the canvas write. */
  logLevel: LogLevel
}

/** What a reset clears beside the run state, which always goes. */
export interface ResetChoices {
  consoleLogs: boolean
  variableValues: boolean
  inputValues: boolean
  files: boolean
}

interface CanvasOptionsData {
  runtimeChanges: Partial<RuntimeOptions>
  displayChanges: Partial<DisplayOptions>
  /** The choices a run resets with without asking; null while it asks. */
  resetChoices: ResetChoices | null
  skipFileWindow: boolean
  clearedConsole: ClearedConsole | null
  /** The run that goes was started as Debug, so breakpoints reach it. */
  debugsRun: boolean
  /** A reset left the files of the last run for the next one. */
  keepsFiles: boolean
  /** A reset left the console's lines, which no run holds any more. */
  keepsLines: boolean
}

interface CanvasOptionsState extends CanvasOptionsData {
  setRuntimeOptions: (changes: Partial<RuntimeOptions>) => void
  setDisplayOptions: (changes: Partial<DisplayOptions>) => void
  restoreRuntimeOptions: () => void
  restoreDisplayOptions: () => void
  setResetChoices: (choices: ResetChoices) => void
  setSkipFileWindow: (skip: boolean) => void
  setClearedConsole: (cleared: ClearedConsole | null) => void
  setDebugsRun: (debugs: boolean) => void
  /** What a reset left behind for the next run. */
  setKept: (kept: { keepsFiles: boolean; keepsLines: boolean }) => void
  /** Forgets all of it. */
  clear: () => void
}

const UNTOUCHED: CanvasOptionsData = {
  runtimeChanges: {},
  displayChanges: {},
  resetChoices: null,
  skipFileWindow: false,
  clearedConsole: null,
  debugsRun: false,
  keepsFiles: false,
  keepsLines: false,
}

export const useCanvasOptionsStore = create<CanvasOptionsState>()(
  persist(
    (set) => ({
      ...UNTOUCHED,
      setRuntimeOptions: (changes) => set((state) => ({ runtimeChanges: { ...state.runtimeChanges, ...changes } })),
      setDisplayOptions: (changes) => set((state) => ({ displayChanges: { ...state.displayChanges, ...changes } })),
      restoreRuntimeOptions: () => set({ runtimeChanges: {} }),
      restoreDisplayOptions: () => set({ displayChanges: {} }),
      setResetChoices: (choices) => set({ resetChoices: choices }),
      setSkipFileWindow: (skip) => set({ skipFileWindow: skip }),
      setClearedConsole: (cleared) => set({ clearedConsole: cleared }),
      setDebugsRun: (debugs) => set({ debugsRun: debugs }),
      setKept: (kept) => set(kept),
      clear: () => set(UNTOUCHED),
    }),
    {
      name: 'wave-canvas-options',
      storage: createJSONStorage(() => sessionStorage),
      partialize: (state) =>
        Object.fromEntries(
          (Object.keys(UNTOUCHED) as (keyof CanvasOptionsData)[]).map((key) => [key, state[key]]),
        ) as unknown as CanvasOptionsData,
    },
  ),
)

function runtimeDefaultsOf(defaults: Pick<WorkbenchDefaults, 'runLogLevel' | 'runtimeOptions'>): RuntimeOptions {
  return { logLevel: defaults.runLogLevel, ...defaults.runtimeOptions }
}

/** The runtime options of the open canvas: what was changed by hand, else the default. */
export function readRuntimeOptions(): RuntimeOptions {
  return {
    ...runtimeDefaultsOf(useWorkbenchDefaultsStore.getState()),
    ...useCanvasOptionsStore.getState().runtimeChanges,
  }
}

export function readDisplayOptions(): DisplayOptions {
  return { ...useWorkbenchDefaultsStore.getState().console, ...useCanvasOptionsStore.getState().displayChanges }
}

export function useRuntimeOptions(): { options: RuntimeOptions; defaults: RuntimeOptions } {
  const runLogLevel = useWorkbenchDefaultsStore((state) => state.runLogLevel)
  const runtimeOptions = useWorkbenchDefaultsStore((state) => state.runtimeOptions)
  const changes = useCanvasOptionsStore((state) => state.runtimeChanges)
  return useMemo(() => {
    const defaults = runtimeDefaultsOf({ runLogLevel, runtimeOptions })
    return { options: { ...defaults, ...changes }, defaults }
  }, [runLogLevel, runtimeOptions, changes])
}

/** What `before` holds apart from `now`. */
function changedFrom<T extends object>(before: T, now: T): Partial<T> {
  return Object.fromEntries(Object.entries(before).filter(([key, value]) => now[key as keyof T] !== value)) as Partial<T>
}

/** Keeps the options the open canvas had before its defaults changed. */
export function keepCanvasOptions(runtime: RuntimeOptions, display: DisplayOptions): void {
  const { setRuntimeOptions, setDisplayOptions } = useCanvasOptionsStore.getState()
  setRuntimeOptions(changedFrom(runtime, readRuntimeOptions()))
  setDisplayOptions(changedFrom(display, readDisplayOptions()))
}

/** True when an option stands apart from its default. */
export function differs<T extends object>(options: T, defaults: T): boolean {
  return (Object.keys(defaults) as (keyof T)[]).some((key) => options[key] !== defaults[key])
}
