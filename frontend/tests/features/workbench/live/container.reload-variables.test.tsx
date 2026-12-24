/** REQ-3.2.1.6: a Workbench reload brings back the session's live values and Current edits. */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, waitFor, within, act, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { WorkbenchContainer } from '@/features/workbench/live'
import { ThemeProvider } from '@/design-system/theme-provider'
import { ToastProvider, ToastContainer } from '@/components/ui/toast'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { workbenchApi, type WorkbenchSessionVariableEntry } from '@/features/workbench/api/workbench'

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

// The saved Test: two literals, an expression, a literal no run gives a value and a template.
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
    variables: {
      host: { type: 'string', value: 'def.example' },
      port: { type: 'integer', value: 5 },
      url: { type: 'string', value: "'def/' + host", isExpression: true },
      note: { type: 'string', value: 'def-note' },
      greeting: { type: 'string', value: 'Hi {{ host }}', isTemplate: true },
    },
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
    updateWorkbenchBreakpoints: vi.fn(),
    updateDebugOptions: vi.fn(),
    updateLogLevel: vi.fn(async () => undefined),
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

vi.mock('@/features/workbench/common/element-config/expressions/expression-field', () => ({
  ExpressionField: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
    <input data-testid="expression-field" value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}))

// react-resizable-panels does not work in jsdom.
vi.mock('@/components/ui/resizable', () => ({
  ResizablePanelGroup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  ResizablePanel: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  ResizableHandle: () => <div />,
}))

const SESSION_ID = 'sess-reload-1'
const FUNCTION_PATH = ['fn-node-1']

type SessionVariable = WorkbenchSessionVariableEntry & {
  given: boolean
  currentEdit: { kind: 'expression' | 'template'; source: string } | null
}

// host: a run gave it; port: a Current literal edit; url: a Current expression edit not yet evaluated; note: not given.
const TEST_SCOPE_VARIABLES: Record<string, SessionVariable> = {
  host: { value: 'live.example', type: 'string', given: true, currentEdit: null },
  port: { value: 7, type: 'integer', given: true, currentEdit: null },
  url: { value: null, type: 'string', given: true, currentEdit: { kind: 'expression', source: "'ovr/' + host" } },
  note: { value: 'def-note', type: 'string', given: false, currentEdit: null },
}

const FUNCTION_SCOPE_VARIABLES: Record<string, SessionVariable> = {
  retries: { value: 3, type: 'integer', given: true, currentEdit: null },
}

function sessionWith(status: string) {
  return {
    session_id: SESSION_ID,
    status,
    test_id: 'test-456',
    websocket_topic: `workbench:${SESSION_ID}`,
    block_states: {},
    variable_scopes: [null, FUNCTION_PATH.join(',')],
  }
}

function serveSessionVariables() {
  vi.mocked(workbenchApi.getSessionVariables).mockImplementation(async (sessionId, _names, functionPath) => {
    if (sessionId !== SESSION_ID) return {}
    const scoped = functionPath !== undefined && functionPath.length > 0
    return (scoped ? FUNCTION_SCOPE_VARIABLES : TEST_SCOPE_VARIABLES) as Record<string, WorkbenchSessionVariableEntry>
  })
}

function renderContainer() {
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
    ],
    { initialEntries: ['/workbench'] },
  )
  return render(<RouterProvider router={router} />)
}

async function reloadWithSession(status: string | null) {
  vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue((status === null ? null : sessionWith(status)) as never)
  act(() => {
    useWorkflowStore.getState().setEditingTest('test-456', 'Recovered Test')
  })
  renderContainer()
  await waitFor(() => {
    expect(screen.getByTestId('workflow-status')).toHaveAttribute('data-status', status ?? 'idle')
  })
  await screen.findByText('def-note')
}

const TEMPLATE_EDIT_SOURCE = 'Hello {{ host }}!'

