/** Layout choices of one Block's settings window, kept per Block for the browser session (REQ-5.2.1.50). */

import { createContext, use } from 'react'
import { useSessionLayoutState } from '@/hooks/use-session-layout-state'

/** The Block whose settings window is open around; null outside one. */
export const BlockLayoutContext = createContext<string | null>(null)

export function useBlockLayoutState<T>(name: string, defaultValue: T): [T, (next: T) => void] {
  const blockId = use(BlockLayoutContext)
  return useSessionLayoutState(blockId === null ? null : `block.${blockId}.${name}`, defaultValue)
}
