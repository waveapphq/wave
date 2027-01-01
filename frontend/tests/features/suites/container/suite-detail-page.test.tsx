/**
 * Suite Detail Page Tests
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
import type { SuiteDetail, SuiteTestEntry } from '@/features/suites/api/types'
import { ToastProvider, ToastContainer } from '@/components/ui/toast'

// The real drag context runs; its handlers are kept for the drag tests, since jsdom has no pointer layout.
const dragContext = vi.hoisted(() => ({ props: null as null | import('@dnd-kit/core').DndContextProps }))
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>()
  return {
    ...actual,
    DndContext: (props: import('@dnd-kit/core').DndContextProps) => {
      dragContext.props = props
      return <actual.DndContext {...props} />
    },
  }
})

// Mock the suite API module
vi.mock('@/features/suites/api/crud', () => ({
  fetchSuiteDetail: vi.fn(),
  fetchSuitesTags: vi.fn(),
  fetchSuiteTests: vi.fn().mockResolvedValue([]),
  updateSuite: vi.fn(),
  deleteSuite: vi.fn(),
}))

// Mock the tests API module (used by EntityPickerModal)
vi.mock('@/features/tests/api/crud', () => ({
  fetchTests: vi.fn(),
  fetchTestsTags: vi.fn(),
  transformApiTest: vi.fn(),
}))

const useEnvironmentsMock = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/use-environments', () => ({
  useEnvironments: (primary?: unknown) => {
    useEnvironmentsMock(primary)
    return {
      environments: [{ id: 'env-1', name: 'Development' }],
      readLatest: async () => [{ id: 'env-1', name: 'Development' }],
      loading: false,
      error: null,
    }
  },
}))

vi.mock('@/features/executions/api/executions', () => ({
  startExecution: vi.fn(),
  checkExecution: vi.fn(async () => undefined),
  fetchRunInProgress: vi.fn(async () => false),
}))

vi.mock('@/features/regressions/api/crud', () => ({
  fetchRegressionDetail: vi.fn(),
}))

vi.mock('@/features/suites/api/export-import', () => ({
  exportSuite: vi.fn(),
}))

// The injected workbench value cell, mocked to surface the structured value
// it receives (the JSON-string edge parse) without the heavy CodeMirror sheet.
vi.mock('@/features/workbench/common/variables/variable-value-cell', () => ({
  VariableValueCell: ({ type, value }: { type: string; value: unknown }) => (
    <div data-testid="mock-value-cell" data-type={type} data-value={JSON.stringify(value)} />
  ),
}))

import { SuiteDetailPage } from '@/features/suites/container/suite-detail-page'

import {
  fetchSuiteDetail,
  fetchSuitesTags,
  fetchSuiteTests,
  updateSuite,
  deleteSuite,
} from '@/features/suites/api/crud'
import { fetchRegressionDetail } from '@/features/regressions/api/crud'
import { exportSuite } from '@/features/suites/api/export-import'
import { usePageBlockStore } from '@/stores/page-block-store'
import { expectBusyButton, expectRestingButton } from '../../../utils/busy-button'
import { address, query, step } from '../../../utils/address-router'

const mockFetchSuiteDetail = vi.mocked(fetchSuiteDetail)
const mockFetchSuitesTags = vi.mocked(fetchSuitesTags)
const mockUpdateSuite = vi.mocked(updateSuite)
const mockFetchRegressionDetail = vi.mocked(fetchRegressionDetail)
const mockDeleteSuite = vi.mocked(deleteSuite)

const mockSuite: SuiteDetail = {
  id: 'suite-1',
  name: 'Test Suite',
  description: 'A description',
  version: '1.0.0',
  createdAt: '2026-03-01T00:00:00Z',
  updatedAt: '2026-03-02T00:00:00Z',
  testIds: ['t1', 't2'],
  testsCount: 2,
  status: 'passed',
  lastRun: '2026-03-02T12:00:00Z',
  tags: ['smoke'],
  variables: {
    base_url: { type: 'string', value: 'http://localhost', secret: false },
  },
}

const mockTests: SuiteTestEntry[] = [
  { id: 't1', name: 'Login Test', status: 'passed', lastRun: '2026-03-02T12:00:00Z', tags: ['smoke'], createdAt: '2026-03-01T00:00:00Z', updatedAt: '2026-03-02T00:00:00Z' },
  { id: 't2', name: 'Logout Test', status: 'failed', lastRun: '2026-03-01T10:00:00Z', tags: [], createdAt: '2026-03-01T00:00:00Z', updatedAt: '2026-03-01T00:00:00Z' },
]

type AddressRouter = ReturnType<typeof createMemoryRouter>

function renderWithRoute(entry: string) {
  const router = createMemoryRouter(
    [
      { path: '/suites/:suiteId', element: <SuiteDetailPage /> },
      { path: '/suites', element: <div data-testid="suites-list">Suites List</div> },
      { path: '/regressions/:regressionId', element: <div data-testid="regression-page" /> },
      { path: '/workbench', element: <div data-testid="test-edit">Test Edit</div> },
      { path: '/dashboard', element: <div data-testid="dashboard" /> },
    ],
    { initialEntries: ['/suites', entry] },
  )
  const view = render(
    <ToastProvider>
      <RouterProvider router={router} />
      <ToastContainer />
    </ToastProvider>
  )
  return { ...view, router }
}

function renderWithRouter(suiteId = 'suite-1') {
  return renderWithRoute(`/suites/${suiteId}`)
}


/** A save test changes the variables first: nothing changed anywhere keeps Save disabled. */
function renameFirstVariable() {
  fireEvent.change(screen.getAllByTestId('variable-name-input')[0], { target: { value: 'renamed_variable' } })
}

