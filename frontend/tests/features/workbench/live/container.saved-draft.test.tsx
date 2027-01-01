/** Unsaved edits of a saved test survive a browser refresh; a newer saved version asks once (REQ-5.2.1.22, REQ-5.2.1.25). */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, waitFor, within, act, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { WorkbenchContainer } from '@/features/workbench/live'
import { ThemeProvider } from '@/design-system/theme-provider'
import { ToastProvider, ToastContainer } from '@/components/ui/toast'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { useDeletedTestStore } from '@/features/workbench/stores/deleted-test-store'
import { workbenchApi } from '@/features/workbench/api/workbench'

// Lightweight apiClient over the global fetch mock, as the workbench-page tests use.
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

const crud = vi.hoisted(() => ({
  fetchTest: vi.fn(),
  fetchTestWorkflow: vi.fn(),
  updateTest: vi.fn(),
  createTest: vi.fn(),
}))
vi.mock('@/features/tests/api/crud', () => ({
  updateTestMetadata: vi.fn(async () => ({ id: 'test-1', name: 'Checkout' })),
  updateTest: crud.updateTest,
  createTest: crud.createTest,
  fetchTest: crud.fetchTest,
  fetchTestWorkflow: crud.fetchTestWorkflow,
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
    getStatus: vi.fn(async () => null),
    startRun: vi.fn(),
    startDebugRun: vi.fn(),
    stopRun: vi.fn(),
    clearSession: vi.fn(async () => ({ cleared: true })),
    updateSkippedNodes: vi.fn(),
    updateWorkbenchBreakpoints: vi.fn(),
    updateDebugOptions: vi.fn(),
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

type StoreNodes = Parameters<ReturnType<typeof useWorkflowStore.getState>['setNodes']>[0]

const SAVED_BLOCK = { id: 'saved-block', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'Log', elementType: 'log' } }
const ADDED_BLOCK = { id: 'added-block', type: 'workflowNode', position: { x: 300, y: 0 }, data: { label: 'Wait', elementType: 'delay' } }
const LATER_BLOCK = { id: 'later-block', type: 'workflowNode', position: { x: 600, y: 0 }, data: { label: 'Log 2', elementType: 'log' } }

/** A Local Function whose one secret variable has an id of its own. */
const ADDED_FUNCTION = {
  id: 'added-function',
  type: 'workflowNode',
  position: { x: 300, y: 0 },
  data: {
    label: 'Login',
    nodeType: 'function',
    elementType: 'function',
    functionLifecycle: 'local',
    localDefinition: {
      workflow: { nodes: [], edges: [] },
      inputs: [],
      outputs: [],
      variables: [{ id: 'var-token-1', name: 'token', type: 'string', value: 'typed-value', isSecret: true }],
    },
  },
}

function savedTest(etag: string) {
  return {
    id: 'test-1',
    name: 'Checkout',
    description: '',
    metadata: { tags: [] },
    variables: {},
    suite_ids: [],
    etag,
  }
}

function serveSavedTest(etag: string): void {
  crud.fetchTest.mockResolvedValue(savedTest(etag))
  crud.fetchTestWorkflow.mockResolvedValue({ nodes: [SAVED_BLOCK], edges: [] })
}

async function renderContainer() {
  const router = createMemoryRouter(
    [
      {
        path: '/workbench',
        element: (
          <ToastProvider>
            <ToastContainer />
            <ThemeProvider defaultTheme="light" storageKey="test-theme">
              <WorkbenchContainer />
            </ThemeProvider>
          </ToastProvider>
        ),
      },
    ],
    { initialEntries: ['/workbench'] },
  )
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(<RouterProvider router={router} />)
  })
  return view
}

/** The browser-storage drafts that belong to a saved test. */
function savedTestDrafts(testId: string): Array<Record<string, unknown>> {
  const drafts: Array<Record<string, unknown>> = []
  for (let i = 0; i < localStorage.length; i++) {
    const raw = localStorage.getItem(localStorage.key(i) ?? '')
    if (!raw) continue
    try {
      const value = JSON.parse(raw) as Record<string, unknown>
      if (value && typeof value === 'object' && value.testId === testId) drafts.push(value)
    } catch {
      // Not JSON: not a draft.
    }
  }
  return drafts
}

