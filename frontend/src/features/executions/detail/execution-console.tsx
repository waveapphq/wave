/** The console of the Execution page; the execution id doubles as the session id of the log topic `log:{execution_id}`. */

import { useEffect } from 'react'
import { ConsolePanel } from '@/features/workbench/common/console/console-panel'
import { EXECUTION_CONSOLE } from '@/features/workbench/common/console/console-surface'
import { useExecutionLogStore } from '@/features/workbench/stores/log-store'

export interface ExecutionConsoleProps {
  executionId: string
  /** The execution's name, which names the downloads. */
  name?: string
  testId?: string
  collapsed: boolean
  onCollapsedChange: (collapsed: boolean) => void
}

export function ExecutionConsole({
  executionId,
  name,
  testId,
  collapsed,
  onCollapsedChange,
}: Readonly<ExecutionConsoleProps>) {
  // Each run starts with its own empty console, and leaving the page ends it.
  useEffect(
    () => () => {
      const lines = useExecutionLogStore.getState()
      lines.clearLogs()
      lines.setMinLevel('DEBUG')
      lines.setSessionId(null)
    },
    [executionId],
  )

  return (
    <div data-testid={testId} className="h-full">
      <ConsolePanel
        key={executionId}
        sessionId={executionId}
        name={name}
        surface={EXECUTION_CONSOLE}
        collapsed={collapsed}
        onCollapsedChange={onCollapsedChange}
      />
    </div>
  )
}
