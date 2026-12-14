/** A page area split by a drag handle, with a collapsible Console below whose height is kept (SHELL-9). */

import { type ReactNode, useState } from 'react'
import { type PanelImperativeHandle } from 'react-resizable-panels'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { useKeptPanelSize } from '@/hooks/use-kept-panel-size'

const COLLAPSED_SIZE = 48
const MIN_SIZE = 100

interface ConsoleSplitProps {
  panelId: string
  handleId: string
  panelRef: React.RefObject<PanelImperativeHandle | null>
  collapsed: boolean
  /** Called when a resize opens or closes the Console. */
  onCollapsedChange: (collapsed: boolean) => void
  /** The kept height in pixels; undefined before any drag. */
  height: number | undefined
  /** The size to open at while no height is kept. */
  defaultSize: number | string
  onKeepHeight: (height: number) => void
  consoleContent: ReactNode
  children: ReactNode
}

export function ConsoleSplit({
  panelId,
  handleId,
  panelRef,
  collapsed,
  onCollapsedChange,
  height,
  defaultSize,
  onKeepHeight,
  consoleContent,
  children,
}: Readonly<ConsoleSplitProps>) {
  // Read once at mount: a changed defaultSize makes the panel register again, which ends a drag.
  const [startSize] = useState(() => (collapsed ? COLLAPSED_SIZE : (height ?? defaultSize)))
  const keptSize = useKeptPanelSize({
    panelId,
    panelRef,
    orientation: 'vertical',
    minSize: MIN_SIZE,
    size: collapsed ? COLLAPSED_SIZE : height,
    onKeep: onKeepHeight,
  })

  return (
    <ResizablePanelGroup orientation="vertical" {...keptSize.groupProps}>
      <ResizablePanel minSize="30%">{children}</ResizablePanel>
      <ResizableHandle
        orientation="vertical"
        id={handleId}
        aria-label="Resize Console"
        {...keptSize.handleProps}
        style={collapsed ? { display: 'none' } : undefined}
      />
      <ResizablePanel
        id={panelId}
        panelRef={panelRef}
        collapsible
        collapsedSize={COLLAPSED_SIZE}
        defaultSize={startSize}
        minSize={MIN_SIZE}
        maxSize="60%"
        onResize={(panelSize, _id, prevPanelSize) => {
          if (prevPanelSize === undefined) return
          // While the area changes, the panel briefly reads its old share of the new area.
          if (keptSize.followArea()) return
          const nowCollapsed = panelSize.inPixels <= COLLAPSED_SIZE
          if (nowCollapsed !== collapsed) onCollapsedChange(nowCollapsed)
        }}
      >
        {consoleContent}
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}
