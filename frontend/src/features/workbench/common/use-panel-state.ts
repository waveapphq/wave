/**
 * Panel State Hook - Console and Variable Manager panel collapse/expand state
 *
 * Manages the collapsible state for the console and variable manager panels,
 * syncing with ResizablePanel imperative handles.
 */

import { useCallback, useRef } from 'react'
import { type PanelImperativeHandle } from 'react-resizable-panels'
import { useSessionLayoutState } from '@/hooks/use-session-layout-state'

/** The Variable Manager width a new tab starts with, in pixels. */
export const VAR_MANAGER_DEFAULT_WIDTH = 320

/** The Console height before any drag, in pixels. */
const CONSOLE_DEFAULT_HEIGHT = 200

export interface PanelStateResult {
  // Console panel
  consolePanelRef: React.RefObject<PanelImperativeHandle | null>
  consoleCollapsed: boolean
  setConsoleCollapsed: (collapsed: boolean) => void
  handleConsoleCollapsedChange: (collapsed: boolean) => void
  /** The height the person gave the Console, kept for the browser session (SHELL-9). */
  consoleHeight: number
  setConsoleHeight: (height: number) => void

  // Variable manager panel
  varManagerPanelRef: React.RefObject<PanelImperativeHandle | null>
  varManagerCollapsed: boolean
  setVarManagerCollapsed: (collapsed: boolean) => void
  handleVarManagerCollapsedChange: (collapsed: boolean) => void
  /** The width the person gave the panel, kept for the browser session (SHELL-9). */
  varManagerWidth: number
  setVarManagerWidth: (width: number) => void
}

export function usePanelState(): PanelStateResult {
  // Console panel state, kept for the browser session (SHELL-9)
  const consolePanelRef = useRef<PanelImperativeHandle>(null)
  const [consoleCollapsed, setConsoleCollapsed] = useSessionLayoutState('workbench.console.collapsed', true)
  const [consoleHeight, setConsoleHeight] = useSessionLayoutState(
    'workbench.console.height',
    CONSOLE_DEFAULT_HEIGHT,
  )

  const handleConsoleCollapsedChange = useCallback(
    (collapsed: boolean) => {
      setConsoleCollapsed(collapsed)
      if (collapsed) {
        consolePanelRef.current?.collapse()
      } else {
        consolePanelRef.current?.resize(consoleHeight)
      }
    },
    [setConsoleCollapsed, consoleHeight],
  )

  // Variable manager panel state, kept for the browser session (SHELL-9)
  const varManagerPanelRef = useRef<PanelImperativeHandle>(null)
  const [varManagerCollapsed, setVarManagerCollapsed] = useSessionLayoutState(
    'workbench.variable-manager.collapsed',
    false,
  )
  const [varManagerWidth, setVarManagerWidth] = useSessionLayoutState(
    'workbench.variable-manager.width',
    VAR_MANAGER_DEFAULT_WIDTH,
  )

  const handleVarManagerCollapsedChange = useCallback(
    (collapsed: boolean) => {
      setVarManagerCollapsed(collapsed)
      if (collapsed) {
        varManagerPanelRef.current?.collapse()
      } else {
        varManagerPanelRef.current?.resize(varManagerWidth)
      }
    },
    [setVarManagerCollapsed, varManagerWidth],
  )

  return {
    consolePanelRef,
    consoleCollapsed,
    setConsoleCollapsed,
    handleConsoleCollapsedChange,
    consoleHeight,
    setConsoleHeight,
    varManagerPanelRef,
    varManagerCollapsed,
    setVarManagerCollapsed,
    handleVarManagerCollapsedChange,
    varManagerWidth,
    setVarManagerWidth,
  }
}
