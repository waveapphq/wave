/**
 * Session Recovery
 *
 * Follows a workbench run: listens first, then reads and shows it (REQ-5.2.7.15).
 */

import type React from 'react'
import { useEffect, type RefObject } from 'react'
import { workbenchApi, type WorkbenchSessionResponse } from '@/features/workbench/api/workbench'
import { useCanvasOptionsStore } from '@/features/workbench/stores/canvas-options-store'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import type { Subscription } from '@/services/websocket-client'
import type { BlockExecution, ExecutionStatus } from '@/features/workbench/stores/execution-store'
import { useHistoricalBreadcrumb } from '@/features/workbench/hooks/use-breadcrumb-context/history-override'
import { usePageBlock } from '@/hooks/use-page-block'
import { startBlockingRead } from '@/hooks/use-blocking-reads'
import { alreadyReported } from '@/lib/already-reported'
import type { SessionVariablesRestoredMessage } from '@/features/workbench/hooks/use-variable-updates'
import type { WorkbenchStatus, CurrentBlock, Progress } from './types'

const SESSION_LABEL = 'workbench session'
const SKIP_MARKS_KEY = 'wave.run-skip-marks'

interface StoredSkipMarks {
  sessionId: string
  ids: string[]
}

// ===========================================================================
// Types for the recovery function's dependencies
// ===========================================================================

export type SessionOutcome = 'success' | 'failed' | 'stopped' | 'skipped'

/** What showing a session writes to. */
export interface ShowSessionDeps {
  setSessionId: (sessionId: string | null) => void
  setTestId: React.Dispatch<React.SetStateAction<string | null>>
  setWebsocketTopic: React.Dispatch<React.SetStateAction<string | null>>
  setStatus: (next: WorkbenchStatus) => void
  setCurrentBlock: React.Dispatch<React.SetStateAction<CurrentBlock | null>>
  setProgress: React.Dispatch<React.SetStateAction<Progress | null>>
  setExecutionId: React.Dispatch<React.SetStateAction<string | null>>
  setParentExecutionId: React.Dispatch<React.SetStateAction<string | null>>
  setSessionTestName: React.Dispatch<React.SetStateAction<string | null>>

  executionIdRef: RefObject<string | null>
  executionIdTrackedRef: RefObject<string | null>
  parentExecutionIdRef: RefObject<string | null>

  startStoreExecution: (testId: string) => string
  updateBlockExecution: (executionId: string, blockId: string, updates: Partial<BlockExecution>) => void
  completeStoreExecution: (executionId: string, status: SessionOutcome, result?: unknown) => void
}

/** What following a run needs beside that. */
export interface FollowRunDeps {
  subscriptionRef: RefObject<Subscription | null>
  variableSubscriptionRef: RefObject<Subscription | null>
  /** Resolves once the live connection stands, or cannot be waited for any longer. */
  connected: () => Promise<void>
  subscribeAsync: (topic: string, handler: (payload: unknown) => void) => Promise<Subscription>
  handleWebSocketEvent: (payload: unknown) => void
  handleVariableEvent: (payload: unknown) => void
  /** The run is over on this page, so an answer about it comes too late. */
  isOver: (sessionId: string) => boolean
  /** Shows the state the session was read with. */
  show: (session: WorkbenchSessionResponse) => void
  /** The server's session is another one: shows how this one ended, or that WAVE restarted since. */
  showEnd: (sessionId: string, end: SessionEnd) => void
}

/** How a session ended; `restart` when this start of WAVE never had it. */
export type SessionEnd = WorkbenchStatus | 'restart'

// ===========================================================================
// Status Mapping Helpers
// ===========================================================================

const BLOCK_STATUS_MAP: Record<string, string> = {
  passed: 'success',
  warning: 'warning',
  failed: 'failed',
  stopped: 'stopped',
  running: 'running',
  skipped: 'skipped',
}

function mapBlockStatus(backendStatus: string): ExecutionStatus {
  return (BLOCK_STATUS_MAP[backendStatus] ?? 'pending') as ExecutionStatus
}

const TERMINAL_STATUSES: ReadonlySet<string> = new Set(['passed', 'failed', 'stopped', 'skipped'])

/** A failed read of a run on screen is tried again this much later. */
const READ_AGAIN_MS = 1500

