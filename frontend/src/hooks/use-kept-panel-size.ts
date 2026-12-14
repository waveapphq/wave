/** Panel size kept for the browser session (SHELL-9); only the person's drag or arrow key writes it. */

import { useRef } from 'react'
import { type Layout, type PanelImperativeHandle } from 'react-resizable-panels'

interface KeptPanelSizeOptions {
  /** The ID of the panel, which names its share in the group's layout. */
  panelId: string
  panelRef: React.RefObject<PanelImperativeHandle | null>
  orientation: 'horizontal' | 'vertical'
  minSize: number
  /** The size to show in pixels; undefined while the panel keeps its share of the area. */
  size: number | undefined
  onKeep: (size: number) => void
}

export interface KeptPanelSize {
  groupProps: {
    elementRef: React.RefObject<HTMLDivElement | null>
    onLayoutChange: (layout: Layout) => void
  }
  handleProps: {
    elementRef: React.RefObject<HTMLDivElement | null>
    onKeyDownCapture: () => void
    onKeyDown: () => void
  }
  /** Call on each size report: a changed area brings the size back; true when it did. */
  followArea: () => boolean
}

export function useKeptPanelSize({
  panelId,
  panelRef,
  orientation,
  minSize,
  size,
  onKeep,
}: KeptPanelSizeOptions): KeptPanelSize {
  const groupElementRef = useRef<HTMLDivElement>(null)
  const handleElementRef = useRef<HTMLDivElement>(null)
  const keyPressedRef = useRef(false)
  const shownAreaRef = useRef(0)

  // The panels share the group's size without its handle.
  const readArea = () => {
    const side = orientation === 'horizontal' ? 'offsetWidth' : 'offsetHeight'
    return (groupElementRef.current?.[side] ?? 0) - (handleElementRef.current?.[side] ?? 0)
  }

  const isDragged = () => handleElementRef.current?.dataset.separator === 'active'

  return {
    groupProps: {
      elementRef: groupElementRef,
      onLayoutChange: (layout) => {
        if (!isDragged() && !keyPressedRef.current) return
        const pixels = Math.round((layout[panelId]! / 100) * readArea())
        if (pixels >= minSize) onKeep(pixels)
      },
    },
    handleProps: {
      elementRef: handleElementRef,
      onKeyDownCapture: () => {
        keyPressedRef.current = true
      },
      onKeyDown: () => {
        keyPressedRef.current = false
      },
    },
    followArea: () => {
      const area = readArea()
      if (area === shownAreaRef.current) return false
      shownAreaRef.current = area
      if (size === undefined || isDragged()) return false
      panelRef.current?.resize(size)
      return true
    },
  }
}
