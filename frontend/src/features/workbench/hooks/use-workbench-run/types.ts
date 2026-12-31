/**
 * useWorkbenchRun Types
 *
 * Type definitions for the workbench run hook, including public API types
 * and internal WebSocket event types.
 */

import type { MirroredRun } from '@/features/workbench/api/ownership'
import type { ResetChoices } from '@/features/workbench/stores/canvas-options-store'
import type { LogLevel } from '@/lib/log-levels'
import type { FunctionVariablesSeed } from '@/types/function-variables'

export interface DebugOptionsClient {
  pauseOnFirstBlock: boolean
  pauseOnErrors: boolean
}

// ===========================================================================
// Public Types
// ===========================================================================

export type WorkbenchStatus = 'idle' | 'running' | 'paused' | 'passed' | 'failed' | 'stopped' | 'skipped'

export interface CurrentBlock {
  blockId: string
  blockName: string
}

export interface Progress {
  current: number
  total: number
  percentage: number
}

export interface WorkbenchRunState {
  status: WorkbenchStatus
  sessionId: string | null
  testId: string | null
  websocketTopic: string | null
  currentBlock: CurrentBlock | null
  progress: Progress | null
  isRunning: boolean
  error: Error | null
  /** True once session recovery has completed (whether a session was found or not) */
  isSessionRecoveryComplete: boolean
  /** Set execution_id when the session represents a tracked execution; null for ephemeral runs. */
  executionId: string | null
  /** Parent execution id when this is a sequential suite/regression child;
   *  null for standalone test executions and ephemeral runs. The workbench
   *  breadcrumb uses this to reconstruct the Executions / Parent / Test path. */
  parentExecutionId: string | null
  /** Entity name resolved by the backend session (used by the viewer indicator
   *  so the display does not wait for frontend test-lifecycle hydration). */
  sessionTestName: string | null
  /** True while the viewer is waiting for the next sequential child session
   *  to appear on the backend (between one test terminating and the driver
   *  spawning the next). UI uses this to render a subtle overlay instead of
   *  flashing an empty canvas for fast-completing tests. */
  isTransitioningToNextChild: boolean
  /** True while the run shown was started outside the Workbench, a watched one included; its files stay with it. */
  isTrackedRun: boolean
  /** True from a repeat started in the block editor until that block pauses
   *  again or the session ends (PYRUN-21). */
  runBusy: boolean
}

export type StartRunParams = {
  testId: string
  environmentId: string
  /** CANVAS-72: Runtime skip - flat list of node IDs to skip */
  skippedNodeIds?: string[]
  /** Drilled-in Run/Debug Scope: invoke a single Function in isolation. */
  scopeMode?: 'function'
  scopedFunctionNodeId?: string
  /** Function instance ids from the Test canvas to the canvas that holds the run's target. */
  functionPath?: string[]
  /** Run-current: in-memory dirty body to execute instead of the on-disk test. */
  workflow?: { nodes: unknown[]; edges: unknown[] }
  /** Run-current: in-memory variables overriding the persisted ones. */
  variables?: Record<string, unknown>
  /** Current values staged for Function instances, each under its instance path (REQ-3.2.1.6). */
  function_variables?: FunctionVariablesSeed[]
  /** The pause options a plain Run takes; none pauses it when absent. */
  debugOptions?: DebugOptionsClient
  /** What the run writes, where the canvas changed it. */
  logLevel?: LogLevel
  /** What the earlier runs lose in the same request. */
  reset?: ResetChoices
}

export type StartDebugRunParams = StartRunParams & {
  breakpoints: string[]
  debugOptions: DebugOptionsClient
  /** Started as Debug; the ad-hoc plain Runs that share this start leave it out. */
  debugsRun?: boolean
  /** Ad-hoc Run/Debug from Here: engine entry-point override. Mutually exclusive with singleNodeId. */
  startNodeId?: string
  /** Ad-hoc Run/Debug Current: bound traversal to the target node's structural sub-tree. */
  singleNodeId?: string
  /** The singleNodeId block runs the editor's unsaved draft; the run gate holds to that block (PYRUN-21). */
  blockDraft?: boolean
}

