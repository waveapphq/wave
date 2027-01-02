/**
 * Clearing the backend workbench session. The failure is reported where the
 * user is looking, and the caller learns the session is still there so a
 * gesture that depended on the clear can stop instead of presenting as done.
 */

import { workbenchApi, type WorkbenchResetChoices } from '@/features/workbench/api/workbench'
import { useWorkbenchSessionStore } from '@/features/workbench/stores/workbench-session-store'
import { useCanvasOptionsStore, type ResetChoices } from '@/features/workbench/stores/canvas-options-store'
import { useLogStore } from '@/features/workbench/stores/log-store'
import { alreadyReported } from '@/lib/already-reported'
import { toFailureDetail } from '@/lib/failure-detail'

/** Reports a failure to the user; the toast handle's `error` satisfies it. */
export type ReportSessionFailure = (message: string, title?: string) => void

const SESSION_FAILURE_TITLE = 'Session Not Cleared'

/** The choices as a request sends them. */
export function resetRequest(choices: ResetChoices): WorkbenchResetChoices {
  return {
    console_logs: choices.consoleLogs,
    variable_values: choices.variableValues,
    input_values: choices.inputValues,
    files: choices.files,
  }
}

/** Resolves true when the session is gone, false when it is still there; the chosen parts go with it, or all of them. */
export async function clearWorkbenchSession(report: ReportSessionFailure, choices?: ResetChoices): Promise<boolean> {
  try {
    await (choices ? workbenchApi.clearSession(resetRequest(choices)) : workbenchApi.clearSession())
    return true
  } catch (err) {
    report(
      `The workbench session is still open on the server: ${toFailureDetail(err).message}`,
      SESSION_FAILURE_TITLE,
    )
    return false
  }
}

/** Drops what the tab holds for the open canvas: its lines, options and choices. */
export function forgetCanvas(): void {
  useLogStore.getState().clearLogs()
  useCanvasOptionsStore.getState().clear()
}

const closeListeners = new Set<() => void>()

/** Calls `listener` each time an open Test or Function was closed; the result stops it. */
export function onCanvasClosed(listener: () => void): () => void {
  closeListeners.add(listener)
  return () => {
    closeListeners.delete(listener)
  }
}

/** Every way out of a canvas; false means nothing was cleared, and a watching tab clears only itself (REQ-5.2.1.23). */
export async function closeCanvas(report: ReportSessionFailure): Promise<boolean> {
  const { isWatching } = useWorkbenchSessionStore.getState()
  if (!isWatching && !(await clearWorkbenchSession(report))) return false
  forgetCanvas()
  closeListeners.forEach((listener) => listener())
  return true
}

/** The same step for a canvas left with no run: the server is asked only when a reset kept lines or files there. */
export function leaveIdleCanvas(report: ReportSessionFailure): void {
  const { keepsFiles, keepsLines } = useCanvasOptionsStore.getState()
  if (keepsFiles || keepsLines) closeCanvas(report).catch(alreadyReported)
  else forgetCanvas()
}
