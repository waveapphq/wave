/**
 * TestsListContainer Tests
 *
 * Tests for the tests list container callbacks that require integration testing.
 *
 * Test coverage:
 * - Switch Test Dialog (handleDiscardAndCreateNew)
 * - Bulk Delete with Editing Test (confirmBulkDelete reset)
 * - Filter changes (handleFilterChange)
 * - Selection changes (handleSelectionChange)
 * - Bulk delete flow (handleBulkDelete)
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { TestsListContainer } from '@/features/tests/container'
import { ThemeProvider } from '@/design-system/theme-provider'
import { ToastProvider, ToastContainer } from '@/components/ui/toast'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { usePageBlockStore } from '@/stores/page-block-store'
import { startExecution } from '@/features/executions/api/executions'
import { fetchTests } from '@/features/tests/api/crud'
import { address, query, step } from '../../../utils/address-router'

// Hoisted mock references for suites API (REQ-9.5.3.5: fetchSuiteNames replaces fetchSuites)
const suiteMocks = vi.hoisted(() => ({
  fetchSuiteNames: vi.fn(),
  fetchSuites: vi.fn(),
  transformApiSuite: vi.fn(),
}))

// Mock environments API to prevent real backend calls. The list's run dialog
// reads the names endpoint, so it is mocked too.
const environmentMocks = vi.hoisted(() => ({
  fetchEnvironmentNames: vi.fn(),
}))

vi.mock('@/features/settings/api/environments/crud', () => ({
  fetchEnvironments: vi.fn(async () => ({
    data: [{ id: 'env-1', name: 'Test Environment' }],
    total: 1,
    page: 1,
    per_page: 100,
    pages: 1,
  })),
  fetchEnvironmentNames: environmentMocks.fetchEnvironmentNames,
}))

// The Test Data chip reads what the open test has in flight; this page never
// asserts on it, so the module is stubbed rather than routed.
vi.mock('@/features/tests/api/testdata', () => ({
  testdataApi: {
    uploadState: vi.fn(async () => ({ uploads: [], interruptions: [] })),
  },
}))

// Mock the tests API
vi.mock('@/features/tests/api/crud', () => ({
  fetchTests: vi.fn(async () => ({
    data: [
      { id: 'test-1', name: 'Test 1', status: 'passed', last_run: '2025-01-01T00:00:00Z', metadata: { tags: [] } },
      { id: 'test-2', name: 'Test 2', status: 'failed', last_run: '2025-01-02T00:00:00Z', metadata: { tags: [] } },
    ],
    pagination: {
      total: 2,
      page: 1,
      per_page: 25,
      total_pages: 1,
    },
  })),
  fetchTestsTags: vi.fn(async () => ['api', 'unit']),
  transformApiTest: vi.fn((test) => ({
    id: test.id,
    name: test.name,
    status: test.status,
    lastRun: test.last_run,
    suiteCount: test.suite_count ?? 0,
    suiteIds: test.suite_ids ?? [],
    suiteNames: test.suite_names ?? [],
    tags: test.metadata?.tags ?? [],
  })),
  deleteTest: vi.fn(async () => undefined),
  cloneTest: vi.fn(async () => ({ id: 'cloned-test' })),
  batchDeleteTests: vi.fn(async () => undefined),
  batchUpdateTests: vi.fn(async () => undefined),
  updateTestMetadata: vi.fn(async () => ({})),
  updateTest: vi.fn(async () => ({})),
}))
vi.mock('@/features/executions/api/executions', () => ({
  startExecution: vi.fn(),
  checkExecution: vi.fn(async () => undefined),
  fetchRunInProgress: vi.fn(async () => false),
}))

vi.mock('@/features/tests/api/export-import', () => ({
  exportTest: vi.fn(async () => new Blob()),
  exportTests: vi.fn(async () => new Blob()),
  validateTestImport: vi.fn(async () => ({ tests: [], total: 0, importable: 0, blocked: 0 })),
  importTests: vi.fn(async () => ({ imported: [], skipped: [], fixes_applied: [], total_imported: 0, total_skipped: 0 })),
}))

// jsdom has no URL.createObjectURL; the export flow must not hit the real helper
vi.mock('@/lib/download-blob', () => ({
  downloadBlob: vi.fn(),
}))

// Marker mock for the SHARED export dialog: the container must render this
// component (the features/tests fork is deleted), passing the entity props.
vi.mock('@/components/shared/dialogs/export-dialog', () => ({
  ExportDialog: ({
    open,
    entityLabel,
    entityNames,
    onExport,
  }: {
    open: boolean
    entityLabel: string
    entityNames: string[]
    onExport: (opts: { format: 'yaml' | 'json'; secrets: 'mask' | 'encrypted' | 'plaintext' }) => void
  }) =>
    open ? (
      <div
        data-testid="shared-export-dialog"
        data-entity-label={entityLabel}
        data-entity-names={JSON.stringify(entityNames)}
      >
        <button
          data-testid="shared-export-confirm"
          onClick={() => onExport({ format: 'yaml', secrets: 'mask' })}
        >
          Confirm
        </button>
      </div>
    ) : null,
}))

// Mock the workbench API (clearSession is called when resetting before opening
// the new test dialog so the backend session does not re-hydrate the previous
// test; getRunningSession gates destructive actions while a live execution
// is in progress).
vi.mock('@/features/workbench/api/workbench', () => ({
  workbenchApi: {
    clearSession: vi.fn(async () => ({ success: true })),
    startRun: vi.fn(),
    stopRun: vi.fn(),
    getCurrentSession: vi.fn(async () => null),
    getRunningSession: vi.fn(async () => null),
    updateSkippedNodes: vi.fn(),
    listSessionArtifacts: vi.fn(async () => ({ items: [] })),
  },
}))

// Mock the suites API (REQ-9.5.3.5: fetchSuiteNames replaces fetchSuites for dropdown)
vi.mock('@/features/suites/api/crud', () => ({
  fetchSuiteNames: suiteMocks.fetchSuiteNames,
  fetchSuites: suiteMocks.fetchSuites,
  transformApiSuite: suiteMocks.transformApiSuite,
}))

// A void-typed prop cannot carry a rejection, so the container reports it. The
// real hook is kept; only the one handler under test is swapped.
const dialogsOverride = vi.hoisted(() => ({ exportRejects: false }))
vi.mock('@/features/tests/container/use-test-dialogs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/tests/container/use-test-dialogs')>()
  return {
    useTestDialogs: (deps: Parameters<typeof actual.useTestDialogs>[0]) => {
      const real = actual.useTestDialogs(deps)
      if (!dialogsOverride.exportRejects) return real
      return {
        ...real,
        handleExportAction: () => Promise.reject(new Error('Service Unavailable')),
      }
    },
  }
})

// Helper to render TestsListContainer in a router context
function renderTestsListContainer(entry = '/tests', state: unknown = null) {
  // Create modal root for portals
  let modalRoot = document.getElementById('modal-root')
  if (!modalRoot) {
    modalRoot = document.createElement('div')
    modalRoot.id = 'modal-root'
    document.body.appendChild(modalRoot)
  }

  const routes = [
    {
      path: '/tests',
      element: (
        <ThemeProvider defaultTheme="light" storageKey="test-theme">
          <ToastProvider>
            <>
              <TestsListContainer />
              <ToastContainer />
            </>
          </ToastProvider>
        </ThemeProvider>
      ),
    },
    {
      path: '/workbench',
      element: <div data-testid="workbench-page">Workbench Page</div>,
    },
  ]
  const { pathname, search } = new URL(entry, 'http://localhost')
  const router = createMemoryRouter(routes, { initialEntries: [{ pathname, search, state }] })
  return {
    ...render(<RouterProvider router={router} />),
    router,
  }
}

describe('TestsListContainer', () => {
  beforeEach(() => {
    localStorage.clear()
    // Reset workflow store to clean state
    useWorkflowStore.getState().reset()
    dialogsOverride.exportRejects = false
    vi.clearAllMocks()
    environmentMocks.fetchEnvironmentNames.mockResolvedValue([
      { id: 'env-1', name: 'Test Environment', tags: [] },
    ])
    suiteMocks.fetchSuiteNames.mockResolvedValue([])
    suiteMocks.fetchSuites.mockResolvedValue({
      data: [],
      pagination: { total: 0, page: 1, per_page: 25, total_pages: 0 },
    })
    suiteMocks.transformApiSuite.mockImplementation((suite: unknown) => suite)
    usePageBlockStore.setState({ block: null, retrying: false, retiredOwners: new Set<string>() })
  })

  afterEach(() => {
    localStorage.clear()
    // Do NOT reset useWorkflowStore here: the container is still mounted
    // when this afterEach runs (cleanup() runs later, in setup.ts), so a store reset triggers Zustand subscribers on
    // the live Radix Selects to re-render outside React's act scope. The
    // beforeEach above already resets the store for the next test.
    // Clean up modal root
    const modalRoot = document.getElementById('modal-root')
    if (modalRoot) {
      document.body.removeChild(modalRoot)
    }
  })

  it('opens the New Test window when the address asks for it, and a reload does not', async () => {
    const { router, unmount } = renderTestsListContainer('/tests', { newTest: true })
    expect(await screen.findByRole('heading', { name: 'New Test' })).toBeInTheDocument()
    await waitFor(() => expect(router.state.location.state).toBeNull())
    unmount()

    renderTestsListContainer('/tests', router.state.location.state)
    expect(await screen.findByTestId('tests-page')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'New Test' })).not.toBeInTheDocument()
  })

  // ===========================================================================
  // Switch Test Dialog - handleDiscardAndCreateNew
  // ===========================================================================
  describe('Switch Test Dialog - handleDiscardAndCreateNew', () => {
    it('discards changes and opens New Test dialog on Tests List when Discard & Create clicked', async () => {
      const user = userEvent.setup()

      // Set workflow store to be dirty
      const store = useWorkflowStore.getState()
      store.addNode({
        id: 'test-node',
        type: 'workflowNode',
        position: { x: 100, y: 100 },
        data: { label: 'Test', nodeType: 'plugin' },
      })
      // The store is now dirty (has nodes)
      expect(useWorkflowStore.getState().isDirty).toBe(true)

      const { router } = renderTestsListContainer()

      // Wait for page to load
      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })

      // Click "New Test" button in header
      const createButton = screen.getByRole('button', { name: /new test/i })
      await user.click(createButton)

      // SwitchTestConfirmDialog should be open
      await waitFor(() => {
        expect(screen.getByText(/Unsaved Changes in Workbench/i)).toBeInTheDocument()
      })

      // Click "Discard & Create Test" button
      const discardButton = screen.getByRole('button', { name: /discard.*create/i })
      await user.click(discardButton)

      // The new test dialog (TestFormDialog mode="create") opens on Tests List
      // (no navigation to workbench - that happens only AFTER the test is created)
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'New Test' })).toBeInTheDocument()
      })

      // Should still be on /tests, NOT navigated to /workbench
      expect(router.state.location.pathname).toBe('/tests')

      // Workflow store should be reset (no leftovers from old test)
      const stateAfter = useWorkflowStore.getState()
      expect(stateAfter.isDirty).toBe(false)
      expect(stateAfter.nodes).toHaveLength(0)
      expect(stateAfter.editingTestId).toBeNull()
    })

    it('resets the workbench when New Test is clicked while a clean test is loaded', async () => {
      const user = userEvent.setup()

      // Simulate a clean test loaded in the workbench: editingTestId set,
      // nodes/variables present, but isDirty=false (test was saved).
      const store = useWorkflowStore.getState()
      store.addNode({
        id: 'old-test-node',
        type: 'workflowNode',
        position: { x: 50, y: 50 },
        data: { label: 'Old', nodeType: 'plugin' },
      })
      store.addVariable({ name: 'oldVar', value: 'leftover', type: 'string' })
      store.setEditingTest('old-test-id', 'Old Test')
      store.markSaved()
      expect(useWorkflowStore.getState().isDirty).toBe(false)
      expect(useWorkflowStore.getState().editingTestId).toBe('old-test-id')

      const { router } = renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })

      // Click "New Test" - no Switch dialog because not dirty, just open new dialog.
      await user.click(screen.getByRole('button', { name: /new test/i }))

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'New Test' })).toBeInTheDocument()
      })

      // Still on /tests, no leakage of old test state.
      expect(router.state.location.pathname).toBe('/tests')
      const stateAfter = useWorkflowStore.getState()
      expect(stateAfter.editingTestId).toBeNull()
      expect(stateAfter.nodes).toHaveLength(0)
      expect(stateAfter.variables).toHaveLength(0)
    })
  })

  // ===========================================================================
  // Running-session blocker
  // ===========================================================================
  describe('Running-session blocker', () => {
    it('blocks New Test with a stop-first dialog when a test is running in the workbench', async () => {
      const user = userEvent.setup()

      // Simulate a running session on the backend.
      const { workbenchApi } = await import('@/features/workbench/api/workbench')
      vi.mocked(workbenchApi.getRunningSession).mockResolvedValueOnce({
        testName: 'Live Login Test',
      })

      // Pre-load the workflow store with a "previous" test so we can verify
      // it is NOT reset when New Test is blocked.
      const store = useWorkflowStore.getState()
      store.setEditingTest('prev-test-id', 'Previous Test')
      store.markSaved()

      const { router } = renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })

      await user.click(screen.getByRole('button', { name: /new test/i }))

      // Stop-first dialog appears with the running test name.
      await waitFor(() => {
        expect(screen.getByText('Test is Running')).toBeInTheDocument()
      })
      expect(screen.getByText(/Live Login Test/)).toBeInTheDocument()
      // Cancel + Go-to-Workbench are offered; no destructive option.
      expect(screen.getByRole('button', { name: /^cancel$/i })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /go to workbench/i })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /discard/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /reset/i })).not.toBeInTheDocument()

      // The new-test dialog must NOT be opened, and the workflow store must
      // be untouched (the running test's state is preserved).
      expect(screen.queryByRole('heading', { name: 'New Test' })).not.toBeInTheDocument()
      expect(useWorkflowStore.getState().editingTestId).toBe('prev-test-id')
      expect(workbenchApi.clearSession).not.toHaveBeenCalled()

      // Clicking "Go to Workbench" navigates to /workbench so the user can stop the run.
      await user.click(screen.getByRole('button', { name: /go to workbench/i }))
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/workbench')
      })
    })

    it('names the uploads the open test still has going in the running notice (TDATA-14)', async () => {
      const user = userEvent.setup()
      const { workbenchApi } = await import('@/features/workbench/api/workbench')
      const { testdataApi } = await import('@/features/tests/api/testdata')
      vi.mocked(workbenchApi.getRunningSession).mockResolvedValueOnce({ testName: 'Live Login Test' })
      vi.mocked(testdataApi.uploadState).mockImplementation(async (testId: string) => ({
        uploads: testId === 'running-test-id'
          ? [{ id: 'u1', folder: '', name: 'users.csv', path: 'users.csv', total_bytes: 100, loaded_bytes: 10, eta_seconds: null, started_at: 1_757_000_000_000, session: 'tab-1' }]
          : [],
        interruptions: [],
      }) as unknown as Awaited<ReturnType<typeof testdataApi.uploadState>>)
      useWorkflowStore.getState().setEditingTest('running-test-id', 'Live Login Test')
      useWorkflowStore.getState().markSaved()

      renderTestsListContainer()
      await waitFor(() => expect(screen.getByTestId('tests-page')).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: /new test/i }))
      await waitFor(() => expect(screen.getByText('Test is Running')).toBeInTheDocument())

      expect(await screen.findByText('1 test data upload is still going.')).toBeInTheDocument()
    })

    it('falls back to "Draft Workflow" when the running session has no testName', async () => {
      const user = userEvent.setup()

      const { workbenchApi } = await import('@/features/workbench/api/workbench')
      vi.mocked(workbenchApi.getRunningSession).mockResolvedValueOnce({
        testName: null,
      })

      const store = useWorkflowStore.getState()
      store.setEditingTest('prev-test-id', 'Previous Test')
      store.markSaved()

      renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })

      await user.click(screen.getByRole('button', { name: /new test/i }))

      await waitFor(() => {
        expect(screen.getByText('Test is Running')).toBeInTheDocument()
      })
      // testName is null -> the dialog falls through to its "Draft Workflow"
      // default (covers the testName=null branch of the parent's prop).
      expect(screen.getByText(/Draft Workflow/)).toBeInTheDocument()
    })

    it('refuses New Test with a toast and no running dialog when the session read fails', async () => {
      const user = userEvent.setup()

      const { workbenchApi } = await import('@/features/workbench/api/workbench')
      vi.mocked(workbenchApi.getRunningSession).mockRejectedValueOnce(
        new Error('Service Unavailable')
      )

      renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })

      await user.click(screen.getByRole('button', { name: /new test/i }))

      // Nothing is known about the session, so the gesture reports the failure.
      expect(await screen.findByText('New Test Not Started')).toBeInTheDocument()
      expect(
        screen.getByText('Could not read the workbench session: Service Unavailable')
      ).toBeInTheDocument()
      expect(screen.queryByText('Test is Running')).not.toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'New Test' })).not.toBeInTheDocument()
      expect(workbenchApi.clearSession).not.toHaveBeenCalled()
    })

    it('dismisses the stop-first dialog when Cancel is clicked, preserving workbench state', async () => {
      const user = userEvent.setup()

      const { workbenchApi } = await import('@/features/workbench/api/workbench')
      vi.mocked(workbenchApi.getRunningSession).mockResolvedValueOnce({
        testName: 'Live Login Test',
      })

      const store = useWorkflowStore.getState()
      store.setEditingTest('prev-test-id', 'Previous Test')
      store.markSaved()

      const { router } = renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })

      await user.click(screen.getByRole('button', { name: /new test/i }))

      await waitFor(() => {
        expect(screen.getByText('Test is Running')).toBeInTheDocument()
      })

      // Cancel closes the dialog without navigation.
      await user.click(screen.getByRole('button', { name: /^cancel$/i }))

      await waitFor(() => {
        expect(screen.queryByText('Test is Running')).not.toBeInTheDocument()
      })

      // Still on /tests, workbench state untouched.
      expect(router.state.location.pathname).toBe('/tests')
      expect(useWorkflowStore.getState().editingTestId).toBe('prev-test-id')
    })

  })

  // ===========================================================================
  // Switch Test Dialog - clean-and-executed timing
  // When the user opens a different test from the tests list while
  // their currently-loaded workbench test is clean (saved) but has terminal
  // execution state on the backend session, the switch dialog must open at
  // the tests list (BEFORE navigating to /workbench), not after.
  // ===========================================================================
  describe('Switch Test Dialog - clean test with terminal session', () => {
    beforeEach(() => {
      const store = useWorkflowStore.getState()
      store.setEditingTest('test-1', 'Test 1')
      store.markSaved()
    })

    it('opens the switch dialog at the tests list when a terminal session exists', async () => {
      const user = userEvent.setup()
      const { workbenchApi } = await import('@/features/workbench/api/workbench')
      vi.mocked(workbenchApi.getCurrentSession).mockResolvedValueOnce({
        session_id: 's-1',
        status: 'passed',
        test_id: 'test-1',
        websocket_topic: 't',
        test_name: 'Test 1',
      })

      const { router } = renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })

      const rows = screen.getAllByTestId('test-row')
      await user.click(within(rows[1]).getByTestId('test-name'))

      await waitFor(() => {
        expect(screen.getByTestId('switch-test-dialog')).toBeInTheDocument()
      })

      expect(router.state.location.pathname).toBe('/tests')
      expect(screen.getByText('Active Execution State')).toBeInTheDocument()
    })

    it('navigates directly when clean test has no backend session', async () => {
      const user = userEvent.setup()

      const { router } = renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })

      const rows = screen.getAllByTestId('test-row')
      await user.click(within(rows[1]).getByTestId('test-name'))

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/workbench')
      })

      expect(screen.queryByTestId('switch-test-dialog')).not.toBeInTheDocument()
    })
  })

  // ===========================================================================
  // Suite Names Loading - REQ-9.5.3.5
  // Container should use fetchSuiteNames (lightweight) instead of fetchSuites
  // ===========================================================================
  describe('Suite Names Loading (REQ-9.5.3.5)', () => {
    beforeEach(() => {
      // Reset suite mock implementations (clearAllMocks doesn't reset implementations)
      suiteMocks.fetchSuiteNames.mockResolvedValue([])
      suiteMocks.fetchSuites.mockResolvedValue({
        data: [],
        pagination: { total: 0, page: 1, per_page: 25, total_pages: 0 },
      })
    })

    it('calls fetchSuiteNames on mount to populate suites dropdown', async () => {
      renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })

      expect(suiteMocks.fetchSuiteNames).toHaveBeenCalledTimes(1)
    })

    it('uses fetchSuiteNames response directly without transformation', async () => {
      suiteMocks.fetchSuiteNames.mockResolvedValue([
        { id: 'suite-1', name: 'Alpha Suite' },
        { id: 'suite-2', name: 'Beta Suite' },
      ])

      renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })

      // fetchSuiteNames returns [{id, name}] directly - no transformation needed
      expect(suiteMocks.fetchSuiteNames).toHaveBeenCalledTimes(1)
      expect(suiteMocks.transformApiSuite).not.toHaveBeenCalled()
    })

    it('does not call fetchSuites (replaced by fetchSuiteNames)', async () => {
      renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })

      expect(suiteMocks.fetchSuites).not.toHaveBeenCalled()
    })
  })

  // ===========================================================================
  // Environments read gating (the run dialog's list is the page's own read)
  // ===========================================================================
  describe('Environments read', () => {
    it('shows only the list error state when the environments read fails too', async () => {
      const { fetchTests } = await import('@/features/tests/api/crud')
      vi.mocked(fetchTests).mockRejectedValueOnce(new Error('Network error'))
      environmentMocks.fetchEnvironmentNames.mockRejectedValue(
        new Error('Environments unavailable')
      )

      renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('error-state')).toBeInTheDocument()
      })
      await waitFor(() => {
        expect(environmentMocks.fetchEnvironmentNames).toHaveBeenCalled()
      })
      expect(usePageBlockStore.getState().block).toBeNull()
      expect(screen.queryByTestId('page-blocked-card')).not.toBeInTheDocument()
    })

    it('blocks the page when only the environments read fails', async () => {
      environmentMocks.fetchEnvironmentNames.mockRejectedValue(
        new Error('Environments unavailable')
      )

      renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })
      await waitFor(() => {
        expect(usePageBlockStore.getState().block?.title).toBe('Could not load environments')
      })
    })

    it('reads the environments list once for the whole page', async () => {
      renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByText('Test 1')).toBeInTheDocument()
      })
      expect(environmentMocks.fetchEnvironmentNames).toHaveBeenCalledTimes(1)
    })
  })

  // ===========================================================================
  // Container Callback Coverage
  // Tests for handlers that need UI interaction to invoke
  // ===========================================================================
  describe('Container Callback Coverage', () => {
    it('handleFilterChange updates URL when status filter toggled', async () => {
      const user = userEvent.setup()

      const { router } = renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByText('Test 1')).toBeInTheDocument()
      })

      // Open status filter popover (no debounce - fires onFilterChange immediately)
      await user.click(screen.getByTestId('filter-status'))

      // Click "Passed" option in the popover (use role=option to target CommandItem)
      await user.click(screen.getByRole('option', { name: /Passed/i }))

      // URL should contain status param from handleFilterChange
      await waitFor(() => {
        expect(router.state.location.search).toContain('status=passed')
      })
    })

    it('handleSelectionChange toggles test selection when checkbox clicked', async () => {
      const user = userEvent.setup()

      renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByText('Test 1')).toBeInTheDocument()
      })

      // Enter selection mode by clicking "Mass Action"
      await user.click(screen.getByText('Mass Action'))

      // Click a row checkbox to toggle selection
      const checkboxes = screen.getAllByTestId('row-checkbox')
      await user.click(checkboxes[0])

      // Selection counter should reflect 1 selected
      await waitFor(() => {
        expect(screen.getByTestId('selection-counter')).toHaveTextContent('1 selected')
      })
    })

    it('handleBulkDelete opens confirmation dialog when items selected', async () => {
      const user = userEvent.setup()

      renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByText('Test 1')).toBeInTheDocument()
      })

      // Enter selection mode
      await user.click(screen.getByText('Mass Action'))

      // Select a test
      const checkboxes = screen.getAllByTestId('row-checkbox')
      await user.click(checkboxes[0])

      // Open bulk actions dropdown
      await user.click(screen.getByTestId('selection-counter'))

      // Click Delete action
      await user.click(screen.getByTestId('bulk-action-delete'))

      // Bulk delete confirmation dialog should appear
      await waitFor(() => {
        expect(screen.getByText(/permanently removed/i)).toBeInTheDocument()
      })
    })
  })

  // ===========================================================================
  // Shared Export Dialog (features/tests fork deleted)
  // ===========================================================================
  describe('Shared Export Dialog', () => {
    it('row Export opens the SHARED export dialog with the test entity props', async () => {
      const user = userEvent.setup()
      renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })

      await user.click(screen.getAllByTestId('action-menu-trigger')[0])
      await user.click(await screen.findByTestId('action-export'))

      const dialog = await screen.findByTestId('shared-export-dialog')
      expect(dialog).toHaveAttribute('data-entity-label', 'test')
      expect(dialog).toHaveAttribute('data-entity-names', JSON.stringify(['Test 1']))
    })

    it('reports a rejection the export prop cannot carry', async () => {
      dialogsOverride.exportRejects = true
      const user = userEvent.setup()
      renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })

      await user.click(screen.getAllByTestId('action-menu-trigger')[0])
      await user.click(await screen.findByTestId('action-export'))
      await user.click(await screen.findByTestId('shared-export-confirm'))

      expect(await screen.findByText('Service Unavailable')).toBeInTheDocument()
      expect(screen.getByText('Something Went Wrong')).toBeInTheDocument()
    })

    it('export flow passes the secrets mode + format through to the API', async () => {
      const { exportTest } = await import('@/features/tests/api/export-import')
      const user = userEvent.setup()
      renderTestsListContainer()

      await waitFor(() => {
        expect(screen.getByTestId('tests-page')).toBeInTheDocument()
      })

      await user.click(screen.getAllByTestId('action-menu-trigger')[0])
      await user.click(await screen.findByTestId('action-export'))
      await user.click(await screen.findByTestId('shared-export-confirm'))

      await waitFor(() => {
        expect(vi.mocked(exportTest)).toHaveBeenCalledWith('test-1', {
          format: 'yaml',
          secrets: 'mask',
          name: 'Test 1',
        })
      })
    })
  })


  describe('live refresh every 5 s (REQ-5.2.1.35)', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    async function tick(ms: number) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms)
      })
    }

    function rowOf(name: string): HTMLElement {
      return screen.getByText(name).closest('tr') as HTMLElement
    }

    it('a run start shows on the row within 5 s, and a re-read with no change keeps the row', async () => {
      const { fetchTests } = await import('@/features/tests/api/crud')
      const listed = (status: string) => ({
        data: [
          { id: 'test-1', name: 'Test 1', status, last_run: '2025-01-01T00:00:00Z', metadata: { tags: [] } },
          { id: 'test-2', name: 'Test 2', status: 'failed', last_run: '2025-01-02T00:00:00Z', metadata: { tags: [] } },
        ],
        pagination: { total: 2, page: 1, per_page: 25, total_pages: 1 },
      }) as unknown as Awaited<ReturnType<typeof fetchTests>>
      vi.mocked(fetchTests).mockResolvedValue(listed('passed'))
      renderTestsListContainer()
      await screen.findByText('Test 1')
      const row = rowOf('Test 1')
      const callsAfterOpen = vi.mocked(fetchTests).mock.calls.length

      await tick(5000)
      expect(vi.mocked(fetchTests).mock.calls).toHaveLength(callsAfterOpen + 1)
      expect(rowOf('Test 1')).toBe(row)

      vi.mocked(fetchTests).mockResolvedValue(listed('running'))
      await tick(5000)

      await waitFor(() => expect(within(rowOf('Test 1')).getByText('Running')).toBeInTheDocument())
      expect(rowOf('Test 1')).toBe(row)
    })
  })
})

describe('TestsListContainer - a refused start and the address', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    useWorkflowStore.getState().reset()
    environmentMocks.fetchEnvironmentNames.mockResolvedValue([{ id: 'env-1', name: 'Test Environment', tags: [] }])
    suiteMocks.fetchSuiteNames.mockResolvedValue([])
    usePageBlockStore.setState({ block: null, retrying: false, retiredOwners: new Set<string>() })
  })

  it('a refused start shows in the Run dialog with no toast, and goes at the next press of Run (REQ-5.2.7.10)', async () => {
    const user = userEvent.setup()
    vi.mocked(startExecution).mockRejectedValueOnce(
      Object.assign(new Error('The Test "Test 1" has issues.'), { status: 400 }),
    )
    const { router } = renderTestsListContainer()
    await user.click(await screen.findByRole('button', { name: 'Run Test 1' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(await within(dialog).findByRole('button', { name: 'Test Environment' }))
    await user.click(within(dialog).getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(startExecution).toHaveBeenCalledTimes(1))

    expect(await within(dialog).findByRole('alert', { name: 'The Test "Test 1" has issues.' })).toBeInTheDocument()
    expect(screen.queryByText('Run not started')).not.toBeInTheDocument()

    vi.mocked(startExecution).mockResolvedValue({ id: 'exec-1' })
    await user.click(within(dialog).getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/workbench'))
  })

  it('Run on a Test that was deleted elsewhere says so, and Back to Tests reads the list again (REQ-5.2.1.28)', async () => {
    const user = userEvent.setup()
    vi.mocked(startExecution).mockRejectedValueOnce(
      Object.assign(new Error("Test with ID 'test-1' not found"), {
        status: 404,
        details: { missing: { entity: true, environment: false, suites: [], tests: [] } },
      }),
    )
    const { router } = renderTestsListContainer()
    await user.click(await screen.findByRole('button', { name: 'Run Test 1' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(await within(dialog).findByRole('button', { name: 'Test Environment' }))
    const reads = vi.mocked(fetchTests).mock.calls.length
    await user.click(within(dialog).getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(startExecution).toHaveBeenCalledTimes(1))

    const warning = await screen.findByRole('alertdialog', { name: 'No Longer Available' })
    expect(warning).toHaveAccessibleDescription('Test "Test 1" was deleted.')
    await user.click(within(warning).getByRole('button', { name: 'Back to Tests' }))

    await waitFor(() => expect(vi.mocked(fetchTests).mock.calls.length).toBeGreaterThan(reads))
    expect(router.state.location.pathname).toBe('/tests')
    expect(screen.queryByTestId('run-dialog-content')).not.toBeInTheDocument()
  })

  it('Select New after a deleted Environment keeps the Run window with its list when the list cannot be read again (REQ-5.2.1.28)', async () => {
    const user = userEvent.setup()
    vi.mocked(startExecution).mockRejectedValueOnce(
      Object.assign(new Error("Environment with ID 'env-1' not found"), {
        status: 404,
        details: { missing: { entity: false, environment: true, suites: [], tests: [] } },
      }),
    )
    renderTestsListContainer()
    await user.click(await screen.findByRole('button', { name: 'Run Test 1' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(await within(dialog).findByRole('button', { name: 'Test Environment' }))
    await user.click(within(dialog).getByRole('button', { name: 'Run' }))
    const warning = await screen.findByRole('alertdialog', { name: 'No Longer Available' })
    expect(warning).toHaveAccessibleDescription('Environment "Test Environment" was deleted.')
    const reads = environmentMocks.fetchEnvironmentNames.mock.calls.length
    environmentMocks.fetchEnvironmentNames.mockRejectedValue(new Error('Service Unavailable'))

    await user.click(within(warning).getByRole('button', { name: 'Select New' }))
    await waitFor(() => expect(environmentMocks.fetchEnvironmentNames).toHaveBeenCalledTimes(reads + 1))

    const window = within(await screen.findByRole('dialog'))
    expect(window.getByRole('button', { name: 'Test Environment' })).not.toHaveAttribute('aria-current', 'true')
    expect(window.getByRole('status', { name: 'Select an Environment.' })).toBeInTheDocument()
    expect(window.getByRole('button', { name: 'Run' })).toBeDisabled()
    expect(usePageBlockStore.getState().block).toBeNull()
  })

  it('a finished search is one step; Back reads the list as it was (REQ-5.2.1.50)', async () => {
    const user = userEvent.setup()
    const { router } = renderTestsListContainer('/tests?status=failed')
    expect(await screen.findByText('Test 1')).toBeInTheDocument()
    await user.type(screen.getByRole('searchbox'), 'log')
    await waitFor(() => expect(query(router).get('search')).toBe('log'))
    await waitFor(() => expect(fetchTests).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'log' })))

    await step(router, -1)

    expect(address(router)).toBe('/tests?status=failed')
    await waitFor(() => expect(vi.mocked(fetchTests).mock.lastCall![0]).toMatchObject({ status: ['failed'] }))
    await waitFor(() => expect(vi.mocked(fetchTests).mock.lastCall![0]!.search).toBeUndefined())
  })

  it('the Status filter offers the six statuses (REQ-5.2.1.35)', async () => {
    const user = userEvent.setup()
    renderTestsListContainer()
    await screen.findByText('Test 1')
    await user.click(screen.getByTestId('filter-status'))

    await screen.findByRole('option', { name: 'Passed' })
    expect(screen.getAllByRole('option').map((option) => option.textContent?.trim())).toEqual([
      'Running',
      'Passed',
      'Failed',
      'Stopped',
      'Skipped',
      'Never Run',
    ])
  })
})
