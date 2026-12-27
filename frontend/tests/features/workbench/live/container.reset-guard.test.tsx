/** The Reset window, the file window and Session Artifacts (ARTIF-14, ARTIF-15, ARTIF-17, REQ-5.2.1.23). */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, waitFor, within, act, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { WorkbenchContainer } from '@/features/workbench/live'
import { ThemeProvider } from '@/design-system/theme-provider'
import { ToastProvider, ToastContainer } from '@/components/ui/toast'
import { readRuntimeOptions, useCanvasOptionsStore } from '@/features/workbench/stores/canvas-options-store'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { workbenchApi } from '@/features/workbench/api/workbench'
import { useLogStore } from '@/features/workbench/stores/log-store'
import { keepChosenEnvironment } from '../../../utils/environment-window'
import { validateTest } from '@/features/tests/api/validation'

// Lightweight apiClient over the global fetch mock (full Response objects are
// not needed) - mirrors the workbench-page test harness.
vi.mock('@/lib/api', () => {
  const getApiBaseUrl = () => 'http://localhost:8000'
  async function request(method: string, path: string, body?: unknown) {
    const opts: RequestInit = { method, headers: { 'Content-Type': 'application/json' } }
    if (body !== undefined && method !== 'GET' && method !== 'HEAD') opts.body = JSON.stringify(body)
    const response = await fetch(`${getApiBaseUrl()}${path}`, opts)
    if (!response.ok) throw new Error(response.statusText || `Error ${response.status || 500}`)
    const json = typeof response.json === 'function' ? await response.json() : {}
    return { data: json.data ?? json, meta: json.meta ?? { requestId: '' }, status: response.status ?? 200, pagination: json.pagination }
  }
  return {
    getApiBaseUrl,
    apiClient: {
      get: (path: string) => request('GET', path),
      post: (path: string, body?: unknown) => request('POST', path, body),
      put: (path: string, body?: unknown) => request('PUT', path, body),
      patch: (path: string, body?: unknown) => request('PATCH', path, body),
      delete: (path: string) => request('DELETE', path),
    },
  }
})

vi.mock('@/features/tests/api/crud', () => ({
  updateTestMetadata: vi.fn(async () => ({ id: 'test-456', name: 'Recovered Test' })),
  updateTest: vi.fn(async () => ({ id: 'test-456', name: 'Recovered Test' })),
  createTest: vi.fn(async () => ({ id: 'new-test-1', name: 'New Test' })),
  fetchTest: vi.fn(async () => ({
    id: 'test-456',
    name: 'Recovered Test',
    description: '',
    metadata: { tags: [] },
    suite: null,
    workflow: { nodes: [], edges: [] },
  })),
  fetchTestWorkflow: vi.fn(async () => ({ nodes: [], edges: [] })),
  fetchTestsTags: vi.fn(async () => []),
}))

vi.mock('@/features/tests/api/validation', () => ({
  validateTest: vi.fn(async () => ({ fatal: false, errors: [], warnings: [] })),
}))

vi.mock('@/features/suites/api/crud', () => ({
  fetchSuites: vi.fn(async () => ({ success: true, data: [] })),
}))

vi.mock('@/features/settings/api/environments/crud', () => ({
  fetchEnvironmentNames: vi.fn(async () => [
    { id: 'a1b2c3d4-e5f6-4a5b-8c7d-9e0f1a2b3c4d', name: 'Development', tags: [] },
  ]),
}))

vi.mock('@/features/settings/api/global-variables/crud', () => ({
  fetchSystemVariables: vi.fn(async () => ({})),
}))

