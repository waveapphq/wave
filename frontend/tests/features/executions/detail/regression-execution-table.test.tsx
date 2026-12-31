/** The table of a Regression run: the download of a Suite, Expand All and Collapse All, pages of Suites (REQ-5.2.1.40). */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom'

vi.mock('@/features/executions/api/export', () => ({
  downloadExecutionExport: vi.fn(),
}))

const mockToastError = vi.fn()
vi.mock('@/components/ui/toast', () => ({
  useToast: () => ({ error: mockToastError }),
}))

import { downloadExecutionExport } from '@/features/executions/api/export'
import { RegressionExecutionTable } from '@/features/executions/detail/regression-execution-table'
import type { ExecutionSuiteRow } from '@/features/executions/detail/_shared'
import { rowsShown } from '../../../utils/table-layout'

const SUITES: ExecutionSuiteRow[] = [
  {
    id: 's1',
    name: 'Auth Suite',
    status: 'passed',
    duration: 3,
    tests: [
      { id: 't1', name: 'Login', status: 'passed', duration: 1, run_id: 'r1' },
      { id: 't2', name: 'Logout', status: 'passed', duration: 2, run_id: 'r2' },
    ],
  },
]

function renderTable() {
  return render(
    <MemoryRouter>
      <RegressionExecutionTable executionId="exec-1" suites={SUITES} />
    </MemoryRouter>,
  )
}

describe('RegressionExecutionTable suite download', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('downloads every test of the suite', async () => {
    const user = userEvent.setup()
    vi.mocked(downloadExecutionExport).mockResolvedValue(undefined)
    renderTable()

    await user.click(screen.getByRole('button', { name: /download suite/i }))

    await waitFor(() => {
      expect(downloadExecutionExport).toHaveBeenCalledWith('exec-1', { testIds: ['t1', 't2'] })
    })
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it('reports the reason when the suite download fails', async () => {
    const user = userEvent.setup()
    vi.mocked(downloadExecutionExport).mockRejectedValue(new Error('Export job failed'))
    renderTable()

    await user.click(screen.getByRole('button', { name: /download suite/i }))

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith('Export job failed', 'Download Failed')
    })
  })
})

/** Suites named from the first number on, each with two Tests named after it. */
function numbered(count: number, status = 'passed'): ExecutionSuiteRow[] {
  return Array.from({ length: count }, (_, index) => {
    const n = index + 1
    return {
      id: `n${n}`,
      name: `Suite ${n}`,
      status,
      duration: 1,
      tests: ['a', 'b'].map((part) => ({ id: `${n}${part}`, name: `Test ${n}${part}`, status, duration: 1, run_id: `r${n}${part}` })),
    }
  })
}

function openRun(suites: ExecutionSuiteRow[], { run = 'exec-1', address = '/' } = {}) {
  cleanup()
  const router = createMemoryRouter([{ path: '/', element: <RegressionExecutionTable executionId={run} suites={suites} /> }], { initialEntries: [address] })
  render(<RouterProvider router={router} />)
}

const expandAll = () => screen.getByRole('button', { name: 'Expand All' })
const collapseAll = () => screen.getByRole('button', { name: 'Collapse All' })
/** The names of the open Suites, from top to bottom. */
const openSuites = () =>
  screen
    .getAllByTestId('regression-suite-toggle')
    .filter((name) => name.closest('button')?.getAttribute('aria-expanded') === 'true')
    .map((name) => name.closest('button')!.getAttribute('aria-label')!.replace('Collapse ', ''))

