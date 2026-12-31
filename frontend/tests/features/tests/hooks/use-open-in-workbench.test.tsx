/** Open in Workbench asks the same questions from the Tests list and from a past run (REQ-5.2.1.40). */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

vi.mock('@/lib/api', async () => (await import('../../../utils/fake-api')).fakeApiModule)
// The Tests list reads the test data uploads of the open Test, which no test here has.
vi.mock('@/features/tests/api/testdata', () => ({
  testdataApi: { uploadState: vi.fn(async () => ({ uploads: [], interruptions: [] })) },
}))

import { TestsListContainer } from '@/features/tests/container'
import { HistoryWorkbench } from '@/features/workbench/history/container'
import { ThemeProvider } from '@/design-system/theme-provider'
import { ToastContainer, ToastProvider } from '@/components/ui/toast'
import { useLogStore } from '@/features/workbench/stores/log-store'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { answerApi, answerApiList, apiCalls, refusal, resetFakeApi } from '../../../utils/fake-api'

const SESSION = 'GET /workbench/session'
const CLEAR = 'DELETE /workbench/session'
const SAVE = 'PUT /tests/test-open'
const TARGET = '/workbench?editTest=test-target'
const PAST_RUN = '/executions/history/run-1'

const session = (status: string, more: object = {}) => ({
  session_id: 'session-1',
  status,
  test_id: 'test-open',
  test_name: 'Checkout',
  websocket_topic: 'workbench:session-1',
  ...more,
})

const RUN = {
  run_id: 'run-1',
  execution_id: 'exec-1',
  test_id: 'test-target',
  test_name: 'Login',
  suite_id: null,
  status: 'passed',
  started_at: null,
  ended_at: null,
  workflow: { nodes: [], edges: [] },
  block_states: {},
  lanes_taken: {},
  variables: {},
  variable_definitions: {},
  secret_variables: [],
  logs: [],
  environment_id: null,
  environment_name: null,
}

type User = ReturnType<typeof userEvent.setup>

const PAGES = [
  {
    address: '/tests',
    open: async (user: User) => {
      const row = (await screen.findByText('Login')).closest('tr')!
      await user.click(within(row).getByTestId('test-name'))
    },
  },
  {
    address: PAST_RUN,
    open: async (user: User) => {
      await user.click(await screen.findByRole('button', { name: 'Open in Workbench' }))
    },
  },
]

function renderAt(address: string) {
  const router = createMemoryRouter(
    [
      { path: '/tests', element: <TestsListContainer /> },
      { path: '/executions/history/:runId', element: <HistoryWorkbench /> },
      { path: '/workbench', element: <div /> },
    ],
    { initialEntries: [address] },
  )
  render(
    <ThemeProvider defaultTheme="light" storageKey="test-theme">
      <ToastProvider>
        <RouterProvider router={router} />
        <ToastContainer />
      </ToastProvider>
    </ThemeProvider>,
  )
  return () => router.state.location.pathname + router.state.location.search
}

const openCanvas = () => useWorkflowStore.getState()

/** Checkout is open in the Workbench, with or without unsaved work. */
function openCheckout(dirty: boolean) {
  openCanvas().addNode({ id: 'n-1', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'Log' } })
  openCanvas().setEditingTest('test-open', 'Checkout')
  openCanvas().markSaved()
  if (dirty) {
    openCanvas().addNode({ id: 'n-2', type: 'workflowNode', position: { x: 90, y: 0 }, data: { label: 'Delay' } })
  }
  expect(openCanvas().isDirty).toBe(dirty)
}

interface Opened {
  user: User
  address: () => string
  home: string
}

/** The same scenario from the Tests list, then from a past run. */
async function fromBothPages(prepare: () => void, scenario: (opened: Opened) => Promise<void>) {
  for (const page of PAGES) {
    freshWorkbench()
    prepare()
    const user = userEvent.setup()
    const address = renderAt(page.address)
    await page.open(user)
    await scenario({ user, address, home: page.address })
    cleanup()
  }
}