vi.mock('@/features/workbench/api/workbench', () => ({
  workbenchApi: {
    getCurrentSession: vi.fn(async () => null),
    getRunningSession: vi.fn(async () => null),
    startRun: vi.fn(),
    startDebugRun: vi.fn(),
    stopRun: vi.fn(),
    clearSession: vi.fn(async () => ({ cleared: true })),
    updateSkippedNodes: vi.fn(),
    updateWorkbenchBreakpoints: vi.fn(async () => ({})),
    updateDebugOptions: vi.fn(async () => ({})),
    updateLogLevel: vi.fn(async () => ({})),
    getSessionLogs: vi.fn(async () => ({ lines: [], lowest_level: 'INFO', all: 0, visible: 0, errors: 0 })),
    continueExecution: vi.fn(),
    skipBlockAtPause: vi.fn(),
    stepOver: vi.fn(),
    stepInto: vi.fn(),
    repeatStep: vi.fn(),
    getSessionVariables: vi.fn(async () => ({})),
    setVariableOverride: vi.fn(),
    listSessionArtifacts: vi.fn(async () => ({ items: [] })),
    deleteSessionArtifact: vi.fn(async () => undefined),
    downloadSessionArtifact: vi.fn(async () => undefined),
  },
}))

vi.mock('@/features/workbench/stores/websocket-store', () => ({
  useWebSocketStore: vi.fn(() => ({
    subscribe: vi.fn(() => ({ topic: 'mock', unsubscribe: vi.fn() })),
    subscribeAsync: vi.fn(async () => ({ topic: 'mock', unsubscribe: vi.fn() })),
    connect: vi.fn(async () => undefined),
    isConnected: true,
  })),
}))

// Session ownership stays idle (nobody holds, nobody mirrors) in this suite.
vi.mock('@/features/workbench/hooks/use-session-ownership', () => ({
  useSessionOwnership: () => ({
    isHolder: false,
    isMirroring: false,
    holderLabel: null,
    holderKind: null,
    mcpSessionId: null,
    mirroredRun: null,
    browsingAway: false,
    browseAway: () => {},
    rejoinMirror: () => {},
    inheritRefreshTick: 0,
    watchers: 0,
    pendingTakeover: null,
    isRequestingTakeover: false,
    takeoverResult: null,
    dismissTakeoverResult: vi.fn(),
    takeOver: () => {},
    forceTakeOver: () => {},
    approve: () => {},
    deny: () => {},
    cancelRequest: () => {},
    pushDraft: () => {},
  }),
}))

// react-resizable-panels does not work in jsdom.
vi.mock('@/components/ui/resizable', () => ({
  ResizablePanelGroup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  ResizablePanel: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  ResizableHandle: () => <div />,
}))

const PASSED_SESSION = {
  session_id: 'sess-artifacts-1',
  status: 'passed',
  test_id: 'test-456',
  websocket_topic: 'workbench:sess-artifacts-1',
  block_states: {},
}

const TWO_ITEMS = {
  items: [
    { path: 'output/data.json', size_bytes: 2048, created_at: '2026-07-02T10:00:00+00:00' },
    { path: 'report.json', size_bytes: 1024, created_at: '2026-07-02T10:00:01+00:00' },
  ],
}

function renderContainer(address = '/workbench') {
  const router = createMemoryRouter(
    [
      {
        path: '/workbench',
        element: (
          <ToastProvider>
            <ToastContainer />
            <ThemeProvider defaultTheme="light" storageKey="test-theme">
              <>
                <WorkbenchContainer />
              </>
            </ThemeProvider>
          </ToastProvider>
        ),
      },
      { path: '/executions/:executionId', element: <div>Execution detail</div> },
      { path: '/tests', element: <div>Tests list</div> },
    ],
    { initialEntries: [address] }
  )
  return { ...render(<RouterProvider router={router} />), router }
}

async function renderWithPassedSession() {
  act(() => {
    useWorkflowStore.getState().setEditingTest('test-456', 'Recovered Test')
  })
  renderContainer()
  await waitFor(() => {
    expect(screen.getByTestId('workflow-status')).toHaveAttribute('data-status', 'passed')
  })
  await waitFor(() => {
    expect(workbenchApi.listSessionArtifacts).toHaveBeenCalled()
  })
}