describe('SuiteDetailPage', () => {
  beforeEach(() => {
    mockFetchSuiteDetail.mockResolvedValue({ suite: mockSuite, tests: mockTests })
    mockFetchSuitesTags.mockResolvedValue(['smoke', 'api', 'regression'])
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows loading state initially', () => {
    mockFetchSuiteDetail.mockReturnValue(new Promise(() => {}))
    mockFetchSuitesTags.mockReturnValue(new Promise(() => {}))

    renderWithRouter()
    expect(screen.getByTestId('suite-detail-loading')).toBeInTheDocument()
  })

  it('fetches and displays suite data', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })

    expect(screen.getByText('Test Suite')).toBeInTheDocument()
    expect(screen.getByText('Login Test')).toBeInTheDocument()
    expect(screen.getByText('Logout Test')).toBeInTheDocument()
  })

  it('shows error state on fetch failure', async () => {
    mockFetchSuiteDetail.mockRejectedValue(new Error('Network error'))

    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-error')).toBeInTheDocument()
    })
    expect(screen.getByText('Network error')).toBeInTheDocument()
    expect(screen.getByText('Try Again')).toBeInTheDocument()
  })

  it('reaches the error state without waiting for the tag read', async () => {
    let releaseTags: (tags: string[]) => void = () => {}
    mockFetchSuiteDetail.mockRejectedValue(new Error('Network error'))
    mockFetchSuitesTags.mockReturnValue(
      new Promise<string[]>((resolve) => {
        releaseTags = resolve
      })
    )

    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-error')).toBeInTheDocument()
    })

    await act(async () => {
      releaseTags(['smoke'])
    })
  })

  it('retries on error', async () => {
    mockFetchSuiteDetail.mockRejectedValueOnce(new Error('Network error'))

    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByText('Try Again')).toBeInTheDocument()
    })

    mockFetchSuiteDetail.mockResolvedValue({ suite: mockSuite, tests: mockTests })

    await act(async () => {
      fireEvent.click(screen.getByText('Try Again'))
    })

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })
  })

  it('toggles sidebar visibility', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })

    // Sidebar should be open by default
    expect(screen.getByTestId('suite-metadata-sidebar')).toBeInTheDocument()
    // Header toggle should be hidden when sidebar is open
    expect(screen.queryByTestId('sidebar-toggle-btn')).not.toBeInTheDocument()

    // Click bottom collapse button inside sidebar
    fireEvent.click(screen.getByTestId('sidebar-collapse-btn'))

    // Sidebar should be hidden
    expect(screen.queryByTestId('suite-metadata-sidebar')).not.toBeInTheDocument()
    // Header toggle should now be visible
    expect(screen.getByTestId('sidebar-toggle-btn')).toBeInTheDocument()

    // Click header toggle to expand
    fireEvent.click(screen.getByTestId('sidebar-toggle-btn'))

    // Sidebar should be visible again
    expect(screen.getByTestId('suite-metadata-sidebar')).toBeInTheDocument()
  })

  it('opens the delete confirmation dialog when the delete button is clicked', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })

    expect(screen.queryByTestId('delete-confirmation-dialog')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('suite-delete-btn'))

    expect(screen.getByTestId('delete-confirmation-dialog')).toBeInTheDocument()
  })

  it('opens edit details dialog when edit button is clicked', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-btn')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByTestId('edit-details-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-dialog')).toBeInTheDocument()
    })
    expect(screen.getByTestId('edit-details-name')).toHaveValue('Test Suite')
  })

  it('saves details from edit dialog', async () => {
    mockUpdateSuite.mockResolvedValue(mockSuite)

    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-btn')).toBeInTheDocument()
    })

    // Open edit details dialog
    fireEvent.click(screen.getByTestId('edit-details-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-name')).toBeInTheDocument()
    })

    // Edit name
    fireEvent.change(screen.getByTestId('edit-details-name'), {
      target: { value: 'Updated Suite' },
    })

    // Save
    await act(async () => {
      fireEvent.click(screen.getByTestId('edit-dialog-save'))
    })

    await waitFor(() => {
      expect(mockUpdateSuite).toHaveBeenCalledWith('suite-1', expect.objectContaining({
        name: 'Updated Suite',
      }))
    })
  })

  it('opens edit variables dialog when edit button is clicked', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('edit-variables-btn')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByTestId('edit-variables-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('edit-variables-dialog')).toBeInTheDocument()
    })
    expect(screen.getByTestId('variable-editor')).toBeInTheDocument()
  })

  it('injects the shared value cell with the complex value adapted at the edge', async () => {
    mockFetchSuiteDetail.mockResolvedValue({
      suite: {
        ...mockSuite,
        // The backend round-trips an array variable VERBATIM as an actual array.
        variables: { cfg: { type: 'array', value: [1, 2, 3] as unknown as string, secret: false } },
      },
      tests: mockTests,
    })
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('edit-variables-btn')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByTestId('edit-variables-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('mock-value-cell')).toBeInTheDocument()
    })
    const cell = screen.getByTestId('mock-value-cell')
    expect(cell).toHaveAttribute('data-type', 'array')
    // The actual array reaches the cell structured (the edge adapts it).
    expect(cell).toHaveAttribute('data-value', '[1,2,3]')
  })

  it('navigates back to suites list', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('detail-back-btn')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByTestId('detail-back-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('suites-list')).toBeInTheDocument()
    })
  })

  it('renders sidebar and content areas', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-metadata-sidebar')).toBeInTheDocument()
    })
    expect(screen.getByTestId('suite-tests-table')).toBeInTheDocument()
  })

  it('the name and the pencil of a Test are links to it in the Workbench (REQ-5.2.1.5)', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })

    const href = '/workbench?editTest=t1&suiteId=suite-1'
    expect(screen.getAllByTestId('test-edit-btn')[0]).toHaveAttribute('href', href)
    expect(screen.getByRole('link', { name: 'Login Test' })).toHaveAttribute('href', href)
    fireEvent.click(screen.getAllByTestId('test-edit-btn')[0])

    await waitFor(() => {
      expect(screen.getByTestId('test-edit')).toBeInTheDocument()
    })
  })

  it('shows error in edit dialog when save fails', async () => {
    mockUpdateSuite.mockRejectedValue(new Error('Save failed'))

    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-btn')).toBeInTheDocument()
    })

    // Open edit dialog
    fireEvent.click(screen.getByTestId('edit-details-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-dialog')).toBeInTheDocument()
    })

    // Save
    await act(async () => {
      fireEvent.click(screen.getByTestId('edit-dialog-save'))
    })

    await waitFor(() => {
      expect(screen.getByText('Save failed')).toBeInTheDocument()
    })
  })

  it('shows unsaved changes dialog when canceling with dirty state', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-btn')).toBeInTheDocument()
    })

    // Open edit dialog
    fireEvent.click(screen.getByTestId('edit-details-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-name')).toBeInTheDocument()
    })

    // Make a change to make it dirty
    fireEvent.change(screen.getByTestId('edit-details-name'), {
      target: { value: 'Changed Name' },
    })

    // Click cancel
    fireEvent.click(screen.getByTestId('edit-dialog-cancel'))

    // Unsaved changes dialog should appear
    await waitFor(() => {
      expect(screen.getByTestId('unsaved-changes-dialog')).toBeInTheDocument()
    })
    expect(screen.getByTestId('unsaved-keep-editing')).toBeInTheDocument()
  })

  it('keeps editing when "Keep Editing" is clicked in unsaved dialog', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-btn')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByTestId('edit-details-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-name')).toBeInTheDocument()
    })

    // Make dirty
    fireEvent.change(screen.getByTestId('edit-details-name'), {
      target: { value: 'Changed' },
    })

    // Cancel
    fireEvent.click(screen.getByTestId('edit-dialog-cancel'))

    await waitFor(() => {
      expect(screen.getByTestId('unsaved-keep-editing')).toBeInTheDocument()
    })

    // Keep editing
    fireEvent.click(screen.getByTestId('unsaved-keep-editing'))

    // Should still be in edit dialog with changes preserved
    expect(screen.getByTestId('edit-details-dialog')).toBeInTheDocument()
    expect(screen.getByTestId('edit-details-name')).toHaveValue('Changed')
  })

  it('discards changes when "Close" is clicked in unsaved dialog', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-btn')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByTestId('edit-details-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-name')).toBeInTheDocument()
    })

    // Make dirty
    fireEvent.change(screen.getByTestId('edit-details-name'), {
      target: { value: 'Changed' },
    })

    // Cancel
    fireEvent.click(screen.getByTestId('edit-dialog-cancel'))

    await waitFor(() => {
      expect(screen.getByTestId('unsaved-discard')).toBeInTheDocument()
    })

    // Close
    fireEvent.click(screen.getByTestId('unsaved-discard'))

    // Dialog should close
    await waitFor(() => {
      expect(screen.queryByTestId('edit-details-dialog')).not.toBeInTheDocument()
    })
  })

  it('closes edit dialog without confirmation when not dirty', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-btn')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByTestId('edit-details-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-dialog')).toBeInTheDocument()
    })

    // Cancel without making changes
    fireEvent.click(screen.getByTestId('edit-dialog-cancel'))

    // Should close immediately, no confirmation
    await waitFor(() => {
      expect(screen.queryByTestId('edit-details-dialog')).not.toBeInTheDocument()
    })
    expect(screen.queryByTestId('unsaved-changes-dialog')).not.toBeInTheDocument()
  })

  it('saves variables from edit variables dialog', async () => {
    mockUpdateSuite.mockResolvedValue(mockSuite)

    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('edit-variables-btn')).toBeInTheDocument()
    })

    // Open edit variables dialog
    fireEvent.click(screen.getByTestId('edit-variables-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('edit-variables-dialog')).toBeInTheDocument()
    })

    // Save
    // Nothing changed anywhere keeps Save disabled.
    renameFirstVariable()

    await act(async () => {
      fireEvent.click(screen.getByTestId('edit-dialog-save'))
    })

    await waitFor(() => {
      expect(mockUpdateSuite).toHaveBeenCalledWith('suite-1', expect.objectContaining({
        variables: expect.any(Object),
      }))
    })
  })

  it('saves via Save in unsaved changes dialog', async () => {
    mockUpdateSuite.mockResolvedValue(mockSuite)

    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-btn')).toBeInTheDocument()
    })

    // Open edit dialog
    fireEvent.click(screen.getByTestId('edit-details-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-name')).toBeInTheDocument()
    })

    // Make dirty
    fireEvent.change(screen.getByTestId('edit-details-name'), {
      target: { value: 'Changed Name' },
    })

    // Cancel to trigger unsaved changes dialog
    fireEvent.click(screen.getByTestId('edit-dialog-cancel'))

    await waitFor(() => {
      expect(screen.getByTestId('unsaved-save-close')).toBeInTheDocument()
    })

    // Click Save
    await act(async () => {
      fireEvent.click(screen.getByTestId('unsaved-save-close'))
    })

    await waitFor(() => {
      expect(mockUpdateSuite).toHaveBeenCalled()
    })
  })

  it('shows error banner when reload fails after successful initial load', async () => {
    renderWithRouter()

    // Wait for initial load to succeed
    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })

    // Now make subsequent fetch fail
    mockFetchSuiteDetail.mockRejectedValue(new Error('Reload failed'))
    mockUpdateSuite.mockResolvedValue(mockSuite)

    // Open edit dialog, make a change, and save - save succeeds but reload fails
    fireEvent.click(screen.getByTestId('edit-details-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('edit-details-dialog')).toBeInTheDocument()
    })

    // Save triggers loadData which now fails
    await act(async () => {
      fireEvent.click(screen.getByTestId('edit-dialog-save'))
    })

    // Error banner shows on the main page (not blocking, suite already loaded)
    await waitFor(() => {
      expect(screen.getByText('Reload failed')).toBeInTheDocument()
    })
    // Suite page should still be visible (non-blocking error)
    expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
  })

  it('announces a failed reload after a save as an alert (REQ-5.2.1.22)', async () => {
    renderWithRouter()
    await screen.findByTestId('suite-detail-page')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    mockFetchSuiteDetail.mockRejectedValue(new Error('Reload failed'))
    mockUpdateSuite.mockResolvedValue(mockSuite)
    fireEvent.click(screen.getByTestId('edit-details-btn'))
    fireEvent.click(await screen.findByTestId('edit-dialog-save'))

    const line = await screen.findByText('Reload failed')
    expect(within(screen.getByTestId('suite-detail-page')).getByRole('alert')).toBe(line)
  })

  // =========================================================================
  // Test Edit Mode
  // =========================================================================

  it('shows "Edit Tests" button on loaded page', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })

    expect(screen.getByTestId('edit-tests-btn')).toBeInTheDocument()
    expect(screen.getByTestId('edit-tests-btn')).toHaveTextContent('Edit Tests')
  })

  it('entering edit mode shows Save/Cancel and hides Edit Tests', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('edit-tests-btn')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByTestId('edit-tests-btn'))

    expect(screen.getByTestId('save-tests-btn')).toBeInTheDocument()
    expect(screen.getByTestId('cancel-tests-btn')).toBeInTheDocument()
    expect(screen.queryByTestId('edit-tests-btn')).not.toBeInTheDocument()
  })

  it('entering edit mode shows grip handles', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })

    // No grip handles in detail mode
    expect(screen.queryByTestId('dnd-grip-handle')).not.toBeInTheDocument()

    // Enter edit mode
    fireEvent.click(screen.getByTestId('edit-tests-btn'))

    // Grip handles should appear
    expect(screen.getAllByTestId('dnd-grip-handle')).toHaveLength(2)
  })

  it('keeps the word Save beside its spinner while the tests are saved', async () => {
    mockUpdateSuite.mockReturnValue(new Promise(() => {}))
    renderWithRouter()
    fireEvent.click(await screen.findByTestId('edit-tests-btn'))
    expectRestingButton(screen.getByTestId('save-tests-btn'), 'Save')
    fireEvent.click(screen.getAllByTestId('test-exclude-btn')[0])

    fireEvent.click(screen.getByTestId('save-tests-btn'))

    await waitFor(() => expect(screen.getByTestId('save-tests-btn')).toBeDisabled())
    expectBusyButton(screen.getByTestId('save-tests-btn'), 'Save')
  })

  it('keeps the word Delete beside its spinner while the Suite is deleted', async () => {
    mockDeleteSuite.mockReturnValue(new Promise(() => {}))
    renderWithRouter()
    fireEvent.click(await screen.findByTestId('suite-delete-btn'))
    expectRestingButton(screen.getByTestId('delete-confirm-btn'), 'Delete')

    fireEvent.click(screen.getByTestId('delete-confirm-btn'))

    await waitFor(() => expect(screen.getByTestId('delete-confirm-btn')).toBeDisabled())
    expectBusyButton(screen.getByTestId('delete-confirm-btn'), 'Delete')
  })

  it('cancel exits edit mode without API call', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('edit-tests-btn')).toBeInTheDocument()
    })

    // Enter edit mode
    fireEvent.click(screen.getByTestId('edit-tests-btn'))
    expect(screen.getByTestId('save-tests-btn')).toBeInTheDocument()

    // Cancel
    fireEvent.click(screen.getByTestId('cancel-tests-btn'))

    // Should be back in detail mode
    expect(screen.getByTestId('edit-tests-btn')).toBeInTheDocument()
    expect(screen.queryByTestId('save-tests-btn')).not.toBeInTheDocument()

    // updateSuite should NOT have been called
    expect(mockUpdateSuite).not.toHaveBeenCalled()
  })

  it('excludes test in edit mode', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })

    // Enter edit mode
    fireEvent.click(screen.getByTestId('edit-tests-btn'))

    // Should have 2 test rows
    expect(screen.getAllByTestId('test-exclude-btn')).toHaveLength(2)

    // Exclude first test
    fireEvent.click(screen.getAllByTestId('test-exclude-btn')[0])

    // Should have 1 exclude button
    expect(screen.getAllByTestId('test-exclude-btn')).toHaveLength(1)
    expect(screen.getByText('Logout Test')).toBeInTheDocument()
    expect(screen.queryByText('Login Test')).not.toBeInTheDocument()
  })

  it('saves test edits and calls updateSuite with new test IDs', async () => {
    mockUpdateSuite.mockResolvedValue(mockSuite)

    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })

    // Enter edit mode
    fireEvent.click(screen.getByTestId('edit-tests-btn'))

    // Exclude first test
    fireEvent.click(screen.getAllByTestId('test-exclude-btn')[0])

    // Save
    await act(async () => {
      fireEvent.click(screen.getByTestId('save-tests-btn'))
    })

    await waitFor(() => {
      expect(mockUpdateSuite).toHaveBeenCalledWith('suite-1', {
        tests: ['t2'],
      })
    })

    // Should exit edit mode after save
    await waitFor(() => {
      expect(screen.getByTestId('edit-tests-btn')).toBeInTheDocument()
    })
  })

  it('reports a failed save in a toast and stays in edit mode with the edits (REQ-5.2.1.19)', async () => {
    mockUpdateSuite.mockRejectedValue(new Error('The disk is full'))

    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })

    // Enter edit mode
    fireEvent.click(screen.getByTestId('edit-tests-btn'))

    // Save (the button click triggers async work)
    fireEvent.click(screen.getByTestId('save-tests-btn'))

    // Error should be displayed after the rejected promise
    await waitFor(() => {
      expect(screen.getByText('Save Failed')).toBeInTheDocument()
    })
    expect(screen.getByText('The disk is full')).toBeInTheDocument()

    // Should still be in edit mode
    expect(screen.getByTestId('save-tests-btn')).toBeInTheDocument()
  })

  it('reloads data after successful save', async () => {
    mockUpdateSuite.mockResolvedValue(mockSuite)

    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })

    const initialCallCount = mockFetchSuiteDetail.mock.calls.length

    // Enter edit mode and save
    fireEvent.click(screen.getByTestId('edit-tests-btn'))

    await act(async () => {
      fireEvent.click(screen.getByTestId('save-tests-btn'))
    })

    await waitFor(() => {
      // fetchSuiteDetail should have been called again
      expect(mockFetchSuiteDetail.mock.calls.length).toBeGreaterThan(initialCallCount)
    })
  })

  it('shows Add Tests button in edit mode', async () => {
    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })

    // No Add Tests button in detail mode
    expect(screen.queryByTestId('add-tests-button')).not.toBeInTheDocument()

    // Enter edit mode
    fireEvent.click(screen.getByTestId('edit-tests-btn'))

    // Add Tests button should appear
    expect(screen.getByTestId('add-tests-button')).toBeInTheDocument()
  })

  it('opens test picker modal when Add Tests is clicked', async () => {
    // Mock the tests API for the picker modal
    const { fetchTests, fetchTestsTags } = await import('@/features/tests/api/crud')
    vi.mocked(fetchTests).mockResolvedValue({
      success: true,
      data: [],
      pagination: { total: 0, page: 1, per_page: 100, total_pages: 0 },
    })
    vi.mocked(fetchTestsTags).mockResolvedValue([])

    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })

    // Enter edit mode
    fireEvent.click(screen.getByTestId('edit-tests-btn'))

    // Click Add Tests
    fireEvent.click(screen.getByTestId('add-tests-button'))

    // Test picker modal should open
    await waitFor(() => {
      expect(screen.getByTestId('test-picker-modal')).toBeInTheDocument()
    })

    // Close the modal via its close (X) button
    const modal = screen.getByTestId('test-picker-modal')
    const closeBtn = modal.querySelector('button[class*="absolute"]')!
    fireEvent.click(closeBtn)

    // Modal should close
    await waitFor(() => {
      expect(screen.queryByTestId('test-picker-modal')).not.toBeInTheDocument()
    })
  })

  it('test picker forwards page=1 & per_page=25 to fetchTests and surfaces the total', async () => {
    const { fetchTests, fetchTestsTags, transformApiTest } = await import('@/features/tests/api/crud')
    vi.mocked(fetchTests).mockResolvedValue({
      success: true,
      data: [
        { id: 'pt1', name: 'Picker Test 1', version: '1.0.0', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', metadata: { status: 'passed', tags: ['smoke'] } },
        { id: 'pt2', name: 'Picker Test 2', version: '1.0.0', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', metadata: { status: 'failed', tags: [] } },
      ],
      pagination: { total: 60, page: 1, per_page: 25, total_pages: 3 },
    })
    vi.mocked(fetchTestsTags).mockResolvedValue([])
    vi.mocked(transformApiTest).mockImplementation((t) => ({
      id: t.id,
      name: t.name,
      suiteCount: 0,
      suiteIds: [],
      suiteNames: [],
      status: (t.metadata?.status ?? 'never_run') as ReturnType<typeof transformApiTest>['status'],
      lastRun: null,
      tags: t.metadata.tags ?? [],
      createdAt: null,
      updatedAt: null,
    }))

    renderWithRouter()

    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })

    // Enter edit mode and open the picker.
    fireEvent.click(screen.getByTestId('edit-tests-btn'))
    fireEvent.click(screen.getByTestId('add-tests-button'))

    await waitFor(() => {
      expect(screen.getByTestId('test-picker-modal')).toBeInTheDocument()
    })
    await waitFor(() => {
      expect(screen.getByText('Picker Test 1')).toBeInTheDocument()
    })

    // Paginated contract: 25 per page, page 1.
    expect(vi.mocked(fetchTests)).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, per_page: 25 }),
    )
    // The total (60) drives the refine nudge with the "tests" plural.
    expect(
      screen.getByText('60 tests - refine your search to narrow down'),
    ).toBeInTheDocument()
  })
})

