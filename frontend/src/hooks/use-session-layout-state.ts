/**
 * One layout choice kept for the browser session (SHELL-9).
 */

import { useCallback, useState } from 'react'

import { useLayoutSessionStore } from '@/stores/layout-session-store'

/** With a null key the choice lasts only while its control is shown. */
export function useSessionLayoutState<T>(key: string | null, defaultValue: T): [T, (next: T) => void] {
  const [shown, setShown] = useState(defaultValue)
  const stored = useLayoutSessionStore((state) => (key === null ? undefined : state.values[key]))
  const setValue = useLayoutSessionStore((state) => state.setValue)
  const keep = useCallback((next: T) => setValue(key as string, next), [key, setValue])
  if (key === null) return [shown, setShown]
  return [stored === undefined ? defaultValue : (stored as T), keep]
}
