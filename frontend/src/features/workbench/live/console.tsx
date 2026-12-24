/** The console of the open canvas; the shell's panel state drives its collapse. */

import { ConsolePanel } from '@/features/workbench/common/console/console-panel'
import type { PanelSlotProps } from '@/features/workbench/common/shell'

export interface LiveConsoleProps extends PanelSlotProps {
  sessionId?: string | null
  /** The open Test or Function, which names the downloads. */
  name?: string | null
}

export function LiveConsole({
  sessionId,
  name,
  collapsed,
  onCollapsedChange,
}: Readonly<LiveConsoleProps>) {
  return (
    <ConsolePanel
      sessionId={sessionId}
      name={name}
      collapsed={collapsed}
      onCollapsedChange={onCollapsedChange}
    />
  )
}