function nodeIds(): string[] {
  return useWorkflowStore.getState().nodes.map((n) => n.id).sort()
}

/** Open the saved test as a page load does: only its id survives in the store. */
async function openSavedTest() {
  act(() => {
    useWorkflowStore.getState().reset()
    useWorkflowStore.getState().setEditingTest('test-1', 'Checkout')
  })
  const view = await renderContainer()
  await waitFor(() => expect(nodeIds()).toEqual(['saved-block']))
  return view
}

/** Add a Block to the open test and wait for its draft to land in the browser. */
async function addBlockAndWaitForDraft(added: object = ADDED_BLOCK): Promise<void> {
  act(() => {
    useWorkflowStore.getState().setNodes([SAVED_BLOCK, added] as unknown as StoreNodes)
  })
  expect(useWorkflowStore.getState().isDirty).toBe(true)
  await waitFor(() => expect(savedTestDrafts('test-1')).toHaveLength(1), { timeout: 3000 })
}

/** The page reloads: the canvas goes, the store keeps only the open test id. */
async function reload() {
  cleanup()
  act(() => {
    useWorkflowStore.getState().reset()
    useWorkflowStore.getState().setEditingTest('test-1', 'Checkout')
  })
  return await renderContainer()
}

beforeEach(() => {
  localStorage.clear()
  useWorkflowStore.getState().reset()
  useDeletedTestStore.getState().clear()
  vi.clearAllMocks()
  vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue(null as never)
  vi.mocked(workbenchApi.getSessionVariables).mockResolvedValue({})
  crud.updateTest.mockResolvedValue({ id: 'test-1', name: 'Checkout' })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ data: {} }) }))
})

afterEach(async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  cleanup()
  localStorage.clear()
  useWorkflowStore.getState().reset()
  useWorkflowStore.getState().clearEditingTest()
  vi.unstubAllGlobals()
})

