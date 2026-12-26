/** The selection mode of a list: on while rows can be ticked; leaving it clears the ticks. */

import { useCallback, useState, type Dispatch, type SetStateAction } from 'react'

export interface SelectionMode {
  selectionModeActive: boolean
  setSelectionModeActive: Dispatch<SetStateAction<boolean>>
  handleEnterSelectionMode: () => void
  handleExitSelectionMode: () => void
}

export function useSelectionMode(clearSelection: () => void): SelectionMode {
  const [selectionModeActive, setSelectionModeActive] = useState(false)

  const handleEnterSelectionMode = useCallback(() => setSelectionModeActive(true), [])

  const handleExitSelectionMode = useCallback(() => {
    setSelectionModeActive(false)
    clearSelection()
  }, [clearSelection])

  return { selectionModeActive, setSelectionModeActive, handleEnterSelectionMode, handleExitSelectionMode }
}
