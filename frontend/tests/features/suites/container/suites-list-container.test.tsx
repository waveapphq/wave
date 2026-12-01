/**
 * SuitesListContainer load outcomes: the suite list is the only primary read.
 * A failed tag read blocks the page; a failed suite list read owns the page on
 * its own and the two states never render together.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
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
  batchDeleteSuites,
  createSuite,
  deleteSuite,
  fetchSuitesList,
  fetchSuitesTags,
} from '@/features/suites/api/crud'
import { fetchEnvironmentNames } from '@/features/settings/api/environments/crud'
import { SuitesListContainer } from '@/features/suites/container/container'
import { ToastProvider } from '@/components/ui/toast'
import { usePageBlockStore } from '@/stores/page-block-store'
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

function renderContainer() {
  const router = createMemoryRouter(
    [
      { path: '/suites', element: <SuitesListContainer /> },
      { path: '*', element: <div data-testid="another-page" /> },
    ],
    { initialEntries: ['/suites'] }
  )
  const view = render(
    <ToastProvider>
      <RouterProvider router={router} />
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
