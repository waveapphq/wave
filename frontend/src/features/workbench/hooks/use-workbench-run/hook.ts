/**
 * useWorkbenchRun Hook - V-CANVAS-14 / REQ-3.2.1.1
 *
 * Hook for managing ephemeral Workbench test execution.
 *
 * Key WAVE-specific behaviors:
 * - Ephemeral runs use session_id (NOT execution_id)
 * - WebSocket topic format: workbench:{session_id}
 * - Run warnings shown as toasts (they never block execution)
 * - Toast notifications for user feedback
 * - State transitions: idle → running → paused/passed/failed/stopped
 */

import { startTransition, useState, useCallback, useContext, useEffect, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import type { MirroredRun } from '@/features/workbench/api/ownership'
import { workbenchApi, type WorkbenchDebugOptions, type WorkbenchRunResponse, type WorkbenchSessionResponse } from '@/features/workbench/api/workbench'
import { randomUUID } from '@/lib/uuid'
import { getSessionId } from '@/lib/session-identity'
import { runFunctionStandalone } from '@/features/functions/api/functions-api'
import { apiClient } from '@/lib/api'
import { useWebSocketStore } from '@/features/workbench/stores/websocket-store'
import { useExecutionStore } from '@/features/workbench/stores/execution-store'
import { useCanvasOptionsStore, type ResetChoices } from '@/features/workbench/stores/canvas-options-store'
import { useLogStore } from '@/features/workbench/stores/log-store'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { useToast } from '@/components/ui/toast'
import type { Subscription } from '@/services/websocket-client/types'
import type {
  DebugOptionsClient,
  WorkbenchStatus,
  CurrentBlock,
  Progress,
  StartRunParams,
  StartDebugRunParams,
  StandaloneRunParams,
  UseWorkbenchRunReturn,
  WorkbenchEvent,
  ExecutionCompletedEvent,
} from './types'
import { isRunningStatus } from './types'
import {
  followRun,
  hydrateWorkbenchSession,
  isOverStatus,
  releaseSubscriptions,
  showEndedSession,
  useSessionRecovery,
  useSkipMarksPersistence,
  type FollowedRun,
  type SessionEnd,
  type ShowSessionDeps,
} from './session-recovery'
import { useKeptOverRebuild, type RebuildSlot } from '@/features/workbench/hooks/use-kept-over-rebuild'
import { WorkbenchRunSharedContext } from './shared-context'
import { usePageBlock } from '@/hooks/use-page-block'
import { toFailureDetail } from '@/lib/failure-detail'
import { runBlockingRead } from '@/hooks/use-blocking-reads'
import { clearWorkbenchSession, forgetCanvas, onCanvasClosed, resetRequest } from '@/features/workbench/lib/clear-session'
import { alreadyReported } from '@/lib/already-reported'
import { RUN_NOT_STARTED_TITLE } from '@/hooks/use-failure-toast'
import { fetchExecution } from '@/features/executions/api/executions'
import { fetchTest } from '@/features/tests/api/crud'
import { isTestNotFound, reportOpenTestNotFound } from '@/features/workbench/stores/deleted-test-store'
import { openEntityId } from '@/features/workbench/lib/workbench-place'
import { missingPicks } from '@/components/shared/dialogs/no-longer-available-dialog'

const ANNOUNCED_RUN_LABEL = 'announced run'
const NEXT_TEST_LABEL = 'the next Test of this run'
const NEXT_TEST_POLL_MS = 150
/** Reads of the session that fail in a row, about three seconds of them, before the page is blocked. */
const NEXT_TEST_FAILED_READS = 20
/** A first connection that takes longer leaves the page with what it can read. */
const CONNECTION_WAIT_MS = 5000

/** The line of a run a restart of WAVE cut off, as the server writes it when it still can. */
const RESTART_LINE = 'WAVE run was interrupted (backend restart). Workflow is stopped'

/** The run a page shows, as an outage that takes the page content leaves it. */
interface ShownRun {
  status: WorkbenchStatus
  sessionId: string
  testId: string | null
  testName: string | null
  currentBlock: CurrentBlock | null
  progress: Progress | null
  executionId: string | null
  parentExecutionId: string | null
  isTracked: boolean
  trackedId: string | null
  parentId: string | null
  storeExecutionId: string | null
  watched: MirroredRun | null
  leadsToResults: boolean
  wasInterrupted: boolean
}

const shownRunSlot: RebuildSlot<ShownRun> = { kept: null }

const SECOND_RUN_REFUSAL = 'Another run is in progress.'

const ignore = () => {}

/** Writes the line a restart leaves in the Console, unless the server still wrote it itself. */
function noteRestartLine(): void {
  const { entries, noteRestart } = useLogStore.getState()
  const last = entries.at(-1)
  // The place Clear console left is one of a log the server no longer has.
  const { clearedConsole, setClearedConsole } = useCanvasOptionsStore.getState()
  if (clearedConsole) setClearedConsole({ ...clearedConsole, place: 0, errors: 0 })
  if (last?.message === RESTART_LINE) {
    noteRestart()
    return
  }
  // Never before a held line, whatever the clocks of the two machines say.
  const time = Math.max(Date.now(), last ? Date.parse(last.timestamp) : 0)
  noteRestart({
    id: randomUUID(),
    timestamp: new Date(time).toISOString(),
    level: 'ERROR',
    source: 'SYSTEM',
    message: RESTART_LINE,
  })
}

function debugOptionsRequest(options: DebugOptionsClient): WorkbenchDebugOptions {
  return { pause_on_first_block: options.pauseOnFirstBlock, pause_on_errors: options.pauseOnErrors }
}

/** The server's refusal of a second run of the same person (REQ-5.2.7.10). */
function isSecondRunRefusal(err: unknown): boolean {
  const { status, message } = err as Error & { status?: number }
  return status === 409 && message === SECOND_RUN_REFUSAL
}

// Block statuses that end a repeat at a pause.
const REPEAT_END_STATUSES: ReadonlySet<string> = new Set(['passed', 'failed', 'warning'])

// Internal helper: keeps a status value and a ref mirror in lockstep so
// synchronous guards (skippedNodeIds subscriber, terminal handler) can
// observe the new status before React commits the state update. Also mirrors
// the status into the workflow store so the undo/redo gate sees it.
function useStatusWithRef(
  initial: WorkbenchStatus,
): [WorkbenchStatus, (next: WorkbenchStatus) => void, RefObject<WorkbenchStatus>] {
  const [status, setStatus] = useState<WorkbenchStatus>(initial)
  const statusRef = useRef<WorkbenchStatus>(initial)
  const commitStatus = useCallback((next: WorkbenchStatus) => {
    statusRef.current = next
    setStatus(next)
    useWorkflowStore.getState().setExecutionStatus(next)
  }, [])
  return [status, commitStatus, statusRef]
}

// Writes the ref beside the state, so event handlers and polling never read a stale session id.
function useSessionId(
  sessionIdRef: RefObject<string | null>,
): [string | null, (next: string | null) => void] {
  const [sessionId, setSessionId] = useState<string | null>(null)
  const commitSessionId = useCallback((next: string | null) => {
    sessionIdRef.current = next
    setSessionId(next)
  }, [sessionIdRef])
  return [sessionId, commitSessionId]
}

export interface UseWorkbenchRunOptions {
  /** Called with the Environment of each run this page started. */
  onRunStarted?: (environmentId: string) => void
  /** Called in place of the message when a run is refused because its Environment was deleted. */
  onEnvironmentGone?: (environmentId: string) => void
  /** The execution this tab came to follow, whose results page it goes to at the end (REQ-3.2.1.1). */
  followRun?: string | null
  /** The Test or library Function the address names, which opens before anything the session holds. */
  addressedId?: string | null
  /** The tab watches the session's holder, so what it clears is its own alone. */
  isWatching?: boolean
}

export function useWorkbenchRun({
  onRunStarted,
  onEnvironmentGone,
  followRun: cameToFollow = null,
  addressedId = null,
  isWatching = false,
}: UseWorkbenchRunOptions = {}): UseWorkbenchRunReturn {
  // When a parent has already provided a shared instance, every hook
  // declared below still runs (rules of hooks), but the side effects
  // (session recovery + WS subscriptions) skip work and we return the
  // shared value instead of the local state. This keeps the live
  // workbench to a single set of effects across the container + the
  // breadcrumb subtree.
  const shared = useContext(WorkbenchRunSharedContext)
  const skipEffects = shared !== null
  // Wrapper `setStatus` mirrors updates into `statusRef` synchronously.
  // Guards that fire inside synchronous code paths - e.g. the
  // skippedNodeIds subscriber triggered by `workflowStore.reset()` in
  // the terminal handler - must see the terminal status before React
  // commits its state update, otherwise they POST to a finished (or
  // already-cleared) backend session.
  const [status, setStatus, statusRef] = useStatusWithRef('idle')
  const sessionIdRef = useRef<string | null>(null)
  const [sessionId, setSessionId] = useSessionId(sessionIdRef)
  const [testId, setTestId] = useState<string | null>(null)
  const [websocketTopic, setWebsocketTopic] = useState<string | null>(null)
  const [currentBlock, setCurrentBlock] = useState<CurrentBlock | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [error, setError] = useState<Error | null>(null)
  // Track when session recovery has completed (whether session found or not)
  const [isSessionRecoveryComplete, setIsSessionRecoveryComplete] = useState(false)
  // Set execution_id when this session represents a tracked execution.
  const [executionId, setExecutionId] = useState<string | null>(null)
  // Parent execution id when this session is a sequential suite/regression child.
  const [parentExecutionId, setParentExecutionId] = useState<string | null>(null)
  const [sessionTestName, setSessionTestName] = useState<string | null>(null)
  const [isTrackedRun, setIsTrackedRun] = useState(false)

  // Refs
  const onRunStartedRef = useRef(onRunStarted)
  onRunStartedRef.current = onRunStarted
  const onEnvironmentGoneRef = useRef(onEnvironmentGone)
  onEnvironmentGoneRef.current = onEnvironmentGone
  const cameToFollowRef = useRef(cameToFollow)
  cameToFollowRef.current = cameToFollow
  // The end of the run shown leads this tab to its results page.
  const leadsToResultsRef = useRef(false)
  const followedRef = useRef<FollowedRun | null>(null)
  // A run this tab starts is not on the server yet, so a connection that comes back has nothing to ask.
  const isStartingRef = useRef(false)
  const missedWhileStartingRef = useRef(false)
  // The server said that it shuts down, so the next one counts its lines anew.
  const wasInterruptedRef = useRef(false)
  const subscriptionRef = useRef<Subscription | null>(null)
  const variableSubscriptionRef = useRef<Subscription | null>(null)
  // Callback ref for forwarding variable events to useVariableUpdates
  const variableHandlerRef = useRef<((payload: unknown) => void) | null>(null)
  // Track current block ID for use in event handlers (avoids stale closure)
  const currentBlockIdRef = useRef<string | null>(null)
  // Handler invoked on terminal events for tracked sessions.
  const trackedTerminalHandlerRef = useRef<((executionId: string) => void) | null>(null)
  // Track tracked-session executionId in a ref for use in event handlers.
  const executionIdTrackedRef = useRef<string | null>(null)
  // Track the parent execution id for sequential suite/regression children.
  // Set from session.parent_execution_id during recovery or when a new
  // child session is picked up mid-run. Drives the "follow next child"
  // path instead of the "redirect to detail view" path on terminal.
  const parentExecutionIdRef = useRef<string | null>(null)
  // What the run shown, or on its way here, is a run of.
  const runEntityRef = useRef<string | null>(null)
  // A watched run names no execution in the breadcrumb.
  const watchedRunRef = useRef<MirroredRun | null>(null)
  // True while we are polling for the next sequential child session.
  // Canvas consumers read this to render a subtle "Loading next test…"
  // overlay instead of flashing an empty canvas.
  const [isTransitioningToNextChild, setIsTransitioningToNextChild] = useState(false)
  // PYRUN-21: a repeat started from the block editor is still in flight.
  const [runBusy, setRunBusy] = useState(false)
  // Resolvers waiting for the next pause or terminal event of this session.
  const draftWaitersRef = useRef<(() => void)[]>([])
  // The Block a script editor Run repeats at a pause, while that repeat runs.
  const repeatingNodeRef = useRef<string | null>(null)
  // Callback ref: invoked when a sequential child terminates and we need to
  // poll the backend for the next child session. Defined later in the hook
  // and read through a ref so the WebSocket handler doesn't close over stale
  // dependencies.
  const followNextSequentialChildRef = useRef<
    ((parentId: string, previousSessionId: string | null) => void) | null
  >(null)
  // True while the active session is an ad-hoc run (Run/Debug Current,
  // Run/Debug from Here). Drives the per-block completion toast that
  // distinguishes ad-hoc runs from full-test runs.
  const adhocRunRef = useRef(false)
  // Most recent block_status_changed name; used as the human-readable
  // anchor for the ad-hoc completion toast since the terminal event
  // carries no block reference of its own.
  const lastTargetedBlockNameRef = useRef<string | null>(null)

  // External hooks
  // subscribeAsync waits for the server's confirmation before proceeding
  const { subscribeAsync, connect, isConnected } = useWebSocketStore()
  const isConnectedRef = useRef(isConnected)
  isConnectedRef.current = isConnected
  const connectionWaitersRef = useRef<Array<() => void>>([])
  const toast = useToast()
  const { blockPage, clearPageBlock } = usePageBlock()
  // The wait for the next Test that is on; a new one, a Reset or leaving the page ends it.
  const followRef = useRef<object | null>(null)
  const stopFollowing = useCallback(() => {
    followRef.current = null
    setIsTransitioningToNextChild(false)
    clearPageBlock(NEXT_TEST_LABEL)
  }, [clearPageBlock])

  // Execution store - V-CANVAS-04: Update block states for visual feedback on canvas
  const startStoreExecution = useExecutionStore((state) => state.startExecution)
  const updateBlockExecution = useExecutionStore((state) => state.updateBlockExecution)
  const completeStoreExecution = useExecutionStore((state) => state.completeExecution)
  const clearExecution = useExecutionStore((state) => state.clearExecution)
  const stopRunningBlocks = useExecutionStore((state) => state.stopRunningBlocks)
  const dropRunningBlocks = useExecutionStore((state) => state.dropRunningBlocks)
  const executionIdRef = useRef<string | null>(null)

  // Derived state
  const isRunning = isRunningStatus(status)

  // Forgets which run the page shows; its Block states are the caller's.
  const forgetSession = useCallback(() => {
    setStatus('idle')
    setSessionId(null)
    setTestId(null)
    setWebsocketTopic(null)
    setCurrentBlock(null)
    setProgress(null)
    setExecutionId(null)
    setParentExecutionId(null)
    setIsTrackedRun(false)
  }, [setStatus])

  // ===========================================================================
  // WebSocket Event Handler
  // ===========================================================================

  // Emit the per-block completion toast for an ad-hoc run (Run/Debug Current
  // or Run/Debug from Here). No-op when the active session is a full run.
  const emitAdHocCompletionToast = useCallback(
    (status: 'passed' | 'failed' | 'stopped' | 'skipped', error: string | undefined) => {
      if (!adhocRunRef.current) return
      const blockName = lastTargetedBlockNameRef.current ?? 'Block'
      if (status === 'passed') {
        toast.success(`Block '${blockName}' ran successfully`)
      } else if (status === 'failed') {
        const detail = error ? `: ${error}` : ''
        toast.error(`Block '${blockName}' failed${detail}`)
      }
      adhocRunRef.current = false
      lastTargetedBlockNameRef.current = null
    },
    [toast],
  )

  // Release every pending block-editor Run wait; each caller re-checks the
  // state it was waiting for.
  const resolveDraftWaiters = useCallback(() => {
    const pending = draftWaitersRef.current
    draftWaitersRef.current = []
    for (const resolve of pending) resolve()
  }, [])

  // The terminal event: release the waits, finish the run in the store, then follow, redirect or stay.
  const handleExecutionCompleted = useCallback((event: ExecutionCompletedEvent) => {
    setStatus(event.status)
    resolveDraftWaiters()
    // Clear the paused-node marker on any terminal transition so the
    // amber halo doesn't stick around after Stop / passed / failed.
    useWorkflowStore.getState().setPausedNodeId(null)

    // Capture the ad-hoc flag BEFORE the toast helper resets it - we
    // need it to decide whether to roll the parent execution's terminal
    // state forward. Ad-hoc runs only re-execute a subset of the test;
    // the full-test pass/fail recorded by the previous run still stands.
    const wasAdHoc = adhocRunRef.current
    emitAdHocCompletionToast(event.status, event.error)

    // V-CANVAS-04: Complete execution in store
    if (executionIdRef.current && !wasAdHoc) {
      // When stopped, mark the current running/paused block as stopped.
      // Prefer the workflow store's pausedNodeId when the session ended
      // from a paused state - currentBlockIdRef is now also aligned with
      // it (see debug_breakpoint_hit handler below).
      const pausedId = useWorkflowStore.getState().pausedNodeId
      const stoppedBlockId = pausedId ?? currentBlockIdRef.current
      if (event.status === 'stopped') {
        if (stoppedBlockId) updateBlockExecution(executionIdRef.current, stoppedBlockId, { status: 'stopped' })
        // The others of a Parallel, and every Block a tab only knows from its read.
        stopRunningBlocks(executionIdRef.current)
      }
      const completionStatusMap: Record<string, string> = { passed: 'success', skipped: 'skipped' }
      const storeStatus = (completionStatusMap[event.status] ?? event.status) as 'success' | 'failed' | 'stopped' | 'skipped'
      completeStoreExecution(executionIdRef.current, storeStatus)
    }

    // Only a tab that came for the run goes to its results; every other tab keeps the result on the canvas.
    if (event.interrupted) return
    if (parentExecutionIdRef.current) {
      const parentId = parentExecutionIdRef.current
      const previousSessionId = sessionIdRef.current
      followNextSequentialChildRef.current?.(parentId, previousSessionId)
    } else if (executionIdTrackedRef.current && leadsToResultsRef.current) {
      const trackedId = executionIdTrackedRef.current
      trackedTerminalHandlerRef.current?.(trackedId)
      executionIdTrackedRef.current = null
      forgetSession()
    }
  }, [setStatus, updateBlockExecution, stopRunningBlocks, completeStoreExecution, emitAdHocCompletionToast, resolveDraftWaiters, forgetSession])

  const handleWebSocketEvent = useCallback((payload: unknown) => {
    const event = payload as WorkbenchEvent

    switch (event.type) {
      case 'block_status_changed': {
        const { progress: eventProgress } = event
        // A transition: the page re-renders once per burst, so the verdict is never queued behind it (REQ-3.2.2.15).
        startTransition(() => {
          setCurrentBlock({
            blockId: event.block_id,
            blockName: event.block_name,
          })
          if (eventProgress) {
            setProgress({
              current: eventProgress.current,
              total: eventProgress.total,
              percentage: eventProgress.percentage,
            })
          }
        })
        // Track current block ID for use when execution is stopped
        currentBlockIdRef.current = event.block_id
        lastTargetedBlockNameRef.current = event.block_name

        // V-CANVAS-04: Update execution store for canvas visual feedback
        if (executionIdRef.current) {
          // Map workbench status to execution store status
          const blockStatusMap: Record<string, string> = { passed: 'success', warning: 'warning', running: 'running' }
          const storeStatus = (blockStatusMap[event.status] ?? event.status) as 'pending' | 'running' | 'success' | 'failed' | 'warning' | 'skipped' | 'stopped'
          updateBlockExecution(executionIdRef.current, event.block_id, {
            status: storeStatus,
          })
        }
        // REQ-3.2.1.4: the repeated Block's own verdict ends the repeat.
        if (event.block_id === repeatingNodeRef.current && REPEAT_END_STATUSES.has(event.status)) {
          resolveDraftWaiters()
        }
        break
      }

      case 'lanes_taken':
        if (executionIdRef.current) {
          updateBlockExecution(executionIdRef.current, event.block_id, { lanes: event.lanes })
        }
        break

      case 'execution_completed':
        if (event.interrupted) wasInterruptedRef.current = true
        handleExecutionCompleted(event)
        break

      case 'execution_paused':
        setStatus('paused')
        setCurrentBlock({
          blockId: event.block_id,
          blockName: event.block_name,
        })
        break

      case 'debug_breakpoint_hit':
        setStatus('paused')
        setCurrentBlock({
          blockId: event.node_id,
          blockName: event.node_name,
        })
        // Update the ref so a subsequent Stop marks the PAUSED node as
        // stopped, not the previous-completed block. The engine pauses
        // BEFORE ``_start_block_execution`` fires, so no block_status_changed
        // was emitted for this node - the ref would otherwise stay stale.
        currentBlockIdRef.current = event.node_id
        useWorkflowStore.getState().setPausedNodeId(event.node_id)
        resolveDraftWaiters()
        break
    }
  }, [updateBlockExecution, handleExecutionCompleted, resolveDraftWaiters])

  // Forward variable events to the registered handler (useVariableUpdates)
  const handleVariableEvent = useCallback((payload: unknown) => {
    variableHandlerRef.current?.(payload)
  }, [])

  // Following a run (REQ-5.2.7.15)

  const stopListening = useCallback(() => {
    followedRef.current?.stop()
    followedRef.current = null
    releaseSubscriptions({ subscriptionRef, variableSubscriptionRef })
  }, [])

  const connected = useCallback(async () => {
    if (isConnectedRef.current) return
    try {
      await connect()
    } catch {
      return
    }
    // Another part of the page may be connecting already, which `connect` does not wait for.
    if (isConnectedRef.current) return
    await new Promise<void>((resolve) => {
      connectionWaitersRef.current.push(resolve)
      setTimeout(resolve, CONNECTION_WAIT_MS)
    })
  }, [connect])

  /** Paints a session as it was read. */
  const paint = useCallback((session: WorkbenchSessionResponse) => {
    const watched = watchedRunRef.current?.sessionId === session.session_id
    const deps: ShowSessionDeps = {
      setSessionId,
      setTestId,
      setWebsocketTopic,
      setStatus,
      setCurrentBlock,
      setProgress,
      setExecutionId: watched ? ignore : setExecutionId,
      setParentExecutionId: watched ? ignore : setParentExecutionId,
      setSessionTestName,
      executionIdRef,
      executionIdTrackedRef,
      parentExecutionIdRef,
      startStoreExecution,
      updateBlockExecution,
      completeStoreExecution,
    }
    runEntityRef.current = session.test_id
    currentBlockIdRef.current = session.current_block?.block_id ?? null
    setIsTrackedRun(Boolean(session.execution_id ?? session.parent_execution_id))
    hydrateWorkbenchSession(deps, session)
  }, [setSessionId, setStatus, startStoreExecution, updateBlockExecution, completeStoreExecution])

  /** The same for a followed run, which can be over by the time it is read. */
  const show = useCallback((session: WorkbenchSessionResponse) => {
    paint(session)
    if (!isOverStatus(session.status)) return
    // The read holds the end of every Block, so none is left to mark.
    currentBlockIdRef.current = null
    useWorkflowStore.getState().setPausedNodeId(null)
    handleExecutionCompleted({ type: 'execution_completed', status: session.status as ExecutionCompletedEvent['status'] })
  }, [paint, handleExecutionCompleted])

  /** The end of a run the server no longer holds, whose last Blocks are therefore unknown. */
  const showEnd = useCallback((endedId: string, end: SessionEnd) => {
    const isRestart = end === 'restart'
    if (sessionIdRef.current !== endedId) {
      const watched = watchedRunRef.current
      // Nothing of the run was shown yet: an end WAVE knows is, a restart leaves the page as it is.
      if (isRestart || watched?.sessionId !== endedId) return
      setSessionId(endedId)
      setTestId(watched.testId)
      setSessionTestName(watched.testName)
      executionIdRef.current = startStoreExecution(watched.testId)
    }
    if (isRestart) noteRestartLine()
    const status = isRestart ? 'stopped' : (end as ExecutionCompletedEvent['status'])
    if (status !== 'stopped' && executionIdRef.current) dropRunningBlocks(executionIdRef.current)
    handleExecutionCompleted({ type: 'execution_completed', status, interrupted: isRestart })
  }, [setSessionId, startStoreExecution, dropRunningBlocks, handleExecutionCompleted])

  const followSession = useCallback((followedId: string): FollowedRun => {
    followedRef.current?.stop()
    const followed = followRun(
      {
        subscriptionRef,
        variableSubscriptionRef,
        connected,
        subscribeAsync,
        handleWebSocketEvent,
        handleVariableEvent,
        isOver: (id) => sessionIdRef.current === id && isOverStatus(statusRef.current),
        show,
        showEnd,
      },
      followedId,
    )
    followedRef.current = followed
    return followed
  }, [connected, subscribeAsync, handleWebSocketEvent, handleVariableEvent, statusRef, show, showEnd])

  /** Follows a run this page does not show yet; rejects when it cannot be read. */
  const followFromStart = useCallback(async ({ session_id: id, test_id: entity }: Pick<WorkbenchSessionResponse, 'session_id' | 'test_id'>) => {
    runEntityRef.current = entity
    const followed = followSession(id)
    await followed.listen()
    await followed.read()
  }, [followSession])

  /** Asks how the run on screen stands; settles after the first try, a failed one goes on by itself. */
  const askAfterRun = useCallback(async (): Promise<void> => {
    const shown = sessionIdRef.current
    if (shown === null || !isRunningStatus(statusRef.current)) return
    const followed = followedRef.current?.sessionId === shown ? followedRef.current : followSession(shown)
    await followed.readUntilKnown()
  }, [followSession, statusRef])

  // The Blocks and lines of a run outlive the page content in their stores, so its state goes with them (REQ-3.2.1.1).
  useKeptOverRebuild(
    skipEffects ? null : shownRunSlot,
    () =>
      sessionIdRef.current === null
        ? null
        : {
            status: statusRef.current,
            sessionId: sessionIdRef.current,
            testId: runEntityRef.current,
            testName: sessionTestName,
            currentBlock,
            progress,
            executionId,
            parentExecutionId,
            isTracked: isTrackedRun,
            trackedId: executionIdTrackedRef.current,
            parentId: parentExecutionIdRef.current,
            storeExecutionId: executionIdRef.current,
            watched: watchedRunRef.current,
            leadsToResults: leadsToResultsRef.current,
            wasInterrupted: wasInterruptedRef.current,
          },
    (run) => {
      setStatus(run.status)
      setSessionId(run.sessionId)
      setTestId(run.testId)
      setSessionTestName(run.testName)
      setWebsocketTopic(`workbench:${run.sessionId}`)
      setCurrentBlock(run.currentBlock)
      setProgress(run.progress)
      setExecutionId(run.executionId)
      setParentExecutionId(run.parentExecutionId)
      setIsTrackedRun(run.isTracked)
      runEntityRef.current = run.testId
      currentBlockIdRef.current = run.currentBlock?.blockId ?? null
      executionIdTrackedRef.current = run.trackedId
      parentExecutionIdRef.current = run.parentId
      executionIdRef.current = run.storeExecutionId
      watchedRunRef.current = run.watched
      leadsToResultsRef.current = run.leadsToResults
      wasInterruptedRef.current = run.wasInterrupted
    },
  )

  // A lost connection loses events, so the run on screen is read again once there is a new one (REQ-5.2.1.4).
  useEffect(() => {
    if (isConnected) {
      for (const resolve of connectionWaitersRef.current.splice(0)) resolve()
      if (wasInterruptedRef.current) {
        wasInterruptedRef.current = false
        // The Test of a Suite or Regression run ends with lines of its own; a run no longer shown gets none.
        if (sessionIdRef.current === null) useLogStore.getState().noteRestart()
        else noteRestartLine()
      }
    }
    if (skipEffects) return
    if (isStartingRef.current) {
      missedWhileStartingRef.current ||= !isConnected
      return
    }
    const shown = sessionIdRef.current
    if (shown === null || !isRunningStatus(statusRef.current)) return
    if (!isConnected) {
      stopListening()
      return
    }
    if (subscriptionRef.current !== null && !missedWhileStartingRef.current) return
    missedWhileStartingRef.current = false
    const followed = followSession(shown)
    followed.listen().then(followed.readUntilKnown).catch(alreadyReported)
    // Only a change of the connection counts; a render with new callbacks listens already.
  }, [isConnected, skipEffects])

  // Only the end of the parent execution leaves the page (REQ-5.2.1.22).
  const followNextSequentialChild = useCallback(
    (parentId: string, previousSessionId: string | null) => {
      const follow = {}
      followRef.current = follow
      const isFollowing = () => followRef.current === follow
      setIsTransitioningToNextChild(true)

      // Unsubscribe from the previous child's topics up front so stray
      // events from the terminating session don't leak into the next one.
      stopListening()

      const endOfParent = () => {
        stopFollowing()
        // A tab that took the session over keeps the last Test's result.
        if (!leadsToResultsRef.current) return
        trackedTerminalHandlerRef.current?.(parentId)
        executionIdTrackedRef.current = null
        parentExecutionIdRef.current = null
        forgetSession()
      }

      // One look at the run; it rejects when the session cannot be read.
      const look = async (): Promise<void> => {
        // A failed read of the parent says nothing about its end, so the wait goes on.
        const parent = await fetchExecution(parentId).catch(() => null)
        if (!isFollowing()) return
        if (parent?.success && parent.data && isOverStatus(parent.data.status)) {
          endOfParent()
          return
        }
        const session = await workbenchApi.getCurrentSession()
        if (!isFollowing()) return
        clearPageBlock(NEXT_TEST_LABEL)
        const isNext =
          session?.parent_execution_id === parentId &&
          session.session_id !== previousSessionId &&
          !isOverStatus(session.status)
        if (!isNext) return
        await followFromStart(session)
        if (isFollowing()) stopFollowing()
      }

      // The wait and Try Again share a look that is on its way.
      let looking: Promise<void> | null = null
      const lookOnce = () => {
        looking ??= look().finally(() => {
          looking = null
        })
        return looking
      }

      let failedInARow = 0
      const lookAfterWait = () => {
        if (!isFollowing()) return
        setTimeout(() => {
          if (!isFollowing()) return
          lookOnce().then(
            () => {
              failedInARow = 0
              lookAfterWait()
            },
            (error_: unknown) => {
              failedInARow += 1
              if (isFollowing() && failedInARow >= NEXT_TEST_FAILED_READS) {
                blockPage({ label: NEXT_TEST_LABEL, detail: toFailureDetail(error_), retry: lookOnce })
              }
              lookAfterWait()
            },
          )
        }, NEXT_TEST_POLL_MS)
      }
      lookAfterWait()
    },
    [
      blockPage,
      clearPageBlock,
      stopFollowing,
      stopListening,
      followFromStart,
      forgetSession,
    ],
  )

  // Store the latest follow-next callback in a ref so the WebSocket event
  // handler always invokes the freshest version.
  useEffect(() => {
    followNextSequentialChildRef.current = followNextSequentialChild
  }, [followNextSequentialChild])

  // A failed first read blocks the canvas, so a viewer never watches nothing with no reason given.
  const attachToAnnouncedRun = useCallback(async (run: MirroredRun) => {
    // The page may follow it already, since it opened during the run.
    if (followedRef.current?.sessionId === run.sessionId) return
    stopListening()
    watchedRunRef.current = run
    leadsToResultsRef.current = run.executionId !== null && run.executionId === cameToFollowRef.current
    await runBlockingRead(
      {
        label: ANNOUNCED_RUN_LABEL,
        run: async () => {
          await followFromStart({ session_id: run.sessionId, test_id: run.testId })
          clearPageBlock(ANNOUNCED_RUN_LABEL)
        },
      },
      blockPage,
    ).catch(alreadyReported)
  }, [stopListening, followFromStart, blockPage, clearPageBlock])

  // Run-mirror detach: painted states and console entries stay for late reading.
  const detachFromAnnouncedRun = useCallback((announceEnded = false) => {
    // The announcement can end before the run does, or before this page saw its end.
    if (announceEnded) askAfterRun().catch(alreadyReported)
    else stopListening()
  }, [askAfterRun, stopListening])

  // The controls of the run belong to whoever holds the session; a tab that took it over keeps the result (REQ-5.2.7.16).
  const isWatchingRef = useRef(isWatching)
  isWatchingRef.current = isWatching
  const wasWatchingRef = useRef(isWatching)
  useEffect(() => {
    if (wasWatchingRef.current && !isWatching) leadsToResultsRef.current = false
    wasWatchingRef.current = isWatching
  }, [isWatching])

  // Registration function exposed to useVariableUpdates
  const registerVariableHandler = useCallback(
    (handler: ((payload: unknown) => void) | null) => {
      variableHandlerRef.current = handler
    },
    [],
  )

  // ===========================================================================
  // Actions
  // ===========================================================================

  // Shared response handler for startRun / startDebugRun.
  const applyRunResponse = useCallback(
    (response: WorkbenchRunResponse, environmentId: string) => {
      onRunStartedRef.current?.(environmentId)
      isStartingRef.current = false
      const responseExecId = response.execution_id ?? null
      executionIdTrackedRef.current = responseExecId
      leadsToResultsRef.current = responseExecId !== null
      setIsTrackedRun(responseExecId !== null)
      setExecutionId(responseExecId)
      setSessionTestName(response.test_name ?? null)

      // The scoped-run advisory is the only warning a run carries.
      response.warnings.forEach((warning) => {
        toast.warning(warning.message, 'Scope Initialized')
      })
      if (missedWhileStartingRef.current && isConnectedRef.current) {
        missedWhileStartingRef.current = false
        const followed = followSession(response.session_id)
        followed.listen().then(followed.readUntilKnown).catch(alreadyReported)
      }
    },
    [toast, followSession]
  )

  /** Reports a refused button of the run on screen, unless the run turns out to be over, which the page then shows. */
  const reportRefusedAction = useCallback(
    async (err: unknown, title: string): Promise<void> => {
      const { status: code, message } = toFailureDetail(err)
      // A session that is gone answers 404; the execution of a run WAVE cut off refuses the Stop.
      const mayBeOver = code === 404 || (code !== undefined && executionIdTrackedRef.current !== null)
      if (mayBeOver) await askAfterRun()
      if (mayBeOver && !isRunningStatus(statusRef.current)) return
      toast.error(message, title)
    },
    [askAfterRun, statusRef, toast],
  )

  // A run start 404 can mean a missing environment, so a test read must 404 too (REQ-5.2.1.22).
  const handleRunFailure = useCallback(
    (err: unknown, environmentId: string, testId?: string) => {
      const apiError = err as Error
      setError(apiError)
      setStatus('idle')
      isStartingRef.current = false
      if (onEnvironmentGoneRef.current && missingPicks(err)?.environment) {
        onEnvironmentGoneRef.current(environmentId)
        return
      }
      if (testId === undefined || !isTestNotFound(err)) {
        toast.error(apiError.message, isSecondRunRefusal(err) ? RUN_NOT_STARTED_TITLE : 'Run Error')
        return
      }
      fetchTest(testId).then(
        () => toast.error(apiError.message, 'Run Error'),
        (readError: unknown) => {
          if (!reportOpenTestNotFound(readError)) toast.error(apiError.message, 'Run Error')
        },
      )
    },
    [toast]
  )

  // The lines a reset takes with the run it starts are the ones held when the run was asked for.
  const noteResetLines = useCallback((choices: ResetChoices | undefined): (() => void) => {
    if (!choices) return () => {}
    const { entries } = useLogStore.getState()
    const last = entries.at(-1)
    return () => {
      if (!choices.consoleLogs) return
      const cleared = { place: 0, errors: 0, until: last ? Date.parse(last.timestamp) : Number.NEGATIVE_INFINITY }
      useLogStore.getState().startOver(cleared)
      useCanvasOptionsStore.getState().setClearedConsole(cleared)
    }
  }, [])

  // Shared pre-run setup: connects WS, generates session id, subscribes.
  // Returns the generated session id so callers can pass it to the API.
  //
  // ``isAdHoc`` skips the ``startStoreExecution`` reset so the previous run's
  // per-block status badges remain visible on the canvas. Right-click ad-hoc
  // execution is an incremental dev tool - dropping the prior run's display
  // would force the user to re-run the upstream pipeline before testing a
  // single new block.
  const prepareRun = useCallback(
    async (testId: string, isAdHoc = false): Promise<string> => {
      stopFollowing()
      stopListening()
      watchedRunRef.current = null
      isStartingRef.current = true
      missedWhileStartingRef.current = false
      runEntityRef.current = testId
      // An execution of before is not what Stop ends now.
      executionIdTrackedRef.current = null
      parentExecutionIdRef.current = null
      if (!isConnected) {
        await connect()
      }

      // Run All / Debug All must be equivalent to Reset + Run on the
      // frontend: the backend always starts a full run from scratch, so
      // the panel must drop the prior run's runtime values too. We
      // achieve that by force-flushing the prior sessionId through
      // ``null`` between back-to-back full runs - that null transition
      // is the existing reset signal for ``useVariableUpdates``. Ad-hoc
      // runs skip this so they inherit the prior runtime values
      // (Run/Debug Current, Run/Debug from Here are incremental dev
      // tools by design).
      if (!isAdHoc && sessionIdRef.current !== null) {
        flushSync(() => {
          setSessionId(null)
        })
      }

      if (!isAdHoc || !executionIdRef.current) {
        const execId = startStoreExecution(testId)
        executionIdRef.current = execId
      }

      const newSessionId = randomUUID()
      const newWebsocketTopic = `workbench:${newSessionId}`

      setStatus('running')
      setSessionId(newSessionId)
      setTestId(testId)
      setWebsocketTopic(newWebsocketTopic)

      subscriptionRef.current = await subscribeAsync(newWebsocketTopic, handleWebSocketEvent)
      variableSubscriptionRef.current = await subscribeAsync(
        `variable:${newSessionId}`,
        handleVariableEvent,
      )

      return newSessionId
    },
    [subscribeAsync, handleWebSocketEvent, handleVariableEvent, isConnected, connect, startStoreExecution, stopFollowing, stopListening, setSessionId, setStatus]
  )

  const startRun = useCallback(
    async (params: StartRunParams) => {
      if (isRunningStatus(status)) {
        return
      }

      setError(null)
      const dropResetLines = noteResetLines(params.reset)

      try {
        // Run Scope is ad-hoc: it keeps the canvas state the session holds (REQ-3.2.1.5).
        const newSessionId = await prepareRun(params.testId, params.scopeMode === 'function')
        const response = await workbenchApi.startRun({
          test_id: params.testId,
          environment_id: params.environmentId,
          session_id: newSessionId,
          skipped_node_ids: params.skippedNodeIds,
          // Scope-mode payload for drilled-in Run/Debug Scope on a Function.
          scope_mode: params.scopeMode,
          scoped_function_node_id: params.scopedFunctionNodeId,
          function_path: params.functionPath,
          // Run-current: dirty in-memory body + variables (omitted when clean).
          workflow: params.workflow,
          variables: params.variables,
          function_variables: params.function_variables,
          log_level: params.logLevel,
          reset: params.reset && resetRequest(params.reset),
          ...(params.debugOptions?.pauseOnErrors ? { debug_options: debugOptionsRequest(params.debugOptions) } : undefined),
          holder_id: getSessionId(),
        })
        dropResetLines()
        applyRunResponse(response, params.environmentId)
      } catch (err) {
        handleRunFailure(err, params.environmentId, params.testId)
      }
    },
    [status, prepareRun, applyRunResponse, handleRunFailure, noteResetLines]
  )

  const stopRun = useCallback(async () => {
    if (!sessionId) {
      return
    }

    try {
      // Route Stop through the execution lifecycle for
      // tracked sessions; ephemeral workbench runs keep the workbench stop.
      if (executionIdTrackedRef.current) {
        await apiClient.put(`/executions/${executionIdTrackedRef.current}/stop`)
      } else {
        await workbenchApi.stopRun(sessionId)
      }
      setStatus('stopped')
      // Clear the paused marker now: we unsubscribe below, so the terminal
      // execution_completed event that would otherwise clear it won't arrive.
      useWorkflowStore.getState().setPausedNodeId(null)
      // Finalize blocks left mid-flight (the engine is canceled, so the parent
      // control / Function blocks never get a terminal status over WS).
      if (executionIdRef.current) {
        stopRunningBlocks(executionIdRef.current)
      }

      stopListening()
    } catch (err) {
      await reportRefusedAction(err, 'Stop Error')
    }
  }, [sessionId, setStatus, reportRefusedAction, stopRunningBlocks, stopListening])

  const startDebugRun = useCallback(
    async (params: StartDebugRunParams) => {
      if (isRunningStatus(status)) {
        return
      }

      setError(null)
      const dropResetLines = noteResetLines(params.reset)

      try {
        const isAdHoc =
          params.startNodeId !== undefined || params.singleNodeId !== undefined
        const newSessionId = await prepareRun(params.testId, isAdHoc || params.scopeMode === 'function')
        const apiParams: Parameters<typeof workbenchApi.startDebugRun>[0] = {
          test_id: params.testId,
          environment_id: params.environmentId,
          session_id: newSessionId,
          skipped_node_ids: params.skippedNodeIds,
          breakpoints: params.breakpoints,
          debug_options: debugOptionsRequest(params.debugOptions),
          holder_id: getSessionId(),
        }
        if (params.debugsRun !== undefined) apiParams.debugs_run = params.debugsRun
        if (params.logLevel !== undefined) apiParams.log_level = params.logLevel
        if (params.reset !== undefined) apiParams.reset = resetRequest(params.reset)
        if (params.startNodeId !== undefined) apiParams.start_node_id = params.startNodeId
        if (params.singleNodeId !== undefined) apiParams.single_node_id = params.singleNodeId
        if (params.blockDraft !== undefined) apiParams.block_draft = params.blockDraft
        // Drilled-in Debug Scope on a Function: invoke a single Function in
        // isolation while still subscribing to the workbench WS channel.
        if (params.scopeMode !== undefined) apiParams.scope_mode = params.scopeMode
        if (params.scopedFunctionNodeId !== undefined) {
          apiParams.scoped_function_node_id = params.scopedFunctionNodeId
        }
        if (params.functionPath !== undefined) apiParams.function_path = params.functionPath
        // Run-current: forward the dirty in-memory body + variables.
        if (params.workflow !== undefined) apiParams.workflow = params.workflow
        if (params.variables !== undefined) apiParams.variables = params.variables
        if (params.function_variables !== undefined) apiParams.function_variables = params.function_variables
        adhocRunRef.current = isAdHoc
        const response = await workbenchApi.startDebugRun(apiParams)
        dropResetLines()
        applyRunResponse(response, params.environmentId)
      } catch (err) {
        adhocRunRef.current = false
        handleRunFailure(err, params.environmentId, params.testId)
      }
    },
    [status, prepareRun, applyRunResponse, handleRunFailure, noteResetLines]
  )

  // Library-View standalone run/debug (no parent Test): subscribe to the WS
  // topic via prepareRun, then POST to the dedicated standalone-run endpoint.
  const runStandaloneFunction = useCallback(
    async (params: StandaloneRunParams) => {
      if (isRunningStatus(status)) {
        return
      }
      setError(null)
      const dropResetLines = noteResetLines(params.reset)
      try {
        const newSessionId = await prepareRun(params.functionId)
        const response = await runFunctionStandalone(params.functionId, {
          version: params.version,
          draft: params.draft,
          environmentId: params.environmentId,
          sessionId: newSessionId,
          debug: params.debug,
          debugsRun: params.debugsRun,
          variables: params.variables,
          function_variables: params.function_variables,
          logLevel: params.logLevel,
          reset: params.reset && resetRequest(params.reset),
        })
        dropResetLines()
        // Same session shape as /workbench/run; its warning entries are typed more loosely.
        applyRunResponse(response as unknown as WorkbenchRunResponse, params.environmentId)
      } catch (err) {
        handleRunFailure(err, params.environmentId)
      }
    },
    [status, prepareRun, applyRunResponse, handleRunFailure, noteResetLines]
  )

  const continueExecution = useCallback(async () => {
    if (!sessionId) return
    // Optimistically transition to running BEFORE the POST so the UI does not
    // race with the next ``debug_breakpoint_hit`` WS event: if the engine
    // re-pauses on the very next node, the WS handler will set paused AFTER
    // this optimistic update, landing on the correct state.
    setStatus('running')
    useWorkflowStore.getState().setPausedNodeId(null)
    try {
      await workbenchApi.continueExecution(sessionId)
    } catch (err) {
      await reportRefusedAction(err, 'Continue Error')
    }
  }, [sessionId, setStatus, reportRefusedAction])

  const skipBlockAtPause = useCallback(async () => {
    if (!sessionId) return
    // Same optimistic flip as ``continueExecution``: the engine will re-pause
    // at the NEXT node, and the WS handler must win the race against the
    // HTTP response resolution.
    setStatus('running')
    useWorkflowStore.getState().setPausedNodeId(null)
    try {
      const response = await workbenchApi.skipBlockAtPause(sessionId)
      // REQ-3.2.2.2: paint the Block the server names Skipped with no SKIP badge, as a reload shows it.
      if (executionIdRef.current) {
        updateBlockExecution(executionIdRef.current, response.skipped_node_id, { status: 'skipped', resultSkipped: false })
      }
    } catch (err) {
      await reportRefusedAction(err, 'Skip Block Error')
    }
  }, [sessionId, setStatus, reportRefusedAction, updateBlockExecution])

  const updateBreakpoints = useCallback(async (nodeIds: string[]) => {
    if (!sessionId || !isRunningStatus(statusRef.current)) return
    try {
      await workbenchApi.updateWorkbenchBreakpoints(sessionId, nodeIds)
    } catch (err) {
      // Non-fatal - breakpoint update is best-effort during live debug
      const apiError = err as Error
      toast.error(apiError.message, 'Breakpoint Update Error')
    }
  }, [sessionId, toast, statusRef])

  const stepOver = useCallback(async () => {
    if (!sessionId) return
    setStatus('running')
    useWorkflowStore.getState().setPausedNodeId(null)
    try {
      await workbenchApi.stepOver(sessionId)
    } catch (err) {
      await reportRefusedAction(err, 'Step Over Error')
    }
  }, [sessionId, setStatus, reportRefusedAction])

  const stepInto = useCallback(async () => {
    if (!sessionId) return
    setStatus('running')
    useWorkflowStore.getState().setPausedNodeId(null)
    try {
      await workbenchApi.stepInto(sessionId)
    } catch (err) {
      await reportRefusedAction(err, 'Step Into Error')
    }
  }, [sessionId, setStatus, reportRefusedAction])

  const repeatStep = useCallback(async () => {
    if (!sessionId) return
    // Repeat keeps the session paused on the same node; no optimistic flip.
    try {
      await workbenchApi.repeatStep(sessionId)
    } catch (err) {
      await reportRefusedAction(err, 'Repeat Step Error')
    }
  }, [sessionId, reportRefusedAction])

  // PYRUN-21: Run from the block editor.
  const pausedAtNode = useCallback(
    (nodeId: string) =>
      statusRef.current === 'paused' &&
      useWorkflowStore.getState().pausedNodeId === nodeId,
    [statusRef],
  )

  const canRunBlockDraft = useCallback(
    (nodeId: string) => pausedAtNode(nodeId) || !isRunningStatus(statusRef.current),
    [pausedAtNode, statusRef],
  )

  // Released by the next pause, the run's end or the repeated Block's verdict.
  const waitForNextPause = useCallback(
    () =>
      new Promise<void>((resolve) => {
        draftWaitersRef.current.push(resolve)
      }),
    [],
  )

  const repeatBlockDraft = useCallback(
    async (nodeId: string, parameter: string, value: unknown) => {
      if (!pausedAtNode(nodeId)) return
      setRunBusy(true)
      repeatingNodeRef.current = nodeId
      // Wait from before the request: the repeat can end before the request answers.
      const ended = waitForNextPause()
      try {
        // REQ-3.2.1.4: Run is enabled again on the repeat's own answer or the first event that ends it.
        await Promise.race([
          workbenchApi.repeatStep(sessionIdRef.current as string, {
            override: { node_id: nodeId, parameter, value },
          }),
          ended,
        ])
      } catch (err) {
        toast.error((err as Error).message, 'Run Error')
      } finally {
        repeatingNodeRef.current = null
        setRunBusy(false)
      }
    },
    [pausedAtNode, waitForNextPause, toast],
  )

  const registerTrackedTerminalHandler = useCallback(
    (handler: ((executionId: string) => void) | null) => {
      trackedTerminalHandlerRef.current = handler
    },
    [],
  )

  const updateSkippedNodes = useCallback(async (skippedNodeIds: string[]) => {
    // statusRef catches synchronous fires (e.g. workflowStore.reset() during
    // the terminal handler) that happen before React commits the terminal
    // status. Reading from state would pass the guard and we'd POST to a
    // passed / already-cleared session.
    if (!sessionId || !isRunningStatus(statusRef.current)) return

    try {
      await workbenchApi.updateSkippedNodes(sessionId, {
        skipped_node_ids: skippedNodeIds,
      })
    } catch (err) {
      // Non-fatal - skip update is best-effort
      const apiError = err as Error
      toast.error(apiError.message, 'Skip Update Error')
    }
  }, [sessionId, toast])

  /** Forgets the run this page shows; the server is not asked. */
  const dropRunState = useCallback(() => {
    stopFollowing()
    stopListening()
    forgetSession()
    setError(null)
    setSessionTestName(null)
    // Drop the paused-node marker so a stopped/paused block doesn't keep its
    // amber halo after Reset.
    useWorkflowStore.getState().setPausedNodeId(null)

    // V-CANVAS-04: Clear execution from store
    if (executionIdRef.current) {
      clearExecution(executionIdRef.current)
      executionIdRef.current = null
    }
    currentBlockIdRef.current = null
    executionIdTrackedRef.current = null
    parentExecutionIdRef.current = null
    runEntityRef.current = null
    watchedRunRef.current = null
    leadsToResultsRef.current = false
  }, [clearExecution, forgetSession, stopFollowing, stopListening])

  // A canvas closed by another part of the page leaves no run here either (REQ-5.2.1.23).
  useEffect(() => onCanvasClosed(dropRunState), [dropRunState])

  // Another Test on the canvas, in a watching tab too, leaves nothing of the run before (CANVAS-67).
  const openId = useWorkflowStore(openEntityId)
  const shownEntityRef = useRef(openId)
  useEffect(() => {
    const left = shownEntityRef.current
    shownEntityRef.current = openId
    if (skipEffects || left === openId) return
    const runEntity = runEntityRef.current
    if (runEntity === null ? left === null : runEntity === openId) return
    dropRunState()
    useLogStore.getState().clearLogs()
  }, [openId, skipEffects, dropRunState])

  const reset = useCallback((choices?: ResetChoices) => {
    // Reset all state FIRST (synchronous) so UI updates immediately
    dropRunState()

    // The session, its files and its values are the holder's.
    if (isWatchingRef.current) {
      if (choices?.consoleLogs !== false) useLogStore.getState().clearLogs()
      return
    }

    // Runs of the open canvas share one console, which only a reset with its lines picked, or the close, empties.
    const options = useCanvasOptionsStore.getState()
    if (!choices) forgetCanvas()
    else {
      options.setKept({ keepsFiles: !choices.files, keepsLines: !choices.consoleLogs })
      if (choices.consoleLogs) {
        useLogStore.getState().clearLogs()
        options.setClearedConsole(null)
      }
    }

    // Clear the backend session so session recovery cannot restore this run.
    // The local wipe is the user's explicit gesture and stands either way, so a
    // failure is reported rather than gating it.
    clearWorkbenchSession(toast.error, choices).catch(alreadyReported)
  }, [dropRunState, toast])

  // ===========================================================================
  // Session Recovery on Mount
  // ===========================================================================

  useSkipMarksPersistence(sessionId, skipEffects)

  /** What the page does with the session it opened on. */
  const openSession = async (session: WorkbenchSessionResponse): Promise<void> => {
    const trackedId = session.execution_id ?? null
    const parentId = session.parent_execution_id ?? null
    const came = cameToFollow !== null && (trackedId === cameToFollow || parentId === cameToFollow)
    if (isOverStatus(session.status)) {
      if (came) {
        leadsToResultsRef.current = true
        if (parentId !== null) followNextSequentialChild(parentId, session.session_id)
        else trackedTerminalHandlerRef.current?.(cameToFollow)
        return
      }
      // A finished run shows again only on its own Test (REQ-3.2.1.1).
      const opening = addressedId ?? openEntityId(useWorkflowStore.getState())
      if (session.test_id === opening) await showEndedSession({ show: paint, handleVariableEvent }, session)
      return
    }
    // The Test the address names stays Idle while a run of another one goes; a Suite moves on from Test to Test.
    if (addressedId !== null && addressedId !== session.test_id && parentId === null && !came) return
    leadsToResultsRef.current = came || parentId !== null || (trackedId !== null && session.started_by !== 'assistant')
    // The announcement can have been faster.
    if (followedRef.current?.sessionId === session.session_id) return
    // Shown at once; what the run made before this page listens comes with the read after it.
    paint(session)
    const followed = followSession(session.session_id)
    await followed.listen()
    await followed.readUntilKnown()
  }

  useSessionRecovery({
    skipFetch: skipEffects,
    setSessionId,
    setTestId,
    setWebsocketTopic,
    setStatus,
    setCurrentBlock,
    setProgress,
    setIsSessionRecoveryComplete,
    setExecutionId,
    setParentExecutionId,
    setSessionTestName,
    executionIdRef,
    executionIdTrackedRef,
    parentExecutionIdRef,
    startStoreExecution,
    updateBlockExecution,
    completeStoreExecution,
    resume: () => (isRunningStatus(statusRef.current) ? askAfterRun() : null),
    open: openSession,
  })

  // ===========================================================================
  // CANVAS-72: Clear transient skip state on terminal status
  // ===========================================================================

  useEffect(() => {
    if (status === 'passed' || status === 'failed' || status === 'stopped' || status === 'skipped') {
      useWorkflowStore.getState().unskipAll()
    }
  }, [status])

  // ===========================================================================
  // Cleanup on unmount
  // ===========================================================================

  useEffect(() => {
    return () => {
      followRef.current = null
      followedRef.current?.stop()
      followedRef.current = null
      releaseSubscriptions({ subscriptionRef, variableSubscriptionRef })
    }
  }, [])

  // ===========================================================================
  // Return
  // ===========================================================================

  if (shared) return shared

  return {
    // State
    status,
    sessionId,
    testId,
    websocketTopic,
    currentBlock,
    progress,
    isRunning,
    error,
    isSessionRecoveryComplete,
    executionId,
    parentExecutionId,
    sessionTestName,
    isTransitioningToNextChild,
    isTrackedRun,
    runBusy,

    // Actions
    startRun,
    startDebugRun,
    runStandaloneFunction,
    stopRun,
    continueExecution,
    skipBlockAtPause,
    stepOver,
    stepInto,
    repeatStep,
    repeatBlockDraft,
    canRunBlockDraft,
    updateBreakpoints,
    updateSkippedNodes,
    reset,
    registerVariableHandler,
    registerTrackedTerminalHandler,
    attachToAnnouncedRun,
    detachFromAnnouncedRun,
  }
}
