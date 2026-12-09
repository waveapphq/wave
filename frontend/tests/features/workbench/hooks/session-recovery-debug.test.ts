/** Session recovery of a paused Debug run brings back its breakpoints and paused Block (REQ-3.2.2.3). */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/features/workbench/api/workbench', () => ({ workbenchApi: { getCurrentSession: vi.fn() } }))

import { hydrateWorkbenchSession, type SessionRecoveryDeps } from '@/features/workbench/hooks/use-workbench-run/session-recovery'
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
