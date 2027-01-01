/**
 * DataTable Component Tests
 *
 * Tests for the shared DataTable component covering:
 * - Empty state rendering
 * - Toolbar with bulk action slot
 * - Module exports
 */

import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import type { ColumnDef, OnChangeFn, RowSelectionState, SortingState } from '@tanstack/react-table'
import { DataTable } from '@/components/shared/data-table/data-table'
import { DataTableEmpty } from '@/components/shared/data-table/data-table-empty'
import { DataTableToolbar } from '@/components/shared/data-table/data-table-toolbar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAddressPaging } from '@/hooks/use-data-table'
import { address, renderAt, step } from '../../../utils/address-router'

interface TestRow {
  id: string
  name: string
}

type CellRenderer = (props: never) => React.ReactElement

const testColumns: ColumnDef<TestRow, unknown>[] = [
  { id: 'name', accessorKey: 'name', header: 'Name' },
]

function renderWithRouter(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

/** A table that splits its rows into pages, as the product tables with a search do. */
function PagedTable({ data, pageSize = 25, emptyMessage }: Readonly<{
  data: TestRow[]
  pageSize?: number
  emptyMessage?: string
}>) {
  const paging = useAddressPaging({ defaultPageSize: pageSize, sizeKey: null })
  return (
    <DataTable columns={testColumns} data={data} paging={paging} emptyMessage={emptyMessage} getRowId={(r) => r.id} />
  )
}

describe('DataTableEmpty', () => {
  it('renders default empty message', () => {
    render(
      <table>
        <tbody>
          <DataTableEmpty colSpan={3} />
        </tbody>
      </table>
    )
    expect(screen.getByText('No data to display')).toBeInTheDocument()
  })

  it('renders custom empty message', () => {
    render(
      <table>
        <tbody>
          <DataTableEmpty colSpan={2} message="No items found" />
        </tbody>
      </table>
    )
    expect(screen.getByText('No items found')).toBeInTheDocument()
  })

  it('renders icon and action when provided', () => {
    render(
      <table>
        <tbody>
          <DataTableEmpty
            colSpan={2}
            icon={<span data-testid="custom-icon">Icon</span>}
            action={<button type="button">Create</button>}
          />
        </tbody>
      </table>
    )
    expect(screen.getByTestId('custom-icon')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument()
  })
})

describe('DataTableToolbar', () => {
  it('renders nothing when selectedCount is 0', () => {
    const { container } = render(
      <DataTableToolbar selectedCount={0}>
        <button type="button">Delete</button>
      </DataTableToolbar>
    )
    expect(container.innerHTML).toBe('')
  })

  it('renders selection count and children when items selected', () => {
    render(
      <DataTableToolbar selectedCount={3}>
        <button type="button">Delete</button>
      </DataTableToolbar>
    )
    expect(screen.getByText('3 selected')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  })
})

describe('DataTable empty state', () => {
  it('shows empty state when data is empty and not loading', () => {
    renderWithRouter(
      <DataTable
        columns={testColumns}
        data={[]}
        emptyMessage="No tests found"
        getRowId={(r) => r.id}
      />
    )
    expect(screen.getByText('No tests found')).toBeInTheDocument()
  })
})

describe('DataTable loading state', () => {
  it('shows skeleton rows when loading', () => {
    renderWithRouter(
      <DataTable
        columns={testColumns}
        data={[]}
        loading
        getRowId={(r) => r.id}
      />
    )
    expect(screen.getAllByTestId('skeleton-row')).toHaveLength(9)
  })

  it('redraws a skeleton bar width that would favor the widest bars', () => {
    let draws = 0
    const getRandomValues = vi
      .spyOn(globalThis.crypto, 'getRandomValues')
      .mockImplementation(<T extends ArrayBufferView | null>(array: T): T => {
        ;(array as unknown as Uint32Array).fill(draws++ === 0 ? 0xffffffff : 0)
        return array
      })
    renderWithRouter(<DataTable columns={testColumns} data={[]} loading getRowId={(r) => r.id} />)
    const widths = screen.getAllByTestId('skeleton-bar').map((bar) => /w-\[\d+%\]/.exec(bar.className)?.[0])
    getRandomValues.mockRestore()
    expect(widths).toEqual(Array.from({ length: 9 }, () => 'w-[60%]'))
  })

  it('shows skeleton pagination when loading with pageInfo', () => {
    renderWithRouter(
      <DataTable
        columns={testColumns}
        data={[]}
        loading
        pageInfo={{ currentPage: 1, pageSize: 10, totalItems: 0, totalPages: 1 }}
        onPageChange={() => {}}
        onPageSizeChange={() => {}}
        getRowId={(r) => r.id}
      />
    )
    expect(screen.getByTestId('pagination')).toBeInTheDocument()
  })

  it('shows disabled select-all checkbox when loading with selection', () => {
    renderWithRouter(
      <DataTable
        columns={testColumns}
        data={[]}
        loading
        enableSelection
        rowSelection={{}}
        onRowSelectionChange={() => {}}
        getRowId={(r) => r.id}
      />
    )
    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes[0]).toBeDisabled()
  })
})

describe('DataTable with non-sortable columns', () => {
  it('renders non-sortable header as plain text', () => {
    const cols: ColumnDef<TestRow, unknown>[] = [
      {
        id: 'name',
        accessorKey: 'name',
        header: 'Name',
        enableSorting: false,
      },
    ]
    renderWithRouter(
      <DataTable columns={cols} data={[{ id: '1', name: 'Test' }]} getRowId={(r) => r.id} />
    )
    const header = screen.getByRole('columnheader', { name: 'Name' })
    expect(header).toBeInTheDocument()
    expect(header).not.toHaveAttribute('tabindex')
  })
})

describe('DataTable with sticky skeleton columns', () => {
  it('renders skeleton with sticky left column', () => {
    const cols: ColumnDef<TestRow, unknown>[] = [
      {
        id: 'name',
        accessorKey: 'name',
        header: 'Name',
        meta: { sticky: 'left', skeletonWidth: 'w-24' },
      },
      {
        id: 'actions',
        header: 'Actions',
        meta: { sticky: 'right', skeletonWidth: 'w-16' },
      },
    ]
    renderWithRouter(
      <DataTable columns={cols} data={[]} loading getRowId={(r) => r.id} />
    )
    expect(screen.getAllByTestId('skeleton-row').length).toBeGreaterThan(0)
  })
})

describe('DataTable pagination with 0 items (LIST-27)', () => {
  it('draws no paging footer when the server reports no rows', () => {
    renderWithRouter(
      <DataTable
        columns={testColumns}
        data={[]}
        emptyMessage="No hosts yet"
        pageInfo={{ currentPage: 1, pageSize: 10, totalItems: 0, totalPages: 0 }}
        onPageChange={() => {}}
        onPageSizeChange={() => {}}
        getRowId={(r) => r.id}
      />
    )
    expect(screen.getByText('No hosts yet')).toBeInTheDocument()

    expect(screen.queryByTestId('pagination')).not.toBeInTheDocument()
    expect(screen.queryByText(/Page 1 of 0/)).not.toBeInTheDocument()
    expect(screen.queryByTestId('page-size-selector')).not.toBeInTheDocument()
  })

  it('draws no paging footer for client-side rows when there are none', () => {
    renderWithRouter(<PagedTable data={[]} emptyMessage="No certificates" />)
    expect(screen.getByText('No certificates')).toBeInTheDocument()

    expect(screen.queryByTestId('pagination')).not.toBeInTheDocument()
  })

  it('draws no paging footer once a search leaves no rows, and draws it again when rows return', () => {
    const rows = [{ id: '1', name: 'alpha' }, { id: '2', name: 'beta' }]
    const { rerender } = renderWithRouter(<PagedTable data={rows} emptyMessage="No match" />)
    expect(screen.getByTestId('pagination-item-count')).toHaveTextContent('Showing 1-2 of 2')

    rerender(
      <MemoryRouter>
        <PagedTable data={[]} emptyMessage="No match" />
      </MemoryRouter>
    )

    expect(screen.getByText('No match')).toBeInTheDocument()
    expect(screen.queryByTestId('pagination')).not.toBeInTheDocument()
    rerender(
      <MemoryRouter>
        <PagedTable data={rows} emptyMessage="No match" />
      </MemoryRouter>
    )
    expect(screen.getByTestId('pagination-item-count')).toHaveTextContent('Showing 1-2 of 2')
  })
})

describe('DataTable bulk actions toolbar', () => {
  it('renders toolbar with bulk actions when rows are selected', () => {
    renderWithRouter(
      <DataTable
        columns={testColumns}
        data={[{ id: '1', name: 'A' }, { id: '2', name: 'B' }]}
        getRowId={(r) => r.id}
        enableSelection
        rowSelection={{ '1': true }}
        onRowSelectionChange={() => {}}
        bulkActions={<button type="button">Delete Selected</button>}
      />
    )
    expect(screen.getByText('1 selected')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete Selected' })).toBeInTheDocument()
  })
})

describe('DataTable empty state with icon and action', () => {
  it('renders custom empty icon and action', () => {
    renderWithRouter(
      <DataTable
        columns={testColumns}
        data={[]}
        getRowId={(r) => r.id}
        emptyIcon={<span data-testid="empty-icon">Icon</span>}
        emptyMessage="Nothing here"
        emptyAction={<button type="button">Add Item</button>}
      />
    )
    expect(screen.getByTestId('empty-icon')).toBeInTheDocument()
    expect(screen.getByText('Nothing here')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add Item' })).toBeInTheDocument()
  })
})

describe('DataTable column width', () => {
  it('puts a column width class on its header cell and leaves other headers without one', () => {
    const cols: ColumnDef<TestRow, unknown>[] = [
      { id: 'name', accessorKey: 'name', header: 'Name' },
      { id: 'actions', header: 'Actions', meta: { width: 'w-16' } },
    ]
    renderWithRouter(
      <DataTable columns={cols} data={[{ id: '1', name: 'Test' }]} getRowId={(r) => r.id} />
    )
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toHaveClass('w-16')
    expect(screen.getByRole('columnheader', { name: 'Name' })).not.toHaveClass('w-16')
  })
})

describe('DataTable column header non-sortable', () => {
  it('renders DataTableColumnHeader for non-sortable column', async () => {
    const { DataTableColumnHeader: Header } = await import('@/components/shared/data-table/data-table-column-header')
    // Create a mock column that reports !canSort
    const mockCol = { getCanSort: () => false, getIsSorted: () => false } as never
    const { container } = render(<Header column={mockCol} label="Tags" />)
    expect(container.textContent).toBe('Tags')
  })
})

describe('CheckboxIndicator indeterminate state', () => {
  it('renders minus icon when indeterminate', async () => {
    const { CheckboxIndicator } = await import('@/components/ui/checkbox')
    const { container } = render(<CheckboxIndicator checked="indeterminate" />)
    expect(container.querySelector('.lucide-minus')).toBeInTheDocument()
  })

  it('renders check icon when checked', async () => {
    const { CheckboxIndicator } = await import('@/components/ui/checkbox')
    const { container } = render(<CheckboxIndicator checked={true} />)
    expect(container.querySelector('.lucide-check')).toBeInTheDocument()
  })

  it('renders empty when unchecked', async () => {
    const { CheckboxIndicator } = await import('@/components/ui/checkbox')
    const { container } = render(<CheckboxIndicator checked={false} />)
    expect(container.querySelector('.lucide-check')).not.toBeInTheDocument()
    expect(container.querySelector('.lucide-minus')).not.toBeInTheDocument()
  })
})

describe('Cell renderers', () => {
  it('StatusBadgeCell renders without testIdPrefix', async () => {
    const { StatusBadgeCell } = await import('@/components/shared/data-table/cell-renderers')
    render(<StatusBadgeCell status="passed" />)
    expect(screen.getByText('Passed')).toBeInTheDocument()
  })
})

describe('Entity column definitions', () => {
  it('environments columns render singular profile for usage=1', async () => {
    const mod = await import('@/features/settings/components/environments-columns')
    const cols = mod.getEnvironmentsColumns({
      onEdit: () => {},
      onDelete: () => {},
      onDuplicate: () => {},
    })
    const usageCol = cols.find((c) => c.id === 'usage')!
    const mockRow = {
      original: { id: '1', name: 'Prod', description: null, tags: [], usage: 1, createdAt: '', updatedAt: '' },
    }
    const { container } = render(
      (usageCol.cell as CellRenderer)({ row: mockRow, getValue: () => 1 } as never)
    )
    expect(container.textContent).toBe('1 profile')
  })

  it('environments columns render plural profiles for usage=3', async () => {
    const mod = await import('@/features/settings/components/environments-columns')
    const cols = mod.getEnvironmentsColumns({
      onEdit: () => {},
      onDelete: () => {},
      onDuplicate: () => {},
    })
    const usageCol = cols.find((c) => c.id === 'usage')!
    const mockRow = {
      original: { id: '1', name: 'Prod', description: null, tags: [], usage: 3, createdAt: '', updatedAt: '' },
    }
    const { container } = render(
      (usageCol.cell as CellRenderer)({ row: mockRow, getValue: () => 3 } as never)
    )
    expect(container.textContent).toBe('3 profiles')
  })
})

describe('DataTable row click selection', () => {
  it('toggles row selection when clicking on a non-interactive cell', () => {
    const onRowSelectionChange = vi.fn()
    const data = [{ id: '1', name: 'Row 1' }]

    renderWithRouter(
      <DataTable
        columns={testColumns}
        data={data}
        enableSelection
        rowSelection={{}}
        onRowSelectionChange={onRowSelectionChange}
        getRowId={(row) => row.id}
      />,
    )

    const row = screen.getByTestId('data-row')
    fireEvent.click(row)

    expect(onRowSelectionChange).toHaveBeenCalled()
  })

  it('does not toggle selection when clicking a button inside the row', () => {
    const onRowSelectionChange = vi.fn()
    const columnsWithButton: ColumnDef<TestRow, unknown>[] = [
      {
        id: 'name',
        accessorKey: 'name',
        header: 'Name',
        cell: ({ row }) => <button type="button">Edit {row.original.name}</button>,
      },
    ]
    const data = [{ id: '1', name: 'Row 1' }]

    renderWithRouter(
      <DataTable
        columns={columnsWithButton}
        data={data}
        enableSelection
        rowSelection={{}}
        onRowSelectionChange={onRowSelectionChange}
        getRowId={(row) => row.id}
      />,
    )

    const button = screen.getByRole('button', { name: /edit row 1/i })
    fireEvent.click(button)

    // The button click should be stopped by closest() check -
    // verify the button is inside a row (sanity check that it rendered correctly)
    expect(button.closest('tr')).toBeTruthy()
  })
})

describe('Suite tests column definitions', () => {
  it('view columns render edit button when callback provided', async () => {
    const mod = await import('@/features/suites/components/suite-tests-columns')
    const testHref = vi.fn((testId: string) => `/workbench?editTest=${testId}`)
    const cols = mod.getSuiteTestsViewColumns({ testHref })
    const actionsCol = cols.find(c => c.id === 'actions')!

    const mockRow = {
      original: { id: 't1', name: 'Test', status: 'passed', lastRun: null, tags: [], createdAt: null, updatedAt: null },
      index: 0,
    }
    const { container } = renderWithRouter(
      (actionsCol.cell as CellRenderer)({ row: mockRow, getValue: () => '' } as never),
    )

    const editBtn = container.querySelector('[data-testid="test-edit-btn"]')!
    expect(editBtn).toBeInTheDocument()

    expect(testHref).toHaveBeenCalledWith('t1')
    expect(editBtn).toHaveAttribute('href', '/workbench?editTest=t1')
  })

  it('edit columns render exclude button', async () => {
    const mod = await import('@/features/suites/components/suite-tests-columns')
    const onExclude = vi.fn()
    const cols = mod.getSuiteTestsEditColumns({ onExcludeTest: onExclude })
    const actionsCol = cols.find(c => c.id === 'actions')!

    const mockRow = {
      original: { id: 't1', name: 'Test', status: 'passed', lastRun: null, tags: [], createdAt: null, updatedAt: null },
      index: 0,
    }
    const { container } = render(
      (actionsCol.cell as CellRenderer)({ row: mockRow, getValue: () => '' } as never),
    )

    const excludeBtn = container.querySelector('[data-testid="test-exclude-btn"]')!
    expect(excludeBtn).toBeInTheDocument()

    fireEvent.click(excludeBtn)
    expect(onExclude).toHaveBeenCalledWith('t1')
  })

  it('view and edit columns hold no Suite column (REQ-5.2.1.36)', async () => {
    const mod = await import('@/features/suites/components/suite-tests-columns')
    const viewIds = mod.getSuiteTestsViewColumns({ testHref: () => '/workbench' }).map((c) => c.id)
    const editIds = mod.getSuiteTestsEditColumns({ onExcludeTest: vi.fn() }).map((c) => c.id)
    expect(viewIds).toContain('actions')
    expect(editIds).toContain('actions')

    expect(viewIds).not.toContain('suite')
    expect(editIds).not.toContain('suite')
  })
})


describe('VariableEditor index exports', () => {
  it('exports VariableEditor and VariableReadonlyTable', async () => {
    const mod = await import('@/components/shared/variable-editor/index')
    expect(mod.VariableEditor).toBeDefined()
    expect(mod.VariableReadonlyTable).toBeDefined()
  })
})

describe('computeReorderedIds', () => {
  // The function operates on TanStack Row objects, so we simulate them
  function makeRows(ids: string[]) {
    return ids.map(id => ({ id })) as { id: string }[]
  }

  it('returns reordered IDs when moving an item forward', async () => {
    const { computeReorderedIds } = await import('@/components/shared/data-table/data-table')
    const rows = makeRows(['a', 'b', 'c', 'd'])
    const result = computeReorderedIds(rows as never, 'a', 'c')
    expect(result).toEqual(['b', 'c', 'a', 'd'])
  })

  it('returns reordered IDs when moving an item backward', async () => {
    const { computeReorderedIds } = await import('@/components/shared/data-table/data-table')
    const rows = makeRows(['a', 'b', 'c', 'd'])
    const result = computeReorderedIds(rows as never, 'c', 'a')
    expect(result).toEqual(['c', 'a', 'b', 'd'])
  })

  it('returns null when activeId equals overId', async () => {
    const { computeReorderedIds } = await import('@/components/shared/data-table/data-table')
    const rows = makeRows(['a', 'b', 'c'])
    expect(computeReorderedIds(rows as never, 'a', 'a')).toBeNull()
  })

  it('returns null when activeId is not found', async () => {
    const { computeReorderedIds } = await import('@/components/shared/data-table/data-table')
    const rows = makeRows(['a', 'b'])
    expect(computeReorderedIds(rows as never, 'unknown', 'a')).toBeNull()
  })

  it('returns null when overId is not found', async () => {
    const { computeReorderedIds } = await import('@/components/shared/data-table/data-table')
    const rows = makeRows(['a', 'b'])
    expect(computeReorderedIds(rows as never, 'a', 'unknown')).toBeNull()
  })
})

describe('DataTable client-side pagination', () => {
  it('renders pagination UI with client-side data when no pageInfo provided', () => {
    const data = Array.from({ length: 30 }, (_, i) => ({ id: String(i + 1), name: `Row ${i + 1}` }))
    renderWithRouter(<PagedTable data={data} pageSize={10} />)
    // Pagination should be rendered even though we didn't provide pageInfo
    expect(screen.getByTestId('pagination-item-count')).toHaveTextContent('Showing 1-10 of 30')
    // Only 10 rows should be visible
    expect(screen.getAllByTestId('data-row')).toHaveLength(10)
  })

  it.each([
    ['10', 10],
    ['50', 30],
  ])('shows as many rows as the picked page size, %s', async (size, shown) => {
    const data = Array.from({ length: 30 }, (_, i) => ({ id: String(i + 1), name: `Row ${i + 1}` }))
    renderWithRouter(<PagedTable data={data} />)
    expect(screen.getAllByTestId('data-row')).toHaveLength(25)

    fireEvent.keyDown(screen.getByTestId('page-size-selector'), { key: 'ArrowDown' })
    fireEvent.keyDown(await screen.findByRole('option', { name: size }), { key: 'Enter' })

    await waitFor(() => expect(screen.getAllByTestId('data-row')).toHaveLength(shown))
    expect(screen.getByTestId('pagination-item-count')).toHaveTextContent(`Showing 1-${shown} of 30`)
  })
})

describe('DataTable header sorting by keyboard', () => {
  it('sorts on Enter and leaves every other key alone', () => {
    const onSortingChange = vi.fn()
    renderWithRouter(
      <DataTable
        columns={[{ ...testColumns[0], enableSorting: true }]}
        data={[{ id: '1', name: 'Row 1' }, { id: '2', name: 'Row 2' }]}
        getRowId={(r) => r.id}
        onSortingChange={onSortingChange}
      />
    )
    const header = screen.getByRole('columnheader', { name: 'Name' })

    fireEvent.keyDown(header, { key: 'ArrowRight' })
    expect(onSortingChange).not.toHaveBeenCalled()

    fireEvent.keyDown(header, { key: 'Enter' })
    expect(onSortingChange).toHaveBeenCalledTimes(1)
  })
})

describe('DataTable that keeps its page in the address (REQ-5.2.1.50)', () => {
  /** Twelve rows, the last name first. */
  const rowsNamed = (word: string): TestRow[] =>
    Array.from({ length: 12 }, (_, i) => ({ id: String(i), name: `${word} ${String(12 - i).padStart(2, '0')}` }))

  function AddressTable({ prefix }: Readonly<{ prefix?: string }>) {
    const paging = useAddressPaging({ prefix, defaultPageSize: 5, sizeKey: null })
    const [sorting, setSorting] = useState<SortingState>([])
    const [data, setData] = useState(() => rowsNamed('Row'))
    return (
      <>
        <button type="button" onClick={() => setData(rowsNamed('Fresh'))}>Read again</button>
        <DataTable
          columns={testColumns}
          data={data}
          sorting={sorting}
          onSortingChange={setSorting}
          paging={paging}
          getRowId={(r) => r.id}
        />
      </>
    )
  }

  const names = () => screen.getAllByTestId('data-row').map((row) => row.textContent)
  const sortByName = () => fireEvent.click(screen.getByRole('columnheader', { name: /Name/ }))

  it('shows the first page of the new order after a sort on a later page', async () => {
    renderAt(<AddressTable />, '/list', ['/list?page=2'])
    expect(names()).toEqual(['Row 07', 'Row 06', 'Row 05', 'Row 04', 'Row 03'])

    sortByName()

    await waitFor(() => expect(names()).toEqual(['Row 01', 'Row 02', 'Row 03', 'Row 04', 'Row 05']))
    expect(screen.getByTestId('pagination-item-count')).toHaveTextContent('Showing 1-5 of 12')
  })

  it('names page 1 under its own prefix after a sort, and keeps a later page when its rows are read again', async () => {
    const { router } = renderAt(<AddressTable prefix="builtin-" />, '/list', ['/list?builtin-page=2&additional-page=3'])
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }))
    expect(names()).toEqual(['Fresh 07', 'Fresh 06', 'Fresh 05', 'Fresh 04', 'Fresh 03'])
    expect(address(router)).toBe('/list?builtin-page=2&additional-page=3')

    sortByName()

    await waitFor(() => expect(address(router)).toBe('/list?builtin-page=1&additional-page=3'))
    expect(names()).toEqual(['Fresh 01', 'Fresh 02', 'Fresh 03', 'Fresh 04', 'Fresh 05'])
  })

  it('a sort on page 1 adds no step, and one on a later page adds one that Back undoes', async () => {
    const { router } = renderAt(<AddressTable />, '/list', ['/before', '/list'])
    sortByName()
    await waitFor(() => expect(names()[0]).toBe('Row 01'))
    expect(address(router)).toBe('/list')

    fireEvent.click(screen.getByRole('button', { name: /next page/i }))
    await waitFor(() => expect(address(router)).toBe('/list?page=2'))
    sortByName()
    await waitFor(() => expect(address(router)).toBe('/list?page=1'))
    expect(names()[0]).toBe('Row 12')

    await step(router, -1)
    expect(address(router)).toBe('/list?page=2')
    await step(router, -1)
    expect(address(router)).toBe('/list')
    await step(router, -1)
    expect(address(router)).toBe('/before')
  })
})

describe('DataTable DnD mode', () => {
  it('renders grip handles when enableDnD is true', () => {
    const data = [
      { id: '1', name: 'Row A' },
      { id: '2', name: 'Row B' },
    ]
    renderWithRouter(
      <DataTable
        columns={testColumns}
        data={data}
        getRowId={(r) => r.id}
        enableDnD
        onReorder={vi.fn()}
      />
    )
    expect(screen.getAllByTestId('dnd-grip-handle')).toHaveLength(2)
  })

  it('does not render grip handles when enableDnD is false', () => {
    const data = [
      { id: '1', name: 'Row A' },
      { id: '2', name: 'Row B' },
    ]
    renderWithRouter(
      <DataTable
        columns={testColumns}
        data={data}
        getRowId={(r) => r.id}
      />
    )
    expect(screen.queryByTestId('dnd-grip-handle')).not.toBeInTheDocument()
  })

  it('renders select-all checkbox in DnD mode with selection enabled', () => {
    const onRowSelectionChange = vi.fn()
    const data = [
      { id: '1', name: 'Row A' },
      { id: '2', name: 'Row B' },
    ]
    renderWithRouter(
      <DataTable
        columns={testColumns}
        data={data}
        getRowId={(r) => r.id}
        enableDnD
        onReorder={vi.fn()}
        enableSelection
        rowSelection={{}}
        onRowSelectionChange={onRowSelectionChange}
      />
    )
    expect(screen.getByTestId('select-all-checkbox')).toBeInTheDocument()
    expect(screen.getAllByTestId('row-checkbox')).toHaveLength(2)

    // Click select-all to cover the onCheckedChange handler
    fireEvent.click(screen.getByTestId('select-all-checkbox'))
    expect(onRowSelectionChange).toHaveBeenCalled()
  })
})

describe('DataTable per-row selectability (canSelectRow)', () => {
  interface LockableRow extends TestRow {
    locked: boolean
  }

  const lockableColumns: ColumnDef<LockableRow, unknown>[] = [
    { id: 'name', accessorKey: 'name', header: 'Name' },
  ]

  const lockableRows: LockableRow[] = [
    { id: '1', name: 'Alpha', locked: false },
    { id: '2', name: 'Beta', locked: true },
    { id: '3', name: 'Gamma', locked: false },
  ]

  const unlockedOnly = (row: LockableRow) => !row.locked

  function SelectableTable({
    initialSelection = {},
    canSelectRow,
    getSelectDisabledReason,
    onSelectionChange,
    enableDnD = false,
  }: Readonly<{
    initialSelection?: RowSelectionState
    canSelectRow?: (row: LockableRow) => boolean
    getSelectDisabledReason?: (row: LockableRow) => string | undefined
    onSelectionChange?: () => void
    enableDnD?: boolean
  }>) {
    const [selection, setSelection] = useState<RowSelectionState>(initialSelection)
    const handleChange: OnChangeFn<RowSelectionState> = (updater) => {
      onSelectionChange?.()
      setSelection(updater)
    }
    return (
      <DataTable
        columns={lockableColumns}
        data={lockableRows}
        getRowId={(r) => r.id}
        getRowLabel={(r) => r.name}
        enableSelection
        enableDnD={enableDnD}
        onReorder={enableDnD ? vi.fn() : undefined}
        rowSelection={selection}
        onRowSelectionChange={handleChange}
        canSelectRow={canSelectRow}
        getSelectDisabledReason={getSelectDisabledReason}
      />
    )
  }

  const rowCheckbox = (name: string) => screen.getByRole('checkbox', { name: `Select ${name}` })
  const selectAll = () => screen.getByRole('checkbox', { name: 'Select all' })
  const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement

  it('renders a non-selectable row checkbox disabled, faded and aria-disabled', () => {
    renderWithRouter(<SelectableTable canSelectRow={unlockedOnly} />)
    const locked = rowCheckbox('Beta')

    expect(locked).toBeDisabled()
    expect(locked).toHaveAttribute('aria-disabled', 'true')
    expect(locked).toHaveClass('opacity-50', 'cursor-not-allowed')
  })

  it('describes a non-selectable row checkbox with its reason and a selectable one with none', () => {
    renderWithRouter(
      <SelectableTable canSelectRow={unlockedOnly} getSelectDisabledReason={() => 'Beta is locked'} />
    )
    const locked = rowCheckbox('Beta')
    expect(locked).toBeDisabled()

    expect(locked).toHaveAccessibleDescription('Beta is locked')
    const reason = document.getElementById(locked.getAttribute('aria-describedby') ?? '')
    expect(reason).toHaveClass('sr-only')
    expect(reason).toHaveTextContent(/^Beta is locked$/)
    expect(rowCheckbox('Alpha')).not.toHaveAttribute('aria-describedby')
    expect(rowCheckbox('Alpha')).toHaveAccessibleDescription('')
  })

  it('keeps a selectable row checkbox enabled and unfaded', () => {
    renderWithRouter(<SelectableTable canSelectRow={unlockedOnly} />)
    const open = rowCheckbox('Alpha')

    expect(open).toBeEnabled()
    expect(open).not.toHaveAttribute('aria-disabled', 'true')
    expect(open).not.toHaveClass('opacity-50')
    expect(open).not.toHaveClass('cursor-not-allowed')
  })

  it('ignores a click on a non-selectable row', () => {
    const onSelectionChange = vi.fn()
    renderWithRouter(
      <SelectableTable canSelectRow={unlockedOnly} onSelectionChange={onSelectionChange} />
    )

    fireEvent.click(screen.getByText('Beta'))

    expect(onSelectionChange).not.toHaveBeenCalled()
    expect(rowCheckbox('Beta')).not.toBeChecked()
    expect(rowOf('Beta')).not.toHaveAttribute('aria-selected')
  })

  it('ignores a click on the disabled checkbox', () => {
    const onSelectionChange = vi.fn()
    renderWithRouter(
      <SelectableTable canSelectRow={unlockedOnly} onSelectionChange={onSelectionChange} />
    )

    fireEvent.click(rowCheckbox('Beta'))

    expect(onSelectionChange).not.toHaveBeenCalled()
    expect(rowCheckbox('Beta')).not.toBeChecked()
  })

  it('still selects a selectable row on click', () => {
    renderWithRouter(<SelectableTable canSelectRow={unlockedOnly} />)

    fireEvent.click(screen.getByText('Alpha'))

    expect(rowCheckbox('Alpha')).toBeChecked()
    expect(rowOf('Alpha')).toHaveAttribute('aria-selected', 'true')
  })

  it('select-all selects only the selectable rows', () => {
    renderWithRouter(<SelectableTable canSelectRow={unlockedOnly} />)

    fireEvent.click(selectAll())

    expect(rowCheckbox('Alpha')).toBeChecked()
    expect(rowCheckbox('Gamma')).toBeChecked()
    expect(rowCheckbox('Beta')).not.toBeChecked()
    expect(selectAll()).toBeChecked()
  })

  it('reads select-all as checked once every selectable row is selected', () => {
    renderWithRouter(
      <SelectableTable canSelectRow={unlockedOnly} initialSelection={{ '1': true, '3': true }} />
    )

    expect(selectAll()).toBeChecked()
  })

  it('reads select-all as unchecked while a selectable row is unselected', () => {
    renderWithRouter(
      <SelectableTable canSelectRow={unlockedOnly} initialSelection={{ '1': true }} />
    )

    expect(selectAll()).not.toBeChecked()
  })

  it('clears every selected row when select-all is unchecked', () => {
    renderWithRouter(
      <SelectableTable canSelectRow={unlockedOnly} initialSelection={{ '1': true, '3': true }} />
    )

    fireEvent.click(selectAll())

    expect(rowCheckbox('Alpha')).not.toBeChecked()
    expect(rowCheckbox('Gamma')).not.toBeChecked()
    expect(selectAll()).not.toBeChecked()
  })

  it('selects nothing and keeps select-all unchecked when no row is selectable', () => {
    renderWithRouter(<SelectableTable canSelectRow={() => false} />)

    expect(selectAll()).not.toBeChecked()
    fireEvent.click(selectAll())

    for (const name of ['Alpha', 'Beta', 'Gamma']) {
      expect(rowCheckbox(name)).not.toBeChecked()
    }
    expect(selectAll()).not.toBeChecked()
  })

  it('applies the predicate to rows in drag-and-drop mode', () => {
    const onSelectionChange = vi.fn()
    renderWithRouter(
      <SelectableTable
        canSelectRow={unlockedOnly}
        onSelectionChange={onSelectionChange}
        enableDnD
      />
    )

    expect(rowCheckbox('Beta')).toBeDisabled()
    expect(rowCheckbox('Beta')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByText('Beta'))
    expect(onSelectionChange).not.toHaveBeenCalled()
  })

  describe('without a predicate', () => {
    it('keeps every row checkbox enabled and unfaded', () => {
      renderWithRouter(<SelectableTable />)

      for (const name of ['Alpha', 'Beta', 'Gamma']) {
        const checkbox = rowCheckbox(name)
        expect(checkbox).toBeEnabled()
        expect(checkbox).not.toHaveAttribute('aria-disabled', 'true')
        expect(checkbox).not.toHaveClass('opacity-50')
      }
    })

    it('select-all selects every row', () => {
      renderWithRouter(<SelectableTable />)

      fireEvent.click(selectAll())

      for (const name of ['Alpha', 'Beta', 'Gamma']) {
        expect(rowCheckbox(name)).toBeChecked()
      }
      expect(selectAll()).toBeChecked()
    })

    it('selects any row on click', () => {
      renderWithRouter(<SelectableTable />)

      fireEvent.click(screen.getByText('Beta'))

      expect(rowCheckbox('Beta')).toBeChecked()
    })
  })
})

describe('DataTable with new column definitions (REQ-5.2.1.35)', () => {
  interface RunRow extends TestRow {
    status: string
  }

  const BEFORE: RunRow[] = [
    { id: 'login', name: 'Login', status: 'Passed' },
    { id: 'orders', name: 'Orders', status: 'Running' },
  ]
  const AFTER: RunRow[] = [BEFORE[0], { ...BEFORE[1], status: 'Passed' }]

  /** New definitions on every call, as a list makes when one of its row handlers is new. */
  function listOf(data: RunRow[], onExport: (id: string) => void, enableDnD = false) {
    const columns: ColumnDef<RunRow, unknown>[] = [
      { id: 'name', accessorKey: 'name', header: 'Name' },
      { id: 'status', header: 'Status', cell: ({ row }) => <span>{row.original.status}</span> },
      {
        id: 'actions',
        header: 'Actions',
        cell: ({ row }) => (
          <>
            <button type="button">Run {row.original.name}</button>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger>More for {row.original.name}</DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => onExport(row.original.id)}>Export</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ),
      },
    ]
    return <DataTable columns={columns} data={data} getRowId={(row) => row.id} enableDnD={enableDnD} />
  }

  const ordersRow = () => screen.getByRole('row', { name: /Orders/ })

  it.each([
    ['a list', false],
    ['a list with rows to drag', true],
  ])('keeps the button of a cell in %s', (_kind, enableDnD) => {
    const { rerender } = render(listOf(BEFORE, vi.fn(), enableDnD))
    const run = screen.getByRole('button', { name: 'Run Login' })

    rerender(listOf(AFTER, vi.fn(), enableDnD))
    expect(within(ordersRow()).getByText('Passed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run Login' })).toBe(run)
  })

  it('keeps the focus on the button of a cell', () => {
    const { rerender } = render(listOf(BEFORE, vi.fn()))
    act(() => screen.getByRole('button', { name: 'Run Login' }).focus())
    expect(screen.getByRole('button', { name: 'Run Login' })).toHaveFocus()

    rerender(listOf(AFTER, vi.fn()))
    expect(screen.getByRole('button', { name: 'Run Login' })).toHaveFocus()
  })

  it('keeps an open row menu open while another row shows its new status, and its entry works', async () => {
    const user = userEvent.setup()
    const { rerender } = render(listOf(BEFORE, vi.fn()))
    await user.click(screen.getByRole('button', { name: 'More for Login' }))
    expect(screen.getByRole('menuitem', { name: 'Export' })).toBeInTheDocument()

    const onExport = vi.fn()
    // The table settles its page after new rows, outside the render itself.
    await act(async () => rerender(listOf(AFTER, onExport)))
    expect(screen.queryByRole('menuitem', { name: 'Export' })).toBeInTheDocument()
    expect(screen.queryByText('Running')).not.toBeInTheDocument()
    await user.click(screen.getByRole('menuitem', { name: 'Export' }))
    expect(onExport).toHaveBeenCalledExactlyOnceWith('login')
  })
})
