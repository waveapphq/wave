/**
 * useTestDialogs Hook Tests - Run Handler Wiring
 *
 * REQ-5.2.4.6: Wire RunDialog to tracked execution API
 *
 * Tests for handleTestRunDialogRun:
 * - Calls startExecution with test ID and environment ID
 * - Navigates to /executions/{id} on success
 * - Closes dialog after successful execution start
 * - Shows error on failure (does not navigate)
 *
 * Module: frontend/src/features/tests/container/use-test-dialogs.ts
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useTestDialogs } from '@/features/tests/container/use-test-dialogs'
import { createSimpleRouterWrapper } from '../../../utils/router-test-utils'

// Hoist mocks for navigate
const mockNavigate = vi.fn()

// Mock react-router-dom to capture navigate calls
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})

// Mock the executions API
vi.mock('@/features/executions/api/executions', () => ({
  startExecution: vi.fn(),
  fetchExecutions: vi.fn(),
  fetchExecution: vi.fn(),
  stopExecution: vi.fn(),
  deleteExecution: vi.fn(),
  transformApiExecution: vi.fn(),
}))

vi.mock('@/lib/format-duration', () => ({
  formatDuration: vi.fn(),
}))

// The surface passes its gated environments list in; the hook reads nothing.
const RUN_BUSY = 'Another run is in progress.'

const TEST_ENVIRONMENTS = [
  { id: 'env-1', name: 'Development' },
  { id: 'env-2', name: 'Staging' },
]

// Mock workflow store
const workflowState = {
  editingTestName: null as string | null,
  editingTestId: null as string | null,
  functionViewMode: null as { functionId: string; version: string } | null,
  nodes: [] as unknown[],
  edges: [] as unknown[],
  variables: [] as unknown[],
  markSaved: vi.fn(),
  reset: vi.fn(),
  setSaveInFlight: vi.fn(),
  setNodeTree: vi.fn(),
}

vi.mock('@/features/workbench/stores/workflow-store', () => {
  const store = vi.fn((selector: (state: typeof workflowState) => unknown) => selector(workflowState))
  Object.assign(store, { getState: () => workflowState })
  return { useWorkflowStore: store }
})

vi.mock('@/features/workbench/api/workbench', () => ({
  workbenchApi: { clearSession: vi.fn(), listSessionArtifacts: vi.fn(async () => ({ items: [] })) },
}))

const { mockToastError } = vi.hoisted(() => ({ mockToastError: vi.fn() }))

vi.mock('@/components/ui/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui/toast')>()),
  useToast: () => ({ error: mockToastError }),
}))

// Mock export-import
vi.mock('@/features/tests/api/export-import', () => ({
  exportTest: vi.fn(),
  exportTests: vi.fn(),
}))

vi.mock('@/lib/download-blob', () => ({
  downloadBlob: vi.fn(),
}))

// Mock the tests CRUD API so handleCreateNewTest / handleCloseNewTestDialog
// can be exercised without touching the network.
vi.mock('@/features/tests/api/crud', () => ({
  createTest: vi.fn().mockResolvedValue({ id: 'created-id', name: 'Created' }),
  fetchTests: vi.fn(),
  updateTest: vi.fn(),
  deleteTest: vi.fn(),
}))

const { mockPublishThen } = vi.hoisted(() => ({ mockPublishThen: vi.fn() }))
vi.mock('@/features/workbench/lib/publish-then', () => ({ publishThen: mockPublishThen }))

import { startExecution } from '@/features/executions/api/executions'
import { createTest, updateTest } from '@/features/tests/api/crud'
import { exportTest, exportTests } from '@/features/tests/api/export-import'
import { downloadBlob } from '@/lib/download-blob'
import { workbenchApi } from '@/features/workbench/api/workbench'
import { useLogStore } from '@/features/workbench/stores/log-store'
import {
  buildVariablesPayload,
  sanitizeEdgesForSave,
  sanitizeNodesForSave,
} from '@/features/workbench/live/save-utils'
import { getSessionId } from '@/lib/session-identity'
import { RECENT_ENVIRONMENTS_KEY } from '@/hooks/use-environment-select'

describe('useTestDialogs - handleTestRunDialogRun', () => {
  const wrapper = createSimpleRouterWrapper()

  function createDeps() {
    return {
      tests: [
        {
          id: 'test-1',
          name: 'Login Test',
          status: 'passed' as const,
          lastRun: null,
          suiteCount: 0,
          suiteIds: [],
          suiteNames: [],
          tags: [],
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      selectedIds: [] as string[],
      loadData: vi.fn().mockResolvedValue(undefined),
      setError: vi.fn(),
      environments: TEST_ENVIRONMENTS,
      setSwitchTestDialogOpen: vi.fn(),
      pendingOpenTestId: null,
      setPendingOpenTestId: vi.fn(),
      setNewTestDialogOpen: vi.fn(),
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('asks before a run deletes the files of the open Test (ARTIF-17)', async () => {
    vi.mocked(startExecution).mockResolvedValue({ id: 'exec-files' })
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValueOnce({
      items: [{ path: 'out.csv', size_bytes: 10, created_at: '2026-12-22T06:38:50Z' }],
    })
    const { result } = renderHook(() => useTestDialogs(createDeps()), { wrapper })
    act(() => result.current.handleRunTest('test-1'))
    act(() => result.current.handleTestEnvironmentSelect('env-1'))
    await act(async () => {
      void result.current.handleTestRunDialogRun()
    })
    expect(startExecution).not.toHaveBeenCalled()
    expect(result.current.filesDialog).toMatchObject({ isOpen: true, action: 'run', fileCount: 1 })
    await act(async () => result.current.filesDialog.onConfirm(false))
    expect(startExecution).toHaveBeenCalledTimes(1)
  })

  it('calls startExecution with test ID and environment ID', async () => {
    vi.mocked(startExecution).mockResolvedValue({ id: 'exec-new-1' })
    const deps = createDeps()

    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })

    // Open the run dialog with a test
    act(() => {
      result.current.handleRunTest('test-1')
    })

    // Select an environment
    act(() => {
      result.current.handleTestEnvironmentSelect('env-1')
    })

    // Run
    await act(async () => {
      await result.current.handleTestRunDialogRun()
    })

    expect(startExecution).toHaveBeenCalledWith({
      type: 'test',
      id: 'test-1',
      environmentId: 'env-1',
    })
  })

  it('navigates to /workbench on success (live run streams there)', async () => {
    vi.mocked(startExecution).mockResolvedValue({ id: 'exec-new-2' })
    const deps = createDeps()

    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })

    act(() => {
      result.current.handleRunTest('test-1')
    })

    act(() => {
      result.current.handleTestEnvironmentSelect('env-1')
    })

    await act(async () => {
      await result.current.handleTestRunDialogRun()
    })

    expect(mockNavigate).toHaveBeenCalledWith('/workbench')
  })

  it('closes dialog after successful execution start', async () => {
    vi.mocked(startExecution).mockResolvedValue({ id: 'exec-new-3' })
    const deps = createDeps()

    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })

    act(() => {
      result.current.handleRunTest('test-1')
    })
    expect(result.current.testRunDialogOpen).toBe(true)

    act(() => {
      result.current.handleTestEnvironmentSelect('env-1')
    })

    await act(async () => {
      await result.current.handleTestRunDialogRun()
    })

    expect(result.current.testRunDialogOpen).toBe(false)
  })

  it('a refused start raises no toast and keeps the dialog open (REQ-5.2.7.10)', async () => {
    vi.mocked(startExecution).mockRejectedValue(Object.assign(new Error(RUN_BUSY), { status: 409 }))
    const deps = createDeps()

    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })

    act(() => {
      result.current.handleRunTest('test-1')
    })
    act(() => {
      result.current.handleTestEnvironmentSelect('env-1')
    })
    expect(result.current.testRunDialogOpen).toBe(true)

    await act(async () => {
      await result.current.handleTestRunDialogRun()
    })

    expect(mockToastError).not.toHaveBeenCalled()
    expect(deps.setError).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(result.current.testRunDialogOpen).toBe(true)
    expect(result.current.testSelectedEnvironmentId).toBe('env-1')
  })

  it('a start refused with no Error raises no toast and keeps the dialog open', async () => {
    vi.mocked(startExecution).mockRejectedValue('not an error object')
    const deps = createDeps()

    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })

    act(() => {
      result.current.handleRunTest('test-1')
    })
    act(() => {
      result.current.handleTestEnvironmentSelect('env-1')
    })

    await act(async () => {
      await result.current.handleTestRunDialogRun()
    })

    expect(mockToastError).not.toHaveBeenCalled()
    expect(deps.setError).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(result.current.testRunDialogOpen).toBe(true)
  })
})

describe('useTestDialogs - shared Recent environments', () => {
  const wrapper = createSimpleRouterWrapper()

  function createDeps() {
    return {
      tests: [],
      selectedIds: [] as string[],
      loadData: vi.fn().mockResolvedValue(undefined),
      setError: vi.fn(),
      environments: TEST_ENVIRONMENTS,
      setSwitchTestDialogOpen: vi.fn(),
      pendingOpenTestId: null,
      setPendingOpenTestId: vi.fn(),
      setNewTestDialogOpen: vi.fn(),
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it('opens the Run dialog with the Recent list kept in this browser (REQ-5.2.1.28)', () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([{ id: 'env-2', name: 'Staging' }]))

    const { result } = renderHook(() => useTestDialogs(createDeps()), { wrapper })

    expect(result.current.testRecentEnvironments).toEqual([{ id: 'env-2', name: 'Staging' }])
  })

  it('a run started from the Run dialog puts its Environment first in the shared Recent list', async () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([{ id: 'env-2', name: 'Staging' }]))
    vi.mocked(startExecution).mockResolvedValue({ id: 'exec-recent' })
    const { result } = renderHook(() => useTestDialogs(createDeps()), { wrapper })
    act(() => {
      result.current.handleRunTest('test-1')
    })
    act(() => {
      result.current.handleTestEnvironmentSelect('env-1')
    })

    await act(async () => {
      await result.current.handleTestRunDialogRun()
    })

    expect(mockNavigate).toHaveBeenCalledWith('/workbench')
    expect(result.current.testRecentEnvironments).toEqual([
      { id: 'env-1', name: 'Development' },
      { id: 'env-2', name: 'Staging' },
    ])
    expect(JSON.parse(localStorage.getItem(RECENT_ENVIRONMENTS_KEY) ?? '[]')).toEqual([
      { id: 'env-1', name: 'Development' },
      { id: 'env-2', name: 'Staging' },
    ])
  })

  it('a pick closed with Cancel leaves the shared Recent list as it is (REQ-5.2.1.28)', () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([{ id: 'env-2', name: 'Staging' }]))
    const { result } = renderHook(() => useTestDialogs(createDeps()), { wrapper })
    act(() => {
      result.current.handleRunTest('test-1')
    })
    act(() => {
      result.current.handleTestEnvironmentSelect('env-1')
    })
    expect(result.current.testSelectedEnvironmentId).toBe('env-1')

    expect(result.current.testRecentEnvironments).toEqual([{ id: 'env-2', name: 'Staging' }])
    act(() => {
      result.current.handleTestRunDialogCancel()
    })
    expect(JSON.parse(localStorage.getItem(RECENT_ENVIRONMENTS_KEY) ?? '[]')).toEqual([
      { id: 'env-2', name: 'Staging' },
    ])
  })

  it('a pick followed by a refused start records nothing in the shared Recent list (REQ-5.2.1.28)', async () => {
    localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([{ id: 'env-2', name: 'Staging' }]))
    vi.mocked(startExecution).mockRejectedValue(Object.assign(new Error(RUN_BUSY), { status: 409 }))
    const { result } = renderHook(() => useTestDialogs(createDeps()), { wrapper })
    act(() => {
      result.current.handleRunTest('test-1')
    })
    act(() => {
      result.current.handleTestEnvironmentSelect('env-1')
    })
    expect(result.current.testSelectedEnvironmentId).toBe('env-1')

    expect(result.current.testRecentEnvironments).toEqual([{ id: 'env-2', name: 'Staging' }])
    await act(async () => {
      await result.current.handleTestRunDialogRun()
    })
    expect(mockToastError).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem(RECENT_ENVIRONMENTS_KEY) ?? '[]')).toEqual([
      { id: 'env-2', name: 'Staging' },
    ])
  })
})

describe('useTestDialogs - new test dialog handlers', () => {
  const wrapper = createSimpleRouterWrapper()

  beforeEach(() => {
    vi.mocked(createTest).mockResolvedValue({
      id: 'created-id',
      name: 'Created',
    } as unknown as Awaited<ReturnType<typeof createTest>>)
  })

  it('handleCreateNewTest creates the test and navigates to its workbench tab', async () => {
    const deps = {
      tests: [],
      selectedIds: [],
      loadData: vi.fn().mockResolvedValue(undefined),
      setError: vi.fn(),
      environments: TEST_ENVIRONMENTS,
      setSwitchTestDialogOpen: vi.fn(),
      pendingOpenTestId: null,
      setPendingOpenTestId: vi.fn(),
      setNewTestDialogOpen: vi.fn(),
    }
    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })

    await act(async () => {
      await result.current.handleCreateNewTest({
        name: 'Fresh',
        description: '',
        tags: ['smoke'],
      })
    })

    expect(vi.mocked(createTest)).toHaveBeenCalledWith({
      name: 'Fresh',
      description: undefined,
      tags: ['smoke'],
      workflow: { nodes: [], edges: [] },
    })
    expect(deps.setNewTestDialogOpen).toHaveBeenCalledWith(false)
    expect(mockNavigate).toHaveBeenCalledWith('/workbench?editTest=created-id')
  })

  it('handleCloseNewTestDialog closes the dialog without other side effects', () => {
    const deps = {
      tests: [],
      selectedIds: [],
      loadData: vi.fn().mockResolvedValue(undefined),
      setError: vi.fn(),
      environments: TEST_ENVIRONMENTS,
      setSwitchTestDialogOpen: vi.fn(),
      pendingOpenTestId: null,
      setPendingOpenTestId: vi.fn(),
      setNewTestDialogOpen: vi.fn(),
    }
    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })
    act(() => {
      result.current.handleCloseNewTestDialog()
    })
    expect(deps.setNewTestDialogOpen).toHaveBeenCalledWith(false)
  })
})

describe('useTestDialogs - save before switching test', () => {
  const wrapper = createSimpleRouterWrapper()

  function createDeps(pendingOpenTestId: string | null = null) {
    return {
      tests: [],
      selectedIds: [] as string[],
      loadData: vi.fn().mockResolvedValue(undefined),
      setError: vi.fn(),
      environments: TEST_ENVIRONMENTS,
      setSwitchTestDialogOpen: vi.fn(),
      pendingOpenTestId,
      setPendingOpenTestId: vi.fn(),
      setNewTestDialogOpen: vi.fn(),
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    workflowState.editingTestId = 'test-1'
    workflowState.editingTestName = 'Login Test'
    workflowState.nodes = []
    workflowState.edges = []
    workflowState.variables = []
    vi.mocked(updateTest).mockResolvedValue(undefined as never)
    vi.mocked(workbenchApi.clearSession).mockResolvedValue(undefined as never)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('saves the open test, clears the session and opens the target test', async () => {
    const nodes = [
      { id: 'n1', type: 'workflowNode', position: { x: 0, y: 0 }, selected: true, data: { label: 'Log', elementType: 'log' } },
    ]
    const edges = [{ id: 'e1', source: 'start', target: 'n1', selected: true }]
    const variables = [{ id: 'v1', name: 'base_url', value: 'https://example.test', type: 'string' }]
    workflowState.nodes = nodes
    workflowState.edges = edges
    workflowState.variables = variables
    const deps = createDeps('test-2')
    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })

    await act(async () => {
      await result.current.handleSaveAndCreateNew()
    })

    expect(vi.mocked(updateTest)).toHaveBeenCalledWith('test-1', {
      name: 'Login Test',
      workflow: {
        nodes: sanitizeNodesForSave(nodes as unknown as Parameters<typeof sanitizeNodesForSave>[0]),
        edges: sanitizeEdgesForSave(edges),
      },
      variables: buildVariablesPayload(variables as Parameters<typeof buildVariablesPayload>[0]),
    }, getSessionId())
    expect(workflowState.setSaveInFlight).toHaveBeenCalledWith(true)
    expect(workflowState.markSaved).toHaveBeenCalled()
    expect(vi.mocked(workbenchApi.clearSession)).toHaveBeenCalled()
    expect(deps.setSwitchTestDialogOpen).toHaveBeenCalledWith(false)
    expect(mockNavigate).toHaveBeenCalledWith('/workbench?editTest=test-2')
    expect(deps.setError).not.toHaveBeenCalled()
    expect(result.current.isSavingBeforeNewTest).toBe(false)
  })

  it('opens the new-test dialog when nothing is queued, and skips the save with no open test', async () => {
    workflowState.editingTestId = null
    workflowState.editingTestName = null
    const deps = createDeps(null)
    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })

    await act(async () => {
      await result.current.handleSaveAndCreateNew()
    })

    expect(vi.mocked(updateTest)).not.toHaveBeenCalled()
    expect(deps.setNewTestDialogOpen).toHaveBeenCalledWith(true)
  })

  it('does not save when the open test has no name', async () => {
    workflowState.editingTestName = null
    const deps = createDeps(null)
    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })

    await act(async () => {
      await result.current.handleSaveAndCreateNew()
    })

    expect(vi.mocked(updateTest)).not.toHaveBeenCalled()
  })

  it('reports a failed session clear and does not switch', async () => {
    vi.mocked(workbenchApi.clearSession).mockRejectedValue(new Error('Service Unavailable'))
    const deps = createDeps('test-2')
    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })

    await act(async () => {
      await result.current.handleSaveAndCreateNew()
    })

    expect(mockToastError).toHaveBeenCalledWith(
      'The workbench session is still open on the server: Service Unavailable',
      'Session Not Cleared',
    )
    // The save landed, but the switch does not present as done.
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(deps.setSwitchTestDialogOpen).not.toHaveBeenCalledWith(false)
    expect(workflowState.reset).not.toHaveBeenCalled()
    expect(result.current.isSavingBeforeNewTest).toBe(false)
  })

  it('discards the canvas and opens the target test once the session is cleared', async () => {
    const deps = createDeps('test-2')
    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })

    await act(async () => {
      await result.current.handleDiscardAndCreateNew()
    })

    expect(workflowState.reset).toHaveBeenCalled()
    expect(deps.setSwitchTestDialogOpen).toHaveBeenCalledWith(false)
    expect(mockNavigate).toHaveBeenCalledWith('/workbench?editTest=test-2')
  })

  it('empties the console of the Test that was open (REQ-3.4.2.7)', async () => {
    useLogStore.getState().addEntry({
      id: 'l-1',
      timestamp: '2026-12-22T06:38:50.324Z',
      level: 'WARN',
      message: 'a line of the closed canvas',
      source: 'Log',
    })
    expect(useLogStore.getState().entries).toHaveLength(1)
    const { result } = renderHook(() => useTestDialogs(createDeps('test-2')), { wrapper })
    await act(async () => result.current.handleDiscardAndCreateNew())
    expect(useLogStore.getState().entries).toHaveLength(0)
  })

  it('keeps the canvas and reports when the discard cannot clear the session', async () => {
    vi.mocked(workbenchApi.clearSession).mockRejectedValue(new Error('Service Unavailable'))
    const deps = createDeps('test-2')
    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })

    await act(async () => {
      await result.current.handleDiscardAndCreateNew()
    })

    expect(mockToastError).toHaveBeenCalledWith(
      'The workbench session is still open on the server: Service Unavailable',
      'Session Not Cleared',
    )
    expect(workflowState.reset).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(deps.setSwitchTestDialogOpen).not.toHaveBeenCalled()
  })

  it('reports the reason and does not switch when the save fails', async () => {
    vi.mocked(updateTest).mockRejectedValue(new Error('Suite variable collision'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const deps = createDeps('test-2')
    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })

    await act(async () => {
      await result.current.handleSaveAndCreateNew()
    })

    expect(mockToastError).toHaveBeenCalledWith('Suite variable collision', 'Save Failed')
    expect(deps.setError).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(deps.setSwitchTestDialogOpen).not.toHaveBeenCalled()
    expect(result.current.isSavingBeforeNewTest).toBe(false)
  })

  it('reports a generic reason when the rejection is not an Error', async () => {
    vi.mocked(updateTest).mockRejectedValue('not an error object')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const deps = createDeps('test-2')
    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })

    await act(async () => {
      await result.current.handleSaveAndCreateNew()
    })

    expect(mockToastError).toHaveBeenCalledWith(expect.any(String), 'Save Failed')
    expect(deps.setError).not.toHaveBeenCalled()
  })
})

describe('useTestDialogs - export downloads', () => {
  const wrapper = createSimpleRouterWrapper()

  function createDeps(selectedIds: string[] = []) {
    return {
      tests: [
        {
          id: 'test-1',
          name: 'Login Test',
          status: 'passed' as const,
          lastRun: null,
          suiteCount: 0,
          suiteIds: [],
          suiteNames: [],
          tags: [],
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        {
          id: 'test-2',
          name: 'Checkout Test',
          status: 'failed' as const,
          lastRun: null,
          suiteCount: 0,
          suiteIds: [],
          suiteNames: [],
          tags: [],
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      selectedIds,
      loadData: vi.fn().mockResolvedValue(undefined),
      setError: vi.fn(),
      environments: TEST_ENVIRONMENTS,
      setSwitchTestDialogOpen: vi.fn(),
      pendingOpenTestId: null,
      setPendingOpenTestId: vi.fn(),
      setNewTestDialogOpen: vi.fn(),
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('single export downloads through the shared downloadBlob helper', async () => {
    const blob = new Blob(['test-yaml'], { type: 'application/x-yaml' })
    vi.mocked(exportTest).mockResolvedValue({ blob, filename: 'Login Test.yaml' })
    const { result } = renderHook(() => useTestDialogs(createDeps()), { wrapper })

    act(() => {
      result.current.handleExportTest('test-1')
    })
    await act(async () => {
      await result.current.handleExportAction({ format: 'yaml', secrets: 'mask' })
    })

    expect(vi.mocked(exportTest)).toHaveBeenCalledWith(
      'test-1',
      expect.objectContaining({ format: 'yaml', secrets: 'mask' })
    )
    expect(downloadBlob).toHaveBeenCalledWith(blob, 'Login Test.yaml')
    expect(result.current.exportDialogOpen).toBe(false)
  })

  it('single export uses the name the server sent, not <name>.<format>', async () => {
    const blob = new Blob(['zip'], { type: 'application/zip' })
    vi.mocked(exportTest).mockResolvedValue({ blob, filename: 'Login Test.zip' })
    const { result } = renderHook(() => useTestDialogs(createDeps()), { wrapper })

    act(() => {
      result.current.handleExportTest('test-1')
    })
    await act(async () => {
      await result.current.handleExportAction({ format: 'yaml', secrets: 'mask' })
    })

    expect(downloadBlob).toHaveBeenCalledWith(blob, 'Login Test.zip')
    expect(downloadBlob).not.toHaveBeenCalledWith(blob, 'Login Test.yaml')
  })

  it('bulk export downloads the ZIP through the shared downloadBlob helper', async () => {
    const blob = new Blob(['zip'], { type: 'application/zip' })
    vi.mocked(exportTests).mockResolvedValue(blob)
    const { result } = renderHook(() => useTestDialogs(createDeps(['test-1', 'test-2'])), {
      wrapper,
    })

    act(() => {
      result.current.handleBulkExport()
    })
    await act(async () => {
      await result.current.handleExportAction({ format: 'json', secrets: 'plaintext' })
    })

    expect(vi.mocked(exportTests)).toHaveBeenCalledWith(['test-1', 'test-2'], {
      format: 'json',
      secrets: 'plaintext',
    })
    expect(downloadBlob).toHaveBeenCalledWith(blob, 'tests-export.zip')
  })

  it('several tests keep the fixed archive name even when one export returns a filename', async () => {
    const blob = new Blob(['zip'], { type: 'application/zip' })
    vi.mocked(exportTests).mockResolvedValue(blob)
    const { result } = renderHook(() => useTestDialogs(createDeps(['test-1', 'test-2'])), {
      wrapper,
    })

    act(() => {
      result.current.handleBulkExport()
    })
    await act(async () => {
      await result.current.handleExportAction({ format: 'yaml', secrets: 'mask' })
    })

    expect(vi.mocked(exportTest)).not.toHaveBeenCalled()
    expect(downloadBlob).toHaveBeenCalledWith(blob, 'tests-export.zip')
  })

  it('shows the reason of a refused export and keeps the window', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(exportTest).mockRejectedValue(new Error('Export is unavailable'))
    const deps = createDeps()
    const { result } = renderHook(() => useTestDialogs(deps), { wrapper })
    act(() => {
      result.current.handleExportTest('test-1')
    })

    await act(async () => {
      await result.current.handleExportAction({ format: 'yaml', secrets: 'mask' })
    })

    expect(mockToastError).toHaveBeenCalledExactlyOnceWith('Export is unavailable', 'Export Failed')
    expect(deps.setError).not.toHaveBeenCalled()
    expect(result.current.exportDialogOpen).toBe(true)
    expect(result.current.exportLoading).toBe(false)
    expect(downloadBlob).not.toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalledExactlyOnceWith(
      'Export failed:',
      expect.objectContaining({ message: 'Export is unavailable' })
    )
  })
})

describe('useTestDialogs - reload after import', () => {
  const wrapper = createSimpleRouterWrapper()

  function deps(loadData: () => Promise<void>) {
    return {
      tests: [],
      selectedIds: [],
      loadData,
      setError: vi.fn(),
      environments: TEST_ENVIRONMENTS,
      setSwitchTestDialogOpen: vi.fn(),
      pendingOpenTestId: null,
      setPendingOpenTestId: vi.fn(),
      setNewTestDialogOpen: vi.fn(),
    }
  }

  const importResult = { imported: [], skipped: [], failed: [] } as unknown as Parameters<
    ReturnType<typeof useTestDialogs>['handleImportComplete']
  >[0]

  it('names a reload that failed after the import dialog closed', async () => {
    const d = deps(vi.fn().mockRejectedValue(new Error('Service Unavailable')))
    const { result } = renderHook(() => useTestDialogs(d), { wrapper })

    await act(async () => {
      result.current.handleImportComplete(importResult)
    })

    expect(d.setError).toHaveBeenCalledWith('Service Unavailable')
  })

  it('falls back to a plain reason when the reload rejects with something else', async () => {
    const d = deps(vi.fn().mockRejectedValue('offline'))
    const { result } = renderHook(() => useTestDialogs(d), { wrapper })

    await act(async () => {
      result.current.handleImportComplete(importResult)
    })

    expect(d.setError).toHaveBeenCalledWith('Could not reload the tests')
  })

  it('Import opens the import window', () => {
    const d = deps(vi.fn().mockResolvedValue(undefined))
    const { result } = renderHook(() => useTestDialogs(d), { wrapper })
    expect(result.current.importDialogOpen).toBe(false)

    act(() => result.current.handleImportOpen())

    expect(result.current.importDialogOpen).toBe(true)
  })

  it.each([
    ['the open Test overwritten', 'test-1', 'overwritten', 1],
    ['another Test overwritten', 'test-2', 'overwritten', 0],
    ['a Test created', 'test-1', 'created', 0],
  ])('an import that overwrote the open Test resets the canvas, others do not: %s', async (_case, id, action, resets) => {
    workflowState.editingTestId = 'test-1'
    workflowState.reset.mockClear()
    const d = deps(vi.fn().mockResolvedValue(undefined))
    const { result } = renderHook(() => useTestDialogs(d), { wrapper })

    await act(async () => {
      result.current.handleImportComplete({
        ...importResult,
        imported: [{ id, name: 'Login Test', action }],
      } as typeof importResult)
    })

    expect(d.loadData).toHaveBeenCalledExactlyOnceWith()
    expect(workflowState.reset).toHaveBeenCalledTimes(resets)
  })

  it('an import with no Test open in the Workbench resets nothing', async () => {
    workflowState.editingTestId = null
    workflowState.reset.mockClear()
    const d = deps(vi.fn().mockResolvedValue(undefined))
    const { result } = renderHook(() => useTestDialogs(d), { wrapper })

    await act(async () => {
      result.current.handleImportComplete({
        ...importResult,
        imported: [{ id: 'test-1', name: 'Login Test', action: 'overwritten' }],
      } as typeof importResult)
    })

    expect(d.loadData).toHaveBeenCalledExactlyOnceWith()
    expect(workflowState.reset).not.toHaveBeenCalled()
  })

  it.each([
    ['the canvas', null, '/workbench'],
    ['the Function view', { functionId: 'f1', version: '1.0.0' }, '/workbench?viewFunction=f1&version=1.0.0'],
  ])('View pending workflow goes back to the canvas or the Function view: %s', (_case, functionViewMode, address) => {
    workflowState.functionViewMode = functionViewMode
    mockNavigate.mockClear()
    const d = deps(vi.fn().mockResolvedValue(undefined))
    const { result } = renderHook(() => useTestDialogs(d), { wrapper })

    act(() => result.current.handleViewPendingWorkflow())

    expect(d.setSwitchTestDialogOpen).toHaveBeenCalledExactlyOnceWith(false)
    expect(d.setPendingOpenTestId).toHaveBeenCalledExactlyOnceWith(null)
    expect(mockNavigate).toHaveBeenCalledExactlyOnceWith(address)
  })
})

describe('useTestDialogs - the run of a test the list does not hold', () => {
  it('names the run by the id', () => {
    const { result } = renderHook(
      () =>
        useTestDialogs({
          tests: [],
          selectedIds: [],
          loadData: vi.fn(async () => undefined),
          setError: vi.fn(),
          environments: TEST_ENVIRONMENTS,
          setSwitchTestDialogOpen: vi.fn(),
          pendingOpenTestId: null,
          setPendingOpenTestId: vi.fn(),
          setNewTestDialogOpen: vi.fn(),
        }),
      { wrapper: createSimpleRouterWrapper() },
    )

    act(() => result.current.handleRunTest('gone'))

    expect(result.current.testToRun).toEqual({ id: 'gone', name: 'gone' })
    expect(result.current.testRunDialogOpen).toBe(true)
  })
})

describe('useTestDialogs - Recent environments of the Run dialog (LISTRUN-6)', () => {
  const wrapper = createSimpleRouterWrapper()

  function mount() {
    return renderHook(
      () =>
        useTestDialogs({
          tests: [],
          selectedIds: [],
          loadData: vi.fn(async () => undefined),
          setError: vi.fn(),
          environments: TEST_ENVIRONMENTS,
          setSwitchTestDialogOpen: vi.fn(),
          pendingOpenTestId: null,
          setPendingOpenTestId: vi.fn(),
          setNewTestDialogOpen: vi.fn(),
        }),
      { wrapper },
    )
  }

  beforeEach(() => {
    localStorage.removeItem(RECENT_ENVIRONMENTS_KEY)
  })

  it('shows the environment of a run started before the Tests page was left, and not a mere pick (REQ-5.2.1.28)', async () => {
    vi.mocked(startExecution).mockResolvedValue({ id: 'exec-new-1' })
    const first = mount()
    act(() => first.result.current.handleRunTest('test-1'))
    act(() => first.result.current.handleTestEnvironmentSelect('env-2'))
    expect(first.result.current.testRecentEnvironments).toEqual([])

    await act(async () => {
      await first.result.current.handleTestRunDialogRun()
    })
    expect(first.result.current.testRecentEnvironments.map((e) => e.id)).toEqual(['env-2'])
    first.unmount()

    const next = mount()

    expect(next.result.current.testRecentEnvironments.map((e) => e.id)).toEqual(['env-2'])
  })
})

describe('useTestDialogs - leaving a changed library Function (VIEW-10)', () => {
  const VIEW = '/workbench?viewFunction=fn-1&version=1.0.0'

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(workbenchApi.clearSession).mockReset().mockResolvedValue({ cleared: true })
    mockPublishThen.mockResolvedValue(undefined)
    workflowState.functionViewMode = { functionId: 'fn-1', version: '1.0.0' }
  })
  afterEach(() => {
    workflowState.functionViewMode = null
  })

  /** Chooses to publish; the answer runs what waits for the publish. */
  async function choosePublish(pendingOpenTestId: string | null): Promise<() => Promise<void>> {
    const deps = {
      tests: [],
      selectedIds: [],
      loadData: vi.fn(async () => undefined),
      setError: vi.fn(),
      environments: TEST_ENVIRONMENTS,
      setSwitchTestDialogOpen: vi.fn(),
      pendingOpenTestId,
      setPendingOpenTestId: vi.fn(),
      setNewTestDialogOpen: vi.fn(),
    }
    const { result } = renderHook(() => useTestDialogs(deps), { wrapper: createSimpleRouterWrapper() })
    await act(async () => result.current.handleSaveAndCreateNew())
    expect(deps.setSwitchTestDialogOpen).toHaveBeenCalledExactlyOnceWith(false)
    expect(mockPublishThen).toHaveBeenCalledExactlyOnceWith(expect.any(Function))
    return mockPublishThen.mock.calls[0][0] as () => Promise<void>
  }

  it.each([
    ['Publish & Open New', 'test-2', ['/workbench?editTest=test-2']],
    ['Publish & Create Test', null, ['/tests', { state: { newTest: true } }]],
  ])('%s shows the Function first and goes on once it is published', async (_name, pending, address) => {
    const goOn = await choosePublish(pending)
    expect(mockNavigate.mock.calls).toEqual([[VIEW]])
    expect(workbenchApi.clearSession).not.toHaveBeenCalled()
    expect(workflowState.reset).not.toHaveBeenCalled()

    await goOn()

    expect(workbenchApi.clearSession).toHaveBeenCalledOnce()
    expect(workflowState.reset).toHaveBeenCalledOnce()
    expect(mockNavigate.mock.calls).toEqual([[VIEW], address])
  })

  it('keeps the Function when the server still holds its session', async () => {
    const goOn = await choosePublish('test-2')
    vi.mocked(workbenchApi.clearSession).mockRejectedValue(new Error('No connection'))

    await goOn()

    expect(workflowState.reset).not.toHaveBeenCalled()
    expect(mockNavigate.mock.calls).toEqual([[VIEW]])
    expect(mockToastError).toHaveBeenCalledWith(
      'The workbench session is still open on the server: No connection',
      'Session Not Cleared',
    )
  })
})
