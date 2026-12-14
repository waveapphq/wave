/**
 * WorkbenchShell - shared layout for live and history modes.
 *
 * Owns only the layout: the outer `workbench-page` div, the action-bar
 * row, the breadcrumb bar, the palette strip, the canvas area, and the
 * two collapsible `ResizablePanel`s (console and variable manager). It
 * has no mode knowledge; it takes ReactNode slots and renders them.
 * `renderConsole` and `renderVariableManager` are render-props because
 * the shell owns `usePanelState` and threads `collapsed` /
 * `onCollapsedChange` into the collapsible-aware wrappers.
 *
 * Live wrappers live in `features/workbench/live/*`; history wrappers
 * live in `features/workbench/history/*`. Each mode's container composes
 * its wrappers and hands them to this shell.
 */

import { type ReactNode, useState } from 'react'
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable'
import { usePanelState } from '@/features/workbench/common/use-panel-state'
import { useKeptPanelSize } from '@/hooks/use-kept-panel-size'

const CONSOLE_PANEL_ID = 'workbench-console-panel'
const CONSOLE_COLLAPSED_SIZE = 48
const CONSOLE_MIN_SIZE = 100

const VAR_MANAGER_PANEL_ID = 'workbench-variable-manager-panel'
const VAR_MANAGER_COLLAPSED_SIZE = 64
const VAR_MANAGER_MIN_SIZE = 240
// The panel library snaps a size below this halfway point to collapsed, and one above it to the minimum.
const VAR_MANAGER_COLLAPSE_POINT = (VAR_MANAGER_COLLAPSED_SIZE + VAR_MANAGER_MIN_SIZE) / 2

export interface PanelSlotProps {
  collapsed: boolean
  onCollapsedChange: (collapsed: boolean) => void
}

export interface WorkbenchShellProps {
  /** Tagged on the outer div for diagnostics and test assertions. */
  mode?: 'live' | 'history'
  actionBar: ReactNode
  breadcrumbBar: ReactNode
  /** Session-ownership mirror banner strip, below the breadcrumb bar. */
  mirrorBanner?: ReactNode
  palette: ReactNode
  canvas: ReactNode
  renderConsole: (slot: PanelSlotProps) => ReactNode
  renderVariableManager: (slot: PanelSlotProps) => ReactNode
}

export function WorkbenchShell({
  mode = 'live',
  actionBar,
  breadcrumbBar,
  mirrorBanner,
  palette,
  canvas,
  renderConsole,
  renderVariableManager,
}: Readonly<WorkbenchShellProps>): ReactNode {
  const {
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
  } = usePanelState()
  // Read once at mount: a changed defaultSize makes the panel register again, which ends a drag.
  const [consoleStartSize] = useState(() => (consoleCollapsed ? CONSOLE_COLLAPSED_SIZE : consoleHeight))
  const [varManagerStartSize] = useState(() =>
    varManagerCollapsed ? VAR_MANAGER_COLLAPSED_SIZE : varManagerWidth,
  )
  const consoleSize = useKeptPanelSize({
    panelId: CONSOLE_PANEL_ID,
    panelRef: consolePanelRef,
    orientation: 'vertical',
    minSize: CONSOLE_MIN_SIZE,
    size: consoleHeight,
    onKeep: setConsoleHeight,
  })
  const varManagerSize = useKeptPanelSize({
    panelId: VAR_MANAGER_PANEL_ID,
    panelRef: varManagerPanelRef,
    orientation: 'horizontal',
    minSize: VAR_MANAGER_MIN_SIZE,
    size: varManagerWidth,
    onKeep: setVarManagerWidth,
  })

  return (
    <div
      data-testid="workbench-page"
      data-mode={mode}
      className="flex h-full flex-col"
    >
      <div data-testid="canvas-action-bar" className="contents">
        {actionBar}
      </div>
      {breadcrumbBar}
      {mirrorBanner}
      <div data-testid="canvas-main-content" className="flex flex-1 overflow-hidden">
        <div data-testid="palette-panel" className="contents">
          {palette}
        </div>
        <ResizablePanelGroup orientation="horizontal" {...varManagerSize.groupProps}>
          <ResizablePanel minSize="30%">
            <ResizablePanelGroup orientation="vertical" {...consoleSize.groupProps}>
              <ResizablePanel minSize="30%">
                <div className="relative h-full">{canvas}</div>
              </ResizablePanel>
              <ResizableHandle
                orientation="vertical"
                id="console-resize-handle"
                {...consoleSize.handleProps}
                style={consoleCollapsed ? { display: 'none' } : undefined}
              />
              <ResizablePanel
                id={CONSOLE_PANEL_ID}
                panelRef={consolePanelRef}
                collapsible
                collapsedSize={CONSOLE_COLLAPSED_SIZE}
                defaultSize={consoleStartSize}
                minSize={CONSOLE_MIN_SIZE}
                maxSize="60%"
                onResize={(panelSize, _id, prevPanelSize) => {
                  if (prevPanelSize === undefined) return
                  if (!consoleCollapsed) consoleSize.followArea()
                  const collapsed = panelSize.inPixels <= CONSOLE_COLLAPSED_SIZE
                  if (collapsed !== consoleCollapsed) setConsoleCollapsed(collapsed)
                }}
              >
                {renderConsole({
                  collapsed: consoleCollapsed,
                  onCollapsedChange: handleConsoleCollapsedChange,
                })}
              </ResizablePanel>
            </ResizablePanelGroup>
          </ResizablePanel>
          <ResizableHandle
            id="variable-manager-resize-handle"
            {...varManagerSize.handleProps}
            style={varManagerCollapsed ? { display: 'none' } : undefined}
          />
          <ResizablePanel
            id={VAR_MANAGER_PANEL_ID}
            panelRef={varManagerPanelRef}
            className="min-w-0"
            collapsible
            collapsedSize={VAR_MANAGER_COLLAPSED_SIZE}
            defaultSize={varManagerStartSize}
            minSize={VAR_MANAGER_MIN_SIZE}
            maxSize="60%"
            onResize={(panelSize, _id, prevPanelSize) => {
              if (prevPanelSize === undefined) return
              if (!varManagerCollapsed) varManagerSize.followArea()
              // A collapsed panel briefly reads a few pixels wider while the Workbench resizes.
              const collapsed = panelSize.inPixels < VAR_MANAGER_COLLAPSE_POINT
              if (collapsed !== varManagerCollapsed) setVarManagerCollapsed(collapsed)
            }}
          >
            {renderVariableManager({
              collapsed: varManagerCollapsed,
              onCollapsedChange: handleVarManagerCollapsedChange,
            })}
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    </div>
  )
}