const SESSION_STATUS_MAP: Record<string, SessionOutcome> = {
  passed: 'success',
  skipped: 'skipped',
  failed: 'failed',
}

function mapSessionStatus(status: string): SessionOutcome {
  return SESSION_STATUS_MAP[status] ?? 'stopped'
}

// ===========================================================================
// Recovery Sub-steps
// ===========================================================================

function hydrateSessionState(
  deps: ShowSessionDeps,
  session: {
    session_id: string
    test_id: string
    websocket_topic: string
    status: string
    current_block?: { block_id: string; block_name: string } | null
    progress?: { current: number; total: number; percentage: number } | null
    execution_id?: string | null
    parent_execution_id?: string | null
    test_name?: string | null
    breakpoints?: string[]
    debugs_run?: boolean
    paused_node_id?: string | null
  },
): void {
  deps.setSessionId(session.session_id)
  deps.setTestId(session.test_id)
  deps.setWebsocketTopic(session.websocket_topic)
  deps.setStatus(session.status as WorkbenchStatus)

  // Recovered tracked execution carries execution_id.
  const execId = session.execution_id ?? null
  deps.setExecutionId(execId)
  deps.executionIdTrackedRef.current = execId
  // parent_execution_id is set on sequential suite/regression children so
  // the viewer can follow the parent's progression between child tests.
  const parentId = session.parent_execution_id ?? null
  deps.parentExecutionIdRef.current = parentId
  deps.setParentExecutionId(parentId)
  deps.setSessionTestName(session.test_name ?? null)

  if (session.current_block) {
    deps.setCurrentBlock({
      blockId: session.current_block.block_id,
      blockName: session.current_block.block_name,
    })
  }

  if (session.progress) {
    deps.setProgress({
      current: session.progress.current,
      total: session.progress.total,
      percentage: session.progress.percentage,
    })
  }

  // A live Debug run's breakpoints and paused Block live in its backend session (REQ-3.2.2.3).
  if (session.status === 'running' || session.status === 'paused') {
    const store = useWorkflowStore.getState()
    const marks = { testId: session.test_id, breakpoints: session.breakpoints ?? [], pausedNodeId: session.paused_node_id ?? null }
    store.setBreakpoints(marks.breakpoints)
    store.setPausedNodeId(marks.pausedNodeId)
    useCanvasOptionsStore.getState().setDebugsRun(session.debugs_run === true)
    // A load of the test still to come resets the canvas, so it puts the marks back.
    const testShown = store.editingTestId === session.test_id && store.nodes.length > 0
    pendingRunMarks = testShown ? null : marks
  }
}

interface RunMarks {
  testId: string
  breakpoints: string[]
  pausedNodeId: string | null
}

let pendingRunMarks: RunMarks | null = null

/** The recovered live run's breakpoints and paused Block for the load of its test, handed out once. */
export function takeRecoveredRunMarks(testId: string): RunMarks | null {
  if (pendingRunMarks?.testId !== testId) return null
  const marks = pendingRunMarks
  pendingRunMarks = null
  return marks
}

function restoreBlockStates(
  deps: ShowSessionDeps,
  execId: string,
  blockStates: Record<string, string>,
): void {
  for (const [blockId, blockStatus] of Object.entries(blockStates)) {
    deps.updateBlockExecution(execId, blockId, { status: mapBlockStatus(blockStatus) })
  }
}

/** Reads every variable scope the session holds, for the panel (REQ-3.2.1.6); null when it holds none. */
async function readSessionVariables(session: WorkbenchSessionResponse): Promise<SessionVariablesRestoredMessage | null> {
  const scopes = session.variable_scopes ?? []
  if (scopes.length === 0) return null
  const read = await Promise.all(
    scopes.map(async (scope) => {
      const functionPath = scope === null ? [] : scope.split(',')
      return {
        functionPath,
        variables: await workbenchApi.getSessionVariables(session.session_id, undefined, functionPath),
      }
    }),
  )
  return { type: 'session_variables_restored', scopes: read }
}

// Skip marks of a live run, kept per tab so a reload shows them (REQ-3.2.2.2)

function readSkipMarks(sessionId: string): string[] {
  try {
    const raw = globalThis.sessionStorage.getItem(SKIP_MARKS_KEY)
    const stored = raw ? (JSON.parse(raw) as StoredSkipMarks) : null
    return stored?.sessionId === sessionId && Array.isArray(stored.ids) ? stored.ids : []
  } catch {
    return []
  }
}