/** Standalone library-View run: a Function executed in isolation (no parent
 *  Test). Exactly one of version / draft drives the run body. */
export interface StandaloneRunParams {
  functionId: string
  version: string | null
  draft: Record<string, unknown> | null
  environmentId: string
  debug?: { breakpoints: string[]; options?: { pause_on_first_block: boolean; pause_on_errors: boolean } }
  /** Started as Debug; a plain Run leaves it out. */
  debugsRun?: boolean
  logLevel?: LogLevel
  reset?: ResetChoices
  /** The Current values set before the run (FNCFG-8). */
  variables?: Record<string, unknown>
  /** The Current values of Function instances nested in the run (REQ-3.2.1.6). */
  function_variables?: FunctionVariablesSeed[]
}

export interface WorkbenchRunActions {
  startRun: (params: StartRunParams) => Promise<void>
  startDebugRun: (params: StartDebugRunParams) => Promise<void>
  runStandaloneFunction: (params: StandaloneRunParams) => Promise<void>
  stopRun: () => Promise<void>
  continueExecution: () => Promise<void>
  skipBlockAtPause: () => Promise<void>
  stepOver: () => Promise<void>
  stepInto: () => Promise<void>
  repeatStep: () => Promise<void>
  /** PYRUN-21: repeat the block the session is paused on with one unsaved
   *  parameter value; does nothing unless paused at that block. */
  repeatBlockDraft: (nodeId: string, parameter: string, value: unknown) => Promise<void>
  /** PYRUN-21: true while the run state allows a draft run of that block. */
  canRunBlockDraft: (nodeId: string) => boolean
  updateBreakpoints: (nodeIds: string[]) => Promise<void>
  updateSkippedNodes: (skippedNodeIds: string[]) => Promise<void>
  /** Clears the chosen parts of the earlier runs, or, without choices, everything the closed canvas held. */
  reset: (choices?: ResetChoices) => void
  registerVariableHandler: (handler: ((payload: unknown) => void) | null) => void
  /** Called at the end of a run started outside the Workbench, in a tab that then goes to its results (REQ-3.2.1.1). */
  registerTrackedTerminalHandler: (handler: ((executionId: string) => void) | null) => void
  /** Run-mirror: follow the announced run from its true state to its end. */
  attachToAnnouncedRun: (run: MirroredRun) => Promise<void>
  /** Run-mirror: stop listening to the announced run; once it is announced no more (`announceEnded`), read the end this page has not seen. */
  detachFromAnnouncedRun: (announceEnded?: boolean) => void
}

export type UseWorkbenchRunReturn = WorkbenchRunState & WorkbenchRunActions

// ===========================================================================
// Internal WebSocket Event Types
// ===========================================================================

export interface BlockStatusChangedEvent {
  type: 'block_status_changed'
  block_id: string
  block_name: string
  status: string
  progress?: { current: number; total: number; percentage: number }
}

export interface ExecutionCompletedEvent {
  type: 'execution_completed'
  status: 'passed' | 'failed' | 'stopped' | 'skipped'
  error?: string
  /** WAVE shut down under the run; the server wrote the line that says so. */
  interrupted?: boolean
}

export interface ExecutionPausedEvent {
  type: 'execution_paused'
  reason: string
  block_id: string
  block_name: string
}

export interface DebugBreakpointHitEvent {
  type: 'debug_breakpoint_hit'
  node_id: string
  node_name: string
  reason: 'breakpoint' | 'first_block' | 'error'
  exception_class: string | null
  exception_message: string | null
}

/** The lanes the flow took from one block in its current pass. */
export interface LanesTakenEvent {
  type: 'lanes_taken'
  block_id: string
  lanes: string[]
}

export type WorkbenchEvent =
  | BlockStatusChangedEvent
  | LanesTakenEvent
  | ExecutionCompletedEvent
  | ExecutionPausedEvent
  | DebugBreakpointHitEvent

// ===========================================================================
// Helpers
// ===========================================================================

export function isRunningStatus(status: WorkbenchStatus): boolean {
  return status === 'running' || status === 'paused'
}
