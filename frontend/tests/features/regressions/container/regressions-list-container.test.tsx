/**
 * RegressionsListContainer load outcomes: the regression list is the only
 * primary read. A failed tag read blocks the page; a failed regression list
 * read owns the page on its own and the two states never render together.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

vi.mock('@/features/regressions/api/crud', () => ({
  fetchRegressions: vi.fn(),
  fetchRegressionsTags: vi.fn(),
  fetchRegressionSuites: vi.fn(),
  fetchRegressionSuitesWithTests: vi.fn(),
  deleteRegression: vi.fn(),
  batchDeleteRegressions: vi.fn(),
  batchCloneRegressions: vi.fn(),
  cloneRegression: vi.fn(),
  createRegression: vi.fn(),
}))

vi.mock('@/features/regressions/api/export-import', () => ({
  validateRegressionImport: vi.fn(),
  importRegressions: vi.fn(),
  exportRegression: vi.fn(),
  exportRegressions: vi.fn(),
}))

vi.mock('@/features/settings/api/environments/crud', () => ({
  fetchEnvironmentNames: vi.fn().mockResolvedValue([]),
}))

import {
  batchCloneRegressions,
  batchDeleteRegressions,
  cloneRegression,
  createRegression,
  deleteRegression,
  fetchRegressions,
  fetchRegressionsTags,
  fetchRegressionSuitesWithTests,
} from '@/features/regressions/api/crud'
import { fetchEnvironmentNames } from '@/features/settings/api/environments/crud'
import { RegressionsListContainer } from '@/features/regressions/container/container'
import { ToastContainer, ToastProvider } from '@/components/ui/toast'
import { usePageBlockStore } from '@/stores/page-block-store'
import { address, query, step } from '../../../utils/address-router'
import { clickAndCatch, whileDialogsFade } from '../../../utils/confirm-dialog-press'

const mockList = vi.mocked(fetchRegressions)
const mockTags = vi.mocked(fetchRegressionsTags)
const mockEnvironmentNames = vi.mocked(fetchEnvironmentNames)

const REGRESSION = {
  id: 'reg-1',
  name: 'Nightly',
  description: '',
  version: '1.0.0',
  tags: [],
  status: 'passed' as const,
  suitesCount: 1,
  testsCount: 3,
  lastRun: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}

function listOk() {
  return {
    success: true,
    data: [REGRESSION],
    pagination: { page: 1, per_page: 25, total: 1, total_pages: 1 },
  }
}

function tagFailure(message: string) {
  return Object.assign(new Error(message), {
    method: 'GET',
    path: '/regressions/tags',
    status: 500,
    statusText: 'Internal Server Error',
  })
}

function renderContainer(initialEntry = '/regressions') {
  const router = createMemoryRouter(
    [
      { path: '/regressions', element: <RegressionsListContainer /> },
      { path: '*', element: <div data-testid="another-page" /> },
    ],
    { initialEntries: [initialEntry] }
  )
  const view = render(
    <ToastProvider>
      <RouterProvider router={router} />
      <ToastContainer />
    </ToastProvider>
  )
  return { ...view, router }
}

beforeEach(() => {
  vi.clearAllMocks()
  usePageBlockStore.setState({ block: null, retrying: false, retiredOwners: new Set() })
  mockList.mockResolvedValue(listOk())
  mockTags.mockResolvedValue(['nightly'])
  mockEnvironmentNames.mockResolvedValue([])
})

describe('RegressionsListContainer - Run on a Regression that was deleted elsewhere (REQ-5.2.1.28)', () => {
  it('says so, and Back to Regressions reads the list again', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockRejectedValue(Object.assign(new Error('Regression not found'), { status: 404, type: 'not_found' }))
    const user = userEvent.setup()
    const { router } = renderContainer()
    const row = (await screen.findByText('Nightly')).closest('tr')!
    const reads = mockList.mock.calls.length
    await user.click(within(row).getByTestId('row-action-run'))
    await waitFor(() => expect(fetchRegressionSuitesWithTests).toHaveBeenCalledTimes(1))

    const window = await screen.findByRole('alertdialog', { name: 'No Longer Available' })
    expect(window).toHaveAccessibleDescription('Regression "Nightly" was deleted.')
    await user.click(within(window).getByRole('button', { name: 'Back to Regressions' }))

    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(reads + 1))
    expect(router.state.location.pathname).toBe('/regressions')
    expect(window).not.toBeInTheDocument()
  })
})

describe('RegressionsListContainer', () => {
  it('renders the loaded list with the page unblocked', async () => {
    renderContainer()

    expect(await screen.findByText('Nightly')).toBeInTheDocument()
    await waitFor(() => expect(mockTags).toHaveBeenCalled())
    expect(usePageBlockStore.getState().block).toBeNull()
    expect(screen.queryByTestId('error-state')).not.toBeInTheDocument()
  })

  it('blocks the page when only the tag read fails', async () => {
    mockTags.mockRejectedValue(tagFailure('Tags unavailable'))

    renderContainer()

    await waitFor(() => expect(usePageBlockStore.getState().block).not.toBeNull())
    expect(usePageBlockStore.getState().block?.title).toBe('Could not load tags')
    expect(screen.queryByTestId('error-state')).not.toBeInTheDocument()
  })

  it('shows the full-page error state when the regression list read fails', async () => {
    mockList.mockRejectedValue(new Error('Regressions unavailable'))

    renderContainer()

    await waitFor(() => expect(screen.getByTestId('error-state')).toBeInTheDocument())
    expect(screen.getByTestId('error-state-description')).toHaveTextContent(
      'Regressions unavailable'
    )
  })

  it('falls back to a generic message when the list failure is not an Error', async () => {
    mockList.mockRejectedValue('weird failure')

    renderContainer()

    await waitFor(() => expect(screen.getByTestId('error-state')).toBeInTheDocument())
    expect(screen.getByTestId('error-state-description')).toHaveTextContent(
      'Failed to load regressions'
    )
  })

  it('shows only the full-page error state when both reads fail', async () => {
    mockList.mockRejectedValue(new Error('Regressions unavailable'))
    mockTags.mockRejectedValue(tagFailure('Tags unavailable'))

    renderContainer()

    await waitFor(() => expect(screen.getByTestId('error-state')).toBeInTheDocument())
    await waitFor(() => expect(mockTags).toHaveBeenCalled())
    expect(usePageBlockStore.getState().block).toBeNull()
  })

  it('holds the environments read back while the page shows its own error state', async () => {
    mockList.mockRejectedValue(new Error('Regressions unavailable'))
    mockEnvironmentNames.mockRejectedValue(new Error('Environment registry unavailable'))

    renderContainer()

    await waitFor(() => expect(screen.getByTestId('error-state')).toBeInTheDocument())
    await waitFor(() => expect(mockEnvironmentNames).toHaveBeenCalled())
    expect(usePageBlockStore.getState().block).toBeNull()
  })

  it('reads the list with the status and tag filters from the URL', async () => {
    renderContainer('/regressions?status=passed,failed&tags=nightly,,smoke')

    expect(await screen.findByText('Nightly')).toBeInTheDocument()
    expect(mockList).toHaveBeenCalledWith(
      expect.objectContaining({ status: ['passed', 'failed'], tags: ['nightly', 'smoke'] })
    )
  })

  it('reads the list with no status or tag filter when the URL has none', async () => {
    renderContainer()

    expect(await screen.findByText('Nightly')).toBeInTheDocument()
    expect(mockList).toHaveBeenCalledWith(
      expect.objectContaining({ status: undefined, tags: undefined })
    )
  })

  it('reads the environments once for the page and its run dialog', async () => {
    renderContainer()

    expect(await screen.findByText('Nightly')).toBeInTheDocument()
    await waitFor(() => expect(mockEnvironmentNames).toHaveBeenCalled())
    expect(mockEnvironmentNames).toHaveBeenCalledTimes(1)
  })

  it('closes the create dialog on Cancel and creates nothing', async () => {
    const user = userEvent.setup()
    renderContainer()
    await screen.findByText('Nightly')
    await user.click(screen.getByRole('button', { name: 'New Regression' }))
    const dialog = await screen.findByTestId('regression-create-modal')

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByTestId('regression-create-modal')).not.toBeInTheDocument())
    expect(createRegression).not.toHaveBeenCalled()
  })

  it('closes the bulk delete confirmation on Cancel and deletes nothing', async () => {
    const user = userEvent.setup()
    renderContainer()
    await screen.findByText('Nightly')
    await user.click(screen.getByRole('button', { name: /mass action/i }))
    await user.click(within(screen.getByRole('row', { name: /Nightly/ })).getByRole('checkbox'))
    await user.click(screen.getByTestId('selection-counter'))
    await user.click(await screen.findByTestId('bulk-action-delete'))
    const dialog = await screen.findByRole('alertdialog')

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(batchDeleteRegressions).not.toHaveBeenCalled()
    expect(screen.getByText('Nightly')).toBeInTheDocument()
  })
})

describe('RegressionsListContainer - what a person drives in the list', () => {
  const WEEKLY = { ...REGRESSION, id: 'reg-2', name: 'Weekly' }

  beforeEach(() => {
    mockList.mockResolvedValue({
      success: true,
      data: [REGRESSION, WEEKLY],
      pagination: { page: 1, per_page: 25, total: 2, total_pages: 1 },
    })
    // A refused action also writes its reason to the console.
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  async function openList() {
    const user = userEvent.setup()
    const { router } = renderContainer()
    await screen.findByText('Nightly')
    return { user, router }
  }

  const row = (name: string) => screen.getByRole('row', { name: new RegExp(name) })

  async function rowMenu(user: ReturnType<typeof userEvent.setup>, item: string) {
    await user.click(within(row('Nightly')).getByTestId('row-actions-menu'))
    await user.click(await screen.findByRole('menuitem', { name: item }))
  }

  async function openRowDelete() {
    const { user, router } = await openList()
    await rowMenu(user, 'Delete')
    const dialog = await screen.findByRole('alertdialog')
    return { user, router, dialog, confirm: within(dialog).getByRole('button', { name: 'Delete' }) }
  }

  async function select(user: ReturnType<typeof userEvent.setup>, names: string[]) {
    await user.click(screen.getByRole('button', { name: /mass action/i }))
    for (const name of names) await user.click(within(row(name)).getByRole('checkbox'))
  }

  async function bulkMenu(item: string, names = ['Nightly', 'Weekly']) {
    const { user, router } = await openList()
    await select(user, names)
    await user.click(screen.getByTestId('selection-counter'))
    await user.click(await screen.findByTestId(item))
    return { user, router }
  }

  async function openBulkDelete() {
    const { user } = await bulkMenu('bulk-action-delete')
    const dialog = await screen.findByRole('alertdialog')
    return { user, confirm: within(dialog).getByRole('button', { name: 'Delete All' }) }
  }

  async function expectSelectionLeft() {
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('Nightly')).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: /mass action/i }))
    expect(within(row('Nightly')).getByRole('checkbox')).not.toBeChecked()
    expect(within(row('Weekly')).getByRole('checkbox')).not.toBeChecked()
  }

  it('clears the sort on a second click', async () => {
    const { user } = await openList()
    await user.click(screen.getByRole('columnheader', { name: /Name/ }))
    await waitFor(() =>
      expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ sort_by: 'name', sort_order: 'desc' }))
    )
    await screen.findByText('Nightly')

    await user.click(screen.getByRole('columnheader', { name: /Name/ }))

    await waitFor(() =>
      expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ sort_by: undefined, sort_order: undefined }))
    )
  })

  async function submitCreate() {
    const { user, router } = await openList()
    await user.click(screen.getByRole('button', { name: 'New Regression' }))
    await user.type(await screen.findByTestId('regression-name-input'), 'Release')
    await user.click(screen.getByTestId('regression-create-submit'))
    return { router }
  }

  it('Create goes to the new regression', async () => {
    vi.mocked(createRegression).mockResolvedValue({ id: 'reg-new' } as Awaited<ReturnType<typeof createRegression>>)
    const { router } = await submitCreate()

    await waitFor(() => expect(router.state.location.pathname).toBe('/regressions/reg-new'))
    expect(createRegression).toHaveBeenCalledExactlyOnceWith({ name: 'Release', description: '', tags: [] })
  })

  it('shows the reason of a refused Create', async () => {
    vi.mocked(createRegression).mockRejectedValue(new Error('Name is taken'))
    await submitCreate()

    expect(await within(screen.getByTestId('regression-create-modal')).findByText('Name is taken')).toBeInTheDocument()
  })

  it('Edit goes to the edit page', async () => {
    const { user, router } = await openList()
    await rowMenu(user, 'Edit')

    expect(router.state.location.pathname).toBe('/regressions/reg-1/edit')
  })

  it('Duplicate clones and reads the list again', async () => {
    vi.mocked(cloneRegression).mockResolvedValue(WEEKLY)
    const { user } = await openList()
    await rowMenu(user, 'Duplicate')

    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2))
    expect(cloneRegression).toHaveBeenCalledExactlyOnceWith('reg-1', 'Nightly')
  })

  it('shows the reason of a refused Duplicate', async () => {
    vi.mocked(cloneRegression).mockRejectedValue(new Error('Cannot copy it'))
    const { user } = await openList()
    await rowMenu(user, 'Duplicate')

    expect(await screen.findByText(/Cannot copy it/)).toBeInTheDocument()
  })

  it('Run opens the run dialog named after the regression', async () => {
    vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue([])
    const { user } = await openList()
    await user.click(within(row('Nightly')).getByTestId('row-action-run'))

    expect(await screen.findByTestId('run-dialog-subtitle')).toHaveTextContent('Nightly')
    expect(fetchRegressionSuitesWithTests).toHaveBeenCalledExactlyOnceWith('reg-1')
  })

  it('the delete confirmation names the regression', async () => {
    const { dialog } = await openRowDelete()

    expect(within(dialog).getByText('Delete "Nightly"?')).toBeInTheDocument()
  })

  it('Cancel of the delete confirmation deletes nothing', async () => {
    const { user, dialog } = await openRowDelete()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(deleteRegression).not.toHaveBeenCalled()
  })

  it('confirm deletes and reads the list again', async () => {
    vi.mocked(deleteRegression).mockResolvedValue(undefined)
    const { user, confirm } = await openRowDelete()

    await user.click(confirm)

    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2))
    expect(deleteRegression).toHaveBeenCalledExactlyOnceWith('reg-1')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('shows the reason of a refused delete', async () => {
    vi.mocked(deleteRegression).mockRejectedValue(new Error('Cannot delete it'))
    const { user, confirm } = await openRowDelete()

    await user.click(confirm)

    expect(await screen.findByText(/Cannot delete it/)).toBeInTheDocument()
  })

  it('a regression in use stays and shows no error state', async () => {
    vi.mocked(deleteRegression).mockRejectedValue(
      Object.assign(new Error('Regression is running'), {
        status: 409,
        code: 'CONFLICT',
        details: { execution_ids: ['exec-7'] },
      })
    )
    const { user, confirm } = await openRowDelete()

    await user.click(confirm)

    expect(await screen.findByText('Execution exec-7 is still running. Stop it and try again.')).toBeInTheDocument()
    expect(screen.getByText('Nightly')).toBeInTheDocument()
    expect(screen.queryByTestId('error-state')).not.toBeInTheDocument()
  })

  it('a second confirm deletes once', async () => {
    vi.mocked(deleteRegression).mockResolvedValue(undefined)
    await whileDialogsFade(async () => {
      const { confirm } = await openRowDelete()

      expect(clickAndCatch(confirm)).toEqual([])
      expect(confirm).toBeInTheDocument()
      expect(clickAndCatch(confirm)).toEqual([])

      await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2))
      expect(deleteRegression).toHaveBeenCalledExactlyOnceWith('reg-1')
    })
  })

  it('bulk delete deletes and leaves the selection', async () => {
    vi.mocked(batchDeleteRegressions).mockResolvedValue({ deleted: ['reg-1', 'reg-2'], failed: [] })
    const { user, confirm } = await openBulkDelete()

    await user.click(confirm)

    await expectSelectionLeft()
    expect(batchDeleteRegressions).toHaveBeenCalledExactlyOnceWith(['reg-1', 'reg-2'])
  })

  it('shows the reason of a refused bulk delete', async () => {
    vi.mocked(batchDeleteRegressions).mockRejectedValue(new Error('Cannot delete them'))
    const { user, confirm } = await openBulkDelete()

    await user.click(confirm)

    expect(await screen.findByText(/Cannot delete them/)).toBeInTheDocument()
  })

  it('a second bulk confirm deletes once', async () => {
    vi.mocked(batchDeleteRegressions).mockResolvedValue({ deleted: ['reg-1', 'reg-2'], failed: [] })
    await whileDialogsFade(async () => {
      const { confirm } = await openBulkDelete()

      expect(clickAndCatch(confirm)).toEqual([])
      await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2))
      await act(async () => {})
      expect(confirm).toBeInTheDocument()
      expect(clickAndCatch(confirm)).toEqual([])

      expect(batchDeleteRegressions).toHaveBeenCalledExactlyOnceWith(['reg-1', 'reg-2'])
    })
  })

  it('bulk Duplicate clones and leaves the selection', async () => {
    vi.mocked(batchCloneRegressions).mockResolvedValue({ cloned: [], failed: [] })
    await bulkMenu('bulk-action-duplicate')

    await expectSelectionLeft()
    expect(batchCloneRegressions).toHaveBeenCalledExactlyOnceWith(['reg-1', 'reg-2'])
  })

  it('shows the reason of a refused bulk Duplicate', async () => {
    vi.mocked(batchCloneRegressions).mockRejectedValue(new Error('Cannot copy them'))
    await bulkMenu('bulk-action-duplicate')

    expect(await screen.findByText(/Cannot copy them/)).toBeInTheDocument()
  })

  it('opens sorted by Name ascending (REQ-5.2.1.37)', async () => {
    await openList()

    expect(mockList.mock.calls[0][0]).toEqual(expect.objectContaining({ sort_by: 'name', sort_order: 'asc' }))
  })

  it('offers no Run in the Mass Action menu (REQ-5.2.1.37)', async () => {
    const { user } = await openList()
    await select(user, ['Nightly', 'Weekly'])
    await user.click(screen.getByTestId('selection-counter'))
    expect(await screen.findByTestId('bulk-action-delete')).toBeInTheDocument()

    expect(screen.queryByRole('menuitem', { name: 'Run' })).not.toBeInTheDocument()
  })

  it('the search reads the list and stands in the address', async () => {
    const { user, router } = await openList()
    await user.type(screen.getByRole('searchbox'), 'night')

    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'night' })))
    expect(new URLSearchParams(router.state.location.search).get('search')).toBe('night')
  })

  it('Try Again reads the list again', async () => {
    mockList.mockRejectedValueOnce(new Error('Regressions unavailable'))
    const user = userEvent.setup()
    renderContainer()

    await user.click(await screen.findByRole('button', { name: 'Try Again' }))

    expect(await screen.findByText('Nightly')).toBeInTheDocument()
    expect(mockList).toHaveBeenCalledTimes(2)
  })

  it('leaving selection mode clears the selection', async () => {
    const { user } = await openList()
    await select(user, ['Nightly'])
    expect(within(row('Nightly')).getByRole('checkbox')).toBeChecked()

    await user.click(screen.getByTestId('selection-close'))
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /mass action/i }))
    expect(within(row('Nightly')).getByRole('checkbox')).not.toBeChecked()
  })
})


describe('RegressionsListContainer - live refresh every 5 s (REQ-5.2.1.35)', () => {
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

  it('re-reads the list every 5 s with the same page, sort and filters', async () => {
    renderContainer()
    await screen.findByText('Nightly')
    expect(mockList).toHaveBeenCalledTimes(1)

    await tick(5000)

    expect(mockList).toHaveBeenCalledTimes(2)
    expect(mockList).toHaveBeenLastCalledWith(mockList.mock.calls[0][0])
  })

  it('a slow re-read with no change keeps the same row on screen and shows no loading state', async () => {
    renderContainer()
    await screen.findByText('Nightly')
    const row = rowOf('Nightly')
    let answer: (value: ReturnType<typeof listOk>) => void = () => {}
    mockList.mockReturnValue(new Promise((resolve) => { answer = resolve }) as never)

    await tick(5000)
    expect(mockList).toHaveBeenCalledTimes(2)
    await tick(1000)

    expect(row).toBeInTheDocument()
    await act(async () => {
      answer(listOk())
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(rowOf('Nightly')).toBe(row)
  })

  it('an open row menu stays open across a re-read', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderContainer()
    await screen.findByText('Nightly')
    await user.click(within(rowOf('Nightly')).getByRole('button', { name: 'More actions for Nightly' }))
    expect(await screen.findByRole('menu')).toBeInTheDocument()

    await tick(5000)

    expect(mockList).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('a failed first read stops the re-reads', async () => {
    mockList.mockRejectedValue(new Error('Regressions unavailable'))
    renderContainer()
    expect(await screen.findByTestId('error-state')).toBeInTheDocument()
    expect(mockList).toHaveBeenCalledTimes(1)

    await tick(15000)

    expect(mockList).toHaveBeenCalledTimes(1)
  })

  it('drops a re-read still in flight when the search changes, so old rows never replace the new ones', async () => {
    renderContainer()
    await screen.findByText('Nightly')
    let answerOld: (value: ReturnType<typeof listOk>) => void = () => {}
    mockList.mockReturnValueOnce(new Promise((resolve) => { answerOld = resolve }) as never)
    const searched = { ...listOk(), data: [{ ...REGRESSION, id: 'reg-2', name: 'Release' }] }
    mockList.mockResolvedValue(searched as unknown as Awaited<ReturnType<typeof fetchRegressions>>)
    await tick(5000)
    expect(mockList).toHaveBeenCalledTimes(2)

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Release' } })
    await tick(1000)
    expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'Release' }))
    expect(await screen.findByText('Release')).toBeInTheDocument()
    await act(async () => {
      answerOld(listOk())
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(screen.getByText('Release')).toBeInTheDocument()
    expect(screen.queryByText('Nightly')).not.toBeInTheDocument()
  })

  it('a failed re-read keeps the last rows on screen', async () => {
    renderContainer()
    await screen.findByText('Nightly')
    const row = rowOf('Nightly')
    mockList.mockRejectedValueOnce(new Error('Regressions unavailable'))

    await tick(5000)

    expect(mockList).toHaveBeenCalledTimes(2)
    expect(rowOf('Nightly')).toBe(row)
    expect(screen.queryByTestId('error-state')).not.toBeInTheDocument()
  })
})


describe('RegressionsListContainer - failed and refused actions (REQ-5.2.1.19, REQ-5.2.1.35)', () => {
  const ROWS = [
    REGRESSION,
    { ...REGRESSION, id: 'reg-2', name: 'Login' },
    { ...REGRESSION, id: 'reg-3', name: 'Checkout' },
  ]
  const running = (id: string) => `Cannot delete regression '${id}': execution is running or paused`

  beforeEach(() => {
    mockList.mockResolvedValue({
      ...listOk(),
      data: ROWS,
      pagination: { page: 1, per_page: 25, total: 3, total_pages: 1 },
    } as unknown as Awaited<ReturnType<typeof fetchRegressions>>)
    // A failed action may also write its reason to the console.
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  const row = (name: string) => screen.getByRole('row', { name: new RegExp(name) })

  async function openList() {
    const user = userEvent.setup()
    renderContainer()
    await screen.findByText('Login')
    return user
  }

  async function rowMenu(item: string) {
    const user = await openList()
    await user.click(within(row('Login')).getByTestId('row-actions-menu'))
    await user.click(await screen.findByRole('menuitem', { name: item }))
    return user
  }

  async function bulkMenu(item: string) {
    const user = await openList()
    await user.click(screen.getByRole('button', { name: /mass action/i }))
    for (const { name } of ROWS) await user.click(within(row(name)).getByRole('checkbox'))
    await user.click(screen.getByTestId('selection-counter'))
    await user.click(await screen.findByTestId(item))
    return user
  }

  async function confirmBulkDelete() {
    const user = await bulkMenu('bulk-action-delete')
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete All' }))
  }

  /** The one error toast, over a list that still shows. */
  async function expectToast(title: string, text: string) {
    expect(await screen.findByText(title)).toBeInTheDocument()
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(await screen.findByText('Login')).toBeInTheDocument()
    expect(screen.queryByTestId('error-state')).not.toBeInTheDocument()
  }

  async function expectSelectionCleared() {
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2))
    await screen.findByText('Login')
    for (const box of screen.queryAllByRole('checkbox')) expect(box).not.toBeChecked()
  }

  it('a failed Duplicate reports in a toast and keeps the list', async () => {
    vi.mocked(cloneRegression).mockRejectedValue(new Error('The disk is full'))
    await rowMenu('Duplicate')

    await expectToast('Duplicate Failed', 'The disk is full')
  })

  it('a failed Delete reports in a toast and keeps the list', async () => {
    vi.mocked(deleteRegression).mockRejectedValue(new Error('The disk is full'))
    const user = await rowMenu('Delete')
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))

    await expectToast('Delete Failed', 'The disk is full')
  })

  it('a list that cannot be read after a Delete that landed is a page load failure, not Delete Failed', async () => {
    vi.mocked(deleteRegression).mockResolvedValue(undefined)
    const user = await rowMenu('Delete')
    mockList.mockRejectedValue(new Error('Regressions unavailable'))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))

    expect(await screen.findByTestId('error-state')).toBeInTheDocument()
    expect(screen.queryByText('Delete Failed')).not.toBeInTheDocument()
  })

  it('a bulk Delete names each refused Regression once, by reason, and clears the selection', async () => {
    vi.mocked(batchDeleteRegressions).mockResolvedValue({
      deleted: ['reg-1'],
      failed: [
        { index: 1, error: running('reg-2') },
        { index: 2, error: running('reg-3') },
      ],
    })
    await confirmBulkDelete()

    await expectToast('Delete Failed', '1 of 3 regressions were deleted. Not deleted: "Login", "Checkout" (running or paused).')
    await expectSelectionCleared()
  })

  it('a bulk Delete refused for several reasons gives each its names', async () => {
    vi.mocked(batchDeleteRegressions).mockResolvedValue({
      deleted: ['reg-1'],
      failed: [
        { index: 1, error: running('reg-2') },
        { index: 2, error: "Regression with ID 'reg-3' not found" },
      ],
    })
    await confirmBulkDelete()

    await expectToast(
      'Delete Failed',
      '1 of 3 regressions were deleted. Not deleted: "Login" (running or paused), "Checkout" (not found).',
    )
  })

  it('a bulk Delete that refused every Regression says 0 landed', async () => {
    vi.mocked(batchDeleteRegressions).mockResolvedValue({
      deleted: [],
      failed: ['reg-1', 'reg-2', 'reg-3'].map((id, index) => ({ index, error: running(id) })),
    })
    await confirmBulkDelete()

    await expectToast(
      'Delete Failed',
      '0 of 3 regressions were deleted. Not deleted: "Nightly", "Login", "Checkout" (running or paused).',
    )
  })

  it('a bulk Duplicate names the refused Regression with the reason of the server, without its final period', async () => {
    vi.mocked(batchCloneRegressions).mockResolvedValue({
      cloned: [
        { original_id: 'reg-1', cloned_id: 'copy-1' },
        { original_id: 'reg-3', cloned_id: 'copy-3' },
      ],
      failed: [{ index: 1, error: 'The disk is full.' }],
    })
    await bulkMenu('bulk-action-duplicate')

    await expectToast('Duplicate Failed', '2 of 3 regressions were duplicated. Not duplicated: "Login" (The disk is full).')
    await expectSelectionCleared()
  })

  it('a bulk Duplicate that never reached the server reports the reason and keeps the list', async () => {
    vi.mocked(batchCloneRegressions).mockRejectedValue(new Error('Network down'))
    await bulkMenu('bulk-action-duplicate')
    await expectToast('Duplicate Failed', 'Network down')
  })
})