// greeting: a Current template edit not yet evaluated.
function serveTemplateEdit() {
  const withTemplateEdit: Record<string, SessionVariable> = {
    ...TEST_SCOPE_VARIABLES,
    greeting: { value: null, type: 'string', given: true, currentEdit: { kind: 'template', source: TEMPLATE_EDIT_SOURCE } },
  }
  vi.mocked(workbenchApi.getSessionVariables).mockImplementation(async (sessionId, _names, functionPath) => {
    if (sessionId !== SESSION_ID) return {}
    const scoped = functionPath !== undefined && functionPath.length > 0
    return (scoped ? FUNCTION_SCOPE_VARIABLES : withTemplateEdit) as Record<string, WorkbenchSessionVariableEntry>
  })
}

function rowOf(name: string): HTMLElement {
  const row = screen.getByText(name, { selector: '[data-testid^="variable-name-"]' }).closest<HTMLElement>(
    '[data-testid^="variable-row-"]',
  )
  if (row === null) throw new Error(`No row for ${name}`)
  return row
}

function valueOf(name: string): HTMLElement {
  const value = rowOf(name).querySelector<HTMLElement>('[data-testid^="variable-value-"]')
  if (value === null) throw new Error(`No value cell for ${name}`)
  return value
}

function eyeOf(name: string): HTMLElement {
  const eye = rowOf(name).querySelector<HTMLElement>('[data-testid^="view-toggle-button-"]')
  if (eye === null) throw new Error(`No eye for ${name}`)
  return eye
}

const STATUSES = ['running', 'paused', 'passed', 'failed', 'stopped', 'skipped'] as const