describe('SuiteDetailPage - blocking reads', () => {
  beforeEach(() => {
    useEnvironmentsMock.mockClear()
    usePageBlockStore.setState({ block: null, retrying: false, retiredOwners: new Set() })
    mockFetchSuiteDetail.mockResolvedValue({ suite: mockSuite, tests: mockTests })
    mockFetchSuitesTags.mockResolvedValue(['smoke'])
    mockFetchRegressionDetail.mockResolvedValue({
      regression: { id: 'reg-9', name: 'Nightly' },
    } as never)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('blocks the page when the tag read fails instead of showing the error state', async () => {
    mockFetchSuitesTags.mockRejectedValue(new Error('Tags unavailable'))

    renderWithRouter()

    await waitFor(() => expect(usePageBlockStore.getState().block).not.toBeNull())
    expect(usePageBlockStore.getState().block?.title).toBe('Could not load tags')
    expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    expect(screen.queryByTestId('suite-detail-error')).not.toBeInTheDocument()
  })

  it('holds the environments read until the suite read has landed', async () => {
    renderWithRouter()

    expect(useEnvironmentsMock).toHaveBeenCalledWith('pending')
    await waitFor(() => expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument())
    expect(useEnvironmentsMock).toHaveBeenLastCalledWith('loaded')
  })

  it('tells the environments read the suite read failed', async () => {
    mockFetchSuiteDetail.mockRejectedValue(new Error('Network error'))

    renderWithRouter()

    await waitFor(() => expect(screen.getByTestId('suite-detail-error')).toBeInTheDocument())
    expect(useEnvironmentsMock).toHaveBeenLastCalledWith('failed')
  })

  it('blocks the page when the parent regression read fails', async () => {
    mockFetchRegressionDetail.mockRejectedValue(new Error('Regression unavailable'))

    renderWithRoute('/suites/suite-1?regressionId=reg-9')

    await waitFor(() => expect(usePageBlockStore.getState().block).not.toBeNull())
    expect(usePageBlockStore.getState().block?.title).toBe('Could not load parent regression')
  })

  it('names the parent regression in the breadcrumb when its read succeeds', async () => {
    renderWithRoute('/suites/suite-1?regressionId=reg-9')

    await waitFor(() => expect(screen.getByText('Nightly')).toBeInTheDocument())
    expect(usePageBlockStore.getState().block).toBeNull()
  })

  it('shows only the error state when the suite read and the tag read both fail', async () => {
    mockFetchSuiteDetail.mockRejectedValue(new Error('Network error'))
    mockFetchSuitesTags.mockRejectedValue(new Error('Tags unavailable'))

    renderWithRouter()

    await waitFor(() => expect(screen.getByTestId('suite-detail-error')).toBeInTheDocument())
    await waitFor(() => expect(mockFetchSuitesTags).toHaveBeenCalled())
    expect(usePageBlockStore.getState().block).toBeNull()
  })

  it('falls back to a generic message when the suite read failure is not an Error', async () => {
    mockFetchSuiteDetail.mockRejectedValue('weird failure')

    renderWithRouter()

    await waitFor(() => expect(screen.getByTestId('suite-detail-error')).toBeInTheDocument())
    expect(screen.getAllByText('Failed to load suite')).toHaveLength(2)
  })

  it('sits in the loading shell when the route carries no suite id', async () => {
    render(
      <ToastProvider>
        <RouterProvider router={createMemoryRouter([{ path: '/suites', element: <SuiteDetailPage /> }], { initialEntries: ['/suites'] })} />
      </ToastProvider>
    )

    await waitFor(() =>
      expect(screen.getByTestId('suite-detail-loading')).toBeInTheDocument()
    )
    expect(mockFetchSuiteDetail).not.toHaveBeenCalled()
    expect(mockFetchSuitesTags).not.toHaveBeenCalled()
  })

  it('lets a superseded parent regression read not overwrite the newer name', async () => {
    let resolveFirst!: (value: { regression: { id: string; name: string } }) => void
    mockFetchRegressionDetail
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveFirst = resolve as never
        }) as never,
      )
      .mockResolvedValueOnce({ regression: { id: 'reg-2', name: 'Second' } } as never)

    const router = createMemoryRouter(
      [{ path: '/suites/:suiteId', element: <SuiteDetailPage /> }],
      { initialEntries: ['/suites/suite-1?regressionId=reg-9'] },
    )
    render(
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    )
    await waitFor(() => expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument())

    await act(async () => {
      await router.navigate('/suites/suite-1?regressionId=reg-2')
    })
    await waitFor(() => expect(screen.getByText('Second')).toBeInTheDocument())

    await act(async () => {
      resolveFirst({ regression: { id: 'reg-9', name: 'First' } })
    })

    expect(screen.getByText('Second')).toBeInTheDocument()
    expect(screen.queryByText('First')).not.toBeInTheDocument()
  })

  it('reports the reason when the suite export fails', async () => {
    vi.mocked(exportSuite).mockRejectedValue(new Error('Export failed: Not Found'))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    renderWithRouter()
    await waitFor(() => expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument())

    fireEvent.click(screen.getByTestId('suite-export-btn'))
    fireEvent.click(await screen.findByTestId('export-button'))

    expect(await screen.findByText('Export failed: Not Found')).toBeInTheDocument()
    expect(consoleError).toHaveBeenCalledExactlyOnceWith(
      'Export failed:',
      expect.objectContaining({ message: 'Export failed: Not Found' })
    )
  })

  it('passes a non-Error export rejection through verbatim', async () => {
    vi.mocked(exportSuite).mockRejectedValue('not an error object')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    renderWithRouter()
    await waitFor(() => expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument())

    fireEvent.click(screen.getByTestId('suite-export-btn'))
    fireEvent.click(await screen.findByTestId('export-button'))

    expect(await screen.findByText('not an error object')).toBeInTheDocument()
    expect(screen.getByText('Export Failed')).toBeInTheDocument()
    expect(consoleError).toHaveBeenCalledExactlyOnceWith('Export failed:', 'not an error object')
  })

  // ==========================================================================
  // Delete confirmation
  // ==========================================================================

  async function openDeleteDialog(): Promise<void> {
    renderWithRouter()
    await waitFor(() => {
      expect(screen.getByTestId('suite-detail-page')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByTestId('suite-delete-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('delete-confirmation-dialog')).toBeInTheDocument()
    })
  }

  it('navigates to the list after confirming delete', async () => {
    mockDeleteSuite.mockResolvedValue(undefined)
    await openDeleteDialog()

    await act(async () => {
      fireEvent.click(screen.getByTestId('delete-confirm-btn'))
    })

    await waitFor(() => {
      expect(screen.getByTestId('suites-list')).toBeInTheDocument()
    })
    expect(mockDeleteSuite).toHaveBeenCalledWith('suite-1')
  })

  it('keeps the dialog open and names the reason when the delete fails', async () => {
    mockDeleteSuite.mockRejectedValueOnce(
      Object.assign(new Error('backend unavailable'), { status: 500 }),
    )
    await openDeleteDialog()

    await act(async () => {
      fireEvent.click(screen.getByTestId('delete-confirm-btn'))
    })

    await waitFor(() => {
      expect(screen.getByTestId('delete-suite-error')).toHaveTextContent('backend unavailable')
    })
    // The suite is still here: the dialog stayed open and nothing navigated.
    expect(screen.getByTestId('delete-confirmation-dialog')).toBeInTheDocument()
    expect(screen.queryByTestId('suites-list')).not.toBeInTheDocument()

    // Cancel closes the dialog and clears the reason.
    const dialog = screen.getByTestId('delete-confirmation-dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: /^Cancel$/ }))
    await waitFor(() => {
      expect(screen.queryByTestId('delete-confirmation-dialog')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByTestId('suite-delete-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('delete-confirmation-dialog')).toBeInTheDocument()
    })
    expect(screen.queryByTestId('delete-suite-error')).not.toBeInTheDocument()
  })

  it('announces the reason of a failed delete as an alert in the Delete Suite window (REQ-5.2.1.22)', async () => {
    mockDeleteSuite.mockRejectedValueOnce(Object.assign(new Error('backend unavailable'), { status: 500 }))
    await openDeleteDialog()
    const dialog = screen.getByRole('dialog', { name: 'Delete Suite' })
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('delete-confirm-btn'))

    await within(dialog).findByText('backend unavailable')
    expect(within(dialog).getByRole('alert')).toHaveTextContent('backend unavailable')
  })

  it('falls back to a generic reason when the delete rejects with a non-Error', async () => {
    mockDeleteSuite.mockRejectedValueOnce('weird')
    await openDeleteDialog()

    await act(async () => {
      fireEvent.click(screen.getByTestId('delete-confirm-btn'))
    })

    await waitFor(() => {
      expect(screen.getByTestId('delete-suite-error')).toHaveTextContent('Failed to delete suite')
    })
  })

  it('closes the dialog and points at the running execution on a delete conflict', async () => {
    mockDeleteSuite.mockRejectedValueOnce(
      Object.assign(new Error('Cannot delete suite'), {
        status: 409,
        code: 'CONFLICT',
        details: { execution_ids: ['exec-7'] },
      }),
    )
    await openDeleteDialog()

    await act(async () => {
      fireEvent.click(screen.getByTestId('delete-confirm-btn'))
    })

    await waitFor(() => {
      expect(screen.queryByTestId('delete-confirmation-dialog')).not.toBeInTheDocument()
    })
    expect(await screen.findByText(/Execution exec-7 is still running/)).toBeInTheDocument()
  })

  it('clears the delete error when the dialog is closed via ESC (onOpenChange)', async () => {
    mockDeleteSuite.mockRejectedValueOnce(
      Object.assign(new Error('backend unavailable'), { status: 500 }),
    )
    await openDeleteDialog()

    await act(async () => {
      fireEvent.click(screen.getByTestId('delete-confirm-btn'))
    })
    await waitFor(() => {
      expect(screen.getByTestId('delete-suite-error')).toBeInTheDocument()
    })

    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId('delete-confirmation-dialog')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByTestId('suite-delete-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('delete-confirmation-dialog')).toBeInTheDocument()
    })
    expect(screen.queryByTestId('delete-suite-error')).not.toBeInTheDocument()
  })

  it('restores the tags and clears the block on retry', async () => {
    mockFetchSuitesTags.mockRejectedValueOnce(new Error('Tags unavailable'))

    renderWithRouter()
    await waitFor(() => expect(usePageBlockStore.getState().block).not.toBeNull())

    mockFetchSuitesTags.mockResolvedValue(['recovered'])
    const detailCalls = mockFetchSuiteDetail.mock.calls.length
    await act(async () => {
      await usePageBlockStore.getState().block!.retry()
    })

    expect(usePageBlockStore.getState().block).toBeNull()
    expect(mockFetchSuiteDetail).toHaveBeenCalledTimes(detailCalls)
  })
})

describe('SuiteDetailPage - what a person drives on the page', () => {
  const COLLISIONS = [
    { variable: 'env', this_type: 'string', other_suite: 'Nightly', other_suite_id: 'suite-9', other_type: 'boolean' },
  ]
  const collisionError = (details: Record<string, unknown> = {}) =>
    Object.assign(new Error('Variable type collision'), { details: { collisions: COLLISIONS, ...details } })

  beforeEach(() => {
    mockFetchSuiteDetail.mockResolvedValue({ suite: mockSuite, tests: mockTests })
    mockFetchSuitesTags.mockResolvedValue(['smoke'])
    mockFetchRegressionDetail.mockResolvedValue({ regression: { id: 'reg-9', name: 'Nightly' } } as never)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  async function openPage() {
    renderWithRouter()
    await screen.findByTestId('suite-detail-page')
  }

  /** The page under a route whose suite id can leave the address. */
  async function openPageWithLeavingId() {
    const router = createMemoryRouter(
      [
        { path: '/suites/:suiteId?', element: <SuiteDetailPage /> },
        { path: '/workbench', element: <div data-testid="test-edit" /> },
      ],
      { initialEntries: ['/suites/suite-1'] },
    )
    render(
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    )
    await screen.findByTestId('suite-detail-page')
    const leave = () => act(async () => { await router.navigate('/suites') })
    return { router, leave }
  }

  async function clickOption(name: string) {
    const option = await screen.findByRole('option', { name })
    await act(async () => {
      fireEvent.click(option)
    })
  }

  /** Clicks a column header and lets the table settle its page. */
  async function sortBy(header: HTMLElement) {
    await act(async () => {
      fireEvent.click(header)
    })
  }

  const shownTests = () => screen.getAllByTestId('test-name').map((cell) => cell.textContent)

  async function openPicker() {
    const { fetchTests, fetchTestsTags, transformApiTest } = await import('@/features/tests/api/crud')
    vi.mocked(fetchTests).mockResolvedValue({
      success: true,
      data: [{ id: 'pt1', name: 'Picker Test 1' }],
      pagination: { total: 1, page: 1, per_page: 25, total_pages: 1 },
    } as never)
    vi.mocked(fetchTestsTags).mockResolvedValue(['api'])
    vi.mocked(transformApiTest).mockImplementation(
      (t) => ({ id: t.id, name: t.name, status: 'passed', tags: [] }) as unknown as ReturnType<typeof transformApiTest>,
    )
    fireEvent.click(screen.getByTestId('edit-tests-btn'))
    fireEvent.click(screen.getByTestId('add-tests-button'))
    await screen.findByText('Picker Test 1')
    return vi.mocked(fetchTests)
  }

  it('filters the tests by search', async () => {
    await openPage()
    expect(shownTests()).toEqual(['Login Test', 'Logout Test'])

    fireEvent.change(within(screen.getByTestId('search-input')).getByRole('searchbox'), { target: { value: 'LOGIN' } })

    await waitFor(() => expect(shownTests()).toEqual(['Login Test']))
  })

  it('filters the tests by status', async () => {
    await openPage()

    fireEvent.click(screen.getByTestId('filter-status'))
    await clickOption('Failed')

    expect(shownTests()).toEqual(['Logout Test'])
  })

  it('filters the tests by tag', async () => {
    await openPage()

    fireEvent.click(screen.getByTestId('filter-tags'))
    await clickOption('smoke')

    expect(shownTests()).toEqual(['Login Test'])
  })

  it('shows the tests that carry any of two picked tags (REQ-5.2.1.36)', async () => {
    mockFetchSuiteDetail.mockResolvedValue({
      suite: mockSuite,
      tests: [mockTests[0], { ...mockTests[1], tags: ['regression'] }],
    })
    await openPage()
    fireEvent.click(screen.getByTestId('filter-tags'))
    await clickOption('smoke')
    expect(shownTests()).toEqual(['Login Test'])

    await clickOption('regression')

    expect(shownTests()).toEqual(['Login Test', 'Logout Test'])
  })

  it.each([
    ['the collisions', collisionError(), 'env'],
    ['the message of an error', new Error('Disk full'), 'Disk full'],
    ['a general text for a reason that is no error', 'refused', 'Failed to save'],
  ])('names %s when the variables cannot be saved', async (_case, reason, text) => {
    mockUpdateSuite.mockRejectedValue(reason)
    await openPage()
    fireEvent.click(screen.getByTestId('edit-variables-btn'))
    const dialog = await screen.findByTestId('edit-variables-dialog')
    expect(dialog).not.toHaveTextContent(text)
    renameFirstVariable()

    fireEvent.click(screen.getByTestId('edit-dialog-save'))

    await waitFor(() => expect(dialog).toHaveTextContent(text))
  })

  it('opens the details of a suite without a description with an empty field and no change', async () => {
    mockFetchSuiteDetail.mockResolvedValue({ suite: { ...mockSuite, description: null }, tests: mockTests })
    await openPage()

    fireEvent.click(screen.getByTestId('edit-details-btn'))
    expect(await screen.findByTestId('edit-details-description')).toHaveValue('')
    fireEvent.click(screen.getByTestId('edit-dialog-cancel'))

    await waitFor(() => expect(screen.queryByTestId('edit-details-dialog')).not.toBeInTheDocument())
  })

  it('duplicates and deletes the selected variables', async () => {
    await openPage()
    fireEvent.click(screen.getByTestId('edit-variables-btn'))
    const dialog = await screen.findByTestId('edit-variables-dialog')
    const rows = () => within(dialog).getAllByTestId('variable-editor-row')
    expect(rows()).toHaveLength(1)

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Select base_url' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Duplicate' }))
    expect(rows()).toHaveLength(2)

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Select base_url' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(rows()).toHaveLength(1)
    expect(within(dialog).queryByRole('checkbox', { name: 'Select base_url' })).not.toBeInTheDocument()
  })

  it('shows the created and updated times once their columns are on', async () => {
    await openPage()
    expect(screen.queryByTestId('test-created-at')).not.toBeInTheDocument()
    expect(screen.queryByTestId('test-updated-at')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /columns/i }))
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Created At' }))
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Updated At' }))

    expect(screen.getAllByTestId('test-created-at')).toHaveLength(2)
    expect(screen.getAllByTestId('test-updated-at')).toHaveLength(2)
  })

  it('hides a column that is shown', async () => {
    await openPage()
    expect(screen.getByRole('columnheader', { name: 'Status' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /columns/i }))
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Status' }))

    expect(screen.queryByRole('columnheader', { name: 'Status' })).not.toBeInTheDocument()
  })

  it('sorts the tests by their place in the suite when the Order header is clicked', async () => {
    await openPage()
    const name = screen.getByRole('columnheader', { name: 'Name' })
    await sortBy(name)
    await sortBy(name)
    expect(shownTests()).toEqual(['Logout Test', 'Login Test'])
    const header = screen.getByRole('columnheader', { name: 'Order' })

    await sortBy(header)
    expect(header).toHaveAttribute('aria-sort', 'ascending')
    expect(shownTests()).toEqual(['Login Test', 'Logout Test'])

    await sortBy(header)
    expect(header).toHaveAttribute('aria-sort', 'descending')
    expect(shownTests()).toEqual(['Logout Test', 'Login Test'])
  })

  it('shows the tags once their column is on and sorts the tests by them', async () => {
    await openPage()
    expect(screen.queryByTestId('test-tags')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /columns/i }))
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Tags' }))
    expect(screen.getAllByTestId('test-tags').map((cell) => cell.textContent)).toEqual(['smoke', ''])
    // The open menu hides the page from roles.
    const header = screen.getByRole('columnheader', { name: 'Tags', hidden: true })

    await sortBy(header)
    expect(shownTests()).toEqual(['Logout Test', 'Login Test'])

    await sortBy(header)
    expect(shownTests()).toEqual(['Login Test', 'Logout Test'])
  })

  it('opens the run dialog of the suite from the header', async () => {
    vi.mocked(fetchSuiteTests).mockResolvedValue(mockTests as never)
    await openPage()
    expect(screen.queryByTestId('run-dialog-content')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('suite-run-btn'))

    const dialog = await screen.findByTestId('run-dialog-content')
    expect(fetchSuiteTests).toHaveBeenCalledExactlyOnceWith('suite-1')
    expect(dialog).toHaveTextContent('Test Suite')
    expect(dialog).toHaveTextContent('Login Test')
  })

  it('saves nothing when the changed variables are discarded', async () => {
    await openPage()
    fireEvent.click(screen.getByTestId('edit-variables-btn'))
    await screen.findByTestId('edit-variables-dialog')
    renameFirstVariable()

    fireEvent.click(screen.getByTestId('edit-dialog-cancel'))
    fireEvent.click(await screen.findByTestId('unsaved-discard'))

    await waitFor(() => expect(screen.queryByTestId('edit-variables-dialog')).not.toBeInTheDocument())
    expect(mockUpdateSuite).not.toHaveBeenCalled()
  })

  it('tells the workbench of the saved variables, with no tests when the suite names none', async () => {
    const suite = { ...mockSuite, testIds: undefined as unknown as string[] }
    mockFetchSuiteDetail.mockResolvedValue({ suite, tests: mockTests })
    mockUpdateSuite.mockResolvedValue(suite)
    const heard = vi.fn()
    globalThis.addEventListener('suite-variables-changed', heard)
    await openPage()
    fireEvent.click(screen.getByTestId('edit-variables-btn'))
    await screen.findByTestId('edit-variables-dialog')
    renameFirstVariable()

    fireEvent.click(screen.getByTestId('edit-dialog-save'))

    await waitFor(() => expect(heard).toHaveBeenCalledTimes(1))
    globalThis.removeEventListener('suite-variables-changed', heard)
    expect((heard.mock.calls[0][0] as CustomEvent).detail).toEqual(
      expect.objectContaining({ suiteId: 'suite-1', testIds: [] }),
    )
    await screen.findByTestId('suite-detail-page')
  })

  it('downloads the exported suite and closes the dialog', async () => {
    vi.mocked(exportSuite).mockResolvedValue(new Blob(['x']))
    const createObjectURL = vi.fn(() => 'blob:suite')
    const revokeObjectURL = vi.fn()
    Object.assign(URL, { createObjectURL, revokeObjectURL })
    let downloaded = ''
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloaded = this.download
    })
    await openPage()
    fireEvent.click(screen.getByTestId('suite-export-btn'))

    fireEvent.click(await screen.findByTestId('export-button'))

    await waitFor(() => expect(screen.queryByTestId('export-dialog')).not.toBeInTheDocument())
    expect(exportSuite).toHaveBeenCalledWith('suite-1', { format: 'yaml', secrets: 'mask' })
    expect(click).toHaveBeenCalledTimes(1)
    expect(downloaded).toBe('Test Suite.yaml')
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:suite')
  })

  it('reads the picker by search and tag', async () => {
    await openPage()
    const fetchTests = await openPicker()
    expect(fetchTests).toHaveBeenLastCalledWith({ page: 1, per_page: 25 })

    fireEvent.change(within(screen.getByTestId('test-picker-search')).getByRole('searchbox'), { target: { value: 'log' } })
    await waitFor(() => expect(fetchTests).toHaveBeenLastCalledWith({ page: 1, per_page: 25, search: 'log' }))

    fireEvent.click(screen.getByTestId('test-picker-tag-filter'))
    await clickOption('api')
    await waitFor(() =>
      expect(fetchTests).toHaveBeenLastCalledWith({ page: 1, per_page: 25, search: 'log', tags: ['api'] })
    )
  })

  it('adds the picked tests after the ones the suite holds', async () => {
    mockUpdateSuite.mockResolvedValue(mockSuite)
    await openPage()
    await openPicker()

    fireEvent.click(screen.getByTestId('test-picker-test-row'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('test-picker-add-btn'))
    })

    expect(shownTests()).toEqual(['Login Test', 'Logout Test', 'Picker Test 1'])
    fireEvent.click(screen.getByTestId('save-tests-btn'))
    await waitFor(() => expect(mockUpdateSuite).toHaveBeenCalledWith('suite-1', { tests: ['t1', 't2', 'pt1'] }))
    await screen.findByTestId('edit-tests-btn')
  })

  it('excludes the selected tests in one action', async () => {
    await openPage()
    fireEvent.click(screen.getByTestId('edit-tests-btn'))
    fireEvent.click(screen.getByRole('button', { name: /mass action/i }))
    fireEvent.click(screen.getAllByTestId('row-checkbox')[0])

    fireEvent.click(screen.getByTestId('selection-counter'))
    fireEvent.click(await screen.findByTestId('bulk-action-exclude'))

    await waitFor(() => expect(shownTests()).toEqual(['Logout Test']))
  })

  it('leaving selection mode clears the selection', async () => {
    await openPage()
    fireEvent.click(screen.getByTestId('edit-tests-btn'))
    fireEvent.click(screen.getByRole('button', { name: /mass action/i }))
    fireEvent.click(screen.getAllByTestId('row-checkbox')[0])
    expect(screen.getAllByTestId('row-checkbox')[0]).toBeChecked()

    fireEvent.click(screen.getByTestId('selection-close'))
    expect(screen.queryByTestId('row-checkbox')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /mass action/i }))
    expect(screen.getAllByTestId('row-checkbox')[0]).not.toBeChecked()
  })

  it('reorders the tests by a drag', async () => {
    mockUpdateSuite.mockResolvedValue(mockSuite)
    await openPage()
    fireEvent.click(screen.getByTestId('edit-tests-btn'))
    expect(shownTests()).toEqual(['Login Test', 'Logout Test'])

    act(() => dragContext.props!.onDragEnd!({ active: { id: 't2' }, over: { id: 't1' } } as never))

    expect(shownTests()).toEqual(['Logout Test', 'Login Test'])
    fireEvent.click(screen.getByTestId('save-tests-btn'))
    await waitFor(() => expect(mockUpdateSuite).toHaveBeenCalledWith('suite-1', { tests: ['t2', 't1'] }))
    await screen.findByTestId('edit-tests-btn')
  })

  it.each([
    ['with the ids the answer names', { conflicting_test_ids: ['t1'] }, ['Logout Test']],
    ['with no ids when the answer names none', {}, ['Login Test', 'Logout Test']],
  ])('offers to remove the tests in conflict %s', async (_case, details, left) => {
    mockUpdateSuite.mockRejectedValue(collisionError(details))
    await openPage()
    fireEvent.click(screen.getByTestId('edit-tests-btn'))
    fireEvent.click(screen.getByTestId('save-tests-btn'))

    const modal = await screen.findByTestId('collision-resolution-modal')
    expect(modal).toHaveTextContent('env')
    const fix = within(modal).queryByTestId('collision-fix')
    if (fix) fireEvent.click(fix)
    else fireEvent.keyDown(modal, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByTestId('collision-resolution-modal')).not.toBeInTheDocument())
    expect(shownTests()).toEqual(left)
  })

  it('closing the collision window keeps both tests', async () => {
    mockUpdateSuite.mockRejectedValue(collisionError({ conflicting_test_ids: ['t1'] }))
    await openPage()
    fireEvent.click(screen.getByTestId('edit-tests-btn'))
    fireEvent.click(screen.getByTestId('save-tests-btn'))

    fireEvent.click(await screen.findByTestId('collision-cancel'))

    await waitFor(() => expect(screen.queryByTestId('collision-resolution-modal')).not.toBeInTheDocument())
    expect(shownTests()).toEqual(['Login Test', 'Logout Test'])
  })

  it('reports a save refused for a reason that is no error', async () => {
    mockUpdateSuite.mockRejectedValue('refused')
    await openPage()
    fireEvent.click(screen.getByTestId('edit-tests-btn'))

    fireEvent.click(screen.getByTestId('save-tests-btn'))

    expect(await screen.findByText('Save Failed')).toBeInTheDocument()
  })

  it('goes back to the Regression the person came from', async () => {
    renderWithRoute('/suites/suite-1?regressionId=reg-9')
    await screen.findByTestId('suite-detail-page')

    fireEvent.click(screen.getByTestId('detail-back-btn'))

    expect(await screen.findByTestId('regression-page')).toBeInTheDocument()
  })

  it('opens the Regression the person came from by its name in the header', async () => {
    renderWithRoute('/suites/suite-1?regressionId=reg-9')

    fireEvent.click(await screen.findByRole('link', { name: 'Nightly' }))

    expect(await screen.findByTestId('regression-page')).toBeInTheDocument()
  })

  describe('once the suite id has left the address', () => {
    it('saves no details', async () => {
      const { leave } = await openPageWithLeavingId()
      fireEvent.click(screen.getByTestId('edit-details-btn'))
      await screen.findByTestId('edit-details-dialog')
      await leave()

      fireEvent.click(screen.getByTestId('edit-dialog-save'))

      await waitFor(() => expect(screen.queryByTestId('edit-details-dialog')).not.toBeInTheDocument())
      expect(mockUpdateSuite).not.toHaveBeenCalled()
    })

    it('saves no variables', async () => {
      const { leave } = await openPageWithLeavingId()
      fireEvent.click(screen.getByTestId('edit-variables-btn'))
      await screen.findByTestId('edit-variables-dialog')
      renameFirstVariable()
      await leave()

      fireEvent.click(screen.getByTestId('edit-dialog-save'))

      await waitFor(() => expect(screen.queryByTestId('edit-variables-dialog')).not.toBeInTheDocument())
      expect(mockUpdateSuite).not.toHaveBeenCalled()
    })

    it('saves no tests', async () => {
      const { leave } = await openPageWithLeavingId()
      fireEvent.click(screen.getByTestId('edit-tests-btn'))
      await leave()

      fireEvent.click(screen.getByTestId('save-tests-btn'))

      expect(mockUpdateSuite).not.toHaveBeenCalled()
      expect(screen.getByTestId('save-tests-btn')).toBeEnabled()
    })

    it('exports nothing', async () => {
      const { leave } = await openPageWithLeavingId()
      fireEvent.click(screen.getByTestId('suite-export-btn'))
      await screen.findByTestId('export-dialog')
      await leave()

      fireEvent.click(screen.getByTestId('export-button'))

      expect(exportSuite).not.toHaveBeenCalled()
    })

    it('opens a test with no suite in the address', async () => {
      const { router, leave } = await openPageWithLeavingId()
      await leave()

      fireEvent.click(screen.getAllByTestId('test-edit-btn')[0])

      await screen.findByTestId('test-edit')
      expect(router.state.location.search).toBe('?editTest=t1')
    })
  })
})