describe('RegressionExecutionTable - Expand All and Collapse All', () => {
  it('opens and closes every Suite, each off while it has nothing to do', async () => {
    const user = userEvent.setup()
    openRun(numbered(3))
    expect(screen.queryByText('Test 1a')).not.toBeInTheDocument()
    expect(expandAll()).toBeEnabled()
    expect(collapseAll()).toBeDisabled()

    await user.click(expandAll())
    expect(openSuites()).toEqual(['Suite 1', 'Suite 2', 'Suite 3'])
    expect(expandAll()).toBeDisabled()
    expect(collapseAll()).toBeEnabled()

    await user.click(screen.getByRole('button', { name: 'Collapse Suite 2' }))
    expect(expandAll()).toBeEnabled()
    expect(collapseAll()).toBeEnabled()

    await user.click(collapseAll())
    expect(openSuites()).toEqual([])
    expect(collapseAll()).toBeDisabled()
  })

  it('stand before the Name of the header', () => {
    openRun(numbered(1))

    const header = screen.getByRole('columnheader', { name: /Name/ })
    expect(header).toContainElement(expandAll())
    expect(expandAll().compareDocumentPosition(collapseAll()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(collapseAll().compareDocumentPosition(screen.getByText('Name')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('an icon that is off keeps its tooltip', () => {
    openRun(numbered(1))
    expect(collapseAll()).toBeDisabled()

    fireEvent.focus(collapseAll().parentElement!)

    expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent('Collapse All')
  })

  it('are both off when no Suite shows', async () => {
    const user = userEvent.setup()
    openRun(numbered(2))
    expect(expandAll()).toBeEnabled()

    await user.type(screen.getByRole('searchbox'), 'nothing like it')

    await waitFor(() => expect(screen.queryByText('Suite 1')).not.toBeInTheDocument())
    expect(expandAll()).toBeDisabled()
    expect(collapseAll()).toBeDisabled()
  })

  it.each(['{Enter}', ' '])('are reached by Tab after the header and pressed with "%s"', async (key) => {
    const user = userEvent.setup()
    openRun(numbered(2))
    screen.getByRole('columnheader', { name: /Name/ }).focus()
    await user.tab()
    expect(expandAll()).toHaveFocus()

    await user.keyboard(key)

    expect(openSuites()).toEqual(['Suite 1', 'Suite 2'])
    act(() => collapseAll().focus())
    await user.keyboard(key)
    expect(openSuites()).toEqual([])
  })

  it('act on the page that shows only, and a press never sorts, which would go back to page one', async () => {
    const user = userEvent.setup()
    openRun(numbered(30), { address: '/?page=2' })
    expect(screen.getByText('Suite 26')).toBeInTheDocument()

    await user.click(expandAll())
    expect(screen.getByText('Suite 26')).toBeInTheDocument()
    expect(openSuites()).toEqual(['Suite 26', 'Suite 27', 'Suite 28', 'Suite 29', 'Suite 30'])
    await user.click(collapseAll())
    expect(screen.getByText('Suite 26')).toBeInTheDocument()
    await user.click(expandAll())

    await user.click(screen.getByRole('button', { name: 'Previous page' }))
    expect(screen.getByText('Suite 1')).toBeInTheDocument()
    expect(openSuites()).toEqual([])
  })

  it('are kept for the run as single presses are', async () => {
    const user = userEvent.setup()
    openRun(numbered(2))
    await user.click(expandAll())

    openRun(numbered(2, 'failed'))
    expect(openSuites()).toEqual(['Suite 1', 'Suite 2'])

    openRun(numbered(2), { run: 'exec-2' })
    expect(openSuites()).toEqual([])
  })

  it('act on the result of a search only, and are forgotten with it', async () => {
    const user = userEvent.setup()
    openRun(numbered(3))
    await user.click(screen.getByRole('button', { name: 'Expand Suite 3' }))
    await user.type(screen.getByRole('searchbox'), 'Suite 1')
    await waitFor(() => expect(screen.queryByText('Suite 3')).not.toBeInTheDocument())
    expect(openSuites()).toEqual([])

    await user.click(expandAll())
    expect(openSuites()).toEqual(['Suite 1'])
    await user.clear(screen.getByRole('searchbox'))

    await waitFor(() => expect(screen.getByText('Suite 3')).toBeInTheDocument())
    expect(openSuites()).toEqual(['Suite 3'])
  })

  it('Collapse All closes what a search opened, for that search only', async () => {
    const user = userEvent.setup()
    openRun(numbered(3))
    await user.type(screen.getByRole('searchbox'), 'Test 1a')
    await waitFor(() => expect(openSuites()).toEqual(['Suite 1']))

    await user.click(collapseAll())

    expect(openSuites()).toEqual([])
    expect(collapseAll()).toBeDisabled()
  })
})

describe('RegressionExecutionTable - pages', () => {
  it('count Suites only, and an open Suite shows all its Tests', async () => {
    const user = userEvent.setup()
    openRun(numbered(30))
    expect(rowsShown()).toBe(25)
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Expand Suite 1' }))

    expect(rowsShown()).toBe(27)
    expect(screen.getByText('Suite 25')).toBeInTheDocument()
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument()
    expect(screen.getByTestId('pagination-item-count')).toHaveTextContent('Showing 1-25 of 30 suites')
  })
})
