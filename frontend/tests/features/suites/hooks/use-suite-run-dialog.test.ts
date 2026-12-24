/**
 * useSuiteRunDialog hook tests.
 *
 * Covers opening the dialog, test-subset mutation, environment selection,
 * submission (calls startExecution with selectedTests + navigates), and
 * error handling. Used by the suite list container AND the suite detail
 * page, so the hook is the single source of truth for Run dialog state.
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

vi.mock('@/features/suites/api/crud', () => ({
  fetchSuiteTests: vi.fn(),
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
import { fetchSuiteTests } from '@/features/suites/api/crud'
import { useSuiteRunDialog } from '@/features/suites/hooks/use-suite-run-dialog'
import { RECENT_ENVIRONMENTS_KEY } from '@/hooks/use-environment-select'

const RUN_BUSY = 'Another run is in progress. Wait for it to end or stop it, then run again.'

const ENVIRONMENTS = [
  { id: 'env-1', name: 'Development' },
  { id: 'env-2', name: 'Staging' },
]

describe('useSuiteRunDialog', () => {
  const wrapper = createSimpleRouterWrapper()

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('opens the dialog and loads suite tests when openForSuite is called', async () => {
    vi.mocked(fetchSuiteTests).mockResolvedValue([
      { id: 't1', name: 'Login' },
      { id: 't2', name: 'Logout' },
    ])

    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => {
      await result.current.openForSuite('suite-1', 'Auth Suite')
    })

    expect(result.current.isOpen).toBe(true)
    expect(result.current.suiteToRun).toEqual({ id: 'suite-1', name: 'Auth Suite' })
    expect(result.current.suiteTests).toEqual([
      { id: 't1', name: 'Login', selected: true },
      { id: 't2', name: 'Logout', selected: true },
    ])
  })

  it('toggles a test selection in place', async () => {
    vi.mocked(fetchSuiteTests).mockResolvedValue([
      { id: 't1', name: 'Login' },
      { id: 't2', name: 'Logout' },
    ])

    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => {
      await result.current.openForSuite('suite-1', 'Auth')
    })

    act(() => {
      result.current.toggleTest('t1', false)
    })

    expect(result.current.suiteTests.find((t) => t.id === 't1')?.selected).toBe(false)
    expect(result.current.suiteTests.find((t) => t.id === 't2')?.selected).toBe(true)
  })

  it('submit calls startExecution with selected test IDs and navigates on success', async () => {
    vi.mocked(fetchSuiteTests).mockResolvedValue([
      { id: 't1', name: 'Login' },
      { id: 't2', name: 'Logout' },
    ])
    vi.mocked(startExecution).mockResolvedValue({ id: 'exec-abc' })

    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => {
      await result.current.openForSuite('suite-1', 'Auth')
    })
    act(() => {
      result.current.toggleTest('t2', false)
      result.current.selectEnvironment('env-1')
    })

    await act(async () => {
      await result.current.submit()
    })

    expect(startExecution).toHaveBeenCalledWith({
      type: 'suite',
      id: 'suite-1',
      environmentId: 'env-1',
      selectedTests: ['t1'],
    })
    expect(mockNavigate).toHaveBeenCalledWith('/executions/exec-abc')
    expect(result.current.isOpen).toBe(false)
  })

  it('reports a failed test read and does not open the dialog', async () => {
    vi.mocked(fetchSuiteTests).mockRejectedValue(new Error('Net'))
    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => { await result.current.openForSuite('s1', 'S') })

    expect(result.current.isOpen).toBe(false)
    expect(result.current.suiteToRun).toBeNull()
    expect(result.current.suiteTests).toEqual([])
    expect(mockToastError).toHaveBeenCalledWith('Net', 'Could Not Load Suite Tests')
  })

  it('opens with an empty list when the suite genuinely has no tests', async () => {
    vi.mocked(fetchSuiteTests).mockResolvedValue([])
    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => { await result.current.openForSuite('s1', 'Empty Suite') })

    expect(result.current.isOpen).toBe(true)
    expect(result.current.suiteToRun).toEqual({ id: 's1', name: 'Empty Suite' })
    expect(result.current.suiteTests).toEqual([])
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it('close clears the dialog back to its resting state', async () => {
    vi.mocked(fetchSuiteTests).mockResolvedValue([{ id: 't1', name: 'Login' }])
    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => { await result.current.openForSuite('s1', 'S') })
    act(() => { result.current.close() })

    expect(result.current.isOpen).toBe(false)
    expect(result.current.suiteToRun).toBeNull()
    expect(result.current.suiteTests).toEqual([])
  })

  it('reports a rejection that is not an Error', async () => {
    vi.mocked(fetchSuiteTests).mockRejectedValue('gateway down')
    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => { await result.current.openForSuite('s1', 'S') })

    expect(result.current.isOpen).toBe(false)
    expect(mockToastError).toHaveBeenCalledWith('gateway down', 'Could Not Load Suite Tests')
  })

  it('submit is a no-op when no environment is selected', async () => {
    vi.mocked(fetchSuiteTests).mockResolvedValue([{ id: 't1', name: 'Login' }])
    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => { await result.current.openForSuite('s1', 'S') })
    // Don't select an environment
    await act(async () => { await result.current.submit() })

    expect(startExecution).not.toHaveBeenCalled()
  })

  it('a refused start shows Run not started and keeps the dialog open (REQ-5.2.7.10)', async () => {
    vi.mocked(fetchSuiteTests).mockResolvedValue([{ id: 't1', name: 'Login' }])
    vi.mocked(startExecution).mockRejectedValue(Object.assign(new Error(RUN_BUSY), { status: 409 }))

    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => {
      await result.current.openForSuite('suite-1', 'Auth')
    })
    act(() => {
      result.current.selectEnvironment('env-1')
    })
    expect(result.current.isOpen).toBe(true)

    await act(async () => {
      await result.current.submit()
    })

    expect(mockToastError).toHaveBeenCalledWith(RUN_BUSY, 'Run not started')
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(result.current.isOpen).toBe(true)
    expect(result.current.selectedEnvironmentId).toBe('env-1')
    expect(result.current.suiteTests).toEqual([{ id: 't1', name: 'Login', selected: true }])
  })

  it('opens with the Recent list kept in this browser (REQ-5.2.1.28)', () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([{ id: 'env-2', name: 'Staging' }]))

    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    expect(result.current.recentEnvironments).toEqual([{ id: 'env-2', name: 'Staging' }])
  })

  it('a pick closed with Cancel leaves Recent as it is (REQ-5.2.1.28)', async () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([{ id: 'env-2', name: 'Staging' }]))
    vi.mocked(fetchSuiteTests).mockResolvedValue([{ id: 't1', name: 'Login' }])
    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })
    await act(async () => { await result.current.openForSuite('suite-1', 'Auth') })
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
    vi.mocked(fetchSuiteTests).mockResolvedValue([{ id: 't1', name: 'Login' }])
    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })
    await act(async () => { await result.current.openForSuite('suite-1', 'Auth') })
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
    vi.mocked(fetchSuiteTests).mockResolvedValue([{ id: 't1', name: 'Login' }])
    vi.mocked(startExecution).mockResolvedValue({ id: 'exec-rerun' })
    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })
    await act(async () => { await result.current.openForSuite('suite-1', 'Auth') })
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
    vi.mocked(fetchSuiteTests).mockResolvedValue([{ id: 't1', name: 'Login' }])
    vi.mocked(startExecution).mockRejectedValue(Object.assign(new Error(RUN_BUSY), { status: 409 }))
    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })
    await act(async () => { await result.current.openForSuite('suite-1', 'Auth') })
    act(() => { result.current.presetEnvironment('env-1') })
    expect(result.current.selectedEnvironmentId).toBe('env-1')

    await act(async () => { await result.current.submit() })

    expect(mockToastError).toHaveBeenCalledWith(RUN_BUSY, 'Run not started')
    expect(JSON.parse(localStorage.getItem(RECENT_ENVIRONMENTS_KEY) ?? '[]')).toEqual([
      { id: 'env-2', name: 'Staging' },
    ])
  })

  it('toggleAllTests flips every test to the given value', async () => {
    vi.mocked(fetchSuiteTests).mockResolvedValue([
      { id: 't1', name: 'A' },
      { id: 't2', name: 'B' },
      { id: 't3', name: 'C' },
    ])
    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })

    await act(async () => {
      await result.current.openForSuite('suite-1', 'S')
    })

    act(() => {
      result.current.toggleAllTests(false)
    })
    expect(result.current.suiteTests.every((t) => !t.selected)).toBe(true)

    act(() => {
      result.current.toggleAllTests(true)
    })
    expect(result.current.suiteTests.every((t) => t.selected)).toBe(true)
  })
})

const TWO_FILES = {
  items: [
    { path: 'out.csv', size_bytes: 10, created_at: '2026-12-22T06:38:50Z' },
    { path: 'report.json', size_bytes: 20, created_at: '2026-12-22T06:38:51Z' },
  ],
}

describe('useSuiteRunDialog - the file window (ARTIF-17)', () => {
  const wrapper = createSimpleRouterWrapper()

  async function submitWithFiles() {
    vi.clearAllMocks()
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValueOnce(TWO_FILES)
    vi.mocked(startExecution).mockResolvedValue({ id: 'exec-files' })
    vi.mocked(fetchSuiteTests).mockResolvedValue([{ id: 't1', name: 'Login' }])
    const { result } = renderHook(() => useSuiteRunDialog({ environments: ENVIRONMENTS }), { wrapper })
    await act(async () => result.current.openForSuite('suite-1', 'Auth'))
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

  it('starts no Suite on Cancel', async () => {
    const result = await submitWithFiles()
    expect(startExecution).not.toHaveBeenCalled()
    await act(async () => result.current.filesDialog.onCancel())
    expect(result.current.filesDialog.isOpen).toBe(false)
    expect(startExecution).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
  })
})