describe('SuiteDetailPage - the address of its table and what leaving it asks', () => {
  const COLLISION = Object.assign(new Error('Variable type collision'), {
    status: 409,
    details: { collisions: [{ variable: 'env', this_type: 'string', other_test: 'Login Test', other_test_id: 't1', other_type: 'integer' }] },
  })

  beforeEach(() => {
    usePageBlockStore.setState({ block: null, retrying: false, retiredOwners: new Set() })
    mockUpdateSuite.mockReset()
    mockFetchSuiteDetail.mockResolvedValue({ suite: mockSuite, tests: mockTests })
    mockFetchSuitesTags.mockResolvedValue(['smoke'])
    mockFetchRegressionDetail.mockResolvedValue({ regression: { id: 'reg-9', name: 'Nightly' } } as never)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const shown = () => screen.getAllByTestId('test-name').map((cell) => cell.textContent)
  const leaveQuestion = () => screen.queryByRole('dialog', { name: 'Unsaved changes' })

  async function openAt(entry = '/suites/suite-1') {
    const user = userEvent.setup()
    const view = renderWithRoute(entry)
    await screen.findByTestId('suite-detail-page')
    return { user, router: view.router }
  }

  /** Edit mode with the first row taken out. */
  async function openWithUnsavedList(entry?: string) {
    const opened = await openAt(entry)
    await opened.user.click(screen.getByTestId('edit-tests-btn'))
    await opened.user.click(screen.getAllByTestId('test-exclude-btn')[0])
    expect(shown()).toEqual(['Logout Test'])
    return opened
  }

  it('opens with the search, status and tags of its address (REQ-5.2.1.50)', async () => {
    await openAt('/suites/suite-1?status=failed')
    expect(shown()).toEqual(['Logout Test'])
  })

  it('a search and a status are each one step, and Back undoes them (REQ-5.2.1.50)', async () => {
    const { user, router } = await openAt('/suites/suite-1?regressionId=reg-9')
    expect(shown()).toEqual(['Login Test', 'Logout Test'])
    await user.type(screen.getByRole('searchbox'), 'login')
    await waitFor(() => expect(shown()).toEqual(['Login Test']))
    expect(query(router).get('search')).toBe('login')
    expect(query(router).get('regressionId')).toBe('reg-9')
    await user.click(screen.getByTestId('filter-status'))
    await user.click(await screen.findByRole('option', { name: 'Passed' }))
    await waitFor(() => expect(query(router).get('status')).toBe('passed'))

    await step(router, -1)
    expect(query(router).get('status')).toBeNull()
    expect(query(router).get('search')).toBe('login')
    await step(router, -1)
    expect(address(router)).toBe('/suites/suite-1?regressionId=reg-9')
    await waitFor(() => expect(shown()).toEqual(['Login Test', 'Logout Test']))
  })

  it('a page of its table stands in the address (REQ-5.2.1.50)', async () => {
    mockFetchSuiteDetail.mockResolvedValue({
      suite: mockSuite,
      tests: Array.from({ length: 12 }, (_, i) => ({
        ...mockTests[0],
        id: `row-${i}`,
        name: `Row ${String(i + 1).padStart(2, '0')}`,
      })),
    })
    const { user, router } = await openAt('/suites/suite-1?pageSize=10')
    expect(shown()).toHaveLength(10)
    await user.click(screen.getByRole('button', { name: 'Next page' }))
    expect(shown()[0]).toBe('Row 11')
    expect(query(router).get('page')).toBe('2')

    await step(router, -1)

    expect(shown()[0]).toBe('Row 01')
  })

  it('the Status filter offers the six statuses', async () => {
    const { user } = await openAt()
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

  it('Back is a link', async () => {
    await openAt()

    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/suites')
  })

  it.each([
    ['Back', (router: AddressRouter) => router.navigate(-1), 'suites-list'],
    ['another page', (router: AddressRouter) => router.navigate('/dashboard'), 'dashboard'],
  ])('leaving with an unsaved list by %s asks, and Discard leaves (REQ-5.2.1.36)', async (_way, leave, landing) => {
    const { user, router } = await openWithUnsavedList()
    await act(async () => { await leave(router) })

    const question = await screen.findByRole('dialog', { name: 'Unsaved changes' })
    expect(question).toHaveTextContent('You have unsaved changes. What would you like to do?')
    expect(router.state.location.pathname).toBe('/suites/suite-1')
    await user.click(within(question).getByRole('button', { name: 'Discard' }))
    expect(await screen.findByTestId(landing)).toBeInTheDocument()
    expect(mockUpdateSuite).not.toHaveBeenCalled()
  })

  it('Cancel stays with the edits', async () => {
    const { user, router } = await openWithUnsavedList()
    await user.click(screen.getByTestId('detail-back-btn'))

    const question = await screen.findByRole('dialog', { name: 'Unsaved changes' })
    await user.click(within(question).getByRole('button', { name: 'Cancel' }))

    expect(leaveQuestion()).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/suites/suite-1')
    expect(shown()).toEqual(['Logout Test'])
    expect(screen.getByTestId('save-tests-btn')).toBeInTheDocument()
  })

  it('Save saves the list and leaves', async () => {
    mockUpdateSuite.mockResolvedValue({} as never)
    const { user } = await openWithUnsavedList()
    await user.click(screen.getByTestId('detail-back-btn'))

    const question = await screen.findByRole('dialog', { name: 'Unsaved changes' })
    await user.click(within(question).getByRole('button', { name: 'Save' }))

    expect(await screen.findByTestId('suites-list')).toBeInTheDocument()
    expect(mockUpdateSuite).toHaveBeenCalledExactlyOnceWith('suite-1', { tests: ['t2'] })
  })

  it('a Save that fails stays with the edits and says why', async () => {
    mockUpdateSuite.mockRejectedValue(new Error('The disk is full'))
    const { user, router } = await openWithUnsavedList()
    await user.click(screen.getByTestId('detail-back-btn'))

    const question = await screen.findByRole('dialog', { name: 'Unsaved changes' })
    await user.click(within(question).getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Save Failed')).toBeInTheDocument()
    expect(screen.getByText('The disk is full')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/suites/suite-1')
    expect(shown()).toEqual(['Logout Test'])
  })

  it('the question waits behind the window about conflicting variables', async () => {
    mockUpdateSuite.mockRejectedValue(COLLISION)
    const { user, router } = await openWithUnsavedList()
    await user.click(screen.getByTestId('detail-back-btn'))

    const question = await screen.findByRole('dialog', { name: 'Unsaved changes' })
    await user.click(within(question).getByRole('button', { name: 'Save' }))

    expect(await screen.findByTestId('collision-resolution-modal')).toBeInTheDocument()
    expect(leaveQuestion()).not.toBeInTheDocument()
    await user.click(screen.getByTestId('collision-cancel'))
    expect(router.state.location.pathname).toBe('/suites/suite-1')
    expect(shown()).toEqual(['Logout Test'])
  })

  it('edit mode with the list unchanged asks nothing', async () => {
    const { user } = await openAt()
    await user.click(screen.getByTestId('edit-tests-btn'))

    await user.click(screen.getByTestId('detail-back-btn'))

    expect(await screen.findByTestId('suites-list')).toBeInTheDocument()
  })

  it('a Test just added shows its real Status and Last Run before the save (REQ-5.2.1.36)', async () => {
    const { fetchTests, fetchTestsTags, transformApiTest } = await import('@/features/tests/api/crud')
    vi.mocked(fetchTests).mockResolvedValue({
      success: true,
      data: [{ id: 'pt1', name: 'Picker Test 1' }],
      pagination: { total: 1, page: 1, per_page: 25, total_pages: 1 },
    } as never)
    vi.mocked(fetchTestsTags).mockResolvedValue([])
    vi.mocked(transformApiTest).mockReturnValue({
      id: 'pt1',
      name: 'Picker Test 1',
      status: 'failed',
      lastRun: new Date(Date.now() - 5 * 60_000).toISOString(),
      tags: [],
      createdAt: null,
      updatedAt: null,
    } as never)
    const { user } = await openAt()
    await user.click(screen.getByTestId('edit-tests-btn'))
    await user.click(screen.getByTestId('add-tests-button'))
    await user.click(await screen.findByTestId('test-picker-test-row'))
    await user.click(screen.getByTestId('test-picker-add-btn'))
    expect(shown().at(-1)).toBe('Picker Test 1')

    const row = screen.getByText('Picker Test 1').closest('tr')!
    expect(row).toHaveTextContent('Failed')
    expect(within(row).getByTestId('test-last-run')).toHaveTextContent('5 min ago')
    expect(mockUpdateSuite).not.toHaveBeenCalled()
  })

  it('a filter step in edit mode asks nothing and keeps the edits', async () => {
    const { user, router } = await openWithUnsavedList()
    await user.type(screen.getByRole('searchbox'), 'logout')
    await waitFor(() => expect(query(router).get('search')).toBe('logout'))
    expect(leaveQuestion()).not.toBeInTheDocument()

    await step(router, -1)

    expect(leaveQuestion()).not.toBeInTheDocument()
    expect(screen.getByTestId('save-tests-btn')).toBeInTheDocument()
    expect(shown()).toEqual(['Logout Test'])
  })

  it('Back leads to the Regression the person came from', async () => {
    await openAt('/suites/suite-1?regressionId=reg-9')

    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/regressions/reg-9')
  })
})
