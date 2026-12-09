/** While a test opens, the breadcrumb never names the test that was open before it (REQ-5.2.1.25). */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('@/features/workbench/hooks/use-workbench-run', () => ({
  useWorkbenchRun: () => ({ executionId: null, sessionTestName: null, parentExecutionId: null }),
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