describe('WorkbenchContainer - the Reset window', () => {
  beforeEach(() => {
    localStorage.clear()
    useWorkflowStore.getState().reset()
    vi.clearAllMocks()
    vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue(
      PASSED_SESSION as never
    )
    vi.mocked(workbenchApi.clearSession).mockResolvedValue({ cleared: true })
    vi.mocked(workbenchApi.getSessionVariables).mockResolvedValue({})
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ data: {} }) })
    )
  })

  afterEach(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    cleanup()
    localStorage.clear()
    useWorkflowStore.getState().reset()
    vi.unstubAllGlobals()
  })

  it('asks without files too, and then has no Files row', async () => {
    const user = userEvent.setup()
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue({ items: [] })
    await renderWithPassedSession()

    await user.click(screen.getByTestId('breadcrumb-reset-link'))

    const dialog = await screen.findByRole('alertdialog', { name: 'Reset Session?' })
    expect(within(dialog).getByRole('checkbox', { name: /^Console Logs/ })).toBeChecked()
    expect(within(dialog).queryByRole('checkbox', { name: /^Files/ })).not.toBeInTheDocument()
    expect(workbenchApi.clearSession).not.toHaveBeenCalled()
  })

  it('names the files that go', async () => {
    const user = userEvent.setup()
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue(TWO_ITEMS)
    await renderWithPassedSession()

    await user.click(screen.getByTestId('breadcrumb-reset-link'))

    const dialog = await screen.findByRole('alertdialog', { name: 'Reset Session?' })
    expect(dialog).toHaveTextContent(
      '2 files in artifact:// will be permanently deleted. testdata:// remains intact.',
    )
  })

  it('keeps what was unticked', async () => {
    const user = userEvent.setup()
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue(TWO_ITEMS)
    await renderWithPassedSession()
    act(() => {
      useLogStore.getState().addEntry({
        id: 'kept-line',
        timestamp: '2026-12-22T06:38:50.324Z',
        level: 'INFO',
        source: 'Log',
        message: 'a line to keep',
      })
    })

    await user.click(screen.getByTestId('breadcrumb-reset-link'))
    const dialog = await screen.findByRole('alertdialog', { name: 'Reset Session?' })
    await user.click(within(dialog).getByRole('checkbox', { name: /^Console Logs/ }))
    await user.click(within(dialog).getByRole('checkbox', { name: /^Files/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Reset' }))

    await waitFor(() => {
      expect(screen.getByTestId('workflow-status')).toHaveAttribute('data-status', 'idle')
    })
    expect(vi.mocked(workbenchApi.clearSession).mock.calls).toEqual([
      [{ console_logs: false, variable_values: true, input_values: false, files: false }],
    ])
    expect(useLogStore.getState().entries.map((entry) => entry.id)).toEqual(['kept-line'])
  })

  it('cancel aborts the reset - run state and session are kept', async () => {
    const user = userEvent.setup()
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue(TWO_ITEMS)
    await renderWithPassedSession()

    await user.click(screen.getByTestId('breadcrumb-reset-link'))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
    expect(screen.getByTestId('workflow-status')).toHaveAttribute('data-status', 'passed')
    expect(workbenchApi.clearSession).not.toHaveBeenCalled()
  })

  it('confirming Reset proceeds with the reset', async () => {
    const user = userEvent.setup()
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue(TWO_ITEMS)
    await renderWithPassedSession()

    await user.click(screen.getByTestId('breadcrumb-reset-link'))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Reset' }))

    await waitFor(() => {
      expect(screen.getByTestId('workflow-status')).toHaveAttribute('data-status', 'idle')
    })
    expect(workbenchApi.clearSession).toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})

describe('WorkbenchContainer - the windows before a run', () => {
  const user = userEvent.setup()
  const pressRun = () => user.click(screen.getByTestId('run-button'))
  const runWindow = (name: string) => screen.findByRole('alertdialog', { name })
  const startedWith = () => vi.mocked(workbenchApi.startRun).mock.calls[0][0] as unknown as Record<string, unknown>

  async function turnOn(option: string) {
    await user.click(screen.getByRole('button', { name: 'Runtime Options' }))
    await user.click(screen.getByRole('checkbox', { name: option }))
    await user.keyboard('{Escape}')
  }

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    useWorkflowStore.getState().reset()
    vi.clearAllMocks()
    keepChosenEnvironment({ id: 'a1b2c3d4-e5f6-4a5b-8c7d-9e0f1a2b3c4d', name: 'Development' })
    vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue(PASSED_SESSION as never)
    vi.mocked(workbenchApi.clearSession).mockResolvedValue({ cleared: true })
    vi.mocked(workbenchApi.getSessionVariables).mockResolvedValue({})
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue(TWO_ITEMS)
    vi.mocked(workbenchApi.startRun).mockResolvedValue({
      session_id: 'sess-next',
      status: 'running',
      websocket_topic: 'workbench:sess-next',
      warnings: [],
    } as never)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ data: {} }) }),
    )
  })

  afterEach(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    cleanup()
    localStorage.clear()
    sessionStorage.clear()
    useCanvasOptionsStore.getState().clear()
    useWorkflowStore.getState().reset()
    vi.unstubAllGlobals()
  })

  it('asks before a run deletes the files of the last one', async () => {
    await renderWithPassedSession()
    await pressRun()
    const dialog = await runWindow("Delete the Last Run's Files?")
    expect(within(dialog).getByText('2 files will be permanently deleted')).toBeInTheDocument()
    expect(workbenchApi.startRun).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(workbenchApi.startRun).toHaveBeenCalledTimes(1))
    expect(startedWith().reset).toBeUndefined()
  })

  it('starts nothing and keeps the results on Cancel', async () => {
    await renderWithPassedSession()
    await pressRun()
    const dialog = await runWindow("Delete the Last Run's Files?")
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(workbenchApi.startRun).not.toHaveBeenCalled()
    expect(screen.getByTestId('workflow-status')).toHaveAttribute('data-status', 'passed')
  })

  it('opens the Reset window instead with Reset State on Run on, and sends its choices with the run', async () => {
    await renderWithPassedSession()
    await turnOn('Reset State on Run')
    await pressRun()
    const dialog = await runWindow('Reset Session?')
    await user.click(within(dialog).getByRole('checkbox', { name: /^Files/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Reset and Run' }))
    await waitFor(() => expect(workbenchApi.startRun).toHaveBeenCalledTimes(1))
    expect(startedWith().reset).toEqual({
      console_logs: true,
      variable_values: true,
      input_values: false,
      files: false,
    })
    // One request resets and starts, so a refused start clears nothing.
    expect(workbenchApi.clearSession).not.toHaveBeenCalled()
  })

  it('opens no window on the first run, with Reset State on Run on', async () => {
    vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue(null)
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue({ items: [] })
    act(() => useWorkflowStore.getState().setEditingTest('test-456', 'Recovered Test'))
    renderContainer()
    await waitFor(() => expect(screen.getByTestId('run-button')).toBeEnabled())
    await turnOn('Reset State on Run')
    await pressRun()
    await waitFor(() => expect(workbenchApi.startRun).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('counts Log Level and Pause on Errors at once for the run that goes, the rest from the next run', async () => {
    vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue({ ...PASSED_SESSION, status: 'running' } as never)
    act(() => useWorkflowStore.getState().setEditingTest('test-456', 'Recovered Test'))
    renderContainer()
    await waitFor(() => {
      expect(screen.getByTestId('workflow-status')).toHaveAttribute('data-status', 'running')
    })
    await user.click(screen.getByRole('button', { name: 'Runtime Options' }))
    await user.click(screen.getByRole('checkbox', { name: 'Pause on Errors' }))
    await user.click(screen.getByRole('checkbox', { name: 'Reset State on Run' }))
    await user.click(screen.getByRole('checkbox', { name: 'Pause on First Block' }))
    await user.click(screen.getByRole('combobox', { name: 'Log Level' }))
    await user.click(screen.getByRole('option', { name: 'DEBUG' }))
    expect(vi.mocked(workbenchApi.updateDebugOptions).mock.calls).toEqual([
      ['sess-artifacts-1', { pause_on_errors: true }],
    ])
    expect(workbenchApi.updateLogLevel).toHaveBeenCalledExactlyOnceWith('sess-artifacts-1', 'DEBUG')
  })

  const pressRestore = () => user.click(screen.getByRole('button', { name: 'Restore Defaults' }))

  it('Restore Defaults puts the changed runtime options of the canvas back', async () => {
    await renderWithPassedSession()
    await user.click(screen.getByRole('button', { name: 'Runtime Options' }))
    await user.click(screen.getByRole('checkbox', { name: 'Pause on Errors' }))
    expect(useCanvasOptionsStore.getState().runtimeChanges).toEqual({ pauseOnErrors: true })
    await pressRestore()
    expect(useCanvasOptionsStore.getState().runtimeChanges).toEqual({})
    expect(screen.getByRole('checkbox', { name: 'Pause on Errors' })).not.toBeChecked()
    expect(workbenchApi.updateDebugOptions).not.toHaveBeenCalled()
  })

  it('Restore Defaults during a run sends the options it puts back to that run', async () => {
    vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue({ ...PASSED_SESSION, status: 'running' } as never)
    act(() => {
      useWorkflowStore.getState().setEditingTest('test-456', 'Recovered Test')
      useCanvasOptionsStore.getState().setRuntimeOptions({ pauseOnErrors: true, logLevel: 'DEBUG' })
    })
    renderContainer()
    await waitFor(() => {
      expect(screen.getByTestId('workflow-status')).toHaveAttribute('data-status', 'running')
    })
    await user.click(screen.getByRole('button', { name: 'Runtime Options' }))
    await pressRestore()
    expect(readRuntimeOptions()).toMatchObject({ pauseOnErrors: false, logLevel: 'INFO' })
    expect(workbenchApi.updateDebugOptions).toHaveBeenCalledExactlyOnceWith('sess-artifacts-1', {
      pause_on_errors: false,
    })
    expect(workbenchApi.updateLogLevel).toHaveBeenCalledExactlyOnceWith('sess-artifacts-1', 'INFO')
  })

  it('sends a breakpoint set during a plain Run to no run', async () => {
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue({ items: [] })
    await renderWithPassedSession()
    await pressRun()
    await waitFor(() => {
      expect(screen.getByTestId('workflow-status')).toHaveAttribute('data-status', 'running')
    })
    act(() => useWorkflowStore.getState().toggleBreakpoint('block-1'))
    expect(useWorkflowStore.getState().getBreakpointList()).toEqual(['block-1'])
    expect(workbenchApi.updateWorkbenchBreakpoints).not.toHaveBeenCalled()
  })

  /** A run that another tab started, brought back by session recovery. */
  async function recoverRun(session: { status: string; breakpoints: string[]; debugs_run: boolean }) {
    vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue({ ...PASSED_SESSION, ...session } as never)
    act(() => useWorkflowStore.getState().setEditingTest('test-456', 'Recovered Test'))
    const generation = useWorkflowStore.getState().canvasGeneration
    renderContainer()
    await waitFor(() => {
      expect(screen.getByTestId('workflow-status')).toHaveAttribute('data-status', session.status)
    })
    // The load of the Test resets the canvas and puts the breakpoints back.
    await waitFor(() => expect(useWorkflowStore.getState().canvasGeneration).toBeGreaterThan(generation))
    expect(useWorkflowStore.getState().getBreakpointList()).toEqual(session.breakpoints)
    vi.mocked(workbenchApi.updateWorkbenchBreakpoints).mockClear()
  }
  const toggleBreakpoint = (id: string) => act(() => useWorkflowStore.getState().toggleBreakpoint(id))
  const sentBreakpoints = () => vi.mocked(workbenchApi.updateWorkbenchBreakpoints).mock.calls

  it('sends the first breakpoint of a paused Debug run another tab started', async () => {
    await recoverRun({ status: 'paused', breakpoints: [], debugs_run: true })
    toggleBreakpoint('block-1')
    expect(sentBreakpoints()).toEqual([['sess-artifacts-1', ['block-1']]])
  })

  it('sends no breakpoint to a paused plain Run another tab started', async () => {
    await recoverRun({ status: 'paused', breakpoints: [], debugs_run: false })
    toggleBreakpoint('block-1')
    expect(useWorkflowStore.getState().getBreakpointList()).toEqual(['block-1'])
    expect(sentBreakpoints()).toEqual([])
  })

  it('sends the new list when a breakpoint is set or removed in a recovered session that holds some', async () => {
    await recoverRun({ status: 'paused', breakpoints: ['block-1'], debugs_run: true })
    toggleBreakpoint('block-2')
    toggleBreakpoint('block-1')
    expect(sentBreakpoints()).toEqual([
      ['sess-artifacts-1', ['block-1', 'block-2']],
      ['sess-artifacts-1', ['block-2']],
    ])
  })

  it('sends no list when a breakpoint is set or removed during a recovered plain Run', async () => {
    await recoverRun({ status: 'running', breakpoints: [], debugs_run: false })
    toggleBreakpoint('block-1')
    toggleBreakpoint('block-1')
    expect(useWorkflowStore.getState().getBreakpointList()).toEqual([])
    expect(sentBreakpoints()).toEqual([])
  })

  async function changeAllInCanvasMenu(session: { status: string; execution_id?: string }) {
    vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue({ ...PASSED_SESSION, ...session } as never)
    act(() => useWorkflowStore.getState().setEditingTest('test-456', 'Recovered Test'))
    const { container } = renderContainer()
    await waitFor(() => {
      expect(screen.getByTestId('workflow-status')).toHaveAttribute('data-status', session.status)
    })
    act(() => useWorkflowStore.getState().toggleBreakpoint('block-1'))
    const choose = async (role: string, name: string) => {
      await user.pointer({ keys: '[MouseRight]', target: container.querySelector('.react-flow__pane')! })
      await user.click(await screen.findByRole(role, { name }))
    }
    await choose('menuitemcheckbox', 'Pause on Errors')
    await choose('menuitemcheckbox', 'Pause on First Block')
    await choose('menuitem', 'Clear Breakpoints')
    expect(readRuntimeOptions()).toMatchObject({ pauseOnErrors: true, pauseOnFirstBlock: true })
    expect(useWorkflowStore.getState().getBreakpointList()).toEqual([])
  }

  it.each(['passed', 'failed', 'stopped'])(
    'keeps canvas menu changes on the canvas after a %s run',
    async (status) => {
      await changeAllInCanvasMenu({ status })
      expect(workbenchApi.updateDebugOptions).not.toHaveBeenCalled()
      expect(workbenchApi.updateWorkbenchBreakpoints).not.toHaveBeenCalled()
    },
  )

  it.each(['running', 'paused'])('sends canvas menu changes to the session of a %s run', async (status) => {
    await changeAllInCanvasMenu({ status })
    expect(vi.mocked(workbenchApi.updateDebugOptions).mock.calls).toEqual([
      ['sess-artifacts-1', { pause_on_errors: true }],
      ['sess-artifacts-1', { pause_on_first_block: true }],
    ])
    expect(workbenchApi.updateWorkbenchBreakpoints).toHaveBeenCalledExactlyOnceWith('sess-artifacts-1', [])
  })

  it('sends no canvas menu change to a run started outside the Workbench', async () => {
    await changeAllInCanvasMenu({ status: 'running', execution_id: 'exec-1' })
    expect(workbenchApi.updateDebugOptions).not.toHaveBeenCalled()
    expect(workbenchApi.updateWorkbenchBreakpoints).not.toHaveBeenCalled()
  })
})

describe('WorkbenchContainer - Session Artifacts chip + sheet wiring (ARTIF-14/15)', () => {
  beforeEach(() => {
    localStorage.clear()
    useWorkflowStore.getState().reset()
    vi.clearAllMocks()
    vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue(PASSED_SESSION as never)
    vi.mocked(workbenchApi.clearSession).mockResolvedValue({ cleared: true })
    vi.mocked(workbenchApi.getSessionVariables).mockResolvedValue({})
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue(TWO_ITEMS)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ data: {} }) })
    )
  })

  afterEach(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    cleanup()
    localStorage.clear()
    useWorkflowStore.getState().reset()
    vi.unstubAllGlobals()
  })

  it('shows the chip with the fetched count and opens the sheet on click', async () => {
    const user = userEvent.setup()
    await renderWithPassedSession()

    const chip = screen.getByRole('button', { name: 'Session artifacts' })
    await waitFor(() => {
      expect(within(chip).getByText('2')).toBeInTheDocument()
    })

    await user.click(chip)

    const sheet = await screen.findByTestId('session-artifacts-sheet')
    expect(within(sheet).getByText('report.json')).toBeInTheDocument()
    expect(within(sheet).getByText('data.json')).toBeInTheDocument()
  })

  it('re-clicking the chip while the sheet is open pulses it instead of a no-op (refocusSheet)', async () => {
    const user = userEvent.setup()
    await renderWithPassedSession()

    const chip = screen.getByRole('button', { name: 'Session artifacts' })
    await user.click(chip)
    const sheet = await screen.findByTestId('session-artifacts-sheet')
    expect(sheet.className).not.toMatch(/animate-sheet-select-pulse/)

    await user.click(chip)

    expect(screen.getByTestId('session-artifacts-sheet')).toBe(sheet)
    expect(sheet.className).toMatch(/animate-sheet-select-pulse/)
  })

  it('wires sheet refresh / download / delete to the api and closes via the header button', async () => {
    const user = userEvent.setup()
    await renderWithPassedSession()

    await user.click(screen.getByRole('button', { name: 'Session artifacts' }))
    const sheet = await screen.findByTestId('session-artifacts-sheet')
    const callsAfterOpen = vi.mocked(workbenchApi.listSessionArtifacts).mock.calls.length

    await user.click(within(sheet).getByRole('button', { name: 'Refresh artifacts' }))
    await waitFor(() => {
      expect(vi.mocked(workbenchApi.listSessionArtifacts).mock.calls).toHaveLength(
        callsAfterOpen + 1
      )
    })

    await user.click(within(sheet).getByRole('button', { name: 'Download data.json' }))
    expect(workbenchApi.downloadSessionArtifact).toHaveBeenCalledWith('output/data.json')

    await user.click(within(sheet).getByRole('button', { name: 'Delete report.json' }))
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' })
    )
    await waitFor(() => {
      expect(workbenchApi.deleteSessionArtifact).toHaveBeenCalledWith('report.json')
    })

    await user.click(within(sheet).getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('session-artifacts-sheet')).not.toBeInTheDocument()
  })

  it('reports a download that failed', async () => {
    const user = userEvent.setup()
    vi.mocked(workbenchApi.downloadSessionArtifact).mockRejectedValueOnce(
      new Error('File is gone')
    )
    await renderWithPassedSession()

    await user.click(screen.getByRole('button', { name: 'Session artifacts' }))
    const sheet = await screen.findByTestId('session-artifacts-sheet')
    await user.click(within(sheet).getByRole('button', { name: 'Download data.json' }))

    expect(await screen.findByText('Download Failed')).toBeInTheDocument()
    expect(screen.getByText('File is gone')).toBeInTheDocument()
  })

  it('reports a delete that failed and leaves the file on the list', async () => {
    const user = userEvent.setup()
    vi.mocked(workbenchApi.deleteSessionArtifact).mockRejectedValueOnce(
      new Error('Artifact is locked')
    )
    await renderWithPassedSession()

    await user.click(screen.getByRole('button', { name: 'Session artifacts' }))
    const sheet = await screen.findByTestId('session-artifacts-sheet')
    const callsAfterOpen = vi.mocked(workbenchApi.listSessionArtifacts).mock.calls.length

    await user.click(within(sheet).getByRole('button', { name: 'Delete report.json' }))
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' })
    )

    expect(await screen.findByText('Delete Failed')).toBeInTheDocument()
    expect(
      screen.getByText('The file is still in the session: Artifact is locked')
    ).toBeInTheDocument()
    // The list is read again, so the row the delete did not remove is still there.
    expect(vi.mocked(workbenchApi.listSessionArtifacts).mock.calls).toHaveLength(
      callsAfterOpen + 1
    )
    expect(within(sheet).getByText('report.json')).toBeInTheDocument()
  })
})

