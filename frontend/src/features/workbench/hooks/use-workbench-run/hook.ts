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
import { workbenchApi, type WorkbenchDebugOptions, type WorkbenchRunResponse } from '@/features/workbench/api/workbench'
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
import { hydrateWorkbenchSession, useSessionRecovery, useSkipMarksPersistence } from './session-recovery'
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

const ANNOUNCED_RUN_LABEL = 'announced run'
const NEXT_TEST_LABEL = 'the next Test of this run'
const NEXT_TEST_POLL_MS = 150
/** Reads of the session that fail in a row, about three seconds of them, before the page is blocked. */
const NEXT_TEST_FAILED_READS = 20
const TERMINAL_STATUSES: ReadonlySet<string> = new Set(['passed', 'failed', 'stopped', 'skipped'])

const SECOND_RUN_REFUSAL = 'Another run is in progress.'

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

export interface UseWorkbenchRunOptions {
  /** Called with the Environment of each run this page started. */
  onRunStarted?: (environmentId: string) => void
}

export function useWorkbenchRun({ onRunStarted }: UseWorkbenchRunOptions = {}): UseWorkbenchRunReturn {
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
  const [sessionId, setSessionId] = useState<string | null>(null)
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

  // Refs
  const onRunStartedRef = useRef(onRunStarted)
  onRunStartedRef.current = onRunStarted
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
  // Track the current session id in a ref so event handlers + polling can
  // read the latest value without the state closure going stale.
  const sessionIdRef = useRef<string | null>(null)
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
  // subscribeAsync: for new runs, waits for server confirmation before proceeding
  // subscribe: for session recovery, reconnecting to already-running sessions
  const { subscribe, subscribeAsync, connect, isConnected } = useWebSocketStore()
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
  const executionIdRef = useRef<string | null>(null)

  // Derived state
  const isRunning = isRunningStatus(status)

  // Keep sessionIdRef in sync so event handlers always see the latest id.
  useEffect(() => {
    sessionIdRef.current = sessionId
  }, [sessionId])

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
      if (event.status === 'stopped' && stoppedBlockId) {
        updateBlockExecution(executionIdRef.current, stoppedBlockId, {
          status: 'stopped',
        })
      }
      const completionStatusMap: Record<string, string> = { passed: 'success', skipped: 'skipped' }
      const storeStatus = (completionStatusMap[event.status] ?? event.status) as 'success' | 'failed' | 'stopped' | 'skipped'
      completeStoreExecution(executionIdRef.current, storeStatus)
    }

    // Three terminal paths:
    // 1. Sequential suite/regression child - parent still running.
    //    Follow to the next child (swap canvas) instead of redirecting.
    // 2. Test-type tracked execution - redirect to detail view.
    // 3. Ephemeral workbench run - keep canvas, user resets manually.
    if (parentExecutionIdRef.current) {
      const parentId = parentExecutionIdRef.current
      const previousSessionId = sessionIdRef.current
      followNextSequentialChildRef.current?.(parentId, previousSessionId)
    } else if (executionIdTrackedRef.current) {
      const trackedId = executionIdTrackedRef.current
      trackedTerminalHandlerRef.current?.(trackedId)
      executionIdTrackedRef.current = null
      setExecutionId(null)
      setParentExecutionId(null)
      setStatus('idle')
      setSessionId(null)
      setTestId(null)
      setWebsocketTopic(null)
      setCurrentBlock(null)
      setProgress(null)
    }
  }, [updateBlockExecution, completeStoreExecution, emitAdHocCompletionToast, resolveDraftWaiters])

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

  // Only the end of the parent execution leaves the page (REQ-5.2.1.22).
  const followNextSequentialChild = useCallback(
    (parentId: string, previousSessionId: string | null) => {
      const follow = {}
      followRef.current = follow
      const isFollowing = () => followRef.current === follow
      setIsTransitioningToNextChild(true)

      // Unsubscribe from the previous child's topics up front so stray
      // events from the terminating session don't leak into the next one.
      if (subscriptionRef.current) {
        subscriptionRef.current.unsubscribe()
        subscriptionRef.current = null
      }
      if (variableSubscriptionRef.current) {
        variableSubscriptionRef.current.unsubscribe()
        variableSubscriptionRef.current = null
      }

      const leaveForRunPage = () => {
        stopFollowing()
        trackedTerminalHandlerRef.current?.(parentId)
        executionIdTrackedRef.current = null
        parentExecutionIdRef.current = null
        setExecutionId(null)
        setParentExecutionId(null)
        setStatus('idle')
        setSessionId(null)
        setTestId(null)
        setWebsocketTopic(null)
        setCurrentBlock(null)
        setProgress(null)
      }

      // One look at the run; it rejects when the session cannot be read.
      const look = async (): Promise<void> => {
        // A failed read of the parent says nothing about its end, so the wait goes on.
        const parent = await fetchExecution(parentId).catch(() => null)
        if (!isFollowing()) return
        if (parent?.success && parent.data && TERMINAL_STATUSES.has(parent.data.status)) {
          leaveForRunPage()
          return
        }
        const session = await workbenchApi.getCurrentSession()
        if (!isFollowing()) return
        clearPageBlock(NEXT_TEST_LABEL)
        const isNext =
          session?.parent_execution_id === parentId &&
          session.session_id !== previousSessionId &&
          !TERMINAL_STATUSES.has(session.status)
        if (!isNext) return
        stopFollowing()
        // subscribeToRunningSession reconnects a dropped WS, so isConnected goes through as is.
        await hydrateWorkbenchSession(
          {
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
            subscriptionRef,
            variableSubscriptionRef,
            executionIdRef,
            executionIdTrackedRef,
            parentExecutionIdRef,
            startStoreExecution,
            updateBlockExecution,
            completeStoreExecution,
            isConnected,
            connect,
            subscribe,
            handleWebSocketEvent,
            handleVariableEvent,
          },
          session,
        )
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
      connect,
      isConnected,
      subscribe,
      handleWebSocketEvent,
      handleVariableEvent,
      startStoreExecution,
      updateBlockExecution,
      completeStoreExecution,
      blockPage,
      clearPageBlock,
      stopFollowing,
    ],
  )

  // Store the latest follow-next callback in a ref so the WebSocket event
  // handler always invokes the freshest version.
  useEffect(() => {
    followNextSequentialChildRef.current = followNextSequentialChild
  }, [followNextSequentialChild])

  // Run-mirror attach: hydrate the announced run's backend session exactly as
  // session recovery would, but as a viewer - the tracked refs stay untouched
  // so the terminal never redirects this tab off the canvas. A failed read
  // blocks the canvas: a viewer told a run was announced must not be left
  // watching nothing with no reason given.
  const attachToAnnouncedRun = useCallback(async () => {
    if (subscriptionRef.current) {
      subscriptionRef.current.unsubscribe()
      subscriptionRef.current = null
    }
    if (variableSubscriptionRef.current) {
      variableSubscriptionRef.current.unsubscribe()
      variableSubscriptionRef.current = null
    }
    await runBlockingRead(
      {
        label: ANNOUNCED_RUN_LABEL,
        run: async () => {
          const session = await workbenchApi.getCurrentSession()
          clearPageBlock(ANNOUNCED_RUN_LABEL)
          if (!session) return
          await hydrateWorkbenchSession(
            {
              setSessionId,
              setTestId,
              setWebsocketTopic,
              setStatus,
              setCurrentBlock,
              setProgress,
              setIsSessionRecoveryComplete,
              setExecutionId: () => {},
              setParentExecutionId: () => {},
              setSessionTestName,
              subscriptionRef,
              variableSubscriptionRef,
              executionIdRef,
              executionIdTrackedRef: { current: null },
              parentExecutionIdRef: { current: null },
              startStoreExecution,
              updateBlockExecution,
              completeStoreExecution,
              isConnected,
              connect,
              subscribe,
              handleWebSocketEvent,
              handleVariableEvent,
            },
            session,
          )
        },
      },
      blockPage,
    ).catch(() => {})
  }, [
    connect,
    isConnected,
    subscribe,
    handleWebSocketEvent,
    handleVariableEvent,
    startStoreExecution,
    updateBlockExecution,
    completeStoreExecution,
    setStatus,
    blockPage,
    clearPageBlock,
  ])

  // Run-mirror detach: drop the announced run's subscriptions; painted states
  // and console entries stay for late reading.
  const detachFromAnnouncedRun = useCallback((announceEnded = false) => {
    if (subscriptionRef.current) {
      subscriptionRef.current.unsubscribe()
      subscriptionRef.current = null
    }
    if (variableSubscriptionRef.current) {
      variableSubscriptionRef.current.unsubscribe()
      variableSubscriptionRef.current = null
    }
    // A run whose announce ended before it did no longer plays here: this tab holds no control of it.
    if (!announceEnded || !isRunningStatus(statusRef.current)) return
    setStatus('idle')
    setSessionId(null)
    setTestId(null)
    setWebsocketTopic(null)
    setCurrentBlock(null)
    setProgress(null)
    setSessionTestName(null)
    useWorkflowStore.getState().setPausedNodeId(null)
  }, [setStatus, statusRef])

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
      const responseExecId = response.execution_id ?? null
      executionIdTrackedRef.current = responseExecId
      setExecutionId(responseExecId)
      setSessionTestName(response.test_name ?? null)

      // The scoped-run advisory is the only warning a run carries.
      response.warnings.forEach((warning) => {
        toast.warning(warning.message, 'Scope Initialized')
      })
    },
    [toast]
  )

  // A run start 404 can mean a missing environment, so a test read must 404 too (REQ-5.2.1.22).
  const handleRunFailure = useCallback(
    (err: unknown, testId?: string) => {
      const apiError = err as Error
      setError(apiError)
      setStatus('idle')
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
    [subscribeAsync, handleWebSocketEvent, handleVariableEvent, isConnected, connect, startStoreExecution, stopFollowing]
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
        handleRunFailure(err, params.testId)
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

      // Unsubscribe from WebSocket
      if (subscriptionRef.current) {
        subscriptionRef.current.unsubscribe()
        subscriptionRef.current = null
      }
      if (variableSubscriptionRef.current) {
        variableSubscriptionRef.current.unsubscribe()
        variableSubscriptionRef.current = null
      }
    } catch (err) {
      const apiError = err as Error
      toast.error(apiError.message, 'Stop Error')
    }
  }, [sessionId, toast, stopRunningBlocks])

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
        handleRunFailure(err, params.testId)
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
        handleRunFailure(err)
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
      const apiError = err as Error
      toast.error(apiError.message, 'Continue Error')
    }
  }, [sessionId, toast])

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
      const apiError = err as Error
      toast.error(apiError.message, 'Skip Block Error')
    }
  }, [sessionId, toast, updateBlockExecution])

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
      const apiError = err as Error
      toast.error(apiError.message, 'Step Over Error')
    }
  }, [sessionId, toast, setStatus])

  const stepInto = useCallback(async () => {
    if (!sessionId) return
    setStatus('running')
    useWorkflowStore.getState().setPausedNodeId(null)
    try {
      await workbenchApi.stepInto(sessionId)
    } catch (err) {
      const apiError = err as Error
      toast.error(apiError.message, 'Step Into Error')
    }
  }, [sessionId, toast, setStatus])

  const repeatStep = useCallback(async () => {
    if (!sessionId) return
    // Repeat keeps the session paused on the same node; no optimistic flip.
    try {
      await workbenchApi.repeatStep(sessionId)
    } catch (err) {
      const apiError = err as Error
      toast.error(apiError.message, 'Repeat Step Error')
    }
  }, [sessionId, toast])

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
    setStatus('idle')
    setSessionId(null)
    setTestId(null)
    setWebsocketTopic(null)
    setCurrentBlock(null)
    setProgress(null)
    setError(null)
    setExecutionId(null)
    setParentExecutionId(null)
    setSessionTestName(null)
    // Drop the paused-node marker so a stopped/paused block doesn't keep its
    // amber halo after Reset.
    useWorkflowStore.getState().setPausedNodeId(null)

    // Unsubscribe from WebSocket
    if (subscriptionRef.current) {
      subscriptionRef.current.unsubscribe()
      subscriptionRef.current = null
    }
    if (variableSubscriptionRef.current) {
      variableSubscriptionRef.current.unsubscribe()
      variableSubscriptionRef.current = null
    }

    // V-CANVAS-04: Clear execution from store
    if (executionIdRef.current) {
      clearExecution(executionIdRef.current)
      executionIdRef.current = null
    }
    currentBlockIdRef.current = null
    executionIdTrackedRef.current = null
    parentExecutionIdRef.current = null
  }, [clearExecution, setStatus, stopFollowing])

  // A canvas closed by another part of the page leaves no run here either (REQ-5.2.1.23).
  useEffect(() => onCanvasClosed(dropRunState), [dropRunState])

  const reset = useCallback((choices?: ResetChoices) => {
    // Reset all state FIRST (synchronous) so UI updates immediately
    dropRunState()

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
    subscriptionRef,
    variableSubscriptionRef,
    executionIdRef,
    executionIdTrackedRef,
    parentExecutionIdRef,
    trackedTerminalHandlerRef,
    startStoreExecution,
    updateBlockExecution,
    completeStoreExecution,
    isConnected,
    connect,
    subscribe,
    handleWebSocketEvent,
    handleVariableEvent,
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
      if (subscriptionRef.current) {
        subscriptionRef.current.unsubscribe()
        subscriptionRef.current = null
      }
      if (variableSubscriptionRef.current) {
        variableSubscriptionRef.current.unsubscribe()
        variableSubscriptionRef.current = null
      }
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
