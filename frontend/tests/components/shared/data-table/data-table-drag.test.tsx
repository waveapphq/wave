// Rows a person drags or selects, a grouped header, and the sorting option.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import type { ColumnDef } from '@tanstack/react-table'

// jsdom has no pointer layout, so the drag context hands its handlers to the test.
const drag = vi.hoisted(() => ({ contexts: [] as import('@dnd-kit/core').DndContextProps[], dragging: '' }))
vi.mock('@dnd-kit/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dnd-kit/core')>()),
  DndContext: (props: import('@dnd-kit/core').DndContextProps) => {
    drag.contexts.push(props)
    return <>{props.children}</>
  },
  DragOverlay: ({ children }: { children?: React.ReactNode }) => <div data-testid="overlay">{children}</div>,
}))
vi.mock('@dnd-kit/sortable', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dnd-kit/sortable')>()),
  SortableContext: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useSortable: ({ id }: { id: string }) => ({
    setNodeRef: () => {},
    setActivatorNodeRef: () => {},
    attributes: {},
    listeners: {},
    transform: null,
    transition: undefined,
    isDragging: id === drag.dragging,
  }),
}))

import { DataTable } from '@/components/shared/data-table/data-table'

interface Item {
  id: string
  name: string
}

const COLUMNS: ColumnDef<Item, unknown>[] = [{ id: 'name', accessorKey: 'name', header: 'Name' }]
const ROWS: Item[] = [
  { id: 'a', name: 'Alpha' },
  { id: 'b', name: 'Beta' },
]

type TableProps = Partial<React.ComponentProps<typeof DataTable<Item>>>

function renderTable(props: TableProps = {}) {
  return render(<DataTable columns={COLUMNS} data={ROWS} getRowId={(row) => row.id} enableDnD {...props} />)
}

const context = () => drag.contexts.at(-1)!
const start = (id: string) => act(() => context().onDragStart!({ active: { id } } as never))
const end = (id: string, over: string | null) =>
  act(() => context().onDragEnd!({ active: { id }, over: over === null ? null : { id: over } } as never))
const rowOf = (id: string) => document.querySelector<HTMLElement>(`[data-row-id="${id}"]`)!

beforeEach(() => {
  drag.contexts = []
  drag.dragging = ''
})

describe('DataTable - a drag', () => {
  it('shows the label of the dragged row until it is dropped', () => {
    renderTable({ getRowLabel: (row) => row.name })
    expect(screen.queryByTestId('dnd-drag-overlay')).not.toBeInTheDocument()

    start('b')
    expect(screen.getByTestId('dnd-drag-overlay')).toHaveTextContent('Beta')
    end('b', null)

    expect(screen.queryByTestId('dnd-drag-overlay')).not.toBeInTheDocument()
  })

  it('shows the id of the dragged row when the table has no labels', () => {
    renderTable()

    start('b')

    expect(screen.getByTestId('dnd-drag-overlay')).toHaveTextContent('b')
  })

  it('shows nothing once the drag is canceled', () => {
    renderTable()
    start('b')
    expect(screen.getByTestId('dnd-drag-overlay')).toBeInTheDocument()

    act(() => context().onDragCancel!({} as never))

    expect(screen.queryByTestId('dnd-drag-overlay')).not.toBeInTheDocument()
  })

  it('hands over the new order', () => {
    const onReorder = vi.fn()
    renderTable({ onReorder })

    end('b', 'a')

    expect(onReorder).toHaveBeenCalledExactlyOnceWith(['b', 'a'])
  })

  it.each([
    ['outside the rows', null],
    ['on itself', 'b'],
  ])('keeps the order of a row dropped %s', (_where, over) => {
    const onReorder = vi.fn()
    renderTable({ onReorder })

    end('b', over)

    expect(onReorder).not.toHaveBeenCalled()
  })

  it('keeps the order when nobody takes the new one', () => {
    renderTable()

    end('b', 'a')

    expect([rowOf('a'), rowOf('b')].map((row) => row.textContent)).toEqual(['Alpha', 'Beta'])
    expect(rowOf('a').compareDocumentPosition(rowOf('b'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('fades only the row that is dragged', () => {
    drag.dragging = 'a'
    renderTable()

    expect(rowOf('a')).toHaveClass('opacity-50')
    expect(rowOf('b')).not.toHaveClass('opacity-50')
  })

  it('marks only the selected row', () => {
    renderTable({ enableSelection: true, rowSelection: { a: true } })

    expect(rowOf('a')).toHaveClass('bg-muted/30')
    expect(rowOf('b')).not.toHaveClass('bg-muted/30')
  })
})

describe('DataTable - headers and options', () => {
  it('leaves the cell above an ungrouped column empty', () => {
    renderTable({
      enableDnD: false,
      columns: [
        { id: 'name', accessorKey: 'name', header: 'Name' },
        { id: 'group', header: 'Group', columns: [{ id: 'id', accessorKey: 'id', header: 'Id' }] },
      ],
    })

    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent)
    expect(headers).toEqual(['', 'Group', 'Name', 'Id'])
  })

  it.each([undefined, null])('sorts its columns when told %s, unless told not to', (enableSorting) => {
    const { rerender } = renderTable({ enableDnD: false, enableSorting: enableSorting as undefined })
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveAttribute('aria-sort', 'none')

    rerender(<DataTable columns={COLUMNS} data={ROWS} getRowId={(row) => row.id} enableSorting={false} />)

    expect(screen.getByRole('columnheader', { name: 'Name' })).not.toHaveAttribute('aria-sort')
  })
})