describe('RegressionsListContainer - links and the address (REQ-5.2.1.5, REQ-5.2.1.50)', () => {
  it('the name and Edit are links to the page of the Regression', async () => {
    const user = userEvent.setup()
    const { router } = renderContainer()
    expect(await screen.findByText('Nightly')).toBeInTheDocument()

    const name = screen.getByRole('link', { name: 'Nightly' })
    expect(name).toHaveAttribute('href', '/regressions/reg-1/edit')
    await user.click(within(screen.getByRole('row', { name: /Nightly/ })).getByTestId('row-actions-menu'))
    expect(await screen.findByRole('menuitem', { name: 'Edit' })).toHaveAttribute('href', '/regressions/reg-1/edit')
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('link', { name: 'Nightly' }))
    expect(router.state.location.pathname).toBe('/regressions/reg-1/edit')
  })

  it('a finished search is one step; Back reads the list as it was', async () => {
    const user = userEvent.setup()
    const { router } = renderContainer('/regressions?status=failed')
    await screen.findByText('Nightly')
    await user.type(screen.getByRole('searchbox'), 'log')
    await waitFor(() => expect(query(router).get('search')).toBe('log'))
    expect(query(router).get('status')).toBe('failed')
    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'log' })))

    await step(router, -1)

    expect(address(router)).toBe('/regressions?status=failed')
    await waitFor(() =>
      expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ search: undefined, status: ['failed'] })),
    )
    await waitFor(() => expect(screen.getByRole('searchbox')).toHaveValue(''))
  })

  it('offers the six statuses in the Status filter (REQ-5.2.1.36, REQ-5.2.1.37)', async () => {
    const user = userEvent.setup()
    renderContainer()
    await screen.findByText('Nightly')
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

  it('a Regression whose last run was skipped reads Skipped', async () => {
    mockList.mockResolvedValue({ ...listOk(), data: [{ ...REGRESSION, status: 'skipped' }] } as never)
    renderContainer()

    expect(await screen.findByText('Skipped')).toBeInTheDocument()
  })
})