function freshWorkbench() {
  resetFakeApi()
  openCanvas().reset()
  useLogStore.getState().clearLogs()
  answerApiList('GET /tests', [
    { id: 'test-target', name: 'Login', status: 'passed', last_run: null, metadata: { tags: [] } },
  ])
  answerApi('GET /tests/tags', () => [])
  answerApi('GET /suites/names', () => [])
  answerApi('GET /environments/names', () => [])
  answerApi('GET /executions/history/run-1', () => RUN)
  answerApi('GET /tests/test-target', () => ({ id: 'test-target', name: 'Login' }))
  answerApi(SESSION, () => null)
  answerApi(CLEAR, () => ({ cleared: true }))
  answerApi('GET /workbench/session/artifacts', () => ({ items: [] }))
  answerApi(SAVE, () => ({ id: 'test-open', name: 'Checkout' }))
}

const question = () => screen.findByTestId('switch-test-dialog')

beforeEach(freshWorkbench)

describe('Open in Workbench', () => {
  it('opens the Test in the same tab when nothing is open there', async () => {
    await fromBothPages(
      () => {},
      async ({ address }) => {
        await waitFor(() => expect(address()).toBe(TARGET))
        expect(screen.queryByTestId('switch-test-dialog')).not.toBeInTheDocument()
      },
    )
  })

  it('goes straight to the Test that is already open, with its unsaved work', async () => {
    await fromBothPages(
      () => {
        openCheckout(true)
        openCanvas().setEditingTest('test-target', 'Login')
      },
      async ({ address }) => {
        await waitFor(() => expect(address()).toBe(TARGET))
        expect(openCanvas().nodes).not.toHaveLength(0)
        expect(apiCalls(CLEAR)).toHaveLength(0)
      },
    )
  })

  it('asks about unsaved work, and Discard & Open New drops it with its console lines', async () => {
    await fromBothPages(
      () => {
        openCheckout(true)
        useLogStore.getState().addEntry({
          id: 'l-1',
          timestamp: '2026-12-22T06:38:50.324Z',
          level: 'WARN',
          message: 'a line of Checkout',
          source: 'Log',
        })
      },
      async ({ user, address, home }) => {
        expect(await question()).toHaveAccessibleName('Unsaved Changes in Workbench')
        expect(await question()).toHaveTextContent('"Checkout"')
        expect(address()).toBe(home)

        await user.click(screen.getByRole('button', { name: 'Discard & Open New' }))

        await waitFor(() => expect(address()).toBe(TARGET))
        expect(apiCalls(CLEAR)).toHaveLength(1)
        expect(apiCalls(SAVE)).toHaveLength(0)
        expect(openCanvas().nodes).toHaveLength(0)
        expect(useLogStore.getState().entries).toHaveLength(0)
      },
    )
  })

  it('Discard & Open New also deletes the draft the browser keeps for that Test', async () => {
    const draftKey = 'wave-workbench-draft:test-open'
    await fromBothPages(
      () => {
        openCheckout(true)
        localStorage.setItem(draftKey, JSON.stringify({ testId: 'test-open', isDirty: true }))
      },
      async ({ user, address }) => {
        await question()
        expect(localStorage.getItem(draftKey)).not.toBeNull()

        await user.click(screen.getByRole('button', { name: 'Discard & Open New' }))

        await waitFor(() => expect(address()).toBe(TARGET))
        expect(localStorage.getItem(draftKey)).toBeNull()
      },
    )
  })

  it('Save & Open New saves the open Test first', async () => {
    await fromBothPages(
      () => openCheckout(true),
      async ({ user, address }) => {
        await question()
        await user.click(screen.getByRole('button', { name: 'Save & Open New' }))

        await waitFor(() => expect(address()).toBe(TARGET))
        expect(apiCalls(SAVE)).toHaveLength(1)
        expect(apiCalls(SAVE)[0].body).toMatchObject({ name: 'Checkout' })
        expect(apiCalls(CLEAR)).toHaveLength(1)
        expect(openCanvas().editingTestId).toBeNull()
      },
    )
  })

  it('Save & Open New shows the wait and turns the other buttons off until the save is answered', async () => {
    let answerSave: () => void = () => {}
    await fromBothPages(
      () => {
        openCheckout(true)
        answerApi(SAVE, () => new Promise((resolve) => {
          answerSave = () => resolve({ id: 'test-open', name: 'Checkout' })
        }))
      },
      async ({ user, address, home }) => {
        const buttons = within(await question()).getAllByRole('button')
        const save = screen.getByRole('button', { name: 'Save & Open New' })
        expect(buttons).toHaveLength(3)
        for (const button of buttons) expect(button).toBeEnabled()

        await user.click(save)

        await waitFor(() => expect(apiCalls(SAVE)).toHaveLength(1))
        expect(save).toHaveAttribute('aria-busy', 'true')
        for (const button of buttons) expect(button).toBeDisabled()
        expect(address()).toBe(home)

        answerSave()
        await waitFor(() => expect(address()).toBe(TARGET))
      },
    )
  })

  it('asks about a finished run and names its files, and Reset & Open New goes on', async () => {
    await fromBothPages(
      () => {
        openCheckout(false)
        answerApi(SESSION, () => session('passed'))
        answerApi('GET /workbench/session/artifacts', () => ({
          items: [{ path: 'a.csv', size_bytes: 1, created_at: '' }, { path: 'b.csv', size_bytes: 1, created_at: '' }],
        }))
      },
      async ({ user, address }) => {
        expect(await question()).toHaveAccessibleName('Active Execution State')
        expect(await question()).toHaveTextContent(/2 .*files/)

        await user.click(screen.getByRole('button', { name: 'Reset & Open New' }))

        await waitFor(() => expect(address()).toBe(TARGET))
        expect(apiCalls(CLEAR)).toHaveLength(1)
      },
    )
  })

  it('names no files of a finished run that keeps its own', async () => {
    await fromBothPages(
      () => {
        openCheckout(false)
        answerApi(SESSION, () => session('passed', { execution_id: 'exec-7' }))
      },
      async () => {
        expect(await question()).toHaveAccessibleName('Active Execution State')
        expect(apiCalls('GET /workbench/session/artifacts')).toHaveLength(0)
      },
    )
  })

  it.each(['running', 'paused'])('says to stop a %s run first; Cancel stays, Go to Workbench shows it', async (status) => {
    await fromBothPages(
      () => answerApi(SESSION, () => session(status)),
      async ({ user, address, home }) => {
        expect(await question()).toHaveAccessibleName('Test is Running')
        expect(await question()).toHaveTextContent('"Checkout"')
        await user.click(screen.getByRole('button', { name: 'Cancel' }))
        expect(screen.queryByTestId('switch-test-dialog')).not.toBeInTheDocument()
        expect(address()).toBe(home)

        await PAGES.find((page) => page.address === home)!.open(user)
        await question()
        await user.click(screen.getByRole('button', { name: 'Go to Workbench' }))
        expect(address()).toBe('/workbench')
        expect(apiCalls(CLEAR)).toHaveLength(0)
      },
    )
  })

  it.each([
    ['a Test', () => openCheckout(true), 'View Pending Workflow', '/workbench'],
    [
      'a library Function',
      () => {
        openCheckout(true)
        openCanvas().setEditingTest(null, null)
        useWorkflowStore.setState({ functionViewMode: { functionId: 'fn-1', version: '1.0.0', name: 'Check' } as never })
      },
      'Keep Editing',
      '/workbench?viewFunction=fn-1&version=1.0.0',
    ],
  ])('goes back to the unsaved work of %s', async (_kind, prepare, button, shown) => {
    await fromBothPages(prepare, async ({ user, address }) => {
      await question()
      await user.click(screen.getByRole('button', { name: button }))

      expect(address()).toBe(shown)
      expect(openCanvas().nodes).toHaveLength(2)
      expect(apiCalls(CLEAR)).toHaveLength(0)
    })
  })

  it('says why when the session cannot be read, and stays', async () => {
    await fromBothPages(
      () => answerApi(SESSION, () => { throw refusal(503, 'Service Unavailable') }),
      async ({ address, home }) => {
        expect(await screen.findByText('Test Not Opened')).toBeInTheDocument()
        expect(screen.getByText('Could not read the workbench session: Service Unavailable')).toBeInTheDocument()
        expect(address()).toBe(home)
      },
    )
  })

  it.each(['Discard & Open New', 'Save & Open New'])('%s stays when the session cannot be cleared', async (button) => {
    await fromBothPages(
      () => {
        openCheckout(true)
        answerApi(CLEAR, () => { throw refusal(503, 'Service Unavailable') })
      },
      async ({ user, address, home }) => {
        await question()
        await user.click(screen.getByRole('button', { name: button }))

        expect(await screen.findByText('Session Not Cleared')).toBeInTheDocument()
        expect(
          screen.getByText('The workbench session is still open on the server: Service Unavailable'),
        ).toBeInTheDocument()
        expect(address()).toBe(home)
        expect(openCanvas().editingTestId).toBe('test-open')
      },
    )
  })

  it('Save & Open New says why when the save is refused, and keeps the work', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    await fromBothPages(
      () => {
        openCheckout(true)
        answerApi(SAVE, () => { throw refusal(400, 'Suite variable collision') })
      },
      async ({ user, address, home }) => {
        await question()
        await user.click(screen.getByRole('button', { name: 'Save & Open New' }))

        expect(await screen.findByText('Save Failed')).toBeInTheDocument()
        expect(screen.getByText('Suite variable collision')).toBeInTheDocument()
        expect(address()).toBe(home)
        expect(openCanvas().isDirty).toBe(true)
        expect(apiCalls(CLEAR)).toHaveLength(0)
      },
    )
    logged.mockRestore()
  })

  it('Publish & Open New shows the Function with its publish window, and goes on once it is published', async () => {
    await fromBothPages(
      () => {
        openCheckout(true)
        openCanvas().setEditingTest(null, null)
        useWorkflowStore.setState({
          functionViewMode: { functionId: 'fn-1', version: '1.0.0', name: 'Check' } as never,
          drillPath: [{ nodeId: 'n-1' }] as never,
        })
      },
      async ({ user, address }) => {
        await question()
        await user.click(screen.getByRole('button', { name: 'Publish & Open New' }))
        expect(address()).toBe('/workbench?viewFunction=fn-1&version=1.0.0')
        expect(openCanvas().publishEditModeDialogNodeId).toBe('n-1')
        expect(apiCalls(CLEAR)).toHaveLength(0)

        useWorkflowStore.setState({ publishEditModeDialogNodeId: null })

        await waitFor(() => expect(address()).toBe(TARGET))
        expect(apiCalls(CLEAR)).toHaveLength(1)
        expect(openCanvas().functionViewMode).toBeNull()
      },
    )
  })
})

