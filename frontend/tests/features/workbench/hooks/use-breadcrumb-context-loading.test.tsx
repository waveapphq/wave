/** While a test opens, the breadcrumb never names the test that was open before it (REQ-5.2.1.25). */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'

const run = vi.hoisted(() => ({
  current: { executionId: null, sessionTestName: null, parentExecutionId: null } as Record<string, unknown>,
}))
vi.mock('@/features/workbench/hooks/use-workbench-run', () => ({
  useWorkbenchRun: () => run.current,
}))
vi.mock('@/features/suites/api/crud', () => ({ fetchSuiteDetail: vi.fn() }))
vi.mock('@/features/regressions/api/crud', () => ({ fetchRegressionDetail: vi.fn() }))
vi.mock('@/features/executions/api/executions', () => ({ fetchExecution: vi.fn() }))

const never = () => new Promise<never>(() => {})
vi.mock('@/features/tests/api/crud', () => ({
  fetchTest: vi.fn(() => never()),
  fetchTestWorkflow: vi.fn(() => never()),
}))
vi.mock('@/features/tests/api/validation', () => ({ validateTest: vi.fn(() => never()) }))
vi.mock('@/features/settings/api/global-variables/crud', () => ({ fetchSystemVariables: vi.fn(() => never()) }))
vi.mock('@/features/workbench/lib/tree-sitter-init', () => ({ initializeTreeSitter: vi.fn(() => never()) }))

import { useBreadcrumbContext } from '@/features/workbench/hooks/use-breadcrumb-context'
import { useLoadTest } from '@/features/workbench/live/use-load-test'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

function wrapper({ children }: Readonly<{ children: ReactNode }>) {
  return <MemoryRouter initialEntries={['/workbench']}>{children}</MemoryRouter>
}

beforeEach(() => {
  run.current = { executionId: null, sessionTestName: null, parentExecutionId: null }
  useWorkflowStore.getState().reset()
  useWorkflowStore.getState().setEditingTest('test-a', 'Checkout A')
})

describe('useBreadcrumbContext - a test that is opening', () => {
  it('shows a placeholder test segment, never the previous test name, until the new test loads', () => {
    const { result } = renderHook(
      () => ({ crumbs: useBreadcrumbContext(), loader: useLoadTest(vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn()) }),
      { wrapper },
    )
    expect(result.current.crumbs.segments.at(-1)).toMatchObject({ type: 'test', label: 'Checkout A' })

    act(() => { void result.current.loader.loadTest('test-b') })

    const leaf = result.current.crumbs.segments.at(-1)
    expect(leaf).toMatchObject({ type: 'test', isPending: true })
    expect(leaf?.label).not.toBe('Checkout A')
  })
})

describe('useBreadcrumbContext - session recovery may still open a test', () => {
  const IDLE_RUN = { executionId: null, sessionTestName: null, parentExecutionId: null }

  beforeEach(() => {
    useWorkflowStore.getState().reset()
    useWorkflowStore.setState({ openingTestId: null })
  })

  it('shows a pending test segment, not Draft Workflow, while session recovery is incomplete', () => {
    run.current = { ...IDLE_RUN, isSessionRecoveryComplete: false, isRunning: false, testId: null }
    const { result } = renderHook(() => useBreadcrumbContext(), { wrapper })

    expect(result.current.segments.at(-1)).toMatchObject({ type: 'test', label: '', isPending: true })
  })

  it('shows a pending test segment, not Draft Workflow, while a recovered live run has not loaded its test', () => {
    run.current = { ...IDLE_RUN, isSessionRecoveryComplete: true, isRunning: true, testId: 'running-test' }
    const { result } = renderHook(() => useBreadcrumbContext(), { wrapper })

    expect(result.current.segments.at(-1)).toMatchObject({ type: 'test', label: '', isPending: true })
  })

  it('shows Draft Workflow once recovery is complete and found no live run', () => {
    run.current = { ...IDLE_RUN, isSessionRecoveryComplete: true, isRunning: false, testId: null }
    const { result } = renderHook(() => useBreadcrumbContext(), { wrapper })

    const leaf = result.current.segments.at(-1)
    expect(leaf).toMatchObject({ type: 'test', label: 'Draft Workflow' })
    expect(leaf?.isPending).toBeUndefined()
  })
})