describe('WorkbenchContainer - reload restores live values and Current edits', () => {
  beforeEach(() => {
    localStorage.clear()
    useWorkflowStore.getState().reset()
    vi.clearAllMocks()
    vi.mocked(workbenchApi.clearSession).mockResolvedValue({ cleared: true })
    vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValue({ items: [] })
    serveSessionVariables()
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
    useWorkflowStore.getState().reset()
    vi.unstubAllGlobals()
  })

  it.each(STATUSES)('reads every variable scope of a %s session', async (status) => {
    await reloadWithSession(status)
    expect(screen.getByText('host', { selector: '[data-testid^="variable-name-"]' })).toBeInTheDocument()
    await waitFor(() => {
      const calls = vi.mocked(workbenchApi.getSessionVariables).mock.calls
      expect(calls.some(([id, , path]) => id === SESSION_ID && (path === undefined || path.length === 0))).toBe(true)
      expect(calls.some(([id, , path]) => id === SESSION_ID && JSON.stringify(path) === JSON.stringify(FUNCTION_PATH))).toBe(true)
    })
  })

  it.each(STATUSES)('shows the values the %s session gave on the Current eye', async (status) => {
    await reloadWithSession(status)
    await waitFor(() => expect(valueOf('host').textContent).toBe('live.example'))
    expect(valueOf('port').textContent).toBe('7')
    expect(eyeOf('host')).toHaveAccessibleName('Toggle runtime / definition view for host')
  })

  it.each(STATUSES)('shows <not evaluated yet> for a Current expression edit of a %s session', async (status) => {
    await reloadWithSession(status)
    await waitFor(() => expect(valueOf('host').textContent).toBe('live.example'))
    expect(valueOf('url').textContent).toBe('<not evaluated yet>')
  })

  it.each(STATUSES)(
    'shows <not evaluated yet> for a Current expression edit the %s session gave a null value',
    async (status) => {
      const givenEdit: Record<string, SessionVariable> = {
        ...TEST_SCOPE_VARIABLES,
        url: { value: null, type: 'string', given: true, currentEdit: { kind: 'expression', source: "'ovr/' + host" } },
      }
      vi.mocked(workbenchApi.getSessionVariables).mockImplementation(async (sessionId, _names, functionPath) => {
        if (sessionId !== SESSION_ID) return {}
        const scoped = functionPath !== undefined && functionPath.length > 0
        return (scoped ? FUNCTION_SCOPE_VARIABLES : givenEdit) as Record<string, WorkbenchSessionVariableEntry>
      })
      await reloadWithSession(status)
      await waitFor(() => expect(valueOf('host').textContent).toBe('live.example'))
      expect(valueOf('url').textContent).toBe('<not evaluated yet>')
    },
  )

  it.each(STATUSES)('shows the definition of a variable the %s session did not give', async (status) => {
    await reloadWithSession(status)
    await waitFor(() => expect(valueOf('host').textContent).toBe('live.example'))
    expect(valueOf('note').textContent).toBe('def-note')
  })

  it('shows the definitions on the Definition eye after the reload', async () => {
    const user = userEvent.setup()
    await reloadWithSession('paused')
    await waitFor(() => expect(valueOf('host').textContent).toBe('live.example'))
    await user.click(eyeOf('host'))
    expect(valueOf('host').textContent).toBe('def.example')
    await user.click(eyeOf('url'))
    expect(valueOf('url').textContent).toBe("'def/' + host")
  })

  it.each(['paused', 'stopped'] as const)(
    "opens the edit window's Current tab on a %s session's literal edit",
    async (status) => {
      const user = userEvent.setup()
      await reloadWithSession(status)
      await waitFor(() => expect(valueOf('port').textContent).toBe('7'))
      await user.click(rowOf('port').querySelector<HTMLElement>('[data-testid^="edit-button-"]') as HTMLElement)
      const editWindow = await screen.findByTestId('variable-create-modal')
      await user.click(within(editWindow).getByTestId('value-switch'))
      await user.click(await screen.findByRole('option', { name: 'Current' }))
      const field = within(editWindow).getByTestId('window-value-field')
      expect(within(field).getByRole('textbox')).toHaveValue('7')
    },
  )

  it.each(['paused', 'stopped'] as const)(
    "opens the edit window's Current tab on a %s session's expression edit",
    async (status) => {
      const user = userEvent.setup()
      await reloadWithSession(status)
      await waitFor(() => expect(valueOf('url').textContent).toBe('<not evaluated yet>'))
      await user.click(rowOf('url').querySelector<HTMLElement>('[data-testid^="edit-button-"]') as HTMLElement)
      const editWindow = await screen.findByTestId('variable-create-modal')
      await user.click(within(editWindow).getByTestId('value-switch'))
      await user.click(await screen.findByRole('option', { name: 'Current' }))
      expect(within(editWindow).getByTestId('create-kind-select')).toHaveTextContent('Expression')
      const field = within(editWindow).getByTestId('window-value-field')
      expect(within(field).getByTestId('expression-field')).toHaveValue("'ovr/' + host")
    },
  )

  it.each(STATUSES)('shows the template source for a Current template edit of a %s session', async (status) => {
    serveTemplateEdit()
    await reloadWithSession(status)
    await waitFor(() => expect(valueOf('host').textContent).toBe('live.example'))
    expect(valueOf('greeting').textContent).toBe(TEMPLATE_EDIT_SOURCE)
  })

  it.each(['paused', 'stopped'] as const)("opens the edit window's Current tab on a %s session's template edit", async (status) => {
    const user = userEvent.setup()
    serveTemplateEdit()
    await reloadWithSession(status)
    await waitFor(() => expect(valueOf('host').textContent).toBe('live.example'))
    await user.click(rowOf('greeting').querySelector<HTMLElement>('[data-testid^="edit-button-"]') as HTMLElement)
    const editWindow = await screen.findByTestId('variable-create-modal')
    await user.click(within(editWindow).getByTestId('value-switch'))
    await user.click(await screen.findByRole('option', { name: 'Current' }))
    expect(within(editWindow).getByTestId('create-kind-select')).toHaveTextContent('Template')
    const field = within(editWindow).getByTestId('window-value-field')
    expect(within(field).getByTestId('expression-field')).toHaveValue(TEMPLATE_EDIT_SOURCE)
  })

  it('shows the definitions and reads no variables with no session', async () => {
    await reloadWithSession(null)
    expect(valueOf('host').textContent).toBe('def.example')
    expect(valueOf('url').textContent).toBe("'def/' + host")
    expect(eyeOf('host')).toHaveAccessibleName('Toggle view for host (no runtime data)')
    expect(workbenchApi.getSessionVariables).not.toHaveBeenCalled()
  })
})