describe('Open in Workbench with a canvas that is no saved Test', () => {
  it('Publish & Open New stays with the published Function when the session cannot be cleared', async () => {
    await fromBothPages(
      () => {
        openCheckout(true)
        openCanvas().setEditingTest(null, null)
        useWorkflowStore.setState({
          functionViewMode: { functionId: 'fn-1', version: '1.0.0', name: 'Check' } as never,
          drillPath: [{ nodeId: 'n-1' }] as never,
        })
        answerApi(CLEAR, () => { throw refusal(503, 'Service Unavailable') })
      },
      async ({ user, address }) => {
        await question()
        await user.click(screen.getByRole('button', { name: 'Publish & Open New' }))

        useWorkflowStore.setState({ publishEditModeDialogNodeId: null })

        expect(await screen.findByText('Session Not Cleared')).toBeInTheDocument()
        expect(address()).toBe('/workbench?viewFunction=fn-1&version=1.0.0')
        expect(openCanvas().functionViewMode).not.toBeNull()
        expect(openCanvas().nodes).toHaveLength(2)
      },
    )
  })

  it('names a running draft that has no Test name', async () => {
    await fromBothPages(
      () => answerApi(SESSION, () => session('running', { test_name: undefined })),
      async ({ address, home }) => {
        expect(await question()).toHaveAccessibleName('Test is Running')
        expect(await question()).toHaveTextContent('"Draft Workflow" is currently running in the Workbench.')
        expect(address()).toBe(home)
      },
    )
  })

  it('Save & Open New on a draft never saved goes on with no save, and leaves the draft the browser keeps', async () => {
    await fromBothPages(
      () => {
        openCheckout(true)
        openCanvas().setEditingTest(null, null)
        localStorage.setItem('wave-workbench-draft', '{"testId":null}')
      },
      async ({ user, address }) => {
        await question()
        await user.click(screen.getByRole('button', { name: 'Save & Open New' }))

        await waitFor(() => expect(address()).toBe(TARGET))
        expect(screen.queryByText('Save Failed')).not.toBeInTheDocument()
        expect(apiCalls(CLEAR)).toHaveLength(1)
        expect(localStorage.getItem('wave-workbench-draft')).toBe('{"testId":null}')
        localStorage.removeItem('wave-workbench-draft')
      },
    )
  })
})

