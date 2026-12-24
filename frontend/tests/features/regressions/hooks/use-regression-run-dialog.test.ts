/**
 * useRegressionRunDialog hook tests.
 *
 * Covers opening the dialog, per-(suite, test) subset mutation, suite-level
 * toggle, submission with pair-shaped selected_tests, and duplicate map
 * surfaced to consumers for badge rendering.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { createSimpleRouterWrapper } from '../../../utils/router-test-utils'

const mockNavigate = vi.fn()

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return { ...actual, useNavigate: () => mockNavigate }
})

vi.mock('@/features/executions/api/executions', () => ({
  startExecution: vi.fn(),
}))

vi.mock('@/features/regressions/api/crud', () => ({
  fetchRegressionSuitesWithTests: vi.fn(),
}))

vi.mock('@/features/workbench/api/workbench', () => ({
  workbenchApi: { listSessionArtifacts: vi.fn(async () => ({ items: [] })) },
}))

const mockToastError = vi.fn()
vi.mock('@/components/ui/toast', () => ({
  useToast: () => ({ error: mockToastError }),
}))

import { startExecution } from '@/features/executions/api/executions'
import { workbenchApi } from '@/features/workbench/api/workbench'
import { fetchRegressionSuitesWithTests } from '@/features/regressions/api/crud'
import { useRegressionRunDialog } from '@/features/regressions/hooks/use-regression-run-dialog'
import { RECENT_ENVIRONMENTS_KEY } from '@/hooks/use-environment-select'

const SAMPLE_SUITES = [
  {
    id: 's1',
    name: 'Auth',
    tests: [
      { id: 't1', name: 'Login' },
      { id: 't2', name: 'Logout' },
    ],
  },
  {
    id: 's2',
    name: 'Billing',
    tests: [
      { id: 't1', name: 'Login' }, // same test appears in two suites
      { id: 't3', name: 'Invoice' },
    ],
  },
]

const RUN_BUSY = 'Another run is in progress. Wait for it to end or stop it, then run again.'

const ENVIRONMENTS = [
  { id: 'env-1', name: 'Development' },
  { id: 'env-2', name: 'Staging' },
]

describe('useRegressionRunDialog', () => {
  const wrapper = createSimpleRouterWrapper()

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('opens the dialog with all (suite, test) pairs pre-selected', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)

    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => {
      await result.current.openForRegression('reg-1', 'Nightly')
    })

    expect(result.current.isOpen).toBe(true)
    const allSelected = result.current.regressionSuites.every((s) =>
      s.tests.every((t) => t.selected)
    )
    expect(allSelected).toBe(true)
  })

  it('togglePair unselects only the (suite, test) pair, preserving other contexts of the same test', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)

    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => {
      await result.current.openForRegression('reg-1', 'Nightly')
    })

    act(() => {
      result.current.togglePair('s1', 't1', false)
    })

    const s1 = result.current.regressionSuites.find((s) => s.id === 's1')!
    const s2 = result.current.regressionSuites.find((s) => s.id === 's2')!
    expect(s1.tests.find((t) => t.id === 't1')!.selected).toBe(false)
    expect(s2.tests.find((t) => t.id === 't1')!.selected).toBe(true)
  })

  it('toggleSuite selects or deselects every test inside a single suite', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)

    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => {
      await result.current.openForRegression('reg-1', 'Nightly')
    })

    act(() => {
      result.current.toggleSuite('s2', false)
    })

    const s2 = result.current.regressionSuites.find((s) => s.id === 's2')!
    expect(s2.tests.every((t) => !t.selected)).toBe(true)
    // Other suite untouched
    const s1 = result.current.regressionSuites.find((s) => s.id === 's1')!
    expect(s1.tests.every((t) => t.selected)).toBe(true)
  })

  it('submit calls startExecution with pair-shaped selected_tests and navigates', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)
    vi.mocked(startExecution).mockResolvedValue({ id: 'exec-reg' })

    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => {
      await result.current.openForRegression('reg-1', 'Nightly')
    })
    act(() => {
      result.current.togglePair('s2', 't1', false)
      result.current.selectEnvironment('env-2')
    })

    await act(async () => {
      await result.current.submit()
    })

    expect(startExecution).toHaveBeenCalledWith({
      type: 'regression',
      id: 'reg-1',
      environmentId: 'env-2',
      selectedTests: [
        { suiteId: 's1', testId: 't1' },
        { suiteId: 's1', testId: 't2' },
        { suiteId: 's2', testId: 't3' },
      ],
    })
    expect(mockNavigate).toHaveBeenCalledWith('/executions/exec-reg')
  })

  it('exposes a duplicate-test map for tests appearing in 2+ suites of the regression', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)

    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => {
      await result.current.openForRegression('reg-1', 'Nightly')
    })

    // t1 is in s1 and s2; t2 is only in s1; t3 is only in s2.
    expect(result.current.duplicateTests).toEqual({ t1: ['s1', 's2'] })
  })

  it('toggleAll deselects then reselects every test across all suites', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)
    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })
    await act(async () => { await result.current.openForRegression('reg-1', 'N') })

    act(() => { result.current.toggleAll(false) })
    const allDeselected = result.current.regressionSuites.every((s) =>
      s.tests.every((t) => !t.selected)
    )
    expect(allDeselected).toBe(true)

    act(() => { result.current.toggleAll(true) })
    const allSelected = result.current.regressionSuites.every((s) =>
      s.tests.every((t) => t.selected)
    )
    expect(allSelected).toBe(true)
  })

  it('reports a failed suites read and does not open the dialog', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockRejectedValue(new Error('Network'))
    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => { await result.current.openForRegression('reg-1', 'N') })

    expect(result.current.isOpen).toBe(false)
    expect(result.current.regressionToRun).toBeNull()
    expect(result.current.regressionSuites).toEqual([])
    expect(mockToastError).toHaveBeenCalledWith('Network', 'Could Not Load Regression Suites')
  })

  it('opens with an empty list when the regression genuinely has no suites', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue([])
    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => { await result.current.openForRegression('reg-1', 'Empty') })

    expect(result.current.isOpen).toBe(true)
    expect(result.current.regressionToRun).toEqual({ id: 'reg-1', name: 'Empty' })
    expect(result.current.regressionSuites).toEqual([])
    expect(result.current.duplicateTests).toEqual({})
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it('reports a rejection that is not an Error', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockRejectedValue('gateway down')
    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => { await result.current.openForRegression('reg-1', 'N') })

    expect(result.current.isOpen).toBe(false)
    expect(mockToastError).toHaveBeenCalledWith('gateway down', 'Could Not Load Regression Suites')
  })

  it('submit is a no-op when no environment is selected', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)
    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => { await result.current.openForRegression('reg-1', 'N') })
    await act(async () => { await result.current.submit() })

    expect(startExecution).not.toHaveBeenCalled()
  })

  it('toggleSuiteExpand toggles the expanded flag on a suite', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)
    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })
    await act(async () => { await result.current.openForRegression('reg-1', 'N') })

    expect(result.current.regressionSuites[0].expanded).toBe(true)
    act(() => { result.current.toggleSuiteExpand('s1') })
    expect(result.current.regressionSuites[0].expanded).toBe(false)
  })

  it('a refused start shows Run not started and keeps the dialog open (REQ-5.2.7.10)', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)
    vi.mocked(startExecution).mockRejectedValue(Object.assign(new Error(RUN_BUSY), { status: 409 }))
    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => { await result.current.openForRegression('reg-1', 'N') })
    act(() => { result.current.selectEnvironment('env-1') })
    expect(result.current.isOpen).toBe(true)
    await act(async () => { await result.current.submit() })

    expect(mockToastError).toHaveBeenCalledWith(RUN_BUSY, 'Run not started')
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(result.current.isOpen).toBe(true)
    expect(result.current.selectedEnvironmentId).toBe('env-1')
  })

  it('opens with the Recent list kept in this browser after a run (REQ-5.2.1.28)', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)
    vi.mocked(startExecution).mockResolvedValue({ id: 'exec-1' })
    const first = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })
    await act(async () => { await first.result.current.openForRegression('reg-1', 'N') })
    act(() => { first.result.current.selectEnvironment('env-2') })
    await act(async () => { await first.result.current.submit() })
    expect(mockNavigate).toHaveBeenCalledWith('/executions/exec-1')
    first.unmount()

    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    expect(result.current.recentEnvironments).toEqual([{ id: 'env-2', name: 'Staging' }])
  })

  it('a pick closed with Cancel leaves Recent as it is (REQ-5.2.1.28)', async () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([{ id: 'env-2', name: 'Staging' }]))
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)
    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })
    await act(async () => { await result.current.openForRegression('reg-1', 'Nightly') })
    act(() => { result.current.selectEnvironment('env-1') })
    expect(result.current.selectedEnvironmentId).toBe('env-1')

    expect(result.current.recentEnvironments).toEqual([{ id: 'env-2', name: 'Staging' }])
    act(() => { result.current.close() })
    expect(JSON.parse(localStorage.getItem(RECENT_ENVIRONMENTS_KEY) ?? '[]')).toEqual([
      { id: 'env-2', name: 'Staging' },
    ])
  })

  it('a pick followed by a refused start records nothing in Recent (REQ-5.2.1.28)', async () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([{ id: 'env-2', name: 'Staging' }]))
    vi.mocked(startExecution).mockRejectedValue(Object.assign(new Error(RUN_BUSY), { status: 409 }))
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)
    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })
    await act(async () => { await result.current.openForRegression('reg-1', 'Nightly') })
    act(() => { result.current.selectEnvironment('env-1') })
    expect(result.current.selectedEnvironmentId).toBe('env-1')

    expect(result.current.recentEnvironments).toEqual([{ id: 'env-2', name: 'Staging' }])
    await act(async () => { await result.current.submit() })
    expect(mockToastError).toHaveBeenCalledWith(RUN_BUSY, 'Run not started')
    expect(JSON.parse(localStorage.getItem(RECENT_ENVIRONMENTS_KEY) ?? '[]')).toEqual([
      { id: 'env-2', name: 'Staging' },
    ])
  })

  it('a run started with a preset Environment puts it first in Recent (REQ-5.2.1.28)', async () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([{ id: 'env-2', name: 'Staging' }]))
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)
    vi.mocked(startExecution).mockResolvedValue({ id: 'exec-rerun' })
    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })
    await act(async () => { await result.current.openForRegression('reg-1', 'Nightly') })
    act(() => { result.current.presetEnvironment('env-1') })
    expect(result.current.selectedEnvironmentId).toBe('env-1')
    expect(result.current.recentEnvironments).toEqual([{ id: 'env-2', name: 'Staging' }])

    await act(async () => { await result.current.submit() })

    expect(mockNavigate).toHaveBeenCalledWith('/executions/exec-rerun')
    expect(JSON.parse(localStorage.getItem(RECENT_ENVIRONMENTS_KEY) ?? '[]')).toEqual([
      { id: 'env-1', name: 'Development' },
      { id: 'env-2', name: 'Staging' },
    ])
  })

  it('a refused start with a preset Environment records nothing in Recent (REQ-5.2.1.28)', async () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([{ id: 'env-2', name: 'Staging' }]))
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)
    vi.mocked(startExecution).mockRejectedValue(Object.assign(new Error(RUN_BUSY), { status: 409 }))
    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })
    await act(async () => { await result.current.openForRegression('reg-1', 'Nightly') })
    act(() => { result.current.presetEnvironment('env-1') })
    expect(result.current.selectedEnvironmentId).toBe('env-1')

    await act(async () => { await result.current.submit() })

    expect(mockToastError).toHaveBeenCalledWith(RUN_BUSY, 'Run not started')
    expect(JSON.parse(localStorage.getItem(RECENT_ENVIRONMENTS_KEY) ?? '[]')).toEqual([
      { id: 'env-2', name: 'Staging' },
    ])
  })

  it('drops a test from duplicateTests once it is selected in fewer than 2 suites', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)

    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => {
      await result.current.openForRegression('reg-1', 'Nightly')
    })
    expect(result.current.duplicateTests).toEqual({ t1: ['s1', 's2'] })

    // Deselect t1 in s1 -> only selected in s2 -> no longer a duplicate.
    act(() => {
      result.current.togglePair('s1', 't1', false)
    })
    expect(result.current.duplicateTests).toEqual({})

    // Deselect t1 in s2 too -> nothing selected -> still no badge.
    act(() => {
      result.current.togglePair('s2', 't1', false)
    })
    expect(result.current.duplicateTests).toEqual({})

    // Re-select in both -> badge comes back.
    act(() => {
      result.current.togglePair('s1', 't1', true)
      result.current.togglePair('s2', 't1', true)
    })
    expect(result.current.duplicateTests).toEqual({ t1: ['s1', 's2'] })
  })
})

const TWO_FILES = {
  items: [
    { path: 'out.csv', size_bytes: 10, created_at: '2026-12-22T06:38:50Z' },
    { path: 'report.json', size_bytes: 20, created_at: '2026-12-22T06:38:51Z' },
  ],
}

describe('useRegressionRunDialog - the file window (ARTIF-17)', () => {
  const wrapper = createSimpleRouterWrapper()

  async function submitWithFiles() {
    vi.clearAllMocks()
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValueOnce(TWO_FILES)
    vi.mocked(startExecution).mockResolvedValue({ id: 'exec-files' })
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(SAMPLE_SUITES)
    const { result } = renderHook(() => useRegressionRunDialog({ environments: ENVIRONMENTS }), { wrapper })
    await act(async () => result.current.openForRegression('reg-1', 'Nightly'))
    act(() => result.current.selectEnvironment('env-1'))
    await act(async () => {
      void result.current.submit()
    })
    return result
  }

  it('asks after Run was pressed, before the open Test loses its files', async () => {
    const result = await submitWithFiles()
    expect(startExecution).not.toHaveBeenCalled()
    expect(result.current.filesDialog).toMatchObject({ isOpen: true, action: 'run', entityKind: 'test', fileCount: 2 })
    await act(async () => result.current.filesDialog.onConfirm(false))
    expect(startExecution).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith('/executions/exec-files')
  })

  it('starts no Regression on Cancel', async () => {
    const result = await submitWithFiles()
    expect(startExecution).not.toHaveBeenCalled()
    await act(async () => result.current.filesDialog.onCancel())
    expect(result.current.filesDialog.isOpen).toBe(false)
    expect(startExecution).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
  })
})
