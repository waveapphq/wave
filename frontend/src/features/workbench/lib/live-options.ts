/** Log Level and Pause on Errors count at once for a run that goes; the other options from the next run (REQ-3.2.1.2). */

import { workbenchApi } from '@/features/workbench/api/workbench'
import type { ReportSessionFailure } from '@/features/workbench/lib/clear-session'
import { readRuntimeOptions, type RuntimeOptions } from '@/features/workbench/stores/canvas-options-store'
import { toFailureDetail } from '@/lib/failure-detail'

/** Sends the changed ones to the run; the canvas keeps the choice, so a refused one is reported by what the run does instead. */
export function pushRuntimeOptions(
  sessionId: string,
  changes: Partial<RuntimeOptions>,
  report: ReportSessionFailure,
): void {
  const push = (label: string, call: Promise<unknown>) => {
    call.catch((err: unknown) => {
      report(`The run keeps the previous setting: ${toFailureDetail(err).message}`, `${label} Not Applied`)
    })
  }
  if (changes.logLevel !== undefined) push('Log Level', workbenchApi.updateLogLevel(sessionId, changes.logLevel))
  if (changes.pauseOnErrors !== undefined) {
    push('Pause on Errors', workbenchApi.updateDebugOptions(sessionId, { pause_on_errors: changes.pauseOnErrors }))
  }
}

/** Brings a run of the open canvas that goes in line with options that changed since `before`. */
export async function pushToLiveRun(before: RuntimeOptions, report: ReportSessionFailure): Promise<void> {
  const { logLevel, pauseOnErrors } = readRuntimeOptions()
  const changes: Partial<RuntimeOptions> = {
    ...(logLevel !== before.logLevel && { logLevel }),
    ...(pauseOnErrors !== before.pauseOnErrors && { pauseOnErrors }),
  }
  if (Object.keys(changes).length === 0) return
  const session = await workbenchApi.getCurrentSession()
  // A run started outside the Workbench keeps the options it started with.
  if (!session || session.execution_id || session.parent_execution_id) return
  if (session.status === 'running' || session.status === 'paused') pushRuntimeOptions(session.session_id, changes, report)
}