describe('New Test on the Tests list asks through the same questions', () => {
  async function pressNewTest() {
    const user = userEvent.setup()
    const address = renderAt('/tests')
    await screen.findByText('Login')
    await user.click(screen.getByRole('button', { name: 'New Test' }))
    await question()
    return { user, address }
  }

  it('Save & Create Test saves the open Test, then opens the New Test window', async () => {
    openCheckout(true)
    const { user, address } = await pressNewTest()

    await user.click(screen.getByRole('button', { name: 'Save & Create Test' }))

    expect(await screen.findByRole('heading', { name: 'New Test' })).toBeInTheDocument()
    expect(apiCalls(SAVE)).toHaveLength(1)
    expect(apiCalls(CLEAR)).toHaveLength(1)
    expect(address()).toBe('/tests')
  })

  it('Publish & Create Test opens the New Test window once the Function is published', async () => {
    openCheckout(true)
    openCanvas().setEditingTest(null, null)
    useWorkflowStore.setState({
      functionViewMode: { functionId: 'fn-1', version: '1.0.0', name: 'Check' } as never,
      drillPath: [{ nodeId: 'n-1' }] as never,
    })
    const { user, address } = await pressNewTest()
    await user.click(screen.getByRole('button', { name: 'Publish & Create Test' }))
    expect(address()).toBe('/workbench?viewFunction=fn-1&version=1.0.0')

    useWorkflowStore.setState({ publishEditModeDialogNodeId: null })

    expect(await screen.findByRole('heading', { name: 'New Test' })).toBeInTheDocument()
    expect(address()).toBe('/tests')
  })
})

