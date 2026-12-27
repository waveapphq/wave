/** The Workbench address: the open Test and the Function the person is inside (REQ-5.2.1.5, REQ-5.2.1.25). */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WorkbenchContainer } from '@/features/workbench/live'
import { ThemeProvider } from '@/design-system/theme-provider'
import { ToastContainer, ToastProvider } from '@/components/ui/toast'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { useDeletedTestStore } from '@/features/workbench/stores/deleted-test-store'
import { workbenchApi } from '@/features/workbench/api/workbench'
import { getFunctionVersion, listFunctionVersions } from '@/features/functions/api/functions-api'
import { drillToPath } from '@/features/functions/canvas/use-drill-handler'
import { usePageBlockStore } from '@/stores/page-block-store'
import { address, query, renderAt, step } from '../../../utils/address-router'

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
    getSessionLogs: vi.fn(async () => ({ lines: [], lowest_level: 'INFO', all: 0, visible: 0, errors: 0 })),
    setVariableOverride: vi.fn(),
    listSessionArtifacts: vi.fn(async () => ({ items: [] })),
    deleteSessionArtifact: vi.fn(async () => undefined),
    downloadSessionArtifact: vi.fn(async () => undefined),
  },
}))

vi.mock('@/features/functions/api/functions-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/functions/api/functions-api')>()),
  getFunctionVersion: vi.fn(),
  listFunctionVersions: vi.fn(async () => ({ versions: [], latest: '1.0.0' })),
}))

type RunHandler = (payload: unknown) => void
const runEvents = vi.hoisted(() => {
  const handlers = new Map<string, (payload: unknown) => void>()
  return {
    handlers,
    keep: (topic: string, handler: (payload: unknown) => void) => {
      handlers.set(topic, handler)
      return { topic, unsubscribe: () => {} }
    },
  }
})
vi.mock('@/features/workbench/stores/websocket-store', () => ({
  useWebSocketStore: vi.fn(() => ({
    subscribe: (topic: string, handler: RunHandler) => runEvents.keep(topic, handler),
    subscribeAsync: async (topic: string, handler: RunHandler) => runEvents.keep(topic, handler),
    connect: vi.fn(async () => undefined),
    isConnected: true,
  })),
}))

// Nobody holds the session but where a test makes this tab a watching one.
const watching = vi.hoisted(() => ({ on: false }))
vi.mock('@/features/workbench/hooks/use-session-ownership', () => ({
  useSessionOwnership: () => ({
    isHolder: false,
    isMirroring: watching.on,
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

const log = (id: string) => ({
  id,
  type: 'workflowNode',
  position: { x: 0, y: 0 },
  data: { label: id, elementType: 'log', nodeType: 'plugin' },
})

const localFunction = (id: string, inner: unknown[]) => ({
  id,
  type: 'workflowNode',
  position: { x: 200, y: 0 },
  data: {
    label: 'Prepare',
    elementType: 'function',
    nodeType: 'function',
    functionLifecycle: 'local',
    localDefinition: { workflow: { nodes: inner, edges: [] }, inputs: [], outputs: [], variables: [] },
  },
})

/** Every Test holds a Function in a Function; both carry the same label. */
const BLOCKS = [log('log-1'), localFunction('fn-a', [log('log-2'), localFunction('fn-b', [log('log-3')])])]

const LIBRARY_BLOCK = {
  ...localFunction('fn-lib', []),
  data: {
    label: 'Send mail',
    elementType: 'function',
    nodeType: 'function',
    functionLifecycle: 'shared',
    functionId: 'lib-1',
    functionVersion: '1.0.0',
  },
}

const store = () => useWorkflowStore.getState()
const inside = () => store().drillPath.map((entry) => entry.nodeId)

function openAt(...entries: string[]) {
  return renderAt(<WorkbenchContainer />, '/workbench', entries, (router) => (
    <ThemeProvider defaultTheme="light" storageKey="test-theme">
      <ToastProvider>
        {router}
        <ToastContainer />
      </ToastProvider>
    </ThemeProvider>
  ))
}

/** Opens a Test by its address and waits for its Blocks. */
async function openTest(entry = '/workbench?editTest=test-1') {
  const view = openAt('/tests', entry)
  await waitFor(() => expect(store().editingTestId).toBe('test-1'))
  await waitFor(() => expect(store().nodes.map((node) => node.id)).toEqual(['log-1', 'fn-a']))
  return view
}

async function enter(...functions: string[]) {
  for (const id of functions) {
    await act(async () => { store().pushDrill(id) })
  }
}

async function addBlock() {
  await act(async () => {
    store().setNodes([...BLOCKS, log('added')] as never)
  })
  expect(store().isDirty).toBe(true)
}

beforeEach(() => {
  localStorage.clear()
  watching.on = false
  runEvents.handlers.clear()
  store().reset()
  store().clearEditingTest()
  useDeletedTestStore.getState().clear()
  usePageBlockStore.setState({ block: null, retrying: false, retiredOwners: new Set() })
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue(null as never)
  vi.mocked(workbenchApi.clearSession).mockResolvedValue({ cleared: true })
  vi.mocked(listFunctionVersions).mockResolvedValue({ versions: [], latest: '1.0.0' } as never)
  crud.fetchTest.mockImplementation(async (id: string) => ({
    id,
    name: id === 'test-1' ? 'Checkout' : 'Login',
    description: '',
    metadata: { tags: [] },
    variables: {},
    suite_ids: [],
    etag: '"v1"',
  }))
  crud.fetchTestWorkflow.mockResolvedValue({ nodes: BLOCKS, edges: [] })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ data: {} }) }))
})