function restoreSkipMarks(session: { session_id: string; status: string }): void {
  if (TERMINAL_STATUSES.has(session.status)) return
  const ids = readSkipMarks(session.session_id)
  if (ids.length > 0) useWorkflowStore.setState({ skippedNodeIds: ids })
}

/** Keeps the canvas's Skip marks of the tab's live run in per-tab storage. */
export function useSkipMarksPersistence(sessionId: string | null, skip: boolean): void {
  useEffect(() => {
    if (skip || !sessionId) return
    const write = (ids: string[]) => {
      const stored: StoredSkipMarks = { sessionId, ids }
      globalThis.sessionStorage.setItem(SKIP_MARKS_KEY, JSON.stringify(stored))
    }
    write(useWorkflowStore.getState().skippedNodeIds)
    return useWorkflowStore.subscribe((state) => state.skippedNodeIds, write)
  }, [sessionId, skip])
}

// ===========================================================================
// Hook
// ===========================================================================

/** Shows a session as it was read: its status, its Blocks with their lanes, its marks; false when there is none. */
export function hydrateWorkbenchSession(deps: ShowSessionDeps, session: WorkbenchSessionResponse | null): boolean {
  if (!session) return false

  restoreSkipMarks(session)
  hydrateSessionState(deps, session)

  const execId = deps.startStoreExecution(session.test_id)
  deps.executionIdRef.current = execId

  if (session.block_states) {
    restoreBlockStates(deps, execId, session.block_states)
  }
  // After the statuses: a restored 'running' status would drop the lanes.
  for (const [blockId, lanes] of Object.entries(session.lanes_taken ?? {})) {
    deps.updateBlockExecution(execId, blockId, { lanes })
  }

  if (isOverStatus(session.status)) {
    deps.completeStoreExecution(execId, mapSessionStatus(session.status))
  }
  return true
}

export function isOverStatus(status: string): boolean {
  return TERMINAL_STATUSES.has(status)
}

/** Shows an ended session with its values; nothing more will come of it. */
export async function showEndedSession(
  deps: Pick<FollowRunDeps, 'show' | 'handleVariableEvent'>,
  session: WorkbenchSessionResponse,
): Promise<void> {
  const variables = await readSessionVariables(session)
  deps.show(session)
  if (variables) deps.handleVariableEvent(variables)
}

/** One run this page follows; a newer one, or leaving it, ends it. */
export interface FollowedRun {
  sessionId: string
  /** Asks the server for the run's true state again and shows it; rejects when that cannot be read. */
  read: () => Promise<void>
  /** The same, tried again until it is read; settles after the first try. */
  readUntilKnown: () => Promise<void>
  /** Listens first, so nothing between the read and the first event is lost; the first `read` shows both. */
  listen: () => Promise<void>
  stop: () => void
}

export function releaseSubscriptions({
  subscriptionRef,
  variableSubscriptionRef,
}: Pick<FollowRunDeps, 'subscriptionRef' | 'variableSubscriptionRef'>): void {
  subscriptionRef.current?.unsubscribe()
  subscriptionRef.current = null
  variableSubscriptionRef.current?.unsubscribe()
  variableSubscriptionRef.current = null
}