describe('Open in Workbench in a past run of a Test that is gone', () => {
  const warning = () => screen.queryByRole('alertdialog', { name: 'No Longer Available' })

  async function press() {
    const user = userEvent.setup()
    const address = renderAt(PAST_RUN)
    const button = await screen.findByRole('button', { name: 'Open in Workbench' })
    expect(button).toBeEnabled()
    await user.click(button)
    return { user, address }
  }

  it.each([
    ['the read of it answers 404', RUN],
    ['the run no longer holds its id', { ...RUN, test_id: null }],
  ])('says so and stays on the past run: %s', async (_case, run) => {
    answerApi('GET /executions/history/run-1', () => run)
    answerApi('GET /tests/test-target', () => { throw refusal(404, "Test with ID 'test-target' not found") })
    const { user, address } = await press()

    expect(await screen.findByRole('alertdialog', { name: 'No Longer Available' })).toHaveAccessibleDescription(
      'Test "Login" was deleted.',
    )
    expect(within(warning()!).getAllByRole('button').map((button) => button.textContent)).toEqual(['OK'])
    expect(within(warning()!).getByRole('button', { name: 'OK' })).toHaveFocus()
    await user.click(within(warning()!).getByRole('button', { name: 'OK' }))

    expect(warning()).not.toBeInTheDocument()
    expect(address()).toBe(PAST_RUN)
    expect(apiCalls(SESSION)).toHaveLength(0)
  })

  it('shows any other failed read in a toast with the text of the server', async () => {
    answerApi('GET /tests/test-target', () => { throw refusal(500, 'The storage is locked') })
    const { address } = await press()

    expect(await screen.findByText('Test Not Opened')).toBeInTheDocument()
    expect(screen.getByText('The storage is locked')).toBeInTheDocument()
    expect(warning()).not.toBeInTheDocument()
    expect(address()).toBe(PAST_RUN)
  })
})
