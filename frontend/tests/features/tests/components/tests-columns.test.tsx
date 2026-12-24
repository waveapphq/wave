// The Suite column of the tests list.
import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import type { SortingState } from '@tanstack/react-table'
import { DataTable } from '@/components/shared/data-table/data-table'
import { getTestsColumns } from '@/features/tests/components/tests-columns'
import type { Test } from '@/features/tests/api/types'

const CALLBACKS = {
  onRowClick: vi.fn(),
  onRunTest: vi.fn(),
  onEditTest: vi.fn(),
  onDeleteTest: vi.fn(),
  onDuplicateTest: vi.fn(),
  suites: [],
}

function renderRow(suites: Pick<Test, 'suiteCount' | 'suiteIds' | 'suiteNames'>) {
  const row: Test = {
    id: 't1', name: 'Login Test', status: 'passed', lastRun: null, tags: [], createdAt: null, updatedAt: null, ...suites,
  }
  const columns = getTestsColumns(CALLBACKS).filter((column) => column.id === 'suite')
  const router = createMemoryRouter([
    { path: '/', element: <DataTable columns={columns} data={[row]} getRowId={(test) => test.id} /> },
    { path: '/suites/:id', element: <div>suite page</div> },
  ])
  render(<RouterProvider router={router} />)
  return router
}

describe('Tests list - the Suite cell', () => {
  it('opens the one suite of a test', async () => {
    const user = userEvent.setup()
    const router = renderRow({ suiteCount: 1, suiteIds: ['s1'], suiteNames: ['Smoke'] })

    await user.click(screen.getByRole('link', { name: 'Open suite Smoke' }))

    expect(router.state.location.pathname).toBe('/suites/s1')
  })

  it('shows the name of a suite that came without its id as plain text', () => {
    renderRow({ suiteCount: 1, suiteIds: [], suiteNames: ['Smoke'] })

    expect(screen.getByTestId('test-suite')).toHaveTextContent('Smoke')
    expect(screen.queryByRole('link', { name: 'Open suite Smoke' })).not.toBeInTheDocument()
  })

  it('lists a suite that came without its name by its id', async () => {
    const user = userEvent.setup()
    renderRow({ suiteCount: 2, suiteIds: ['s1', 's2'], suiteNames: ['Smoke'] })

    await user.click(screen.getByTestId('test-suite'))

    const list = await screen.findByTestId('test-suite-list')
    expect(list).toHaveTextContent('Smoke')
    expect(list).toHaveTextContent('s2')
  })

  it('opens the suite picked from the list', async () => {
    const user = userEvent.setup()
    const router = renderRow({ suiteCount: 2, suiteIds: ['s1', 's2'], suiteNames: ['Smoke', 'Nightly'] })
    await user.click(screen.getByTestId('test-suite'))

    await user.click(within(await screen.findByTestId('test-suite-list')).getByRole('link', { name: 'Smoke' }))

    expect(router.state.location.pathname).toBe('/suites/s1')
  })
})

describe('Tests list - the Suite header', () => {
  function SortableTable() {
    const [sorting, setSorting] = useState<SortingState>([])
    const columns = getTestsColumns(CALLBACKS).filter((column) => column.id === 'suite')
    const rows = [
      { id: 't1', suiteCount: 1, suiteIds: ['s1'], suiteNames: ['Smoke'] },
      { id: 't2', suiteCount: 1, suiteIds: ['s2'], suiteNames: ['Nightly'] },
    ] as Test[]
    return (
      <DataTable
        columns={columns} data={rows} getRowId={(test) => test.id}
        sorting={sorting} onSortingChange={setSorting}
      />
    )
  }

  it('sorts the tests by the names of their suites', async () => {
    const user = userEvent.setup()
    const router = createMemoryRouter([{ path: '/', element: <SortableTable /> }])
    render(<RouterProvider router={router} />)
    const shown = () => screen.getAllByTestId('test-suite').map((cell) => cell.textContent)
    expect(shown()).toEqual(['Smoke', 'Nightly'])

    await user.click(screen.getByRole('columnheader', { name: 'Suite' }))
    expect(shown()).toEqual(['Nightly', 'Smoke'])

    await user.click(screen.getByRole('columnheader', { name: 'Suite' }))
    expect(shown()).toEqual(['Smoke', 'Nightly'])
  })
})

describe('Tests list - the name', () => {
  it('stays a button, which checks the session and unsaved work before it opens the Test', async () => {
    const user = userEvent.setup()
    const columns = getTestsColumns(CALLBACKS).filter((column) => column.id === 'name')
    const rows = [{ id: 't1', name: 'Login Test', suiteCount: 0, suiteIds: [], suiteNames: [] }] as unknown as Test[]
    const router = createMemoryRouter([
      { path: '/', element: <DataTable columns={columns} data={rows} getRowId={(test) => test.id} /> },
    ])
    render(<RouterProvider router={router} />)

    await user.click(screen.getByRole('button', { name: 'Login Test' }))

    expect(CALLBACKS.onRowClick).toHaveBeenCalledExactlyOnceWith('t1')
    expect(screen.queryByRole('link', { name: 'Login Test' })).not.toBeInTheDocument()
  })
})
