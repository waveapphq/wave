/** Skip marks of a live run kept per tab, so a reload shows them (REQ-3.2.2.2). */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

vi.mock('@/features/workbench/api/workbench', () => ({
  workbenchApi: {
    getCurrentSession: vi.fn(async () => null),
    getSessionVariables: vi.fn(async () => ({})),
  },
}))

import {
  hydrateWorkbenchSession,
  useSkipMarksPersistence,
  type SessionRecoveryDeps,
} from '@/features/workbench/hooks/use-workbench-run/session-recovery'

const SKIP_MARKS_KEY = 'wave.run-skip-marks'
const SESSION_ID = 'session-skip-1'

function makeDeps(): SessionRecoveryDeps {
  return {
    setSessionId: vi.fn(),
    setTestId: vi.fn(),
    setWebsocketTopic: vi.fn(),
    setStatus: vi.fn(),
    setCurrentBlock: vi.fn(),
    setProgress: vi.fn(),
    setIsSessionRecoveryComplete: vi.fn(),
    setExecutionId: vi.fn(),
    setParentExecutionId: vi.fn(),
    setSessionTestName: vi.fn(),
    subscriptionRef: { current: null },
    variableSubscriptionRef: { current: null },
    executionIdRef: { current: null },
    executionIdTrackedRef: { current: null },
    parentExecutionIdRef: { current: null },
    startStoreExecution: vi.fn(() => 'exec-1'),
    updateBlockExecution: vi.fn(),
    completeStoreExecution: vi.fn(),
    isConnected: true,
    connect: vi.fn(async () => undefined),
    subscribe: vi.fn((topic: string) => ({ topic, unsubscribe: vi.fn() })),
    subscribeAsync: vi.fn(async (topic: string) => ({ topic, unsubscribe: vi.fn() })),
    handleWebSocketEvent: vi.fn(),
    handleVariableEvent: vi.fn(),
  } as unknown as SessionRecoveryDeps
}

function session(status: string, sessionId = SESSION_ID) {
  return {
    session_id: sessionId,
    test_id: 'test-skip',
    websocket_topic: `workbench:${sessionId}`,
    status,
  } as unknown as Parameters<typeof hydrateWorkbenchSession>[1]
}

function storeMarks(value: string): void {
  sessionStorage.setItem(SKIP_MARKS_KEY, value)
}

function storedMarks(): unknown {
  const raw = sessionStorage.getItem(SKIP_MARKS_KEY)
  return raw === null ? null : JSON.parse(raw)
}

beforeEach(() => {
  sessionStorage.clear()
  useWorkflowStore.setState({ skippedNodeIds: [] })
})

afterEach(() => {
  sessionStorage.clear()
  useWorkflowStore.setState({ skippedNodeIds: [] })
})

describe('hydrateWorkbenchSession restores the Skip marks this tab stored', () => {
  it.each(['running', 'paused'])('a recovered %s session restores the marks stored for its own session id', async (status) => {
    storeMarks(JSON.stringify({ sessionId: SESSION_ID, ids: ['blk-c', 'blk-d'] }))
    expect(useWorkflowStore.getState().skippedNodeIds).toEqual([])

    await hydrateWorkbenchSession(makeDeps(), session(status))

    expect(useWorkflowStore.getState().skippedNodeIds).toEqual(['blk-c', 'blk-d'])
  })

  it('marks stored for another session id restore nothing', async () => {
    storeMarks(JSON.stringify({ sessionId: 'another-session', ids: ['blk-c'] }))

    await hydrateWorkbenchSession(makeDeps(), session('paused'))

    expect(useWorkflowStore.getState().skippedNodeIds).toEqual([])
  })

  it.each(['passed', 'failed', 'stopped', 'skipped'])('a recovered %s session restores nothing', async (status) => {
    storeMarks(JSON.stringify({ sessionId: SESSION_ID, ids: ['blk-c'] }))

    await hydrateWorkbenchSession(makeDeps(), session(status))

    expect(useWorkflowStore.getState().skippedNodeIds).toEqual([])
  })

  it('an unreadable stored value restores nothing', async () => {
    storeMarks('{not json')

    await hydrateWorkbenchSession(makeDeps(), session('paused'))

    expect(useWorkflowStore.getState().skippedNodeIds).toEqual([])
  })
})

describe('useSkipMarksPersistence keeps the live run\'s Skip marks for this tab', () => {
  it('writes each change of the canvas Skip marks with the session id', () => {
    renderHook(() => useSkipMarksPersistence(SESSION_ID, false))

    act(() => useWorkflowStore.setState({ skippedNodeIds: ['blk-c'] }))
    expect(storedMarks()).toEqual({ sessionId: SESSION_ID, ids: ['blk-c'] })

    act(() => useWorkflowStore.setState({ skippedNodeIds: ['blk-c', 'blk-d'] }))
    expect(storedMarks()).toEqual({ sessionId: SESSION_ID, ids: ['blk-c', 'blk-d'] })

    act(() => useWorkflowStore.setState({ skippedNodeIds: [] }))
    expect(storedMarks()).toEqual({ sessionId: SESSION_ID, ids: [] })
  })

  it('writes nothing with no session id', () => {
    renderHook(() => useSkipMarksPersistence(null, false))

    act(() => useWorkflowStore.setState({ skippedNodeIds: ['blk-c'] }))

    expect(storedMarks()).toBeNull()
  })

  it('writes nothing when the hook instance skips its effects', () => {
    renderHook(() => useSkipMarksPersistence(SESSION_ID, true))

    act(() => useWorkflowStore.setState({ skippedNodeIds: ['blk-c'] }))

    expect(storedMarks()).toBeNull()
  })
})
