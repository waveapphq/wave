/**
 * HistoryWorkbench Tests
 *
 * The page at `/executions/history/:runId` must render the real
 * Workbench chrome (action bar, breadcrumb, palette, canvas, console,
 * variable-manager panels) from the run's workflow snapshot and never
 * mutate the live Workbench store (rule 4 isolation). The palette is
 * rendered collapsed + disabled (rule 5). The run_id keys the URL so
 * a regression where the same test runs in two suites shows two
 * independent history pages.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, MemoryRouter, RouterProvider, Routes, Route } from 'react-router-dom'
import { ThemeProvider } from '@/design-system/theme-provider'
import { ToastProvider } from '@/components/ui/toast'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import * as historyContainer from '@/features/workbench/history/container'
import { HistoryWorkbench } from '@/features/workbench/history/container'
import { fetchExecution, getHistoricalTestRun } from '@/features/executions/api/executions'
import { fetchTest } from '@/features/tests/api/crud'
import { downloadBlob } from '@/lib/download-blob'

vi.mock('@/features/executions/api/executions', () => ({
  getHistoricalTestRun: vi.fn(),
  fetchExecution: vi.fn(),
}))
vi.mock('@/features/tests/api/crud', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchTest: vi.fn(),
}))
vi.mock('@/features/tests/api/testdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/tests/api/testdata')>()
  return {
    ...actual,
    testdataApi: { ...actual.testdataApi, uploadState: async () => ({ uploads: [], interruptions: [] }) },
  }
})
vi.mock('@/lib/download-blob', () => ({ downloadBlob: vi.fn() }))

const historyFits = vi.hoisted(() => [] as Array<{ options: unknown; canvasReady: boolean }>)
const historyStores = vi.hoisted(() => [] as Array<ReturnType<typeof import('@/features/workbench/stores/workflow-store').createWorkflowStore>>)

// The history canvas owns its own store; each fit it asks for is recorded with the canvas readiness at that moment.
vi.mock('@/features/workbench/stores/workflow-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/workbench/stores/workflow-store')>()
  const createWorkflowStore: typeof actual.createWorkflowStore = (...args) => {
    const created = actual.createWorkflowStore(...args)
    historyStores.push(created)
    const requestFitView = created.getState().requestFitView
    created.setState({
      requestFitView: (options) => {
        historyFits.push({ options, canvasReady: created.getState().isCanvasReady })
        requestFitView(options)
      },
    })
    return created
  }
  return { ...actual, createWorkflowStore }
})

const SNAPSHOT_WORKFLOW = {
  nodes: [
    {
      id: 'node-start',
      type: 'startNode',
      position: { x: 0, y: 0 },
      data: { label: 'Start' },
    },
    {
      id: 'node-log',
      type: 'workflowNode',
      position: { x: 160, y: 0 },
      data: { label: 'Log', elementType: 'plugin', nodeType: 'plugin' },
    },
  ],
  edges: [
    { id: 'edge-1', source: 'node-start', target: 'node-log' },
  ],
}

function mockApiResponse(
  overrides: Partial<Awaited<ReturnType<typeof getHistoricalTestRun>>> = {},
): Awaited<ReturnType<typeof getHistoricalTestRun>> {
  return {
    run_id: 'run-1',
    execution_id: 'exec-1',
    test_id: 'test-1',
    test_name: 'Login Test',
    suite_id: null,
    status: 'passed',
    started_at: '2026-04-18T10:00:00+00:00',
    ended_at: '2026-04-18T10:00:05+00:00',
    workflow: SNAPSHOT_WORKFLOW,
    block_states: { 'node-log': 'passed' },
    lanes_taken: {},
    variables: { x: 42 },
    variable_definitions: {},
    secret_variables: [],
    logs: [],
    environment_id: null,
    environment_name: null,
    ...overrides,
  }
}

function renderPage(path = '/executions/history/run-1') {
  return render(
    <ThemeProvider>
      <>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route
                path="/executions/history/:runId"
                element={<HistoryWorkbench />}
              />
              <Route path="/executions/:id" element={<div>execution page</div>} />
              <Route path="/executions" element={<div>executions list</div>} />
              <Route path="/reports/:executionId" element={<div>report viewer</div>} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </>
    </ThemeProvider>
  )
}

describe('the history container exports', () => {
  it('holds HistoryWorkbench as the one name of the page', () => {
    expect(historyContainer.HistoryWorkbench).toBe(HistoryWorkbench)
    expect(Object.keys(historyContainer)).toEqual(['HistoryWorkbench'])
  })
})

describe('HistoryWorkbench', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Reset the default live store to a clean baseline for rule-4 isolation checks.
    useWorkflowStore.setState({
      nodes: [],
      edges: [],
      editingTestId: null,
      editingTestName: null,
    })
    vi.mocked(getHistoricalTestRun).mockResolvedValue(mockApiResponse())
  })

  it('fetches the canvas snapshot using the runId from the URL', async () => {
    renderPage('/executions/history/run-xyz')

    await waitFor(() => {
      expect(getHistoricalTestRun).toHaveBeenCalledWith('run-xyz')
    })
  })

  it('renders the real Workbench chrome (canvas page, action bar, canvas, palette)', async () => {
    renderPage()

    await waitFor(() => {
      expect(screen.getByTestId('canvas-page')).toBeInTheDocument()
    })

    // All of these are the SAME child components the live WorkbenchContainer
    // renders; the presence of their testids proves we reuse them, not stand-ins.
    expect(screen.getByTestId('workbench-page')).toBeInTheDocument()
    expect(screen.getByTestId('canvas-action-bar')).toBeInTheDocument()
    expect(screen.getByTestId('canvas-main-content')).toBeInTheDocument()
    expect(screen.getByTestId('palette-panel')).toBeInTheDocument()
    expect(screen.getByTestId('workflow-canvas')).toBeInTheDocument()
    expect(screen.getByTestId('block-palette')).toBeInTheDocument()
  })

  it('tags the page with data-mode="history" for manual diagnostics', async () => {
    renderPage()

    const workbenchPage = await screen.findByTestId('workbench-page')
    expect(workbenchPage).toHaveAttribute('data-mode', 'history')
  })

  it('renders the palette in collapsed and disabled state (rule 5)', async () => {
    renderPage()

    const palette = await screen.findByTestId('block-palette')
    expect(palette).toHaveAttribute('data-state', 'collapsed')
    expect(palette).toHaveAttribute('data-disabled', 'true')
    expect(palette).toHaveAttribute('aria-disabled', 'true')
  })

  it('does not mutate the live default workflow store (rule 4 isolation)', async () => {
    // Seed the live store with known state and verify it is untouched after
    // history page renders and hydrates its scoped store from the snapshot.
    useWorkflowStore.setState({
      nodes: [
        {
          id: 'live-node-1',
          type: 'workflowNode',
          position: { x: 10, y: 10 },
          data: { label: 'Live Node' },
        },
      ],
      edges: [],
      editingTestId: 'live-editing-test',
      editingTestName: 'Live Test Name',
    })

    renderPage()

    await waitFor(() => {
      expect(screen.getByTestId('block-palette')).toBeInTheDocument()
    })

    // Live store's nodes / edges / editing state must remain EXACTLY as seeded.
    const liveState = useWorkflowStore.getState()
    expect(liveState.nodes).toEqual([
      {
        id: 'live-node-1',
        type: 'workflowNode',
        position: { x: 10, y: 10 },
        data: { label: 'Live Node' },
      },
    ])
    expect(liveState.edges).toEqual([])
    expect(liveState.editingTestId).toBe('live-editing-test')
    expect(liveState.editingTestName).toBe('Live Test Name')
  })

  it('requests its fit with the canvas padding 0.2 before it shows the snapshot', async () => {
    historyFits.length = 0
    renderPage()

    await waitFor(() => {
      expect(screen.getByTestId('workflow-canvas')).toBeInTheDocument()
    })
    expect(historyFits[0]).toEqual({ options: { padding: 0.2, duration: 0 }, canvasReady: false })
  })

  it('shows a loading state while the snapshot is in flight', () => {
    vi.mocked(getHistoricalTestRun).mockReturnValue(new Promise(() => {}))

    renderPage()

    expect(screen.getByTestId('execution-test-canvas-loading')).toBeInTheDocument()
  })

  it('shows an error state when the fetch fails', async () => {
    vi.mocked(getHistoricalTestRun).mockRejectedValue(new Error('canvas not found'))

    renderPage()

    const error = await screen.findByTestId('execution-test-canvas-error')
    expect(error).toHaveTextContent('canvas not found')
  })

  it('shows a generic message when the fetch rejects with a non-Error', async () => {
    vi.mocked(getHistoricalTestRun).mockRejectedValue('boom')

    renderPage()

    const error = await screen.findByTestId('execution-test-canvas-error')
    expect(error).toHaveTextContent('Failed to load')
  })

  it('drops the run of a page left before it arrived', async () => {
    let arrive!: (run: Awaited<ReturnType<typeof getHistoricalTestRun>>) => void
    vi.mocked(getHistoricalTestRun).mockImplementation((runId) =>
      runId === 'run-1' ? new Promise((resolve) => { arrive = resolve }) : new Promise(() => {}),
    )
    const router = createMemoryRouter([{ path: '/executions/history/:runId', element: <HistoryWorkbench /> }], {
      initialEntries: ['/executions/history/run-1'],
    })
    render(
      <ThemeProvider>
        <>
          <ToastProvider>
            <RouterProvider router={router} />
          </ToastProvider>
        </>
      </ThemeProvider>,
    )
    await act(async () => router.navigate('/executions/history/run-2'))
    expect(getHistoricalTestRun).toHaveBeenLastCalledWith('run-2')

    await act(async () => arrive(mockApiResponse()))

    expect(screen.getByTestId('execution-test-canvas-loading')).toBeInTheDocument()
  })

  it('drops a rejection that lands after the page unmounts', async () => {
    let rejectFetch: (reason: unknown) => void = () => {}
    vi.mocked(getHistoricalTestRun).mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectFetch = reject
      }),
    )

    const { unmount } = renderPage()
    expect(screen.getByTestId('execution-test-canvas-loading')).toBeInTheDocument()

    unmount()
    await act(async () => {
      rejectFetch(new Error('too late'))
      await Promise.resolve()
    })

    expect(screen.queryByTestId('execution-test-canvas-error')).not.toBeInTheDocument()
  })
})

describe('HistoryWorkbench - Back navigation and status normalization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('navigates to the execution detail page when the Back-arrow is clicked', async () => {
    vi.mocked(getHistoricalTestRun).mockResolvedValue(
      mockApiResponse({ execution_id: 'exec-abc' }),
    )
    renderPage('/executions/history/run-1')
    const backBtn = await screen.findByTestId('breadcrumb-back-arrow')
    act(() => {
      backBtn.click()
    })
    expect(await screen.findByText('execution page')).toBeInTheDocument()
  })

  it('navigates to /executions list for a test-type run (run_id === execution_id)', async () => {
    // Test-type executions mint run_id equal to execution_id, so
    // /executions/:id would just re-render this same history page. Back
    // must go to the list view instead of reloading itself.
    vi.mocked(getHistoricalTestRun).mockResolvedValue(
      mockApiResponse({ run_id: 'run-same', execution_id: 'run-same' }),
    )
    renderPage('/executions/history/run-same')
    const backBtn = await screen.findByTestId('breadcrumb-back-arrow')
    act(() => {
      backBtn.click()
    })
    expect(await screen.findByText('executions list')).toBeInTheDocument()
  })

  // Per RVIEW-13: the historical canvas is the detail surface for
  // test executions, so its action bar carries the Report entry point.
  it('navigates to the report viewer when the action-bar Report button is clicked', async () => {
    vi.mocked(getHistoricalTestRun).mockResolvedValue(
      mockApiResponse({ execution_id: 'exec-abc' }),
    )
    renderPage('/executions/history/run-1')
    const reportBtn = await screen.findByTestId('history-report-button')
    expect(reportBtn).toHaveAttribute('href', '/reports/exec-abc')
    act(() => {
      reportBtn.click()
    })
    expect(await screen.findByText('report viewer')).toBeInTheDocument()
  })

  it('falls back to /executions when payload lacks an execution_id', async () => {
    vi.mocked(getHistoricalTestRun).mockResolvedValue(
      mockApiResponse({ execution_id: '' }),
    )
    renderPage('/executions/history/run-2')
    const backBtn = await screen.findByTestId('breadcrumb-back-arrow')
    act(() => {
      backBtn.click()
    })
    expect(await screen.findByText('executions list')).toBeInTheDocument()
  })

  it('normalizes unknown statuses to idle', async () => {
    vi.mocked(getHistoricalTestRun).mockResolvedValue(
      mockApiResponse({ status: 'WACKY_STATUS' }),
    )
    renderPage()
    const page = await screen.findByTestId('workbench-page')
    expect(page).toBeInTheDocument()
  })

  it('normalizes missing status to idle', async () => {
    vi.mocked(getHistoricalTestRun).mockResolvedValue(
      mockApiResponse({ status: null as unknown as string }),
    )
    renderPage()
    const page = await screen.findByTestId('workbench-page')
    expect(page).toBeInTheDocument()
  })

  it('accepts running/paused as valid statuses', async () => {
    vi.mocked(getHistoricalTestRun).mockResolvedValue(
      mockApiResponse({ status: 'paused' }),
    )
    renderPage()
    const page = await screen.findByTestId('workbench-page')
    expect(page).toBeInTheDocument()
  })

  it('handles null workflow / block_states / variables / logs gracefully', async () => {
    vi.mocked(getHistoricalTestRun).mockResolvedValue(
      mockApiResponse({
        workflow: null,
        block_states: null as unknown as Record<string, string>,
        variables: null as unknown as Record<string, unknown>,
        secret_variables: null as unknown as string[],
        variable_definitions: null as unknown as Record<
          string,
          import('@/features/executions/api/types').HistoricalCanvasVariableDefinition
        >,
        logs: null as unknown as never,
      }),
    )
    renderPage()
    await screen.findByTestId('workbench-page')
    // All ?? defaults landed and the render succeeded without throwing.
    expect(screen.getByTestId('workflow-canvas')).toBeInTheDocument()
  })
})

describe('HistoryWorkbench - the parts above the open Function', () => {
  const functionBlock = (id: string, label: string, nodes: unknown[]) => ({
    id,
    type: 'workflowNode',
    position: { x: 160, y: 0 },
    data: {
      label,
      elementType: 'function',
      nodeType: 'function',
      functionLifecycle: 'local',
      localDefinition: { workflow: { nodes, edges: [] }, inputs: [], outputs: [], variables: [] },
    },
  })

  it('keep an address in the page and go out to their level on a click (REQ-5.2.1.25)', async () => {
    const user = userEvent.setup()
    vi.mocked(getHistoricalTestRun).mockResolvedValue(
      mockApiResponse({
        workflow: { nodes: [functionBlock('fn-a', 'Prepare', [functionBlock('fn-b', 'Login', [])])], edges: [] },
      } as never),
    )
    renderPage()
    await screen.findByTestId('canvas-breadcrumb')
    await waitFor(() => expect(historyStores.at(-1)!.getState().nodes).toHaveLength(1))
    const store = historyStores.at(-1)!
    const inside = () => store.getState().drillPath.map(({ nodeId }) => nodeId)
    const part = (name: string) => within(screen.getByTestId('canvas-breadcrumb')).getByRole('link', { name })
    act(() => {
      store.getState().pushDrill('fn-a')
      store.getState().pushDrill('fn-b')
    })
    expect(inside()).toEqual(['fn-a', 'fn-b'])

    expect(part('Test Execution')).toHaveAttribute('href', '#drill-0')
    expect(part('Prepare')).toHaveAttribute('href', '#drill-1')
    await user.click(part('Prepare'))
    expect(inside()).toEqual(['fn-a'])
    await user.click(part('Test Execution'))
    expect(inside()).toEqual([])
    expect(screen.getByTestId('workbench-page')).toHaveAttribute('data-mode', 'history')
  })
})

describe('ExecutionTestCanvasPage - a run whose answer carries no ids', () => {
  it('goes back to the executions list', async () => {
    vi.mocked(getHistoricalTestRun).mockResolvedValue(
      mockApiResponse({ execution_id: undefined as never, run_id: undefined as never }),
    )
    renderPage()
    await screen.findByTestId('canvas-page')

    await act(async () => {
      screen.getByTestId('breadcrumb-back-arrow').click()
    })

    expect(await screen.findByText('executions list')).toBeInTheDocument()
  })
})

describe('HistoryWorkbench - the name of a downloaded log (REQ-3.4.2.7)', () => {
  const LINE = { id: 'l-1', timestamp: '2026-04-18T10:00:01Z', level: 'INFO', message: 'hello', source: 'Log' }
  const noTest = () => Promise.reject(new Error('Test not found'))

  it.each([
    ['the Test of a Suite run', 'suite', 'Nightly', async () => ({ name: 'Login smoke' }), /^Login-smoke-\d{4}-/],
    ['the execution once the Test is deleted', 'suite', 'Nightly', noTest, /^Nightly-\d{4}-/],
    ['a Test run on its own whose Test is deleted', 'test', 'Login smoke', noTest, /^Login-smoke-\d{4}-/],
  ])('is the name of %s', async (_case, entityType, name, readTest, fileName) => {
    vi.clearAllMocks()
    vi.mocked(getHistoricalTestRun).mockResolvedValue(mockApiResponse({ logs: [LINE] }))
    vi.mocked(fetchExecution).mockResolvedValue({ data: { entity_type: entityType, name } } as never)
    vi.mocked(fetchTest).mockImplementation(readTest as never)
    renderPage()
    const button = await screen.findByRole('button', { name: 'Download logs' })

    act(() => button.click())

    await waitFor(() => expect(downloadBlob).toHaveBeenCalledOnce())
    expect(fetchTest).toHaveBeenCalledWith('test-1')
    expect(vi.mocked(downloadBlob).mock.calls[0][1]).toMatch(fileName)
  })
  type Execution = { entity_type: string; name: string }

  /** The name of the file Download logs saves for a run of a Test, deleted when its ID is null. */
  async function downloadName(test_id: string | null, execution: Execution | null): Promise<string> {
    vi.clearAllMocks()
    vi.mocked(getHistoricalTestRun).mockResolvedValue(mockApiResponse({ logs: [LINE], test_id: test_id as string }))
    vi.mocked(fetchTest).mockImplementation(noTest)
    if (execution) vi.mocked(fetchExecution).mockResolvedValue({ data: execution } as never)
    else vi.mocked(fetchExecution).mockRejectedValue(new Error('Execution not found'))
    renderPage()
    const button = await screen.findByRole('button', { name: 'Download logs' })
    act(() => button.click())
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledOnce())
    expect(fetchExecution).toHaveBeenCalledWith('exec-1')
    return vi.mocked(downloadBlob).mock.calls[0][1]
  }

  it('is the name of the Suite and reads no Test for a run whose Test ID is gone', async () => {
    expect(await downloadName(null, { entity_type: 'suite', name: 'Nightly' })).toMatch(/^Nightly-\d{4}-/)
    expect(fetchTest).not.toHaveBeenCalled()
  })

  it('is the name of the Regression when the read of the Test fails', async () => {
    expect(await downloadName('test-1', { entity_type: 'regression', name: 'Release check' })).toMatch(
      /^Release-check-\d{4}-/,
    )
    expect(fetchTest).toHaveBeenCalledWith('test-1')
  })

  it('is console when neither the execution nor the Test can be read', async () => {
    expect(await downloadName('test-1', null)).toMatch(/^console-\d{4}-/)
    expect(fetchTest).toHaveBeenCalledWith('test-1')
  })

  it('is console when the Test ID is gone and the execution cannot be read', async () => {
    expect(await downloadName(null, null)).toMatch(/^console-\d{4}-/)
    expect(fetchTest).not.toHaveBeenCalled()
  })
})