export function followRun(deps: FollowRunDeps, sessionId: string): FollowedRun {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  // What came before the first read is known, in order; null once events show at once.
  let kept: Array<() => void> | null = null

  const receive = (handle: (payload: unknown) => void) => (payload: unknown) => {
    if (stopped) return
    if (kept) kept.push(() => handle(payload))
    else handle(payload)
  }

  const applyKept = () => {
    const events = kept ?? []
    kept = null
    for (const apply of events) apply()
  }

  // Without a connection the read still tells the state of now; the next connection listens again.
  const subscribeOrNone = async (topic: string, handler: (payload: unknown) => void): Promise<Subscription | null> => {
    try {
      return await deps.subscribeAsync(topic, handler)
    } catch {
      return null
    }
  }

  const listen = async (): Promise<void> => {
    releaseSubscriptions(deps)
    kept = []
    await deps.connected()
    const topics = [
      { topic: `workbench:${sessionId}`, handle: deps.handleWebSocketEvent, ref: deps.subscriptionRef },
      { topic: `variable:${sessionId}`, handle: deps.handleVariableEvent, ref: deps.variableSubscriptionRef },
    ]
    for (const { topic, handle, ref } of topics) {
      if (stopped) return
      const subscription = await subscribeOrNone(topic, receive(handle))
      if (stopped) subscription?.unsubscribe()
      else ref.current = subscription
    }
  }

  const readEnd = async (): Promise<SessionEnd> => {
    try {
      return (await workbenchApi.getSessionStatus(sessionId)).status as WorkbenchStatus
    } catch (err) {
      if ((err as { status?: number }).status === 404) return 'restart'
      throw err
    }
  }

  const read = async (): Promise<void> => {
    const session = await workbenchApi.getCurrentSession()
    if (session?.session_id !== sessionId) {
      const end = await readEnd()
      if (stopped || deps.isOver(sessionId)) return
      if (end === 'restart' || isOverStatus(end)) {
        kept = null
        releaseSubscriptions(deps)
        deps.showEnd(sessionId, end)
      } else applyKept()
      return
    }
    const variables = await readSessionVariables(session)
    if (stopped || deps.isOver(sessionId)) return
    const over = isOverStatus(session.status)
    if (over) {
      // The read holds the whole run, its end included.
      kept = null
      releaseSubscriptions(deps)
    }
    deps.show(session)
    if (variables) deps.handleVariableEvent(variables)
    applyKept()
  }

  // The page keeps what it shows until an answer comes.
  const keepReading = async (): Promise<void> => {
    let known = false
    while (!known && !stopped) {
      await new Promise<void>((resolve) => {
        timer = setTimeout(resolve, READ_AGAIN_MS)
      })
      known = await read().then(() => true, () => false)
    }
  }

  const readUntilKnown = async (): Promise<void> => {
    const known = await read().then(() => true, () => false)
    if (!known) keepReading().catch(alreadyReported)
  }

  return {
    sessionId,
    listen,
    read,
    readUntilKnown,
    stop: () => {
      stopped = true
      if (timer !== null) clearTimeout(timer)
    },
  }
}

export interface SessionRecoveryDeps extends ShowSessionDeps {
  /** Skips the recovery fetch, since a parent provider already owns the session. */
  skipFetch?: boolean
  setIsSessionRecoveryComplete: React.Dispatch<React.SetStateAction<boolean>>
  /** Goes on with the run on screen, kept from before the page content was built anew; null when none goes. */
  resume?: () => Promise<void> | null
  /** Shows, follows or leaves alone the session the page opened on; it is only shown without this. */
  open?: (session: WorkbenchSessionResponse) => Promise<void>
}

/**
 * Reads the server's session once on mount.
 *
 * Skips entirely when the parent tree provides a `HistoricalBreadcrumbProvider`
 * (history workbench): there is no live session to recover for a historical
 * canvas, and the fetch would be wasted + would surface as an unmocked-fetch
 * warning in unit tests for the history page.
 *
 * A failed read blocks the canvas: leaving is one click away in the sidebar, and
 * a session silently reported as absent can offer to discard a live run.
 */
export function useSessionRecovery(deps: SessionRecoveryDeps): void {
  const historyMode = useHistoricalBreadcrumb()
  const { blockPage, clearPageBlock } = usePageBlock()
  const skipRecovery = historyMode !== null || deps.skipFetch === true
  useEffect(() => {
    if (skipRecovery) {
      deps.setIsSessionRecoveryComplete(true)
      return
    }
    // StrictMode mounts twice in dev: only the mount that stays may show the session.
    let canceled = false
    const recoverSession = async () => {
      try {
        const resumed = deps.resume?.() ?? null
        if (resumed !== null) {
          await resumed
          clearPageBlock(SESSION_LABEL)
          return
        }
        const session = await workbenchApi.getCurrentSession()
        if (canceled) return
        if (session && deps.open) await deps.open(session)
        else hydrateWorkbenchSession(deps, session)
        clearPageBlock(SESSION_LABEL)
      } finally {
        if (!canceled) deps.setIsSessionRecoveryComplete(true)
      }
    }

    startBlockingRead(
      { label: SESSION_LABEL, canceled: () => canceled, run: recoverSession },
      blockPage,
    )
    return () => {
      canceled = true
    }
  }, [skipRecovery]) // Run once unless history-mode flag toggles
}
