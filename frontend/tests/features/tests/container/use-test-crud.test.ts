/**
 * useTestCrud - New Test / Open in Workbench session gates.
 *
 * Module: frontend/src/features/tests/container/use-test-crud.ts
 *
 * handleNewTest probes the CURRENT session (not just a running one) and gates
 * on `isDirty || session`, exactly like its sibling handleOpenInWorkbench -
 * closing the silent-wipe hole where a clean canvas + terminal session was
 * cleared without any prompt. Both handlers fetch the session artifact count
 * when they open the switch dialog so the dialog can render the
 * file rows; tracked sessions never produce a positive count
 * (their artifacts persist in the permanent store).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useTestCrud } from '@/features/tests/container/use-test-crud'
import { addTestToSuite, removeTestFromSuite } from '@/features/suites/api/crud'
import { batchDeleteTests, cloneTest, deleteTest, updateTestMetadata } from '@/features/tests/api/crud'
import { workbenchApi } from '@/features/workbench/api/workbench'
import { readRuntimeOptions, useCanvasOptionsStore } from '@/features/workbench/stores/canvas-options-store'
import { useLogStore } from '@/features/workbench/stores/log-store'
import type { Test } from '@/features/tests/api/types'
import { handleDeleteConflict } from '@/lib/delete-conflict-toast'
const mockNavigate = vi.fn()

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})

const { storeState } = vi.hoisted(() => ({
  storeState: {
    isDirty: false,
    editingTestId: null as string | null,
    reset: vi.fn(),
    setEditingTest: vi.fn(),
  },
}))

vi.mock('@/features/workbench/stores/workflow-store', () => {
  const useWorkflowStore = Object.assign(
    vi.fn((selector?: (s: typeof storeState) => unknown) =>
      selector ? selector(storeState) : storeState
    ),
    { getState: () => storeState }
  )
  return { useWorkflowStore }
})

vi.mock('@/features/workbench/api/workbench', () => ({
  workbenchApi: {
    getCurrentSession: vi.fn(),
    getRunningSession: vi.fn(),
    clearSession: vi.fn().mockResolvedValue({ cleared: true }),
    listSessionArtifacts: vi.fn().mockResolvedValue({ items: [] }),
  },
}))

vi.mock('@/features/tests/api/testdata', () => ({
  testdataApi: {
    uploadState: vi.fn().mockResolvedValue({ uploads: [], interruptions: [] }),
  },
}))

vi.mock('@/features/tests/api/crud', () => ({
  deleteTest: vi.fn(),
  cloneTest: vi.fn(),
  batchDeleteTests: vi.fn(),
  updateTestMetadata: vi.fn(),
}))

vi.mock('@/features/suites/api/crud', () => ({
  addTestToSuite: vi.fn(),
  removeTestFromSuite: vi.fn(),
}))

const { mockToastError } = vi.hoisted(() => ({ mockToastError: vi.fn() }))

vi.mock('@/components/ui/toast', () => ({
  useToast: () => ({ success: vi.fn(), error: mockToastError, info: vi.fn(), warning: vi.fn() }),
}))

vi.mock('@/lib/delete-conflict-toast', () => ({
  handleDeleteConflict: vi.fn().mockReturnValue(false),
}))

interface SessionShape {
  session_id: string
  status: string
  test_id: string
  websocket_topic: string
  test_name?: string | null
  execution_id?: string | null
  parent_execution_id?: string | null
}

function mockSession(session: SessionShape | null) {
  vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue(session as never)
  vi.mocked(workbenchApi.getRunningSession).mockResolvedValue(
    session && (session.status === 'running' || session.status === 'paused')
      ? { testName: session.test_name ?? null }
      : null
  )
}

function makeSession(overrides: Partial<SessionShape> = {}): SessionShape {
  return {
    session_id: 'sess-1',
    status: 'passed',
    test_id: 'test-42',
    websocket_topic: 'workbench:sess-1',
    test_name: 'Recovered Test',
    execution_id: null,
    parent_execution_id: null,
    ...overrides,
  }
}

const NAMED_TESTS = [
  { id: 'test-1', name: 'Login' },
  { id: 'test-2', name: 'Checkout' },
] as unknown as Test[]

function createDeps() {
  return {
    tests: [] as Test[],
    selectedIds: [] as string[],
    clearSelection: vi.fn(),
    setSelectionModeActive: vi.fn(),
    loadData: vi.fn().mockResolvedValue(undefined),
    setSwitchTestDialogOpen: vi.fn(),
    setSwitchTestExecutionActive: vi.fn(),
    setPendingOpenTestId: vi.fn(),
    setNewTestDialogOpen: vi.fn(),
    setRunningSession: vi.fn(),
    setSessionArtifactCount: vi.fn(),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  storeState.isDirty = false
  storeState.editingTestId = null
  vi.mocked(workbenchApi.clearSession).mockResolvedValue({ cleared: true })
  vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue({ items: [] })
  mockSession(null)
})

describe('useTestCrud - handleNewTest session gate', () => {
  it('opens the switch dialog when a terminal session exists on a clean canvas', async () => {
    mockSession(makeSession({ status: 'passed' }))
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleNewTest()
    })

    expect(deps.setSwitchTestDialogOpen).toHaveBeenCalledWith(true)
    expect(deps.setSwitchTestExecutionActive).toHaveBeenCalledWith(true)
    expect(deps.setNewTestDialogOpen).not.toHaveBeenCalled()
  })

  it('goes straight to the new-test dialog when clean with no session', async () => {
    mockSession(null)
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleNewTest()
    })

    expect(deps.setNewTestDialogOpen).toHaveBeenCalledWith(true)
    expect(deps.setSwitchTestDialogOpen).not.toHaveBeenCalled()
    expect(deps.setRunningSession).not.toHaveBeenCalled()
  })

  it('still clears a cleanly-open test (no session) before the new-test dialog', async () => {
    mockSession(null)
    storeState.editingTestId = 'test-open'
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleNewTest()
    })

    expect(storeState.reset).toHaveBeenCalled()
    expect(workbenchApi.clearSession).toHaveBeenCalled()
    expect(deps.setNewTestDialogOpen).toHaveBeenCalledWith(true)
  })

  it('reports a failed session clear and does not start the new test', async () => {
    mockSession(null)
    storeState.editingTestId = 'test-open'
    vi.mocked(workbenchApi.clearSession).mockRejectedValue(new Error('Service Unavailable'))
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleNewTest()
    })

    expect(mockToastError).toHaveBeenCalledWith(
      'The workbench session is still open on the server: Service Unavailable',
      'Session Not Cleared',
    )
    // The open test stays on the canvas and no new test is offered.
    expect(storeState.reset).not.toHaveBeenCalled()
    expect(deps.setNewTestDialogOpen).not.toHaveBeenCalled()
  })

  it('reports a failed session read and does not open the new-test dialog', async () => {
    vi.mocked(workbenchApi.getRunningSession).mockRejectedValue(new Error('Service Unavailable'))
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleNewTest()
    })

    expect(mockToastError).toHaveBeenCalledWith(
      'Could not read the workbench session: Service Unavailable',
      'New Test Not Started',
    )
    expect(deps.setNewTestDialogOpen).not.toHaveBeenCalled()
    expect(deps.setSwitchTestDialogOpen).not.toHaveBeenCalled()
    expect(deps.setRunningSession).not.toHaveBeenCalled()
  })

  it('reports a failed artifact read and does not open the switch dialog', async () => {
    mockSession(makeSession({ status: 'passed' }))
    vi.mocked(workbenchApi.listSessionArtifacts).mockRejectedValue(new Error('Gateway Timeout'))
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleNewTest()
    })

    expect(mockToastError).toHaveBeenCalledWith(
      'Could not read the workbench session: Gateway Timeout',
      'New Test Not Started',
    )
    expect(deps.setSwitchTestDialogOpen).not.toHaveBeenCalled()
  })

  it('still blocks while a session is running', async () => {
    mockSession(makeSession({ status: 'running', test_name: 'Live Run' }))
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleNewTest()
    })

    expect(deps.setRunningSession).toHaveBeenCalledWith({ testName: 'Live Run' })
    expect(deps.setSwitchTestDialogOpen).not.toHaveBeenCalled()
    expect(deps.setNewTestDialogOpen).not.toHaveBeenCalled()
  })

  it('opens the switch dialog for a dirty canvas without a session (no execution variant)', async () => {
    mockSession(null)
    storeState.isDirty = true
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleNewTest()
    })

    expect(deps.setSwitchTestDialogOpen).toHaveBeenCalledWith(true)
    expect(deps.setSwitchTestExecutionActive).toHaveBeenCalledWith(false)
    expect(deps.setNewTestDialogOpen).not.toHaveBeenCalled()
  })

  it('fetches the artifact count for the dialog callout on an ephemeral session', async () => {
    mockSession(makeSession({ status: 'passed' }))
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue({
      items: [
        { path: 'report.json', size_bytes: 1024, created_at: '2026-07-02T10:00:00+00:00' },
        { path: 'output/data.json', size_bytes: 2048, created_at: '2026-07-02T10:00:01+00:00' },
      ],
    })
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleNewTest()
    })

    expect(workbenchApi.listSessionArtifacts).toHaveBeenCalled()
    expect(deps.setSessionArtifactCount).toHaveBeenCalledWith(2)
  })

  it('never sets a positive artifact count for a tracked session', async () => {
    mockSession(makeSession({ status: 'passed', execution_id: 'exec-9' }))
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue({
      items: [
        { path: 'report.json', size_bytes: 1024, created_at: '2026-07-02T10:00:00+00:00' },
      ],
    })
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleNewTest()
    })

    for (const call of deps.setSessionArtifactCount.mock.calls) {
      expect(call[0]).toBe(0)
    }
  })
})

describe('useTestCrud - handleOpenInWorkbench artifact count', () => {
  it('fetches the artifact count when the switch dialog opens over a terminal session', async () => {
    mockSession(makeSession({ status: 'failed' }))
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue({
      items: [
        { path: 'report.json', size_bytes: 1024, created_at: '2026-07-02T10:00:00+00:00' },
        { path: 'output/data.json', size_bytes: 2048, created_at: '2026-07-02T10:00:01+00:00' },
      ],
    })
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleOpenInWorkbench('test-other')
    })

    expect(deps.setSwitchTestDialogOpen).toHaveBeenCalledWith(true)
    expect(deps.setPendingOpenTestId).toHaveBeenCalledWith('test-other')
    expect(deps.setSessionArtifactCount).toHaveBeenCalledWith(2)
  })

  it('reports a failed session read and does not navigate', async () => {
    vi.mocked(workbenchApi.getCurrentSession).mockRejectedValue(new Error('Service Unavailable'))
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleOpenInWorkbench('test-other')
    })

    expect(mockToastError).toHaveBeenCalledWith(
      'Could not read the workbench session: Service Unavailable',
      'Test Not Opened',
    )
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(deps.setSwitchTestDialogOpen).not.toHaveBeenCalled()
  })

  it('navigates directly when clean with no session (count stays untouched at a positive value never set)', async () => {
    mockSession(null)
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleOpenInWorkbench('test-other')
    })

    expect(mockNavigate).toHaveBeenCalledWith('/workbench?editTest=test-other')
    expect(deps.setSwitchTestDialogOpen).not.toHaveBeenCalled()
    for (const call of deps.setSessionArtifactCount.mock.calls) {
      expect(call[0]).toBe(0)
    }
  })
})

describe('useTestCrud - suite membership', () => {
  let consoleSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(addTestToSuite).mockResolvedValue(undefined)
    vi.mocked(removeTestFromSuite).mockResolvedValue(undefined)
  })

  afterEach(() => {
    consoleSpy.mockRestore()
  })

  it('adds the test to the suite, then reloads', async () => {
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleAddToSuite('test-1', 'suite-1')
    })

    expect(addTestToSuite).toHaveBeenCalledWith('suite-1', 'test-1')
    expect(deps.loadData).toHaveBeenCalled()
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it('reports a failed add where the user is looking', async () => {
    vi.mocked(addTestToSuite).mockRejectedValue(new Error('Service Unavailable'))
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleAddToSuite('test-1', 'suite-1')
    })

    expect(mockToastError).toHaveBeenCalledWith('Service Unavailable', 'Add to Suite Failed')
    expect(deps.loadData).not.toHaveBeenCalled()
    expect(consoleSpy).toHaveBeenCalledExactlyOnceWith(
      'Failed to add test to suite:',
      expect.objectContaining({ message: 'Service Unavailable' })
    )
  })

  it('reports a non-Error add rejection verbatim', async () => {
    vi.mocked(addTestToSuite).mockRejectedValue('weird')
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleAddToSuite('test-1', 'suite-1')
    })

    expect(mockToastError).toHaveBeenCalledWith('weird', 'Add to Suite Failed')
    expect(consoleSpy).toHaveBeenCalledExactlyOnceWith('Failed to add test to suite:', 'weird')
  })

  it('removes the test from the suite, then reloads', async () => {
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleRemoveFromSuite('test-1', 'suite-1')
    })

    expect(removeTestFromSuite).toHaveBeenCalledWith('suite-1', 'test-1')
    expect(deps.loadData).toHaveBeenCalled()
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it('reports a failed remove where the user is looking', async () => {
    vi.mocked(removeTestFromSuite).mockRejectedValue(new Error('Service Unavailable'))
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleRemoveFromSuite('test-1', 'suite-1')
    })

    expect(mockToastError).toHaveBeenCalledWith('Service Unavailable', 'Remove from Suite Failed')
    expect(deps.loadData).not.toHaveBeenCalled()
    expect(consoleSpy).toHaveBeenCalledExactlyOnceWith(
      'Failed to remove test from suite:',
      expect.objectContaining({ message: 'Service Unavailable' })
    )
  })

  it('reports a non-Error remove rejection verbatim', async () => {
    vi.mocked(removeTestFromSuite).mockRejectedValue('weird')
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleRemoveFromSuite('test-1', 'suite-1')
    })

    expect(mockToastError).toHaveBeenCalledWith('weird', 'Remove from Suite Failed')
    expect(consoleSpy).toHaveBeenCalledExactlyOnceWith('Failed to remove test from suite:', 'weird')
  })
})

describe('useTestCrud - handleBulkAddToSuite', () => {
  beforeEach(() => {
    vi.mocked(addTestToSuite).mockResolvedValue(undefined)
  })

  it('does nothing when nothing is selected', async () => {
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleBulkAddToSuite('suite-1')
    })

    expect(addTestToSuite).not.toHaveBeenCalled()
    expect(deps.loadData).not.toHaveBeenCalled()
  })

  it('adds every selected test, then clears the selection and reloads', async () => {
    const deps = { ...createDeps(), selectedIds: ['test-1', 'test-2'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleBulkAddToSuite('suite-1')
    })

    expect(addTestToSuite).toHaveBeenCalledWith('suite-1', 'test-1')
    expect(addTestToSuite).toHaveBeenCalledWith('suite-1', 'test-2')
    expect(deps.clearSelection).toHaveBeenCalled()
    expect(deps.setSelectionModeActive).toHaveBeenCalledWith(false)
    expect(deps.loadData).toHaveBeenCalled()
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it('reports the failure and keeps the selection when an add fails', async () => {
    vi.mocked(addTestToSuite).mockRejectedValue(new Error('Service Unavailable'))
    const deps = { ...createDeps(), selectedIds: ['test-1', 'test-2'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleBulkAddToSuite('suite-1')
    })

    expect(mockToastError).toHaveBeenCalledWith('Service Unavailable', 'Add to Suite Failed')
    expect(deps.clearSelection).not.toHaveBeenCalled()
    expect(deps.loadData).toHaveBeenCalled()
  })

  it('names what landed when only some adds fail', async () => {
    vi.mocked(addTestToSuite)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Service Unavailable'))
    const deps = { ...createDeps(), selectedIds: ['test-1', 'test-2'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleBulkAddToSuite('suite-1')
    })

    expect(mockToastError).toHaveBeenCalledWith(
      'Added 1 of 2 tests to the suite. The rest failed: Service Unavailable',
      'Add to Suite Failed'
    )
    expect(deps.clearSelection).not.toHaveBeenCalled()
    expect(deps.setSelectionModeActive).not.toHaveBeenCalled()
    expect(deps.loadData).toHaveBeenCalled()
  })

  it('reports a non-Error rejection verbatim', async () => {
    vi.mocked(addTestToSuite).mockRejectedValue('weird')
    const deps = { ...createDeps(), selectedIds: ['test-1'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleBulkAddToSuite('suite-1')
    })

    expect(mockToastError).toHaveBeenCalledWith('weird', 'Add to Suite Failed')
  })
})

describe('useTestCrud - handleBulkRemoveFromSuite', () => {
  beforeEach(() => {
    vi.mocked(removeTestFromSuite).mockResolvedValue(undefined)
  })

  it('does nothing when nothing is selected', async () => {
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleBulkRemoveFromSuite('suite-1')
    })

    expect(removeTestFromSuite).not.toHaveBeenCalled()
    expect(deps.loadData).not.toHaveBeenCalled()
  })

  it('removes every selected test, then clears the selection and reloads', async () => {
    const deps = { ...createDeps(), selectedIds: ['test-1', 'test-2'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleBulkRemoveFromSuite('suite-1')
    })

    expect(removeTestFromSuite).toHaveBeenCalledWith('suite-1', 'test-1')
    expect(removeTestFromSuite).toHaveBeenCalledWith('suite-1', 'test-2')
    expect(deps.clearSelection).toHaveBeenCalled()
    expect(deps.setSelectionModeActive).toHaveBeenCalledWith(false)
    expect(deps.loadData).toHaveBeenCalled()
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it('reports the failure and keeps the selection when a remove fails', async () => {
    vi.mocked(removeTestFromSuite).mockRejectedValue(new Error('Service Unavailable'))
    const deps = { ...createDeps(), selectedIds: ['test-1', 'test-2'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleBulkRemoveFromSuite('suite-1')
    })

    expect(mockToastError).toHaveBeenCalledWith('Service Unavailable', 'Remove from Suite Failed')
    expect(deps.clearSelection).not.toHaveBeenCalled()
    expect(deps.setSelectionModeActive).not.toHaveBeenCalled()
    expect(deps.loadData).toHaveBeenCalled()
  })

  it('names what landed when only some removes fail', async () => {
    vi.mocked(removeTestFromSuite)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Service Unavailable'))
    const deps = { ...createDeps(), selectedIds: ['test-1', 'test-2'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleBulkRemoveFromSuite('suite-1')
    })

    expect(mockToastError).toHaveBeenCalledWith(
      'Removed 1 of 2 tests from the suite. The rest failed: Service Unavailable',
      'Remove from Suite Failed'
    )
    expect(deps.clearSelection).not.toHaveBeenCalled()
    expect(deps.setSelectionModeActive).not.toHaveBeenCalled()
    expect(deps.loadData).toHaveBeenCalled()
  })

  it('reports a non-Error rejection verbatim', async () => {
    vi.mocked(removeTestFromSuite).mockRejectedValue('weird')
    const deps = { ...createDeps(), selectedIds: ['test-1'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      await result.current.handleBulkRemoveFromSuite('suite-1')
    })

    expect(mockToastError).toHaveBeenCalledWith('weird', 'Remove from Suite Failed')
  })
})

describe('useTestCrud - handleBulkDuplicate', () => {
  beforeEach(() => {
    vi.mocked(cloneTest).mockResolvedValue({ id: 'clone-1' } as never)
  })

  it('duplicates every selected test, then clears the selection and reloads', async () => {
    const deps = { ...createDeps(), selectedIds: ['test-1', 'test-2'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      result.current.handleBulkDuplicate()
    })

    expect(cloneTest).toHaveBeenCalledWith('test-1')
    expect(cloneTest).toHaveBeenCalledWith('test-2')
    expect(deps.clearSelection).toHaveBeenCalled()
    expect(deps.setSelectionModeActive).toHaveBeenCalledWith(false)
    expect(deps.loadData).toHaveBeenCalled()
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it('names every Test and the reason once when every duplicate fails (REQ-5.2.1.35)', async () => {
    vi.mocked(cloneTest).mockRejectedValue(new Error('Service Unavailable'))
    const deps = { ...createDeps(), tests: NAMED_TESTS, selectedIds: ['test-1', 'test-2'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      result.current.handleBulkDuplicate()
    })

    expect(mockToastError).toHaveBeenCalledExactlyOnceWith(
      '0 of 2 tests were duplicated. Not duplicated: "Login", "Checkout" (Service Unavailable).',
      'Duplicate Failed'
    )
    expect(deps.loadData).toHaveBeenCalled()
  })

  it('names the refused Test and clears the selection when only some duplicates fail (REQ-5.2.1.35)', async () => {
    vi.mocked(cloneTest)
      .mockResolvedValueOnce({ id: 'clone-1' } as never)
      .mockRejectedValueOnce(new Error('Service Unavailable'))
    const deps = { ...createDeps(), tests: NAMED_TESTS, selectedIds: ['test-1', 'test-2'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      result.current.handleBulkDuplicate()
    })

    expect(mockToastError).toHaveBeenCalledWith(
      '1 of 2 tests were duplicated. Not duplicated: "Checkout" (Service Unavailable).',
      'Duplicate Failed'
    )
    expect(deps.clearSelection).toHaveBeenCalled()
    expect(deps.setSelectionModeActive).toHaveBeenCalledWith(false)
    expect(deps.loadData).toHaveBeenCalled()
  })

  it('reports a non-Error rejection verbatim', async () => {
    vi.mocked(cloneTest).mockRejectedValue('weird')
    const deps = { ...createDeps(), tests: NAMED_TESTS, selectedIds: ['test-1'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => {
      result.current.handleBulkDuplicate()
    })

    expect(mockToastError).toHaveBeenCalledWith(
      '0 of 1 tests were duplicated. Not duplicated: "Login" (weird).',
      'Duplicate Failed'
    )
  })
})

describe('useTestCrud - the handlers that open a dialog', () => {
  const TESTS = [{ id: 'test-1', name: 'Login Test' }] as unknown as Parameters<typeof useTestCrud>[0]['tests']
  const render = (overrides: Partial<Parameters<typeof useTestCrud>[0]> = {}) =>
    renderHook(() => useTestCrud({ ...createDeps(), tests: TESTS, ...overrides }))

  it.each([
    ['test-1', 'Login Test'],
    ['gone', 'gone'],
  ])('edits the test %s under the name %s', (id, name) => {
    const { result } = render()

    act(() => result.current.handleEditTest(id))

    expect(result.current.testToEdit).toEqual({ id, name })
    expect(result.current.editDialogOpen).toBe(true)
  })

  it.each([
    ['test-1', 'Login Test'],
    ['gone', 'gone'],
  ])('asks before deleting the test %s under the name %s', (id, name) => {
    const { result } = render()

    act(() => result.current.handleDeleteTest(id))

    expect(result.current.testToDelete).toEqual({ id, name })
    expect(result.current.deleteDialogOpen).toBe(true)
  })

  it.each([
    [[], false],
    [['test-1'], true],
  ])('asks before a bulk delete of %j: %s', (selectedIds, open) => {
    const { result } = render({ selectedIds })

    act(() => result.current.handleBulkDelete())

    expect(result.current.bulkDeleteDialogOpen).toBe(open)
  })
})

describe('useTestCrud - handleOpenInWorkbench over what is open or running', () => {
  it('the open Test goes straight to the Workbench', async () => {
    storeState.editingTestId = 'test-1'
    storeState.isDirty = true
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => result.current.handleOpenInWorkbench('test-1'))

    expect(mockNavigate).toHaveBeenCalledExactlyOnceWith('/workbench?editTest=test-1')
    expect(workbenchApi.getCurrentSession).not.toHaveBeenCalled()
    expect(deps.setSwitchTestDialogOpen).not.toHaveBeenCalled()
  })

  it.each([
    ['running', 'Live Run'],
    ['paused', null],
  ])('a running or paused session of another Test asks first: %s, named %s', async (status, testName) => {
    mockSession(makeSession({ status, test_name: testName ?? undefined }))
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => result.current.handleOpenInWorkbench('test-other'))

    expect(deps.setRunningSession).toHaveBeenCalledExactlyOnceWith({ testName })
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(deps.setSwitchTestDialogOpen).not.toHaveBeenCalled()
  })
})

describe('useTestCrud - save and close of the edit window', () => {
  const PAYLOAD = { name: 'Renamed', description: '', tags: ['smoke'] }

  beforeEach(() => {
    storeState.editingTestId = 'test-1'
    vi.mocked(updateTestMetadata).mockResolvedValue({} as Awaited<ReturnType<typeof updateTestMetadata>>)
  })

  it('saving the open Test renames it and sends no description when it is empty', async () => {
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(() => result.current.handleEditMetadataSave({ ...PAYLOAD, testId: 'test-1' }))

    expect(updateTestMetadata).toHaveBeenCalledExactlyOnceWith('test-1', {
      name: 'Renamed',
      description: undefined,
      tags: ['smoke'],
    })
    expect(storeState.setEditingTest).toHaveBeenCalledExactlyOnceWith('test-1', 'Renamed')
    expect(deps.loadData).toHaveBeenCalledExactlyOnceWith()
  })

  it('saving another Test renames nothing', async () => {
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))

    await act(() => result.current.handleEditMetadataSave({ ...PAYLOAD, description: 'Checks it', testId: 'test-2' }))

    expect(updateTestMetadata).toHaveBeenCalledExactlyOnceWith('test-2', {
      name: 'Renamed',
      description: 'Checks it',
      tags: ['smoke'],
    })
    expect(storeState.setEditingTest).not.toHaveBeenCalled()
    expect(deps.loadData).toHaveBeenCalledExactlyOnceWith()
  })

  it('closing the edit window clears both states', () => {
    const { result } = renderHook(() => useTestCrud(createDeps()))
    act(() => result.current.handleEditTest('test-1'))
    expect(result.current.editDialogOpen).toBe(true)

    act(() => result.current.handleCloseEditDialog())

    expect(result.current.editDialogOpen).toBe(false)
    expect(result.current.testToEdit).toBeNull()
  })
})

describe('useTestCrud - confirmed deletes', () => {
  beforeEach(() => {
    vi.mocked(deleteTest).mockResolvedValue(undefined)
    vi.mocked(batchDeleteTests).mockImplementation(async (ids) => ({ deleted: ids, failed: [] }))
  })

  it('a second confirm with no Test queued deletes once and shows no error toast', async () => {
    const { result } = renderHook(() => useTestCrud(createDeps()))
    act(() => result.current.handleDeleteTest('test-1'))
    await act(async () => result.current.confirmDeleteTest())
    expect(result.current.testToDelete).toBeNull()

    await act(async () => result.current.confirmDeleteTest())

    expect(deleteTest).toHaveBeenCalledExactlyOnceWith('test-1')
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it.each([
    ['the open Test', 'test-1', 1],
    ['another Test', 'test-2', 0],
  ])('deleting the open Test resets the canvas, another Test does not: %s', async (_case, id, resets) => {
    storeState.editingTestId = 'test-1'
    const { result } = renderHook(() => useTestCrud(createDeps()))
    act(() => result.current.handleDeleteTest(id))

    await act(async () => result.current.confirmDeleteTest())

    expect(deleteTest).toHaveBeenCalledExactlyOnceWith(id)
    expect(storeState.reset).toHaveBeenCalledTimes(resets)
  })

  describe('the canvas of the open Test', () => {
    beforeEach(() => {
      storeState.editingTestId = 'test-1'
      useLogStore.getState().clearLogs()
      useLogStore.getState().addEntry({
        id: 'l-1',
        timestamp: '2026-12-22T06:38:50.324Z',
        level: 'INFO',
        message: 'of the open Test',
        source: 'Log',
      })
      useCanvasOptionsStore.getState().clear()
      useCanvasOptionsStore.getState().setRuntimeOptions({ logLevel: 'DEBUG' })
    })

    const isLeft = () => ({
      lines: useLogStore.getState().entries.length,
      level: readRuntimeOptions().logLevel,
      cleared: vi.mocked(workbenchApi.clearSession).mock.calls.length,
    })

    it.each([
      ['closes with it', 'test-1', { lines: 0, level: 'INFO', cleared: 1 }],
      ['stays when another Test is deleted', 'test-2', { lines: 1, level: 'DEBUG', cleared: 0 }],
    ])('%s', async (_case, id, left) => {
      const { result } = renderHook(() => useTestCrud(createDeps()))
      act(() => result.current.handleDeleteTest(id))
      await act(async () => result.current.confirmDeleteTest())
      expect(deleteTest).toHaveBeenCalledExactlyOnceWith(id)
      expect(isLeft()).toEqual(left)
    })

    it.each([
      ['closes with it in a bulk delete', ['test-1', 'test-2'], { lines: 0, level: 'INFO', cleared: 1 }],
      ['stays in a bulk delete of others', ['test-2', 'test-3'], { lines: 1, level: 'DEBUG', cleared: 0 }],
    ])('%s', async (_case, selectedIds, left) => {
      const { result } = renderHook(() => useTestCrud({ ...createDeps(), selectedIds }))
      await act(async () => result.current.confirmBulkDelete())
      expect(batchDeleteTests).toHaveBeenCalledExactlyOnceWith(selectedIds)
      expect(isLeft()).toEqual(left)
    })
  })

  it('a delete refused while the Test runs shows the conflict toast only', async () => {
    const refusal = new Error('Test has active executions')
    vi.mocked(deleteTest).mockRejectedValue(refusal)
    vi.mocked(handleDeleteConflict).mockReturnValue(true)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const deps = createDeps()
    const { result } = renderHook(() => useTestCrud(deps))
    act(() => result.current.handleDeleteTest('test-1'))

    await act(async () => result.current.confirmDeleteTest())

    expect(handleDeleteConflict).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ error: refusal, entityType: 'test' }),
    )
    expect(mockToastError).not.toHaveBeenCalled()
    expect(consoleError).not.toHaveBeenCalled()
    expect(deps.loadData).not.toHaveBeenCalled()
  })

  it('a bulk confirm with nothing selected deletes nothing', async () => {
    const deps = createDeps()
    const { result, rerender } = renderHook(({ selectedIds }) => useTestCrud({ ...deps, selectedIds }), {
      initialProps: { selectedIds: ['test-1'] },
    })
    await act(async () => result.current.confirmBulkDelete())
    expect(deps.clearSelection).toHaveBeenCalledTimes(1)
    rerender({ selectedIds: [] })

    await act(async () => result.current.confirmBulkDelete())

    expect(batchDeleteTests).toHaveBeenCalledExactlyOnceWith(['test-1'])
  })

  it.each([
    ['the open Test is selected', 'test-1', 1],
    ['the open Test is not selected', 'test-3', 0],
    ['no Test is open', null, 0],
  ])('a bulk delete resets the canvas only when it deleted the open Test: %s', async (_case, open, resets) => {
    storeState.editingTestId = open
    const deps = { ...createDeps(), selectedIds: ['test-1', 'test-2'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => result.current.confirmBulkDelete())

    expect(deps.loadData).toHaveBeenCalledExactlyOnceWith()
    expect(storeState.reset).toHaveBeenCalledTimes(resets)
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it('keeps the open Test and its edits when the delete refuses it, and names it in the error toast (REQ-5.2.1.35)', async () => {
    storeState.editingTestId = 'test-1'
    vi.mocked(batchDeleteTests).mockResolvedValue({
      deleted: ['test-2'],
      failed: [{ index: 0, error: 'Cannot delete test "Login": it is running' }],
    } as unknown as Awaited<ReturnType<typeof batchDeleteTests>>)
    const deps = { ...createDeps(), tests: NAMED_TESTS, selectedIds: ['test-1', 'test-2'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => result.current.confirmBulkDelete())
    expect(batchDeleteTests).toHaveBeenCalledExactlyOnceWith(['test-1', 'test-2'])

    expect(storeState.reset).not.toHaveBeenCalled()
    expect(mockToastError).toHaveBeenCalledExactlyOnceWith(
      '1 of 2 tests were deleted. Not deleted: "Login" (running or paused).',
      'Delete Failed',
    )
    expect(deps.clearSelection).toHaveBeenCalled()
    expect(deps.setSelectionModeActive).toHaveBeenCalledWith(false)
    expect(deps.loadData).toHaveBeenCalledExactlyOnceWith()
  })

  it('names a Test refused for another reason with that reason (REQ-5.2.1.35)', async () => {
    storeState.editingTestId = 'test-3'
    vi.mocked(batchDeleteTests).mockResolvedValue({
      deleted: ['test-2'],
      failed: [{ index: 0, error: "Test with ID 'test-1' not found" }],
    } as unknown as Awaited<ReturnType<typeof batchDeleteTests>>)
    const deps = { ...createDeps(), tests: NAMED_TESTS, selectedIds: ['test-1', 'test-2'] }
    const { result } = renderHook(() => useTestCrud(deps))

    await act(async () => result.current.confirmBulkDelete())
    expect(batchDeleteTests).toHaveBeenCalledExactlyOnceWith(['test-1', 'test-2'])

    expect(mockToastError).toHaveBeenCalledExactlyOnceWith(
      '1 of 2 tests were deleted. Not deleted: "Login" (not found).',
      'Delete Failed',
    )
    expect(storeState.reset).not.toHaveBeenCalled()
    expect(deps.clearSelection).toHaveBeenCalled()
    expect(deps.loadData).toHaveBeenCalledExactlyOnceWith()
  })
})
