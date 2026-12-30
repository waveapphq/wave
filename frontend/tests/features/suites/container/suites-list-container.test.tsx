/**
 * SuitesListContainer load outcomes: the suite list is the only primary read.
 * A failed tag read blocks the page; a failed suite list read owns the page on
 * its own and the two states never render together.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

vi.mock('@/features/suites/api/crud', () => ({
  fetchSuitesList: vi.fn(),
  fetchSuitesTags: vi.fn(),
  fetchSuiteTests: vi.fn(),
  transformApiSuiteList: vi.fn((suite) => suite),
  deleteSuite: vi.fn(),
  cloneSuite: vi.fn(),
  batchDeleteSuites: vi.fn(),
  batchCloneSuites: vi.fn(),
  createSuite: vi.fn(),
}))

vi.mock('@/features/suites/api/export-import', () => ({
  validateSuiteImport: vi.fn(),
  importSuites: vi.fn(),
  exportSuite: vi.fn(),
  exportSuites: vi.fn(),
}))

vi.mock('@/features/settings/api/environments/crud', () => ({
  fetchEnvironmentNames: vi.fn().mockResolvedValue([]),
}))

import {
  batchCloneSuites,
  batchDeleteSuites,
  cloneSuite,
  createSuite,
  deleteSuite,
  fetchSuitesList,
  fetchSuitesTags,
  fetchSuiteTests,
} from '@/features/suites/api/crud'
import { fetchEnvironmentNames } from '@/features/settings/api/environments/crud'
import { SuitesListContainer } from '@/features/suites/container/container'
import { ToastContainer, ToastProvider } from '@/components/ui/toast'
import { usePageBlockStore } from '@/stores/page-block-store'
import { address, query, step } from '../../../utils/address-router'
import { clickAndCatch, whileDialogsFade } from '../../../utils/confirm-dialog-press'

const mockList = vi.mocked(fetchSuitesList)
const mockTags = vi.mocked(fetchSuitesTags)
const mockEnvironmentNames = vi.mocked(fetchEnvironmentNames)

const SUITE = {
  id: 'suite-1',
  name: 'Smoke',
  description: '',
  tags: [],
  status: 'passed',
  testsCount: 1,
  lastRun: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}

function listOk() {
  return {
    success: true,
    data: [SUITE],
    pagination: { page: 1, per_page: 25, total: 1, total_pages: 1 },
  }
}

function tagFailure(message: string) {
  return Object.assign(new Error(message), {
    method: 'GET',
    path: '/suites/tags',
    status: 500,
    statusText: 'Internal Server Error',
  })
}

function renderContainer(initialEntry = '/suites') {
  const router = createMemoryRouter(
    [
      { path: '/suites', element: <SuitesListContainer /> },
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
  mockList.mockResolvedValue(listOk() as unknown as Awaited<ReturnType<typeof fetchSuitesList>>)
  mockTags.mockResolvedValue(['smoke'])
  mockEnvironmentNames.mockResolvedValue([])
})

describe('SuitesListContainer - Run on a Suite that was deleted elsewhere (REQ-5.2.1.28)', () => {
  it('says so, and Back to Suites reads the list again', async () => {
    vi.mocked(fetchSuiteTests).mockRejectedValue(Object.assign(new Error('Suite not found'), { status: 404, type: 'not_found' }))
    const user = userEvent.setup()
    const { router } = renderContainer()
    const row = (await screen.findByText('Smoke')).closest('tr')!
    const reads = mockList.mock.calls.length
    await user.click(within(row).getByTestId('row-action-run'))
    await waitFor(() => expect(fetchSuiteTests).toHaveBeenCalledTimes(1))

    const window = await screen.findByRole('alertdialog', { name: 'No Longer Available' })
    expect(window).toHaveAccessibleDescription('Suite "Smoke" was deleted.')
    await user.click(within(window).getByRole('button', { name: 'Back to Suites' }))

    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(reads + 1))
    expect(router.state.location.pathname).toBe('/suites')
    expect(window).not.toBeInTheDocument()
  })
})

describe('SuitesListContainer', () => {
  it('blocks the page when only the tag read fails', async () => {
    mockTags.mockRejectedValue(tagFailure('Tags unavailable'))

    renderContainer()

    await waitFor(() => expect(usePageBlockStore.getState().block).not.toBeNull())
    expect(usePageBlockStore.getState().block?.title).toBe('Could not load tags')
    expect(screen.queryByTestId('error-state')).not.toBeInTheDocument()
  })

  it('shows only the full-page error state when both reads fail', async () => {
    mockList.mockRejectedValue(new Error('Suites unavailable'))
    mockTags.mockRejectedValue(tagFailure('Tags unavailable'))

    renderContainer()

    await waitFor(() => expect(screen.getByTestId('error-state')).toBeInTheDocument())
    await waitFor(() => expect(mockTags).toHaveBeenCalled())
    expect(usePageBlockStore.getState().block).toBeNull()
  })

  it('holds the environments read back while the page shows its own error state', async () => {
    mockList.mockRejectedValue(new Error('Suites unavailable'))
    mockEnvironmentNames.mockRejectedValue(new Error('Environment registry unavailable'))

    renderContainer()

    await waitFor(() => expect(screen.getByTestId('error-state')).toBeInTheDocument())
    await waitFor(() => expect(mockEnvironmentNames).toHaveBeenCalled())
    expect(usePageBlockStore.getState().block).toBeNull()
  })

  it('reads the environments once for the page and its run dialog', async () => {
    renderContainer()

    expect(await screen.findByText('Smoke')).toBeInTheDocument()
    await waitFor(() => expect(mockEnvironmentNames).toHaveBeenCalled())
    expect(mockEnvironmentNames).toHaveBeenCalledTimes(1)
  })
})

describe('SuitesListContainer - create', () => {
  async function openCreate() {
    const user = userEvent.setup()
    const { router } = renderContainer()
    await screen.findByText('Smoke')
    await user.click(screen.getByRole('button', { name: 'New Suite' }))
    const dialog = await screen.findByTestId('suite-create-modal')
    await user.type(within(dialog).getByTestId('suite-name-input'), 'Release')
    return { user, router, dialog }
  }

  it('Create goes to the new suite', async () => {
    vi.mocked(createSuite).mockResolvedValue({ id: 'suite-new' } as Awaited<ReturnType<typeof createSuite>>)
    const { user, router, dialog } = await openCreate()

    await user.click(within(dialog).getByTestId('suite-create-submit'))

    await waitFor(() => expect(router.state.location.pathname).toBe('/suites/suite-new'))
    expect(createSuite).toHaveBeenCalledExactlyOnceWith({ name: 'Release', description: '', tags: [] })
  })

  it('shows the reason of a refused Create', async () => {
    vi.mocked(createSuite).mockRejectedValue(new Error('Name is taken'))
    const { user, dialog } = await openCreate()

    await user.click(within(dialog).getByTestId('suite-create-submit'))

    expect(await within(dialog).findByText('Name is taken')).toBeInTheDocument()
  })

  it('Cancel creates nothing', async () => {
    const { user, dialog } = await openCreate()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByTestId('suite-create-modal')).not.toBeInTheDocument())
    expect(createSuite).not.toHaveBeenCalled()
  })
})

describe('SuitesListContainer - a second press on a delete confirmation that fades', () => {
  it('a second confirm with no suite queued deletes once', async () => {
    vi.mocked(deleteSuite).mockResolvedValue(undefined)
    const user = userEvent.setup()
    await whileDialogsFade(async () => {
      renderContainer()
      await screen.findByText('Smoke')
      await user.click(within(screen.getByRole('row', { name: /Smoke/ })).getByTestId('row-actions-menu'))
      await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
      const dialog = await screen.findByRole('alertdialog')
      expect(within(dialog).getByText('Delete "Smoke"?')).toBeInTheDocument()
      const confirm = within(dialog).getByRole('button', { name: 'Delete' })

      expect(clickAndCatch(confirm)).toEqual([])
      expect(confirm).toBeInTheDocument()
      expect(clickAndCatch(confirm)).toEqual([])

      await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2))
      expect(deleteSuite).toHaveBeenCalledExactlyOnceWith('suite-1')
    })
  })

  it('a second bulk confirm with nothing selected deletes once', async () => {
    vi.mocked(batchDeleteSuites).mockResolvedValue({ deleted: ['suite-1'], failed: [] })
    const user = userEvent.setup()
    await whileDialogsFade(async () => {
      renderContainer()
      await screen.findByText('Smoke')
      await user.click(screen.getByRole('button', { name: /mass action/i }))
      await user.click(within(screen.getByRole('row', { name: /Smoke/ })).getByRole('checkbox'))
      await user.click(screen.getByTestId('selection-counter'))
      await user.click(await screen.findByTestId('bulk-action-delete'))
      const confirm = within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete All' })

      expect(clickAndCatch(confirm)).toEqual([])
      await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2))
      await act(async () => {})
      expect(confirm).toBeInTheDocument()
      expect(clickAndCatch(confirm)).toEqual([])

      expect(batchDeleteSuites).toHaveBeenCalledExactlyOnceWith(['suite-1'])
    })
  })
})


describe('SuitesListContainer - a delete refused while the suite runs', () => {
  it('shows the conflict toast only, and the list stays', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(deleteSuite).mockRejectedValue(
      Object.assign(new Error('Suite has active executions'), {
        status: 409,
        code: 'CONFLICT',
        details: { execution_ids: ['exec-9'] },
      })
    )
    const user = userEvent.setup()
    renderContainer()
    await user.click(within(await screen.findByRole('row', { name: /Smoke/ })).getByTestId('row-actions-menu'))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))

    expect(await screen.findByText('Execution exec-9 is still running. Stop it and try again.')).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Smoke/ })).toBeInTheDocument()
    expect(screen.queryByText('Suite has active executions')).not.toBeInTheDocument()
    expect(consoleError).not.toHaveBeenCalled()
  })
})

describe('SuitesListContainer - live refresh every 5 s (REQ-5.2.1.35)', () => {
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
    await screen.findByText('Smoke')
    expect(mockList).toHaveBeenCalledTimes(1)

    await tick(5000)

    expect(mockList).toHaveBeenCalledTimes(2)
    expect(mockList).toHaveBeenLastCalledWith(mockList.mock.calls[0][0])
  })

  it('a slow re-read with no change keeps the same row on screen and shows no loading state', async () => {
    renderContainer()
    await screen.findByText('Smoke')
    const row = rowOf('Smoke')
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
    expect(rowOf('Smoke')).toBe(row)
  })

  it('an open row menu stays open across a re-read', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderContainer()
    await screen.findByText('Smoke')
    await user.click(within(rowOf('Smoke')).getByRole('button', { name: 'More actions for Smoke' }))
    expect(await screen.findByRole('menu')).toBeInTheDocument()

    await tick(5000)

    expect(mockList).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('a failed first read stops the re-reads', async () => {
    mockList.mockRejectedValue(new Error('Suites unavailable'))
    renderContainer()
    expect(await screen.findByTestId('error-state')).toBeInTheDocument()
    expect(mockList).toHaveBeenCalledTimes(1)

    await tick(15000)

    expect(mockList).toHaveBeenCalledTimes(1)
  })

  it('drops a re-read still in flight when the search changes, so old rows never replace the new ones', async () => {
    renderContainer()
    await screen.findByText('Smoke')
    let answerOld: (value: ReturnType<typeof listOk>) => void = () => {}
    mockList.mockReturnValueOnce(new Promise((resolve) => { answerOld = resolve }) as never)
    const searched = { ...listOk(), data: [{ ...SUITE, id: 'suite-2', name: 'Release' }] }
    mockList.mockResolvedValue(searched as unknown as Awaited<ReturnType<typeof fetchSuitesList>>)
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
    expect(screen.queryByText('Smoke')).not.toBeInTheDocument()
  })

  it('a failed re-read keeps the last rows on screen', async () => {
    renderContainer()
    await screen.findByText('Smoke')
    const row = rowOf('Smoke')
    mockList.mockRejectedValueOnce(new Error('Suites unavailable'))

    await tick(5000)

    expect(mockList).toHaveBeenCalledTimes(2)
    expect(rowOf('Smoke')).toBe(row)
    expect(screen.queryByTestId('error-state')).not.toBeInTheDocument()
  })
})


describe('SuitesListContainer - failed and refused actions (REQ-5.2.1.19, REQ-5.2.1.35)', () => {
  const ROWS = [
    SUITE,
    { ...SUITE, id: 'suite-2', name: 'Login' },
    { ...SUITE, id: 'suite-3', name: 'Checkout' },
  ]
  const running = (id: string) => `Cannot delete suite '${id}': execution is running or paused`

  beforeEach(() => {
    mockList.mockResolvedValue({
      ...listOk(),
      data: ROWS,
      pagination: { page: 1, per_page: 25, total: 3, total_pages: 1 },
    } as unknown as Awaited<ReturnType<typeof fetchSuitesList>>)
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
    vi.mocked(cloneSuite).mockRejectedValue(new Error('The disk is full'))
    await rowMenu('Duplicate')

    await expectToast('Duplicate Failed', 'The disk is full')
  })

  it('a failed Delete reports in a toast and keeps the list', async () => {
    vi.mocked(deleteSuite).mockRejectedValue(new Error('The disk is full'))
    const user = await rowMenu('Delete')
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))

    await expectToast('Delete Failed', 'The disk is full')
  })

  it('a list that cannot be read after a Delete that landed is a page load failure, not Delete Failed', async () => {
    vi.mocked(deleteSuite).mockResolvedValue(undefined)
    const user = await rowMenu('Delete')
    mockList.mockRejectedValue(new Error('Suites unavailable'))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))

    expect(await screen.findByTestId('error-state')).toBeInTheDocument()
    expect(screen.queryByText('Delete Failed')).not.toBeInTheDocument()
  })

  it('a bulk Delete names each refused Suite once, by reason, and clears the selection', async () => {
    vi.mocked(batchDeleteSuites).mockResolvedValue({
      deleted: ['suite-1'],
      failed: [
        { index: 1, error: running('suite-2') },
        { index: 2, error: running('suite-3') },
      ],
    })
    await confirmBulkDelete()

    await expectToast('Delete Failed', '1 of 3 suites were deleted. Not deleted: "Login", "Checkout" (running or paused).')
    await expectSelectionCleared()
  })

  it('a bulk Delete refused for several reasons gives each its names', async () => {
    vi.mocked(batchDeleteSuites).mockResolvedValue({
      deleted: ['suite-1'],
      failed: [
        { index: 1, error: running('suite-2') },
        { index: 2, error: "Suite with ID 'suite-3' not found" },
      ],
    })
    await confirmBulkDelete()

    await expectToast(
      'Delete Failed',
      '1 of 3 suites were deleted. Not deleted: "Login" (running or paused), "Checkout" (not found).',
    )
  })

  it('a bulk Delete that refused every Suite says 0 landed', async () => {
    vi.mocked(batchDeleteSuites).mockResolvedValue({
      deleted: [],
      failed: ['suite-1', 'suite-2', 'suite-3'].map((id, index) => ({ index, error: running(id) })),
    })
    await confirmBulkDelete()

    await expectToast(
      'Delete Failed',
      '0 of 3 suites were deleted. Not deleted: "Smoke", "Login", "Checkout" (running or paused).',
    )
  })

  it('a bulk Duplicate names the refused Suite with the reason of the server, without its final period', async () => {
    vi.mocked(batchCloneSuites).mockResolvedValue({
      cloned: [
        { original_id: 'suite-1', cloned_id: 'copy-1' },
        { original_id: 'suite-3', cloned_id: 'copy-3' },
      ],
      failed: [{ index: 1, error: 'The disk is full.' }],
    })
    await bulkMenu('bulk-action-duplicate')

    await expectToast('Duplicate Failed', '2 of 3 suites were duplicated. Not duplicated: "Login" (The disk is full).')
    await expectSelectionCleared()
  })

  it('a bulk Duplicate that never reached the server reports the reason and keeps the list', async () => {
    vi.mocked(batchCloneSuites).mockRejectedValue(new Error('Network down'))
    await bulkMenu('bulk-action-duplicate')
    await expectToast('Duplicate Failed', 'Network down')
  })
})

describe('SuitesListContainer - links and the address (REQ-5.2.1.5, REQ-5.2.1.50)', () => {
  it('the name and Edit are links to the page of the Suite', async () => {
    const user = userEvent.setup()
    const { router } = renderContainer()
    expect(await screen.findByText('Smoke')).toBeInTheDocument()

    const name = screen.getByRole('link', { name: 'Smoke' })
    expect(name).toHaveAttribute('href', '/suites/suite-1')
    await user.click(within(screen.getByRole('row', { name: /Smoke/ })).getByTestId('row-actions-menu'))
    expect(await screen.findByRole('menuitem', { name: 'Edit' })).toHaveAttribute('href', '/suites/suite-1')
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('link', { name: 'Smoke' }))
    expect(router.state.location.pathname).toBe('/suites/suite-1')
  })

  it('a finished search is one step; Back reads the list as it was', async () => {
    const user = userEvent.setup()
    const { router } = renderContainer('/suites?status=failed')
    await screen.findByText('Smoke')
    await user.type(screen.getByRole('searchbox'), 'log')
    await waitFor(() => expect(query(router).get('search')).toBe('log'))
    expect(query(router).get('status')).toBe('failed')
    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'log' })))

    await step(router, -1)

    expect(address(router)).toBe('/suites?status=failed')
    await waitFor(() =>
      expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ search: undefined, status: ['failed'] })),
    )
    await waitFor(() => expect(screen.getByRole('searchbox')).toHaveValue(''))
  })

  it('offers the six statuses in the Status filter (REQ-5.2.1.36, REQ-5.2.1.37)', async () => {
    const user = userEvent.setup()
    renderContainer()
    await screen.findByText('Smoke')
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

  it('a Suite whose last run was skipped reads Skipped', async () => {
    mockList.mockResolvedValue({ ...listOk(), data: [{ ...SUITE, status: 'skipped' }] } as never)
    renderContainer()

    expect(await screen.findByText('Skipped')).toBeInTheDocument()
  })
})
