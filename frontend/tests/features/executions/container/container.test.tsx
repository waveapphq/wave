/**
 * ExecutionsListContainer - Re-run wiring test.
 *
 * Verifies that handleRerunExecution fetches the execution detail,
 * dispatches to the correct run-dialog hook (test/suite/regression),
 * and that the RunDialog JSX renders for each entity type.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

const navigateMock = vi.fn()
const RUN_BUSY = 'Another run is in progress.'

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return { ...actual, useNavigate: () => navigateMock }
})

vi.mock('@/features/executions/api/executions', () => ({
  fetchExecutions: vi.fn(async () => ({
    data: [
      {
        id: 'exec-1',
        name: 'Nightly',
        entity_type: 'regression',
        entity_id: 'reg-1',
        environment_id: 'env-1',
        status: 'passed',
        triggered_by: 'wparker',
        started_at: '2026-04-15T00:00:00Z',
        ended_at: '2026-04-15T00:01:00Z',
        duration: 60,
      },
      {
        id: 'exec-2',
        name: 'Smoke',
        entity_type: 'test',
        entity_id: 'test-1',
        environment_id: 'env-1',
        status: 'passed',
        triggered_by: 'wparker',
        started_at: '2026-04-15T00:02:00Z',
        ended_at: '2026-04-15T00:02:30Z',
        duration: 30,
      },
    ],
    pagination: { total: 2, page: 1, per_page: 20, total_pages: 1 },
  })),
  fetchExecution: vi.fn(async () => ({
    success: true,
    data: {
      id: 'exec-1',
      name: 'Nightly',
      entity_type: 'regression',
      entity_id: 'reg-1',
      environment_id: 'env-1',
      status: 'passed',
      selected_tests: [{ suite_id: 's1', test_id: 't1' }],
    },
  })),
  fetchExecutionUsers: vi.fn(async () => []),
  transformApiExecution: vi.fn((e) => ({
    id: e.id,
    name: e.name,
    type: e.entity_type,
    status: e.status,
    triggeredBy: e.triggered_by,
    startedAt: e.started_at,
    duration: e.duration,
    entityId: e.entity_id,
  })),
  startExecution: vi.fn(async () => ({ id: 'exec-new' })),
  checkExecution: vi.fn(async () => undefined),
  fetchRunInProgress: vi.fn(async () => false),
  stopExecution: vi.fn(),
  deleteExecution: vi.fn(),
}))

vi.mock('@/lib/format-duration', () => ({
  formatDuration: vi.fn(() => '1m'),
}))

const useEnvironmentsMock = vi.fn()
vi.mock('@/hooks/use-environments', () => ({
  useEnvironments: (...args: unknown[]) => useEnvironmentsMock(...args),
}))

vi.mock('@/features/workbench/api/workbench', () => ({
  workbenchApi: {
    getCurrentSession: vi.fn(async () => null),
    listSessionArtifacts: vi.fn(async () => ({ items: [] })),
  },
}))

vi.mock('@/features/suites/api/crud', () => ({
  fetchSuiteTests: vi.fn(async () => []),
}))

vi.mock('@/features/regressions/api/crud', () => ({
  fetchRegressionSuitesWithTests: vi.fn(async () => [
    { id: 's1', name: 'Auth', tests: [{ id: 't1', name: 'Login' }] },
  ]),
}))

import { ExecutionsListContainer } from '@/features/executions/container/container'
import {
  checkExecution,
  deleteExecution,
  fetchExecution,
  fetchExecutions,
  fetchExecutionUsers,
  startExecution,
  stopExecution,
} from '@/features/executions/api/executions'
import { fetchSuiteTests } from '@/features/suites/api/crud'
import { fetchRegressionSuitesWithTests } from '@/features/regressions/api/crud'
import { workbenchApi } from '@/features/workbench/api/workbench'
import { usePageBlockStore } from '@/stores/page-block-store'
import { ToastProvider, ToastContainer } from '@/components/ui/toast'
import { useCanvasState } from '@/hooks/use-canvas-state'
import { RECENT_ENVIRONMENTS_KEY, useEnvironmentSelect } from '@/hooks/use-environment-select'
import { shownLines } from '../../../utils/environment-window'

function seedEnvironments() {
  useEnvironmentsMock.mockReturnValue({
    environments: [{ id: 'env-1', name: 'Production' }],
    readLatest: async () => [{ id: 'env-1', name: 'Production' }],
    loading: false,
    loaded: true,
    hasEnvironments: true,
    refresh: vi.fn(),
  })
}

function renderContainer(entry = '/executions') {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[entry]}>
        <ExecutionsListContainer />
      </MemoryRouter>
      <ToastContainer />
    </ToastProvider>,
  )
}

describe('ExecutionsListContainer - environments read is owned by the page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    seedEnvironments()
  })

  it('lets the environments read block the page once the executions read answered', async () => {
    renderContainer()

    await waitFor(() => {
      expect(screen.getByText('Nightly')).toBeInTheDocument()
    })
    expect(useEnvironmentsMock).toHaveBeenLastCalledWith('loaded')
    // One gated read for the whole page: the run dialogs run none of their own.
    expect(
      useEnvironmentsMock.mock.calls.filter(([primary]) => typeof primary !== 'string'),
    ).toEqual([])
  })

  it('holds the environments read back while the page shows its own error state', async () => {
    vi.mocked(fetchExecutions).mockRejectedValueOnce(new Error('executions are down'))
    renderContainer()

    await waitFor(() => {
      expect(screen.getByTestId('error-state-title')).toBeInTheDocument()
    })
    expect(useEnvironmentsMock).toHaveBeenLastCalledWith('failed')
  })
})

describe('ExecutionsListContainer - the users read is a blocking secondary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    seedEnvironments()
    usePageBlockStore.setState({ block: null, retrying: false })
  })

  it('blocks the loaded page instead of taking it to the error state when the users read fails', async () => {
    vi.mocked(fetchExecutionUsers).mockRejectedValueOnce(new Error('users store down'))
    renderContainer()

    await waitFor(() => {
      expect(usePageBlockStore.getState().block?.title).toBe('Could not load users')
    })
    expect(usePageBlockStore.getState().block?.detail.message).toBe('users store down')
    expect(screen.getByText('Nightly')).toBeInTheDocument()
    expect(screen.queryByTestId('error-state-title')).not.toBeInTheDocument()
  })

  it('reaches the error state without waiting for the users read', async () => {
    vi.mocked(fetchExecutions).mockRejectedValueOnce(new Error('executions are down'))
    vi.mocked(fetchExecutionUsers).mockImplementationOnce(() => new Promise(() => {}))
    renderContainer()

    await waitFor(() => {
      expect(screen.getByTestId('error-state-title')).toBeInTheDocument()
    })
  })

  it('shows only the page error state when both reads fail', async () => {
    vi.mocked(fetchExecutions).mockRejectedValueOnce(new Error('executions are down'))
    vi.mocked(fetchExecutionUsers).mockRejectedValueOnce(new Error('users store down'))
    renderContainer()

    await waitFor(() => {
      expect(screen.getByTestId('error-state-title')).toBeInTheDocument()
    })
    expect(usePageBlockStore.getState().block).toBeNull()
  })
})

describe('ExecutionsListContainer - Re-run', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    seedEnvironments()
  })

  it('clicking Re-run on a regression row opens the RunDialog with subset', async () => {
    const user = userEvent.setup()
    renderContainer()

    await waitFor(() => {
      expect(screen.getByText('Nightly')).toBeInTheDocument()
    })

    const rows = screen.getAllByTestId('execution-row')
    const regressionRow = rows.find((r) => r.textContent?.includes('Nightly'))!
    await user.click(within(regressionRow).getByTestId('row-action-rerun'))

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })
  })
})

describe('ExecutionsListContainer - View navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    seedEnvironments()
  })

  it('test-type executions link directly to the Historical Canvas', async () => {
    renderContainer()

    await waitFor(() => {
      expect(screen.getByText('Smoke')).toBeInTheDocument()
    })

    const rows = screen.getAllByTestId('execution-row')
    const testRow = rows.find((r) => r.textContent?.includes('Smoke'))!
    expect(within(testRow).getByTestId('row-action-view')).toHaveAttribute('href', '/executions/history/exec-2')
    expect(within(testRow).getByTestId('execution-name')).toHaveAttribute('href', '/executions/history/exec-2')
  })

  it('the name and View of a running Test open its live page (REQ-5.2.1.40)', async () => {
    vi.mocked(fetchExecutions).mockResolvedValueOnce({
      data: [{ id: 'exec-9', name: 'Soak', entity_type: 'test', entity_id: 'test-1', status: 'running' }],
      pagination: { total: 1, page: 1, per_page: 20, total_pages: 1 },
    } as unknown as Awaited<ReturnType<typeof fetchExecutions>>)
    renderContainer()

    expect(await screen.findByTestId('execution-name')).toHaveAttribute('href', '/executions/exec-9')
    expect(screen.getByTestId('row-action-view')).toHaveAttribute('href', '/executions/exec-9')
  })

  it('suite/regression executions link to the Execution Detail page', async () => {
    renderContainer()

    await waitFor(() => {
      expect(screen.getByText('Nightly')).toBeInTheDocument()
    })

    const rows = screen.getAllByTestId('execution-row')
    const regressionRow = rows.find((r) => r.textContent?.includes('Nightly'))!
    expect(within(regressionRow).getByTestId('row-action-view')).toHaveAttribute('href', '/executions/exec-1')
    expect(within(regressionRow).getByTestId('execution-name')).toHaveAttribute('href', '/executions/exec-1')
  })
})

describe('ExecutionsListContainer - selection mode', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    seedEnvironments()
  })

  it('enters and leaves selection mode, and leaving clears the selection', async () => {
    const user = userEvent.setup()
    renderContainer()
    await screen.findByText('Nightly')
    expect(screen.queryByTestId('row-checkbox')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /mass action/i }))
    await user.click(screen.getAllByTestId('row-checkbox')[0])
    expect(screen.getAllByTestId('row-checkbox')[0]).toBeChecked()
    await user.click(screen.getByTestId('selection-close'))

    expect(screen.queryByTestId('row-checkbox')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /mass action/i }))
    expect(screen.getAllByTestId('row-checkbox')[0]).not.toBeChecked()
  })
})

describe('ExecutionsListContainer - list reads', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    seedEnvironments()
  })

  it('reads the list with the filters of the address', async () => {
    renderContainer('/executions?search=night&status=passed,failed&type=suite&user=wparker&date=preset:last-7')
    await screen.findByText('Nightly')

    expect(fetchExecutions).toHaveBeenLastCalledWith({
      page: 1,
      per_page: 10,
      search: 'night',
      status: ['passed', 'failed'],
      type: ['suite'],
      triggered_by: ['wparker'],
      from_date: expect.any(String),
      to_date: expect.any(String),
      sort_by: 'startedAt',
      sort_order: 'desc',
    })
    const { from_date, to_date } = vi.mocked(fetchExecutions).mock.lastCall![0]!
    const days = (Date.parse(to_date!) - Date.parse(from_date!)) / 86_400_000
    expect(Math.round(days)).toBe(7)
  })

  it('clears the sort on a click on the sorted header', async () => {
    const user = userEvent.setup()
    renderContainer()
    await screen.findByText('Nightly')
    expect(fetchExecutions).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort_by: 'startedAt', sort_order: 'desc' }),
    )
    const reads = vi.mocked(fetchExecutions).mock.calls.length

    await user.click(screen.getByRole('columnheader', { name: /Started/ }))

    await waitFor(() => expect(fetchExecutions).toHaveBeenCalledTimes(reads + 1))
    expect(fetchExecutions).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort_by: undefined, sort_order: undefined }),
    )
  })

  it('Try Again reads the list again', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchExecutions).mockRejectedValueOnce(new Error('executions are down'))
    renderContainer()

    await user.click(await screen.findByRole('button', { name: 'Try Again' }))

    expect(await screen.findByText('Nightly')).toBeInTheDocument()
    expect(fetchExecutions).toHaveBeenCalledTimes(2)
  })
})

// One stable list, so the picker's prune effect does not run on every render.
const PICKER_ENVIRONMENTS = [{ id: 'env-1', name: 'Production' }, { id: 'env-2', name: 'Staging' }]

describe('ExecutionsListContainer - row actions', () => {
  const LIST_ROW = {
    entity_id: 'x-1',
    environment_id: 'env-1',
    triggered_by: 'wparker',
    started_at: '2026-04-15T00:00:00Z',
    ended_at: null,
    duration: 1,
  }

  beforeEach(() => {
    vi.clearAllMocks()
    seedEnvironments()
    // A refused action also writes its reason to the console.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(fetchExecutions).mockResolvedValue({
      data: [
        { ...LIST_ROW, id: 'exec-1', name: 'Nightly', entity_type: 'regression', status: 'passed' },
        { ...LIST_ROW, id: 'exec-2', name: 'Smoke', entity_type: 'test', status: 'passed' },
        { ...LIST_ROW, id: 'exec-3', name: 'Auth', entity_type: 'suite', status: 'passed' },
        { ...LIST_ROW, id: 'exec-4', name: 'Soak', entity_type: 'test', status: 'running' },
      ],
      pagination: { total: 4, page: 1, per_page: 10, total_pages: 1 },
    } as unknown as Awaited<ReturnType<typeof fetchExecutions>>)
  })

  beforeEach(() => {
    vi.mocked(stopExecution).mockResolvedValue(undefined)
    vi.mocked(deleteExecution).mockResolvedValue(undefined)
  })

  function row(name: string): HTMLElement {
    return screen.getAllByTestId('execution-row').find((r) => r.textContent?.includes(name))!
  }

  async function openList() {
    const user = userEvent.setup()
    renderContainer()
    await screen.findByText('Nightly')
    return user
  }

  function answerDetail(detail: Record<string, unknown>) {
    vi.mocked(fetchExecution).mockResolvedValue({
      success: true,
      data: { id: 'exec', environment_id: 'env-1', status: 'passed', ...detail },
    } as unknown as Awaited<ReturnType<typeof fetchExecution>>)
  }

  describe('Re-run', () => {
    it.each([
      ['a suite with a stored selection', 'Auth', 'suite', ['t2'], /^1\/2$/],
      ['a suite with no stored selection', 'Auth', 'suite', null, /^2\/2$/],
      [
        'a regression with a stored selection',
        'Nightly',
        'regression',
        [{ suite_id: 's1', test_id: 't2' }],
        /^1\/2 tests in 1 suites$/,
      ],
      ['a regression with no stored selection', 'Nightly', 'regression', null, /^2\/2 tests in 1 suites$/],
    ])(
      'Re-run of a suite and of a regression opens the window with the stored selection: %s',
      async (_case, name, entityType, selected, count) => {
        const tests = [{ id: 't1', name: 'Login' }, { id: 't2', name: 'Logout' }]
        vi.mocked(fetchSuiteTests).mockResolvedValue(
          tests as unknown as Awaited<ReturnType<typeof fetchSuiteTests>>,
        )
        vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue([
          { id: 's1', name: 'Auth', tests },
        ] as unknown as Awaited<ReturnType<typeof fetchRegressionSuitesWithTests>>)
        answerDetail({ name, entity_type: entityType, entity_id: 'x-1', selected_tests: selected })
        const user = await openList()

        await user.click(within(row(name)).getByTestId('row-action-rerun'))

        const dialog = await screen.findByTestId('run-dialog-content')
        expect(within(dialog).getByTestId('run-dialog-selected-count')).toHaveTextContent(count)
        expect(within(dialog).getByTestId('run-dialog-subtitle')).toHaveTextContent(name)
        expect(within(dialog).getByRole('button', { name: 'Production' })).toHaveAttribute('aria-current', 'true')
      },
    )

    it('shows the reason when a Re-run cannot read the execution', async () => {
      vi.mocked(fetchExecution).mockRejectedValue(new Error('execution is gone'))
      const user = await openList()

      await user.click(within(row('Smoke')).getByTestId('row-action-rerun'))

      expect(await screen.findByText('Re-run Failed')).toBeInTheDocument()
      expect(screen.getByText('execution is gone')).toBeInTheDocument()
      expect(row('Smoke')).toBeInTheDocument()
    })
  })

  describe('Re-run of a Test', () => {
    beforeEach(() => {
      useEnvironmentsMock.mockReturnValue({
        environments: PICKER_ENVIRONMENTS,
        readLatest: async () => PICKER_ENVIRONMENTS,
        loading: false,
        loaded: true,
        hasEnvironments: true,
        refresh: vi.fn(),
      })
      answerDetail({ name: 'Smoke', entity_type: 'test', entity_id: 'test-1' })
    })

    async function openRerun() {
      const user = await openList()
      await user.click(within(row('Smoke')).getByTestId('row-action-rerun'))
      const dialog = await screen.findByTestId('run-dialog-content')
      expect(within(dialog).getByTestId('run-dialog-subtitle')).toHaveTextContent('Smoke')
      return { user, dialog }
    }

    it('Re-run of a Test runs it in the picked environment', async () => {
      vi.mocked(startExecution).mockResolvedValue({ id: 'exec-new' })
      const { user, dialog } = await openRerun()

      await user.click(within(dialog).getByRole('button', { name: 'Staging' }))
      await user.click(within(dialog).getByTestId('run-dialog-run'))

      await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/workbench', { state: { followRun: 'exec-new' } }))
      expect(startExecution).toHaveBeenCalledExactlyOnceWith({
        type: 'test',
        id: 'test-1',
        environmentId: 'env-2',
      })
      expect(screen.queryByTestId('run-dialog-content')).not.toBeInTheDocument()
    })

    it('Re-run of a Test asks for the server check before the file window opens (REQ-5.2.1.28)', async () => {
      vi.mocked(workbenchApi.listSessionArtifacts).mockResolvedValueOnce({
        items: [{ name: 'report.pdf' }],
      } as unknown as Awaited<ReturnType<typeof workbenchApi.listSessionArtifacts>>)
      const { user, dialog } = await openRerun()

      await user.click(within(dialog).getByRole('button', { name: 'Staging' }))
      await user.click(within(dialog).getByTestId('run-dialog-run'))

      await waitFor(() =>
        expect(checkExecution).toHaveBeenCalledExactlyOnceWith({ type: 'test', id: 'test-1', environmentId: 'env-2' }),
      )
      expect(startExecution).not.toHaveBeenCalled()
    })

    it('lists the environments used before under Recent (REQ-5.2.1.28)', async () => {
      localStorage.removeItem(RECENT_ENVIRONMENTS_KEY)
      const run = renderHook(() => useEnvironmentSelect(PICKER_ENVIRONMENTS))
      act(() => run.result.current.recordRecent('env-2'))
      run.unmount()
      expect(localStorage.getItem(RECENT_ENVIRONMENTS_KEY)).not.toBeNull()

      await openRerun()

      expect(shownLines(['Production', 'Staging'])).toEqual(['Production', 'Recent', 'Staging', 'Manage Environments'])
      localStorage.removeItem(RECENT_ENVIRONMENTS_KEY)
    })

    it('a pick in the Re-run window joins the shared Recent list only once its run starts (REQ-5.2.1.28)', async () => {
      localStorage.removeItem(RECENT_ENVIRONMENTS_KEY)
      vi.mocked(startExecution).mockResolvedValue({ id: 'exec-new' })
      const first = await openRerun()

      await first.user.click(within(first.dialog).getByRole('button', { name: 'Staging' }))
      await first.user.click(within(first.dialog).getByTestId('run-dialog-cancel'))
      expect(startExecution).not.toHaveBeenCalled()

      const picker = renderHook(() => useCanvasState(PICKER_ENVIRONMENTS))
      expect(picker.result.current.recentEnvironments).toEqual([])
      picker.unmount()

      const again = await openRerun()
      await again.user.click(within(again.dialog).getByRole('button', { name: 'Staging' }))
      await again.user.click(within(again.dialog).getByTestId('run-dialog-run'))
      await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/workbench', { state: { followRun: 'exec-new' } }))

      const after = renderHook(() => useCanvasState(PICKER_ENVIRONMENTS))
      expect(after.result.current.recentEnvironments.map((env) => env.id)[0]).toBe('env-2')
      after.unmount()
      localStorage.removeItem(RECENT_ENVIRONMENTS_KEY)
    })

    it('Cancel closes the Re-run window and starts nothing', async () => {
      const { user, dialog } = await openRerun()

      await user.click(within(dialog).getByTestId('run-dialog-cancel'))

      expect(screen.queryByTestId('run-dialog-content')).not.toBeInTheDocument()
      expect(startExecution).not.toHaveBeenCalled()
    })

    it('a refused Re-run says so beside its buttons and keeps the window open (REQ-5.2.7.10)', async () => {
      vi.mocked(startExecution).mockRejectedValue(Object.assign(new Error(RUN_BUSY), { status: 409 }))
      const { user, dialog } = await openRerun()

      await user.click(within(dialog).getByTestId('run-dialog-run'))

      expect(await within(dialog).findByRole('alert', { name: RUN_BUSY })).toBeInTheDocument()
      expect(screen.queryByText('Run not started')).not.toBeInTheDocument()
      expect(screen.getByTestId('run-dialog-content')).toBeInTheDocument()
      expect(navigateMock).not.toHaveBeenCalled()
    })

    it('the Re-run window of a Test shows the Recent list kept in this browser (REQ-5.2.1.28)', async () => {
      localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([{ id: 'env-2', name: 'Staging' }]))
      await openRerun()

      expect(shownLines(['Production', 'Staging'])).toEqual(['Production', 'Recent', 'Staging', 'Manage Environments'])
    })

    it('a pick in the Re-run window of a Test joins the shared Recent list', async () => {
      vi.mocked(startExecution).mockResolvedValue({ id: 'exec-new' })
      const { user, dialog } = await openRerun()

      await user.click(within(dialog).getByRole('button', { name: 'Staging' }))
      await user.click(within(dialog).getByTestId('run-dialog-run'))
      await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/workbench', { state: { followRun: 'exec-new' } }))

      const stored = JSON.parse(localStorage.getItem(RECENT_ENVIRONMENTS_KEY) ?? '[]') as unknown[]
      expect(stored[0]).toEqual({ id: 'env-2', name: 'Staging' })
    })

    it('a Re-run started with the preset Environment, no pick, puts it first in Recent (REQ-5.2.1.28)', async () => {
      localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([{ id: 'env-2', name: 'Staging' }]))
      vi.mocked(startExecution).mockResolvedValue({ id: 'exec-new' })
      const { user, dialog } = await openRerun()
      expect(within(dialog).getByRole('button', { name: 'Production' })).toHaveAttribute('aria-current', 'true')

      await user.click(within(dialog).getByTestId('run-dialog-run'))

      await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/workbench', { state: { followRun: 'exec-new' } }))
      expect(JSON.parse(localStorage.getItem(RECENT_ENVIRONMENTS_KEY) ?? '[]')).toEqual([
        { id: 'env-1', name: 'Production' },
        { id: 'env-2', name: 'Staging' },
      ])
    })

    it('a refused Re-run with the preset Environment records nothing in Recent (REQ-5.2.1.28)', async () => {
      localStorage.setItem(RECENT_ENVIRONMENTS_KEY, JSON.stringify([{ id: 'env-2', name: 'Staging' }]))
      vi.mocked(startExecution).mockRejectedValue(Object.assign(new Error(RUN_BUSY), { status: 409 }))
      const { user, dialog } = await openRerun()

      await user.click(within(dialog).getByTestId('run-dialog-run'))

      expect(await within(dialog).findByRole('alert', { name: RUN_BUSY })).toBeInTheDocument()
      expect(JSON.parse(localStorage.getItem(RECENT_ENVIRONMENTS_KEY) ?? '[]')).toEqual([
        { id: 'env-2', name: 'Staging' },
      ])
    })
  })

  async function confirmRowAction(name: string, action: string, label: string) {
    const user = await openList()
    await user.click(within(row(name)).getByTestId(action))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: label }))
  }

  it('Stop reads the list again and shows a refusal', async () => {
    await confirmRowAction('Soak', 'row-action-stop', 'Stop')
    await waitFor(() => expect(fetchExecutions).toHaveBeenCalledTimes(2))
    expect(stopExecution).toHaveBeenCalledExactlyOnceWith('exec-4')

    vi.mocked(stopExecution).mockRejectedValue(new Error('the run has ended'))
    await screen.findByText('Nightly')
    cleanup()
    await confirmRowAction('Soak', 'row-action-stop', 'Stop')
    expect(await screen.findByText('Stop Failed')).toBeInTheDocument()
    expect(screen.getByText('the run has ended')).toBeInTheDocument()
    expect(row('Soak')).toBeInTheDocument()
  })

  it('Delete reads the list again and shows a refusal', async () => {
    await confirmRowAction('Smoke', 'row-action-delete', 'Delete')
    await waitFor(() => expect(fetchExecutions).toHaveBeenCalledTimes(2))
    expect(deleteExecution).toHaveBeenCalledExactlyOnceWith('exec-2')

    vi.mocked(deleteExecution).mockRejectedValue(new Error('the execution is in use'))
    await screen.findByText('Nightly')
    cleanup()
    await confirmRowAction('Smoke', 'row-action-delete', 'Delete')
    expect(await screen.findByText('Delete Failed')).toBeInTheDocument()
    expect(screen.getByText('the execution is in use')).toBeInTheDocument()
    expect(row('Smoke')).toBeInTheDocument()
  })

  async function bulkDelete() {
    const user = await openList()
    await user.click(screen.getByRole('button', { name: /mass action/i }))
    for (const name of ['Nightly', 'Smoke']) {
      await user.click(within(row(name)).getByTestId('row-checkbox'))
    }
    await user.click(screen.getByTestId('selection-counter'))
    await user.click(await screen.findByTestId('bulk-action-delete'))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
  }

  it('bulk delete deletes each row and leaves the selection', async () => {
    await bulkDelete()

    await waitFor(() => expect(fetchExecutions).toHaveBeenCalledTimes(2))
    expect(vi.mocked(deleteExecution).mock.calls).toEqual([['exec-1'], ['exec-2']])
    expect(await screen.findByText('Nightly')).toBeInTheDocument()
    expect(screen.queryByTestId('row-checkbox')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /mass action/i }))
    for (const box of screen.getAllByTestId('row-checkbox')) expect(box).not.toBeChecked()
  })

  it('shows the reason of a refused bulk delete', async () => {
    vi.mocked(deleteExecution).mockRejectedValue(new Error('the executions are in use'))
    await bulkDelete()

    expect(await screen.findByText('Delete Failed')).toBeInTheDocument()
    expect(
      screen.getByText('0 of 2 executions were deleted. Not deleted: "Nightly", "Smoke" (the executions are in use).'),
    ).toBeInTheDocument()
    expect(await screen.findByText('Nightly')).toBeInTheDocument()
  })

  it('a bulk delete goes on after a refusal, names what it left and clears the selection (REQ-5.2.1.35)', async () => {
    vi.mocked(deleteExecution).mockImplementation(async (id) => {
      if (id === 'exec-1') throw new Error("Cannot delete execution 'exec-1': execution is running or paused")
    })
    await bulkDelete()

    expect(await screen.findByText('Delete Failed')).toBeInTheDocument()
    expect(
      screen.getByText('1 of 2 executions were deleted. Not deleted: "Nightly" (running or paused).'),
    ).toBeInTheDocument()
    expect(deleteExecution).toHaveBeenCalledWith('exec-2')
    await waitFor(() => expect(fetchExecutions).toHaveBeenCalledTimes(2))
    for (const box of screen.queryAllByTestId('row-checkbox')) expect(box).not.toBeChecked()
  })

  it('a list that cannot be read after a Stop that landed is a page load failure, not Stop Failed', async () => {
    const user = await openList()
    await user.click(within(row('Soak')).getByTestId('row-action-stop'))
    vi.mocked(fetchExecutions).mockRejectedValue(new Error('executions are down'))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Stop' }))

    expect(await screen.findByTestId('error-state-title')).toBeInTheDocument()
    expect(screen.queryByText('Stop Failed')).not.toBeInTheDocument()
  })
})

describe('ExecutionsListContainer - live refresh every 5 s (REQ-5.2.1.35)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    seedEnvironments()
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
    return screen.getAllByTestId('execution-row').find((r) => r.textContent?.includes(name))!
  }

  it('re-reads the list every 5 s with the same page, sort and filters', async () => {
    renderContainer()
    await screen.findByText('Nightly')
    expect(fetchExecutions).toHaveBeenCalledTimes(1)

    await tick(5000)

    expect(fetchExecutions).toHaveBeenCalledTimes(2)
    expect(fetchExecutions).toHaveBeenLastCalledWith(vi.mocked(fetchExecutions).mock.calls[0][0])
  })

  it('a slow re-read with no change keeps the same rows on screen', async () => {
    renderContainer()
    await screen.findByText('Nightly')
    const row = rowOf('Nightly')
    const firstAnswer = await vi.mocked(fetchExecutions).mock.results[0].value
    let answer: (value: unknown) => void = () => {}
    vi.mocked(fetchExecutions).mockReturnValue(new Promise((resolve) => { answer = resolve }) as never)

    await tick(5000)
    expect(fetchExecutions).toHaveBeenCalledTimes(2)
    await tick(1000)

    expect(row).toBeInTheDocument()
    await act(async () => {
      answer(firstAnswer)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(rowOf('Nightly')).toBe(row)
  })

  it('a failed first read stops the re-reads', async () => {
    vi.mocked(fetchExecutions).mockRejectedValueOnce(new Error('executions are down'))
    renderContainer()
    expect(await screen.findByTestId('error-state-title')).toBeInTheDocument()
    expect(fetchExecutions).toHaveBeenCalledTimes(1)

    await tick(15000)

    expect(fetchExecutions).toHaveBeenCalledTimes(1)
  })

  it('drops a re-read still in flight when the search changes, so old rows never replace the new ones', async () => {
    renderContainer()
    await screen.findByText('Nightly')
    const firstAnswer = (await vi.mocked(fetchExecutions).mock.results[0].value) as Awaited<ReturnType<typeof fetchExecutions>>
    let answerOld: (value: unknown) => void = () => {}
    vi.mocked(fetchExecutions).mockReturnValueOnce(new Promise((resolve) => { answerOld = resolve }) as never)
    const searched = { ...firstAnswer, data: [{ ...firstAnswer.data[0], id: 'exec-9', name: 'Release' }] }
    vi.mocked(fetchExecutions).mockResolvedValueOnce(searched as Awaited<ReturnType<typeof fetchExecutions>>)
    await tick(5000)
    expect(fetchExecutions).toHaveBeenCalledTimes(2)

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Release' } })
    await tick(1000)
    expect(fetchExecutions).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'Release' }))
    expect(await screen.findByText('Release')).toBeInTheDocument()
    await act(async () => {
      answerOld(firstAnswer)
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(screen.getByText('Release')).toBeInTheDocument()
    expect(screen.queryByText('Nightly')).not.toBeInTheDocument()
  })

  it('a failed re-read keeps the last rows on screen', async () => {
    renderContainer()
    await screen.findByText('Nightly')
    const row = rowOf('Nightly')
    vi.mocked(fetchExecutions).mockRejectedValueOnce(new Error('executions are down'))

    await tick(5000)

    expect(fetchExecutions).toHaveBeenCalledTimes(2)
    expect(rowOf('Nightly')).toBe(row)
    expect(screen.queryByTestId('error-state-title')).not.toBeInTheDocument()
  })
})
