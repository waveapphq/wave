/** Session recovery of a paused Debug run brings back its breakpoints and paused Block (REQ-3.2.2.3). */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'

vi.mock('@/features/workbench/api/workbench', () => ({ workbenchApi: { getCurrentSession: vi.fn() } }))

import {
  hydrateWorkbenchSession,
  takeRecoveredRunMarks,
  useSessionRecovery,
  type SessionRecoveryDeps,
} from '@/features/workbench/hooks/use-workbench-run/session-recovery'
import { workbenchApi } from '@/features/workbench/api/workbench'
import { useCanvasOptionsStore } from '@/features/workbench/stores/canvas-options-store'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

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

const PAUSED_SESSION = {
  session_id: 'sess-1',
  status: 'paused',
  test_id: 'test-1',
  websocket_topic: 'workbench:sess-1',
  block_states: { 'block-a': 'passed' },
  breakpoints: ['block-b', 'block-d'],
  paused_node_id: 'block-b',
}

beforeEach(() => {
  useWorkflowStore.getState().reset()
  useWorkflowStore.setState({ breakpoints: new Set<string>(), pausedNodeId: null })
})

describe('hydrateWorkbenchSession - a paused Debug run', () => {
  it('restores the breakpoint dots and the paused Block from the session read', async () => {
    const deps = makeDeps()

    const hydrated = await hydrateWorkbenchSession(deps, PAUSED_SESSION as never)
    expect(hydrated).toBe(true)
    expect(deps.setStatus).toHaveBeenCalledWith('paused')

    expect([...useWorkflowStore.getState().breakpoints].sort()).toEqual(['block-b', 'block-d'])
    expect(useWorkflowStore.getState().pausedNodeId).toBe('block-b')
  })

  it('restores the breakpoints of a running Debug run that is not paused', async () => {
    await hydrateWorkbenchSession(makeDeps(), { ...PAUSED_SESSION, status: 'running', paused_node_id: null } as never)

    expect([...useWorkflowStore.getState().breakpoints].sort()).toEqual(['block-b', 'block-d'])
    expect(useWorkflowStore.getState().pausedNodeId).toBeNull()
  })

  it('leaves no breakpoint and no paused Block when there is no session', async () => {
    const hydrated = await hydrateWorkbenchSession(makeDeps(), null)

    expect(hydrated).toBe(false)
    expect(useWorkflowStore.getState().breakpoints.size).toBe(0)
    expect(useWorkflowStore.getState().pausedNodeId).toBeNull()
  })
})

describe('takeRecoveredRunMarks - the load of the recovered test', () => {
  beforeEach(() => {
    takeRecoveredRunMarks(PAUSED_SESSION.test_id)
  })

  it('hands the parked marks to the load of the recovered test once only', async () => {
    await hydrateWorkbenchSession(makeDeps(), PAUSED_SESSION as never)

    expect(takeRecoveredRunMarks('test-1')).toEqual({ testId: 'test-1', breakpoints: ['block-b', 'block-d'], pausedNodeId: 'block-b' })
    expect(takeRecoveredRunMarks('test-1')).toBeNull()
  })

  it('hands nothing to the load of another test and keeps the marks for the recovered one', async () => {
    await hydrateWorkbenchSession(makeDeps(), PAUSED_SESSION as never)

    expect(takeRecoveredRunMarks('test-2')).toBeNull()
    expect(takeRecoveredRunMarks('test-1')?.pausedNodeId).toBe('block-b')
  })

  it('parks nothing when the recovered test is already on the canvas', async () => {
    useWorkflowStore.setState({ editingTestId: 'test-1', nodes: [{ id: 'block-b', position: { x: 0, y: 0 }, data: {} }] as never })

    await hydrateWorkbenchSession(makeDeps(), PAUSED_SESSION as never)

    expect(useWorkflowStore.getState().pausedNodeId).toBe('block-b')
    expect(takeRecoveredRunMarks('test-1')).toBeNull()
  })

  it('parks nothing for a run that already ended', async () => {
    await hydrateWorkbenchSession(makeDeps(), { ...PAUSED_SESSION, status: 'passed', paused_node_id: null } as never)

    expect(takeRecoveredRunMarks('test-1')).toBeNull()
  })
})

describe('a run that another tab may have started as Debug', () => {
  const debugsRun = () => useCanvasOptionsStore.getState().debugsRun
  const recover = (session: { status: string; breakpoints: string[]; debugs_run: boolean }) =>
    hydrateWorkbenchSession(makeDeps(), { ...PAUSED_SESSION, ...session } as never)

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    useCanvasOptionsStore.getState().clear()
  })

  afterEach(() => {
    cleanup()
    useCanvasOptionsStore.getState().clear()
  })

  describe.each(['running', 'paused'])('%s', (status) => {
    it('is a Debug run when it holds breakpoints', async () => {
      await recover({ status, breakpoints: ['block-b'], debugs_run: true })
      expect(debugsRun()).toBe(true)
    })

    it('is a Debug run when it holds none and the server calls it one', async () => {
      await recover({ status, breakpoints: [], debugs_run: true })
      expect(debugsRun()).toBe(true)
    })

    it('is a plain Run when the server calls it none, whatever the tab ran before', async () => {
      useCanvasOptionsStore.getState().setDebugsRun(true)
      await recover({ status, breakpoints: [], debugs_run: false })
      expect(debugsRun()).toBe(false)
    })
  })

  it.each([
    ['running', 'Debug', true],
    ['paused', 'Debug', true],
    ['running', 'plain', false],
    ['paused', 'plain', false],
  ])('a page load takes a %s %s run for what the server says, in a browser that never saw it', async (status, _run, debugs) => {
    const session = { ...PAUSED_SESSION, status, breakpoints: [], paused_node_id: null, debugs_run: debugs }
    vi.mocked(workbenchApi.getCurrentSession).mockResolvedValueOnce(session as never)
    const deps = makeDeps()
    renderHook(() => useSessionRecovery(deps))
    await waitFor(() => expect(deps.setIsSessionRecoveryComplete).toHaveBeenCalledWith(true))
    expect(deps.setStatus).toHaveBeenCalledWith(status)
    expect(debugsRun()).toBe(debugs)
  })
})