afterEach(async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  cleanup()
  localStorage.clear()
  store().reset()
  store().clearEditingTest()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the open Test in the address', () => {
  it('stays in the address once the Test is open', async () => {
    const { router } = await openTest()

    expect(address(router)).toBe('/workbench?editTest=test-1')
  })

  it('is filled in place after a visit to another page, which asks nothing and keeps the unsaved canvas', async () => {
    const { router } = await openTest()
    await addBlock()
    await act(() => router.navigate('/tests'))
    expect(screen.getByTestId('other-page')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await act(() => router.navigate('/workbench'))

    await waitFor(() => expect(address(router)).toBe('/workbench?editTest=test-1'))
    expect(store().nodes.map((node) => node.id)).toEqual(['log-1', 'fn-a', 'added'])
    await step(router, -1)
    expect(address(router)).toBe('/tests')
  })

  it('takes a Test that was just saved for the first time, with no step added', async () => {
    const { router } = openAt('/tests', '/workbench')
    await waitFor(() => expect(workbenchApi.getCurrentSession).toHaveBeenCalled())
    await act(async () => { store().setNodes(BLOCKS as never) })
    expect(address(router)).toBe('/workbench')

    await act(async () => { store().setEditingTest('test-1', 'Checkout') })

    await waitFor(() => expect(address(router)).toBe('/workbench?editTest=test-1'))
    await step(router, -1)
    expect(address(router)).toBe('/tests')
  })

  it('keeps the parts of the address that are not its own', async () => {
    const { router } = await openTest('/workbench?editTest=test-1&suiteId=s-1&regressionId=r-1')
    await enter('fn-a')

    expect(query(router).get('function')).toBe('fn-a')
    expect(query(router).get('suiteId')).toBe('s-1')
    expect(query(router).get('regressionId')).toBe('r-1')
  })

  it('a tab that only watches keeps a plain address', async () => {
    watching.on = true
    const { router } = openAt('/workbench')
    await act(async () => {
      store().setNodes(BLOCKS as never, { skipDirty: true })
      store().setEditingTest('test-1', 'Checkout')
    })
    await enter('fn-a')
    expect(inside()).toEqual(['fn-a'])

    expect(address(router)).toBe('/workbench')
  })

  it('opens the Test it names while a finished run of another Test holds the session', async () => {
    vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue({
      session_id: 'session-9',
      status: 'passed',
      test_id: 'test-9',
      websocket_topic: 'workbench:session-9',
      execution_id: 'exec-9',
    } as never)
    const { router } = openAt('/workbench?editTest=test-1')

    await waitFor(() => expect(store().editingTestId).toBe('test-1'))
    await waitFor(() => expect(store().nodes.map((node) => node.id)).toEqual(['log-1', 'fn-a']))
    expect(address(router)).toBe('/workbench?editTest=test-1')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('the Function in the address', () => {
  it('each Function entered is one step; Back goes out of it, Forward goes in again', async () => {
    const { router } = await openTest()
    await enter('fn-a', 'fn-b')
    expect(inside()).toEqual(['fn-a', 'fn-b'])
    await waitFor(() => expect(query(router).get('function')).toBe('fn-a/fn-b'))
    expect(query(router).get('editTest')).toBe('test-1')

    await step(router, -1)
    await waitFor(() => expect(inside()).toEqual(['fn-a']))
    expect(query(router).get('function')).toBe('fn-a')
    await step(router, -1)
    await waitFor(() => expect(inside()).toEqual([]))
    expect(address(router)).toBe('/workbench?editTest=test-1')
    await step(router, 1)
    await waitFor(() => expect(inside()).toEqual(['fn-a']))
    expect(store().isDirty).toBe(false)
  })

  it('going out by hand is a step too, so Back goes in again', async () => {
    const { router } = await openTest()
    await enter('fn-a')
    await waitFor(() => expect(query(router).get('function')).toBe('fn-a'))

    await act(async () => { store().popDrillOne() })
    await waitFor(() => expect(query(router).get('function')).toBeNull())
    await step(router, -1)

    await waitFor(() => expect(inside()).toEqual(['fn-a']))
  })

  it('a jump over several levels is one step', async () => {
    const { router } = await openTest()
    await act(async () => { drillToPath([{ nodeId: 'fn-a' }, { nodeId: 'fn-b' }], 'log-3') })
    expect(inside()).toEqual(['fn-a', 'fn-b'])
    await waitFor(() => expect(query(router).get('function')).toBe('fn-a/fn-b'))

    await step(router, -1)

    await waitFor(() => expect(inside()).toEqual([]))
    expect(address(router)).toBe('/workbench?editTest=test-1')
  })

  it('a link opens the Test inside the nested Function', async () => {
    await openTest('/workbench?editTest=test-1&function=fn-a/fn-b')

    await waitFor(() => expect(inside()).toEqual(['fn-a', 'fn-b']))
    expect(store().isDirty).toBe(false)
  })

  it('a Function that is gone opens the deepest level left, with no message', async () => {
    const quiet = () => {
      expect(document.querySelectorAll('[data-toast]')).toHaveLength(0)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(usePageBlockStore.getState().block).toBeNull()
    }
    await openTest('/workbench?editTest=test-1&function=fn-a/gone')
    await waitFor(() => expect(inside()).toEqual(['fn-a']))
    quiet()
    cleanup()
    act(() => store().reset())

    await openTest('/workbench?editTest=test-1&function=gone/fn-b')
    await act(async () => {})
    expect(inside()).toEqual([])
    quiet()
  })

  it('stands beside the library Function in a View, without the Block of the View itself', async () => {
    vi.mocked(getFunctionVersion).mockResolvedValue({
      definition: {
        id: 'lib-1',
        name: 'Send mail',
        version: '1.0.0',
        workflow: { nodes: BLOCKS, edges: [] },
        inputs: [],
        outputs: [],
        variables: [],
      },
    } as never)
    const { router } = openAt('/workbench?viewFunction=lib-1&version=1.0.0')
    await waitFor(() => expect(inside()).toHaveLength(1))
    expect(address(router)).toBe('/workbench?viewFunction=lib-1&version=1.0.0')

    await enter('fn-a')

    await waitFor(() => expect(query(router).get('function')).toBe('fn-a'))
    expect(query(router).get('viewFunction')).toBe('lib-1')
    await step(router, -1)
    await waitFor(() => expect(inside()).toHaveLength(1))
  })

  it('stands beside a library Function whose address names no version, read with an empty one', async () => {
    vi.mocked(getFunctionVersion).mockResolvedValue({
      definition: { id: 'lib-1', name: 'Send mail', version: '1.0.0', workflow: { nodes: BLOCKS, edges: [] } },
    } as never)
    const { router } = openAt('/workbench?viewFunction=lib-1')
    await waitFor(() => expect(inside()).toHaveLength(1))
    expect(getFunctionVersion).toHaveBeenCalledWith('lib-1', '')

    await enter('fn-a')

    await waitFor(() => expect(query(router).get('function')).toBe('fn-a'))
    expect(query(router).get('viewFunction')).toBe('lib-1')
    expect(query(router).get('version')).toBe('')
  })
})

describe('a library Function in the address', () => {
  const toasts = () => [...document.querySelectorAll('[data-toast]')].map((toast) => toast.textContent)

  beforeEach(() => {
    crud.fetchTestWorkflow.mockResolvedValue({
      nodes: [log('log-1'), localFunction('fn-a', [LIBRARY_BLOCK])],
      edges: [],
    })
  })

  const openInside = () => openTest('/workbench?editTest=test-1&function=fn-a/fn-lib')

  it('reads its body and opens it inside the Test (REQ-5.2.1.5)', async () => {
    vi.mocked(getFunctionVersion).mockResolvedValue({
      definition: { id: 'lib-1', name: 'Send mail', version: '1.0.0', workflow: { nodes: [log('log-9')], edges: [] } },
    } as never)
    const { router } = await openInside()

    await waitFor(() => expect(inside()).toEqual(['fn-a', 'fn-lib']))
    expect(getFunctionVersion).toHaveBeenCalledWith('lib-1', '1.0.0')
    expect(query(router).get('function')).toBe('fn-a/fn-lib')
    expect(store().isDirty).toBe(false)
  })

  it('opens the level above, with no message, when the library no longer holds it (REQ-5.2.1.22)', async () => {
    vi.mocked(getFunctionVersion).mockRejectedValue(Object.assign(new Error('Function not found'), { status: 404 }))
    const { router } = await openInside()

    await waitFor(() => expect(query(router).get('function')).toBe('fn-a'))
    expect(inside()).toEqual(['fn-a'])
    expect(toasts()).toEqual([])
    expect(usePageBlockStore.getState().block).toBeNull()
  })

  it('opens the level above and says why when its body cannot be read (REQ-5.2.1.19)', async () => {
    vi.mocked(getFunctionVersion).mockRejectedValue(Object.assign(new Error('storage is down'), { status: 500 }))
    await openInside()

    await waitFor(() => expect(inside()).toEqual(['fn-a']))
    expect(await screen.findByText('Could Not Load Function Body')).toBeInTheDocument()
    expect(screen.getByText('storage is down')).toBeInTheDocument()
  })

  it('opens nothing once Back left the address while its body was still being read (REQ-5.2.1.5)', async () => {
    let answer: (version: unknown) => void = () => {}
    vi.mocked(getFunctionVersion).mockReturnValue(new Promise((resolve) => { answer = resolve }) as never)
    const { router } = openAt('/workbench?editTest=test-1', '/workbench?editTest=test-1&function=fn-a/fn-lib')
    await waitFor(() => expect(getFunctionVersion).toHaveBeenCalledWith('lib-1', '1.0.0'))

    await step(router, -1)
    expect(address(router)).toBe('/workbench?editTest=test-1')
    const opened: string[][] = []
    const unsubscribe = useWorkflowStore.subscribe(() => { if (inside().length > 0) opened.push(inside()) })
    await act(async () => {
      answer({ definition: { id: 'lib-1', name: 'Send mail', version: '1.0.0', workflow: { nodes: [log('log-9')], edges: [] } } })
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    unsubscribe()

    expect(opened).toEqual([])
    expect(inside()).toEqual([])
    expect(address(router)).toBe('/workbench?editTest=test-1')
  })

  it('keeps its address while its body is still being read and the person enters another Function (REQ-5.2.1.5)', async () => {
    let answer: (version: unknown) => void = () => {}
    vi.mocked(getFunctionVersion).mockReturnValue(new Promise((resolve) => { answer = resolve }) as never)
    const { router } = await openInside()
    await waitFor(() => expect(getFunctionVersion).toHaveBeenCalledWith('lib-1', '1.0.0'))

    await enter('fn-a')
    expect(inside()).toEqual(['fn-a'])
    expect(query(router).get('function')).toBe('fn-a/fn-lib')

    await act(async () => {
      answer({ definition: { id: 'lib-1', name: 'Send mail', version: '1.0.0', workflow: { nodes: [log('log-9')], edges: [] } } })
    })
    await waitFor(() => expect(inside()).toEqual(['fn-a', 'fn-lib']))
    expect(query(router).get('function')).toBe('fn-a/fn-lib')
  })
})

describe('an address whose Test was not opened', () => {
  async function goToFailingTest(reason: Error) {
    const view = await openTest()
    crud.fetchTest.mockRejectedValue(reason)
    await act(() => view.router.navigate('/workbench?editTest=test-2'))
    await waitFor(() => expect(crud.fetchTest).toHaveBeenCalledWith('test-2'))
    return view
  }

  it('names the open Test again when its own was deleted (REQ-5.2.1.5)', async () => {
    const { router } = await goToFailingTest(Object.assign(new Error('Test not found'), { status: 404 }))

    await waitFor(() => expect(address(router)).toBe('/workbench?editTest=test-1'))
    expect(store().editingTestId).toBe('test-1')
    expect(store().nodes.map((node) => node.id)).toEqual(['log-1', 'fn-a'])
  })

  it('keeps its address for Try Again when its own cannot be read (REQ-5.2.1.22)', async () => {
    const { router } = await goToFailingTest(Object.assign(new Error('storage is down'), { status: 500 }))

    await waitFor(() => expect(usePageBlockStore.getState().block?.title).toBe('Could not load test'))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
    expect(address(router)).toBe('/workbench?editTest=test-2')
  })
})

describe('an address whose Test fails to load on an empty canvas (REQ-5.2.1.22)', () => {
  const down = () => Object.assign(new Error('storage is down'), { status: 500 })
  const overlay = () => screen.getByTestId('canvas-loading-overlay')
  const bar = () => within(screen.getByTestId('canvas-breadcrumb'))

  it.each([
    ['its details fail', () => { crud.fetchTest.mockRejectedValue(down()) }],
    ['its Blocks fail', () => { crud.fetchTestWorkflow.mockRejectedValue(down()) }],
    [
      'both fail',
      () => {
        crud.fetchTest.mockRejectedValue(down())
        crud.fetchTestWorkflow.mockRejectedValue(down())
      },
    ],
  ])('shows the empty canvas as Draft Workflow when %s, and loads again on Try Again', async (_case, fail) => {
    fail()
    openAt('/workbench?editTest=test-1')
    await waitFor(() => expect(usePageBlockStore.getState().block).not.toBeNull())
    await waitFor(() => expect(store().isCanvasReady).toBe(true))

    await waitFor(() => expect(overlay()).toHaveClass('opacity-0'))
    expect(bar().getByText('Draft Workflow')).toBeInTheDocument()
    expect(bar().queryByText('Loading test…')).not.toBeInTheDocument()
    expect(bar().queryByTestId('breadcrumb-back-arrow')).not.toBeInTheDocument()

    let answer: (test: unknown) => void = () => {}
    crud.fetchTest.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    crud.fetchTestWorkflow.mockResolvedValue({ nodes: BLOCKS, edges: [] })
    let again: Promise<void> = Promise.resolve()
    act(() => { again = usePageBlockStore.getState().block!.retry() })
    await waitFor(() => expect(overlay()).toHaveClass('opacity-100'))
    expect(within(overlay()).getByText('Loading test…')).toBeInTheDocument()
    expect(bar().getByText('Loading test…')).toBeInTheDocument()
    expect(bar().queryByText('Draft Workflow')).not.toBeInTheDocument()

    await act(async () => {
      answer({ id: 'test-1', name: 'Checkout', description: '', metadata: { tags: [] }, variables: {}, suite_ids: [], etag: '"v1"' })
      await again
    })
    expect(bar().getByText('Checkout')).toBeInTheDocument()
    expect(usePageBlockStore.getState().block).toBeNull()
  })
})

describe('an address the tab leaves', () => {
  it('goes back to the plain one when the tab starts to watch (REQ-5.2.1.5)', async () => {
    const { router } = await openTest()
    expect(address(router)).toBe('/workbench?editTest=test-1')

    watching.on = true
    await enter('fn-a')

    await waitFor(() => expect(address(router)).toBe('/workbench'))
  })

  it('goes back to the plain one when the tab starts to watch as WAVE fills it in (REQ-5.2.1.5)', async () => {
    const { router } = openAt('/workbench')
    await waitFor(() => expect(workbenchApi.getCurrentSession).toHaveBeenCalled())
    const addresses: string[] = []
    const unsubscribe = router.subscribe((state) => {
      if (addresses.at(-1) !== state.location.search) addresses.push(state.location.search)
      // The watching role arrives in the render that shows the address just filled in.
      if (state.location.search === '?editTest=test-1') watching.on = true
    })

    await act(async () => {
      store().setNodes(BLOCKS as never, { skipDirty: true })
      store().setEditingTest('test-1', 'Checkout')
    })

    await waitFor(() => expect(addresses).toContain('?editTest=test-1'))
    await waitFor(() => expect(address(router)).toBe('/workbench'))
    unsubscribe()
    expect(addresses.filter((search) => search === '?editTest=test-1')).toHaveLength(1)
  })

  it('is one step behind after Close, so Back opens the Test again (REQ-5.2.1.5)', async () => {
    const user = userEvent.setup()
    const { router } = await openTest()
    await user.click(screen.getByTestId('toolbar-close-button'))
    await waitFor(() => expect(store().editingTestId).toBeNull())
    await waitFor(() => expect(address(router)).toBe('/workbench'))

    await step(router, -1)

    expect(address(router)).toBe('/workbench?editTest=test-1')
    await waitFor(() => expect(store().editingTestId).toBe('test-1'))
    await waitFor(() => expect(store().nodes.map((node) => node.id)).toEqual(['log-1', 'fn-a']))
  })
})

describe('an address over unsaved work', () => {
  const question = () => screen.findByRole('dialog', { name: /unsaved changes/i })

  it('asks before it opens another Test, and Cancel puts the address back', async () => {
    const user = userEvent.setup()
    const { router } = await openTest()
    await addBlock()
    await act(() => router.navigate('/workbench?editTest=test-2'))

    const dialog = await question()
    expect(store().editingTestId).toBe('test-1')
    await user.click(within(dialog).getByRole('button', { name: 'View Pending Workflow' }))

    await waitFor(() => expect(address(router)).toBe('/workbench?editTest=test-1'))
    expect(store().nodes.map((node) => node.id)).toEqual(['log-1', 'fn-a', 'added'])
    expect(store().isDirty).toBe(true)
  })

  it('Back to the Test before asks too, and Cancel puts the address back', async () => {
    const user = userEvent.setup()
    const { router } = await openTest('/workbench?editTest=test-1')
    await act(() => router.navigate('/workbench?editTest=test-2'))
    await waitFor(() => expect(store().editingTestId).toBe('test-2'))
    await waitFor(() => expect(store().nodes).toHaveLength(2))
    expect(address(router)).toBe('/workbench?editTest=test-2')
    await addBlock()

    await step(router, -1)

    await user.click(within(await question()).getByRole('button', { name: 'View Pending Workflow' }))
    await waitFor(() => expect(address(router)).toBe('/workbench?editTest=test-2'))
    expect(store().editingTestId).toBe('test-2')
  })

  it('Back out of a Function asks about the unsaved edits of an open Block window, and Cancel puts the address back (REQ-5.2.1.5)', async () => {
    const user = userEvent.setup()
    const { router } = await openTest()
    await enter('fn-a')
    await waitFor(() => expect(query(router).get('function')).toBe('fn-a'))
    act(() => store().setConfigSheetDirty('log-2', true))

    await step(router, -1)

    const dialog = await screen.findByRole('alertdialog', { name: 'Navigate with unsaved changes?' })
    expect(inside()).toEqual(['fn-a'])
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(address(router)).toBe('/workbench?editTest=test-1&function=fn-a'))
    expect(inside()).toEqual(['fn-a'])
    expect(store().dirtyConfigNodeIds).toEqual(['log-2'])
  })

  it('a reload of the address brings the unsaved edits back with no question', async () => {
    await openTest()
    await addBlock()
    await waitFor(() => expect(Object.values({ ...localStorage }).join('')).toContain('"added"'), { timeout: 3000 })
    cleanup()
    act(() => {
      store().reset()
      store().setEditingTest('test-1', 'Checkout')
    })

    const { router } = openAt('/workbench?editTest=test-1')

    await waitFor(() => expect(store().nodes.map((node) => node.id)).toEqual(['log-1', 'fn-a', 'added']))
    expect(store().isDirty).toBe(true)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(address(router)).toBe('/workbench?editTest=test-1')
  })

  it('waits for the edits a reload brings back, then asks before it opens another Test (REQ-5.2.1.5)', async () => {
    const saved = [log('log-1'), LIBRARY_BLOCK]
    crud.fetchTestWorkflow.mockResolvedValue({ nodes: saved, edges: [] })
    openAt('/workbench?editTest=test-1')
    await waitFor(() => expect(store().nodes.map((node) => node.id)).toEqual(['log-1', 'fn-lib']))
    await waitFor(() => expect(store().openingTestId).toBeNull())
    await act(async () => { store().setNodes([...saved, log('added')] as never) })
    await waitFor(() => expect(Object.values({ ...localStorage }).join('')).toContain('"added"'), { timeout: 3000 })
    cleanup()
    act(() => {
      store().reset()
      store().setEditingTest('test-1', 'Checkout')
    })
    let answer: (versions: unknown) => void = () => {}
    vi.mocked(listFunctionVersions).mockReturnValue(new Promise((resolve) => { answer = resolve }) as never)

    openAt('/workbench?editTest=test-2')
    await waitFor(() => expect(store().nodes.map((node) => node.id)).toEqual(['log-1', 'fn-lib']))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
    expect(crud.fetchTest).not.toHaveBeenCalledWith('test-2')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await act(async () => { answer({ versions: [], latest: '1.0.0' }) })

    await question()
    expect(store().editingTestId).toBe('test-1')
    expect(store().nodes.map((node) => node.id)).toEqual(['log-1', 'fn-lib', 'added'])
    expect(crud.fetchTest).not.toHaveBeenCalledWith('test-2')
  })

  it('waits for the answer about a newer saved version before it deals with another Test (REQ-5.2.1.22)', async () => {
    const user = userEvent.setup()
    await openTest()
    await addBlock()
    await waitFor(() => expect(Object.values({ ...localStorage }).join('')).toContain('"added"'), { timeout: 3000 })
    cleanup()
    act(() => {
      store().reset()
      store().setEditingTest('test-1', 'Checkout')
    })
    const read = crud.fetchTest.getMockImplementation()!
    crud.fetchTest.mockImplementation(async (id: string) => ({ ...(await read(id)), etag: '"v2"' }))

    const { router } = openAt('/workbench?editTest=test-2')
    const newer = await screen.findByRole('dialog', { name: 'Saved version is newer' })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
    expect(crud.fetchTest).not.toHaveBeenCalledWith('test-2')
    expect(store().editingTestId).toBe('test-1')
    expect(store().nodes.map((node) => node.id)).toEqual(['log-1', 'fn-a'])
    expect(screen.queryByRole('dialog', { name: /unsaved changes/i })).not.toBeInTheDocument()
    expect(address(router)).toBe('/workbench?editTest=test-2')

    await user.click(within(newer).getByRole('button', { name: 'Restore my edits' }))

    await question()
    expect(store().nodes.map((node) => node.id)).toEqual(['log-1', 'fn-a', 'added'])
    expect(crud.fetchTest).not.toHaveBeenCalledWith('test-2')
  })

  it('asks over the draft of a Test never saved, with its Blocks on the canvas behind the question (REQ-5.2.1.5)', async () => {
    const user = userEvent.setup()
    const drafted = () => JSON.parse(localStorage.getItem('wave-workbench-draft') ?? 'null')
    const draft = {
      nodes: [log('drafted')],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      testId: null,
      testName: null,
      isDirty: true,
      variables: [],
    }
    localStorage.setItem('wave-workbench-draft', JSON.stringify(draft))
    expect(store().nodes).toEqual([])
    const { router } = openAt('/workbench?editTest=test-1')

    const first = await question()
    await waitFor(() => expect(store().nodes.map((node) => node.id)).toEqual(['drafted']))
    await waitFor(() => expect(screen.getByTestId('canvas-loading-overlay')).toHaveClass('opacity-0'))
    expect(crud.fetchTest).not.toHaveBeenCalled()

    await user.click(within(first).getByRole('button', { name: 'View Pending Workflow' }))
    await waitFor(() => expect(address(router)).toBe('/workbench'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(store().editingTestId).toBeNull()
    expect(store().nodes.map((node) => node.id)).toEqual(['drafted'])
    expect(drafted()).toMatchObject({ testId: null, isDirty: true, nodes: [{ id: 'drafted' }] })

    await act(() => router.navigate('/workbench?editTest=test-1'))
    await user.click(within(await question()).getByRole('button', { name: 'Discard & Open New' }))
    await waitFor(() => expect(store().editingTestId).toBe('test-1'))
    await waitFor(() => expect(store().nodes.map((node) => node.id)).toEqual(['log-1', 'fn-a']))
    expect(address(router)).toBe('/workbench?editTest=test-1')
    expect(drafted()).toBeNull()
  })
})

describe('the address while the Workbench follows a run', () => {
  const child = (id: string, testId: string) => ({
    session_id: `session-${id}`,
    status: 'running',
    test_id: testId,
    websocket_topic: `workbench:session-${id}`,
    parent_execution_id: 'exec-suite',
  })

  async function followToNextTest(nextTest: () => void) {
    vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue(child('1', 'test-1') as never)
    const view = openAt('/tests', '/workbench')
    await waitFor(() => expect(store().editingTestId).toBe('test-1'))
    await waitFor(() => expect(runEvents.handlers.has('workbench:session-1')).toBe(true))
    nextTest()
    vi.mocked(workbenchApi.getCurrentSession).mockResolvedValue(child('2', 'test-2') as never)
    act(() => runEvents.handlers.get('workbench:session-1')!({ type: 'execution_completed', status: 'passed' }))
    return view
  }

  it('names the Test on screen and moves on with the run, with no step added', async () => {
    const { router } = await followToNextTest(() => {
      expect(store().editingTestId).toBe('test-1')
    })
    await waitFor(() => expect(store().editingTestId).toBe('test-2'))

    await waitFor(() => expect(address(router)).toBe('/workbench?editTest=test-2'))
    await step(router, -1)
    expect(address(router)).toBe('/tests')
  })

  it.each([
    ['cannot be read', Object.assign(new Error('storage is down'), { status: 500 })],
    ['was deleted', Object.assign(new Error('Test not found'), { status: 404 })],
  ])('blocks the page when the next Test %s, and the run goes on (REQ-5.2.1.22)', async (_case, reason) => {
    const { router } = await followToNextTest(() => {
      crud.fetchTest.mockRejectedValue(reason)
    })

    await waitFor(() =>
      expect(usePageBlockStore.getState().block?.title).toBe('Could not load the next Test of this run'),
    )
    expect(router.state.location.pathname).toBe('/workbench')
    expect(workbenchApi.clearSession).not.toHaveBeenCalled()
    expect(workbenchApi.stopRun).not.toHaveBeenCalled()
  })
})

describe('the view of a deleted Function (REQ-5.2.1.6)', () => {
  it('offers nothing to add or run', async () => {
    vi.mocked(getFunctionVersion).mockRejectedValue(Object.assign(new Error('gone'), { status: 404 }))
    openAt('/workbench?viewFunction=lib-1&version=1.0.0')
    await waitFor(() => expect(store().nodes.map((node) => node.data.missingVersion)).toEqual([true]))
    expect(inside()).toEqual([])
    const toolbar = await screen.findByTestId('canvas-toolbar')

    await waitFor(() => expect(within(toolbar).queryByRole('button', { name: /^(Run|Debug|Add)/ })).not.toBeInTheDocument())
    expect(screen.queryByTestId('debug-options-gear')).not.toBeInTheDocument()
    expect(screen.queryByTestId('block-palette')).not.toBeInTheDocument()
  })

  async function openDeletedView(entry: string) {
    vi.mocked(getFunctionVersion).mockRejectedValue(Object.assign(new Error('gone'), { status: 404 }))
    const view = openAt(entry)
    await waitFor(() => expect(store().nodes.map((node) => node.data.missingVersion)).toEqual([true]))
    return view
  }

  it('drops the Function inside it from the address (REQ-5.2.1.5)', async () => {
    const { router } = await openDeletedView('/workbench?viewFunction=lib-1&version=1.0.0&function=fn-a')

    await waitFor(() => expect(address(router)).toBe('/workbench?viewFunction=lib-1&version=1.0.0'))
    expect(inside()).toEqual([])
  })

  it.each([
    ['Ctrl+V after Ctrl+C', '{Control>}cv{/Control}'],
    ['Ctrl+D', '{Control>}d{/Control}'],
    ['Ctrl+X', '{Control>}x{/Control}'],
    ['Backspace', '{Backspace}'],
    ['Delete', '{Delete}'],
  ])('%s leaves its missing Block as it is', async (_keys, typed) => {
    const user = userEvent.setup()
    await openDeletedView('/workbench?viewFunction=lib-1&version=1.0.0')
    const block = store().nodes[0].id
    act(() => useWorkflowStore.setState({ selectedNodeIds: [block] }))

    await user.keyboard(typed)

    expect(store().nodes.map((node) => node.id)).toEqual([block])
    expect(store().isDirty).toBe(false)
    expect(store().canUndo()).toBe(false)
  })
})