describe('WorkbenchContainer - a saved test with unsaved edits across a refresh', () => {
  it('keeps a draft of the edits with the saved version they started from', async () => {
    serveSavedTest('"v1"')
    await openSavedTest()

    await addBlockAndWaitForDraft()

    const [draft] = savedTestDrafts('test-1')
    expect(draft.baseVersion).toBe('"v1"')
    expect((draft.nodes as Array<{ id: string }>).map((n) => n.id).sort()).toEqual(['added-block', 'saved-block'])
  })

  it('brings the edits back silently when the saved version is unchanged', async () => {
    serveSavedTest('"v1"')
    await openSavedTest()
    await addBlockAndWaitForDraft()

    await reload()

    await waitFor(() => expect(nodeIds()).toEqual(['added-block', 'saved-block']))
    expect(useWorkflowStore.getState().isDirty).toBe(true)
    expect(useWorkflowStore.getState().editingTestId).toBe('test-1')
    expect(screen.queryByText('Saved version is newer')).not.toBeInTheDocument()
  })

  it("brings a Function's local variables back with the ids they had (REQ-5.2.7.16)", async () => {
    serveSavedTest('"v1"')
    await openSavedTest()
    await addBlockAndWaitForDraft(ADDED_FUNCTION)

    await reload()

    await waitFor(() => expect(nodeIds()).toEqual(['added-function', 'saved-block']))
    const restored = useWorkflowStore.getState().nodes.find((node) => node.id === 'added-function')
    expect(restored?.data.localDefinition).toMatchObject({
      variables: ADDED_FUNCTION.data.localDefinition.variables,
    })
  })

  it('shows the saved version and asks once when it is newer than the edits', async () => {
    serveSavedTest('"v1"')
    await openSavedTest()
    await addBlockAndWaitForDraft()
    serveSavedTest('"v2"')

    await reload()

    const dialog = await screen.findByRole('dialog', { name: 'Saved version is newer' })
    expect(
      within(dialog).getByText(
        '"Checkout" was saved again after your last edits. Restore your edits on the canvas, or keep the saved version and drop your edits.',
      ),
    ).toBeInTheDocument()
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(
      expect.arrayContaining(['Keep saved version', 'Restore my edits']),
    )
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Restore my edits' })).toHaveFocus())
    expect(nodeIds()).toEqual(['saved-block'])
  })

  it('puts the edits back on Restore my edits', async () => {
    serveSavedTest('"v1"')
    await openSavedTest()
    await addBlockAndWaitForDraft()
    serveSavedTest('"v2"')
    await reload()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Restore my edits' }))

    await waitFor(() => expect(nodeIds()).toEqual(['added-block', 'saved-block']))
    expect(useWorkflowStore.getState().isDirty).toBe(true)
    expect(screen.queryByText('Saved version is newer')).not.toBeInTheDocument()
  })

  it('keeps the saved version and drops the draft on Keep saved version', async () => {
    serveSavedTest('"v1"')
    await openSavedTest()
    await addBlockAndWaitForDraft()
    serveSavedTest('"v2"')
    await reload()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Keep saved version' }))

    expect(nodeIds()).toEqual(['saved-block'])
    expect(useWorkflowStore.getState().isDirty).toBe(false)
    expect(savedTestDrafts('test-1')).toHaveLength(0)
  })

  it('drops the draft once the test is saved', async () => {
    serveSavedTest('"v1"')
    await openSavedTest()
    await addBlockAndWaitForDraft()
    const user = userEvent.setup()

    await user.click(screen.getByTestId('toolbar-save-button'))

    await waitFor(() => expect(crud.updateTest).toHaveBeenCalled())
    await waitFor(() => expect(savedTestDrafts('test-1')).toHaveLength(0))
  })

  it('brings edits made after a Save back silently when the server holds that saved version', async () => {
    serveSavedTest('"v1"')
    await openSavedTest()
    await addBlockAndWaitForDraft()
    crud.updateTest.mockResolvedValue(savedTest('"v2"'))
    const user = userEvent.setup()
    await user.click(screen.getByTestId('toolbar-save-button'))
    await waitFor(() => expect(useWorkflowStore.getState().isDirty).toBe(false))
    expect(crud.updateTest).toHaveBeenCalledTimes(1)
    expect(savedTestDrafts('test-1')).toHaveLength(0)

    act(() => {
      useWorkflowStore.getState().setNodes([SAVED_BLOCK, ADDED_BLOCK, LATER_BLOCK] as unknown as StoreNodes)
    })
    await waitFor(() => expect(savedTestDrafts('test-1')).toHaveLength(1), { timeout: 3000 })
    crud.fetchTest.mockResolvedValue(savedTest('"v2"'))
    crud.fetchTestWorkflow.mockResolvedValue({ nodes: [SAVED_BLOCK, ADDED_BLOCK], edges: [] })
    await reload()

    await waitFor(() => expect(nodeIds()).toEqual(['added-block', 'later-block', 'saved-block']))
    expect(useWorkflowStore.getState().isDirty).toBe(true)
    expect(screen.queryByText('Saved version is newer')).not.toBeInTheDocument()
  })

  it('drops the draft of a test that turns out to be deleted', async () => {
    serveSavedTest('"v1"')
    await openSavedTest()
    await addBlockAndWaitForDraft()
    crud.fetchTest.mockRejectedValue(Object.assign(new Error('Test not found'), { status: 404 }))
    crud.fetchTestWorkflow.mockRejectedValue(Object.assign(new Error('Test not found'), { status: 404 }))
    await reload()
    const user = userEvent.setup()

    await user.click(within(await screen.findByTestId('deleted-test-modal')).getByRole('button', { name: /Discard changes|Close/ }))

    await waitFor(() => expect(savedTestDrafts('test-1')).toHaveLength(0))
  })
})

describe('WorkbenchContainer - the status chip while a test opens', () => {
  it("shows the opening test's own status, not Running", async () => {
    crud.fetchTest.mockReturnValue(new Promise(() => {}))
    crud.fetchTestWorkflow.mockReturnValue(new Promise(() => {}))
    act(() => {
      useWorkflowStore.getState().reset()
      useWorkflowStore.getState().setEditingTest('test-1', 'Checkout')
    })
    await renderContainer()
    await waitFor(() => expect(crud.fetchTestWorkflow).toHaveBeenCalledWith('test-1'))

    expect(screen.getByTestId('workflow-status')).toHaveAttribute('data-status', 'idle')
  })
})