describe('WorkbenchContainer - a Test too broken to load', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ data: {} }) })
    )
  })

  afterEach(() => {
    cleanup()
    localStorage.clear()
    useWorkflowStore.getState().reset()
    vi.unstubAllGlobals()
  })

  it('Close resets the Workbench and clears the stored draft', async () => {
    localStorage.clear()
    vi.mocked(validateTest).mockResolvedValue({
      fatal: true,
      errors: [{ path: 'workflow', code: 'INVALID_WORKFLOW', message: 'Workflow is broken', severity: 'error' }],
      warnings: [],
    })
    const user = userEvent.setup()
    renderContainer('/workbench?editTest=test-456')
    const dialog = await screen.findByTestId('validation-error-dialog')
    localStorage.setItem('wave-workbench-draft', JSON.stringify({ nodes: [], edges: [], testId: null }))

    await user.click(within(dialog).getByRole('button', { name: 'Close' }))

    expect(await screen.findByText('Tests list')).toBeInTheDocument()
    expect(localStorage.getItem('wave-workbench-draft')).toBeNull()
  })
})

describe('WorkbenchContainer - tracked session gating', () => {
  const TRACKED_RUNNING_SESSION = {
    session_id: 'sess-tracked-1',
    status: 'running',
    test_id: 'test-456',
    websocket_topic: 'workbench:sess-tracked-1',
    execution_id: 'exec-tracked-1',
    block_states: {},
  }

  beforeEach(() => {
    localStorage.clear()
    useWorkflowStore.getState().reset()
    vi.clearAllMocks()
    vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue(
      TRACKED_RUNNING_SESSION as never
    )
    vi.mocked(workbenchApi.getSessionVariables).mockResolvedValue({})
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue(TWO_ITEMS)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ data: {} }) })
    )
  })

  afterEach(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    cleanup()
    localStorage.clear()
    useWorkflowStore.getState().reset()
    vi.unstubAllGlobals()
  })

  it('keeps the chip badge but hides per-row delete in the sheet', async () => {
    const user = userEvent.setup()
    act(() => {
      useWorkflowStore.getState().setEditingTest('test-456', 'Recovered Test')
    })
    renderContainer()
    await waitFor(() => {
      expect(screen.getByTestId('workflow-status')).toHaveAttribute('data-status', 'running')
    })
    await waitFor(() => {
      expect(workbenchApi.listSessionArtifacts).toHaveBeenCalled()
    })

    const chip = screen.getByRole('button', { name: 'Session artifacts' })
    await waitFor(() => {
      expect(within(chip).getByText('2')).toBeInTheDocument()
    })

    await user.click(chip)
    const sheet = await screen.findByTestId('session-artifacts-sheet')
    expect(within(sheet).getByRole('button', { name: 'Download report.json' })).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: /^Delete / })).not.toBeInTheDocument()
  })

  it('closes the test, clears the session and opens the execution when a tracked run has finished', async () => {
    vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue({
      ...TRACKED_RUNNING_SESSION,
      status: 'passed',
      execution_id: 'exec-tracked-done',
    } as never)
    vi.mocked(workbenchApi.clearSession).mockResolvedValue({ cleared: true })
    act(() => {
      useWorkflowStore.getState().setEditingTest('test-456', 'Recovered Test')
    })

    const { router } = renderContainer()

    expect(await screen.findByText('Execution detail')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/executions/exec-tracked-done')
    expect(workbenchApi.clearSession).toHaveBeenCalledTimes(1)
    expect(useWorkflowStore.getState().editingTestId).toBeNull()
  })
})
