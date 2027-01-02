/**
 * Shared DataTable component.
 *
 * Generic table backed by TanStack Table for headless state management
 * and shadcn Table primitives for rendering. Handles sorting, pagination,
 * selection, column visibility, loading skeletons, and empty states.
 *
 * Entity pages provide column definitions and data - this component
 * handles everything else.
 */

import { useCallback, useId, useMemo, useState, type ReactNode } from 'react'
import {
  flexRender,
  getCoreRowModel,
  getExpandedRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type Cell,
  type CellContext,
  type ExpandedState,
  type OnChangeFn,
  type Row,
  type SortingState,
  type Table,
  type RowSelectionState,
  type VisibilityState,
} from '@tanstack/react-table'
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensors,
  useSensor,
  DragOverlay,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import { ConditionalTooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import type { AddressPaging } from '@/hooks/use-data-table'
import type { DataTableColumnMeta, DataTableProps } from './types'
import { DataTableSkeleton } from './data-table-skeleton'
import { DataTableEmpty } from './data-table-empty'
import { DataTablePagination } from './data-table-pagination'
import { DataTableToolbar } from './data-table-toolbar'

const SORT_ARIA: Record<string, 'ascending' | 'descending'> = {
  asc: 'ascending',
  desc: 'descending',
}

/** A button inside a header, such as Expand All, never sorts its column. */
function isFromHeaderButton(e: React.SyntheticEvent): boolean {
  return (e.target as HTMLElement).closest('button') !== null
}

function handleSortKeyDown(toggle: () => void) {
  return (e: React.KeyboardEvent) => {
    if (isFromHeaderButton(e)) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      toggle()
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function DataTableHeaderCell({ header }: Readonly<{ header: any }>) {
  const meta = header.column.columnDef.meta as DataTableColumnMeta | undefined
  const canSort: boolean = header.column.getCanSort()
  const sorted = header.column.getIsSorted()
  let stickyClass = ''
  if (meta?.sticky === 'left') stickyClass = 'sticky left-0 bg-card'
  else if (meta?.sticky === 'right') stickyClass = 'sticky right-0 bg-card'

  return (
    <th
      scope="col"
      aria-sort={canSort ? (SORT_ARIA[sorted as string] ?? 'none') : undefined}
      className={cn('px-4 py-3 text-left font-semibold', meta?.width, stickyClass, canSort && 'cursor-pointer select-none')}
      onClick={canSort ? (e) => { if (!isFromHeaderButton(e)) header.column.toggleSorting() } : undefined}
      onKeyDown={canSort ? handleSortKeyDown(header.column.toggleSorting) : undefined}
      tabIndex={canSort ? 0 : undefined}
    >
      {header.isPlaceholder
        ? null
        : flexRender(header.column.columnDef.header as never, header.getContext() as never)}
    </th>
  )
}

/**
 * Compute new row ID order after a drag-and-drop reorder.
 * Pure function for testability.
 */
export function computeReorderedIds<TData>(
  rows: Row<TData>[],
  activeId: string,
  overId: string,
): string[] | null {
  if (activeId === overId) return null
  const ids = rows.map(r => r.id)
  const oldIndex = ids.indexOf(activeId)
  const newIndex = ids.indexOf(overId)
  if (oldIndex === -1 || newIndex === -1) return null
  const copy = [...ids]
  const [removed] = copy.splice(oldIndex, 1)
  copy.splice(newIndex, 0, removed)
  return copy
}

function SortableRow<TData>({ row, rowProps, children }: Readonly<{
  row: Row<TData>
  rowProps: Record<string, unknown>
  children: (gripProps: Record<string, unknown>) => ReactNode
}>) {
  const {
    setNodeRef,
    setActivatorNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: row.id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  const { className: rowClassName, ...restRowProps } = rowProps

  return (
    <tr
      ref={setNodeRef}
      style={style}
      className={cn(
        'group border-b border-border transition-colors hover:bg-subtle',
        isDragging && 'opacity-50',
        rowClassName as string,
      )}
      {...restRowProps}
    >
      {children({
        ref: setActivatorNodeRef,
        ...attributes,
        ...listeners,
      })}
    </tr>
  )
}

/** Extracted table head to reduce DataTable cognitive complexity. */
function DataTableHead({ headerGroups, enableSelection, enableDnD, loading, allSelected, onToggleAllSelected }: Readonly<{
  headerGroups: { id: string; headers: { id: string }[] }[]
  enableSelection: boolean
  enableDnD: boolean
  loading: boolean
  allSelected: boolean
  onToggleAllSelected: (checked: boolean) => void
}>) {
  return (
    <thead className="sticky top-0 z-10 bg-card">
      {headerGroups.map((headerGroup) => (
        <tr key={headerGroup.id} className="border-b-2 border-border">
          {enableDnD && <th scope="col" className="w-8 bg-card px-2 py-3" />}
          {enableSelection && (
            <th
              scope="col"
              aria-label="Select all"
              data-testid="selection-column"
              className="sticky left-0 w-7 bg-card px-2 py-3 text-left font-semibold"
            >
              {!loading && (
                <Checkbox
                  checked={allSelected}
                  onCheckedChange={(checked: boolean) => onToggleAllSelected(checked)}
                  aria-label="Select all"
                  data-testid="select-all-checkbox"
                />
              )}
              {loading && <Checkbox disabled />}
            </th>
          )}
          {headerGroup.headers.map((header: { id: string }) => (
            <DataTableHeaderCell key={header.id} header={header} />
          ))}
        </tr>
      ))}
    </thead>
  )
}

/** Calls a cell function instead of mounting it, so new column definitions keep the cell's elements (REQ-5.2.1.35). */
function renderCell<TData>(cell: Cell<TData, unknown>): ReactNode {
  const render = cell.column.columnDef.cell as (context: CellContext<TData, unknown>) => ReactNode
  return render(cell.getContext())
}

/** Extracted row renderer to reduce DataTable cognitive complexity. */
function DataTableRow<TData>({ row, rowTestId, enableDnD, enableSelection, getRowLabel, getSelectDisabledReason }: Readonly<{
  row: Row<TData>
  rowTestId: string
  enableDnD: boolean
  enableSelection: boolean
  getRowLabel?: (row: TData) => string
  getSelectDisabledReason?: (row: TData) => string | undefined
}>) {
  const isSelected = row.getIsSelected()
  const canSelect = row.getCanSelect()
  const disabledReason = canSelect ? undefined : getSelectDisabledReason?.(row.original)
  const disabledReasonId = useId()

  function renderCells() {
    return (
      <>
        {enableSelection && (
          <td className="sticky left-0 w-7 bg-card px-2 py-3 transition-colors group-hover:bg-subtle">
            <ConditionalTooltip content={disabledReason} disabled side="right">
              {/* A disabled control gets no hover; the wrapper carries its tooltip. */}
              <span className="inline-flex">
                <Checkbox
                  checked={isSelected}
                  disabled={!canSelect}
                  aria-disabled={canSelect ? undefined : true}
                  className={cn(!canSelect && 'opacity-50 cursor-not-allowed')}
                  onCheckedChange={(checked: boolean) => row.toggleSelected(!!checked)}
                  aria-label={getRowLabel ? `Select ${getRowLabel(row.original)}` : 'Select row'}
                  aria-describedby={disabledReason ? disabledReasonId : undefined}
                  data-testid="row-checkbox"
                />
                {disabledReason && <span id={disabledReasonId} className="sr-only">{disabledReason}</span>}
              </span>
            </ConditionalTooltip>
          </td>
        )}
        {row.getVisibleCells().map((cell) => {
          const meta = cell.column.columnDef.meta as DataTableColumnMeta | undefined
          return (
            <td
              key={cell.id}
              className={cn(
                'px-4 py-3',
                meta?.sticky === 'left' && 'sticky left-0 bg-card transition-colors group-hover:bg-subtle',
                meta?.sticky === 'right' && 'sticky right-0 bg-card transition-colors group-hover:bg-subtle',
              )}
            >
              {renderCell(cell)}
            </td>
          )
        })}
      </>
    )
  }

  const rowProps = {
    'data-testid': rowTestId,
    'data-row-id': row.id,
    'data-selected': isSelected ? 'true' : undefined,
    'aria-selected': isSelected || undefined,
  }

  const handleRowClick = enableSelection ? (e: React.MouseEvent) => {
    if (!canSelect) return
    const target = e.target as HTMLElement
    if (target.closest('button, a, input, [role="menuitem"], [role="checkbox"]')) return
    row.toggleSelected(!isSelected)
  } : undefined

  if (enableDnD) {
    return (
      <SortableRow
        row={row}
        rowProps={{
          className: cn(isSelected && 'bg-muted/30', enableSelection && canSelect && 'cursor-pointer'),
          ...rowProps,
          onClick: handleRowClick,
        }}
      >
        {(gripProps: Record<string, unknown>) => (
          <>
            <td className="w-8 px-2 py-3">
              <div
                {...gripProps}
                data-testid="dnd-grip-handle"
                className="flex items-center justify-center cursor-grab"
              >
                <GripVertical className="h-4 w-4 text-muted-foreground/50" />
              </div>
            </td>
            {renderCells()}
          </>
        )}
      </SortableRow>
    )
  }

  return (
    <tr
      {...rowProps}
      className={cn(
        'group border-b border-border transition-colors hover:bg-subtle',
        isSelected && 'bg-muted/30',
        enableSelection && canSelect && 'cursor-pointer',
      )}
      onClick={handleRowClick}
    >
      {renderCells()}
    </tr>
  )
}

/** Table body: skeleton, empty, or data rows. */
function DataTableBody<TData>({ rows, columns, loading, skeletonRowCount, enableSelection, enableDnD, totalColumnCount, rowTestId, emptyIcon, emptyMessage, emptyAction, getRowLabel, getSelectDisabledReason }: Readonly<{
  rows: Row<TData>[]
  columns: { id?: string; meta?: unknown }[]
  loading: boolean
  skeletonRowCount: number
  enableSelection: boolean
  enableDnD: boolean
  totalColumnCount: number
  rowTestId: string
  emptyIcon?: ReactNode
  emptyMessage?: string
  emptyAction?: ReactNode
  getRowLabel?: (row: TData) => string
  getSelectDisabledReason?: (row: TData) => string | undefined
}>) {
  return (
    <tbody>
      {loading && (
        <DataTableSkeleton
          columns={columns as Parameters<typeof DataTableSkeleton>[0]['columns']}
          rowCount={skeletonRowCount}
          enableSelection={enableSelection}
        />
      )}
      {!loading && rows.length === 0 && (
        <DataTableEmpty
          colSpan={totalColumnCount}
          icon={emptyIcon}
          message={emptyMessage}
          action={emptyAction}
        />
      )}
      {!loading && rows.map((row) => (
        <DataTableRow
          key={row.id}
          row={row}
          rowTestId={rowTestId}
          enableDnD={enableDnD}
          enableSelection={enableSelection}
          getRowLabel={getRowLabel}
          getSelectDisabledReason={getSelectDisabledReason}
        />
      ))}
    </tbody>
  )
}

/** DnD wrapper with DndContext, SortableContext, and DragOverlay. */
function DataTableDnDWrapper<TData>({ rows, onReorder, ariaLabel, headProps, tableBody, getRowLabel }: Readonly<{
  rows: Row<TData>[]
  onReorder?: (newOrder: string[]) => void
  ariaLabel?: string
  headProps: Parameters<typeof DataTableHead>[0]
  tableBody: ReactNode
  getRowLabel?: (row: TData) => string
}>) {
  const [activeRowId, setActiveRowId] = useState<string | null>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveRowId(String(event.active.id))
  }, [])

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    setActiveRowId(null)
    const { active, over } = event
    if (!over || !onReorder) return
    const reordered = computeReorderedIds(rows, String(active.id), String(over.id))
    if (reordered) onReorder(reordered)
  }, [rows, onReorder])

  const handleDragCancel = useCallback(() => {
    setActiveRowId(null)
  }, [])

  const activeRow = activeRowId ? rows.find(r => r.id === activeRowId) : null

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <SortableContext items={rows.map(r => r.id)} strategy={verticalListSortingStrategy}>
        <table role="table" aria-label={ariaLabel} className="w-full border-collapse text-sm">
          <DataTableHead {...headProps} />
          {tableBody}
        </table>
      </SortableContext>
      <DragOverlay>
        {activeRow && (
          <div
            data-testid="dnd-drag-overlay"
            className="flex items-center gap-2 rounded-md border bg-card px-4 py-3 text-sm shadow-lg"
          >
            <GripVertical className="h-4 w-4 text-muted-foreground/50" />
            <span>{getRowLabel ? getRowLabel(activeRow.original) : activeRow.id}</span>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  )
}

/** Build TanStack table config - extracted to reduce DataTable cognitive complexity. */
function buildTableOptions<TData>(opts: {
  props: Pick<DataTableProps<TData>, 'data' | 'columns' | 'enableSorting' | 'onSortingChange' | 'onRowSelectionChange' | 'onColumnVisibilityChange' | 'getRowId' | 'getSubRows' | 'getRowCanExpand' | 'onExpandedChange'>
  manualSorting: boolean
  enableRowSelection: boolean | ((row: Row<TData>) => boolean)
  clientSidePagination: boolean
  sorting: SortingState
  rowSelection: RowSelectionState
  columnVisibility: VisibilityState
  expansionEnabled: boolean
  expanded: ExpandedState
}) {
  const { props, manualSorting, enableRowSelection, clientSidePagination, expansionEnabled } = opts
  return {
    data: props.data,
    columns: props.columns,
    getCoreRowModel: getCoreRowModel(),
    ...(manualSorting
      ? { manualSorting: true }
      : { getSortedRowModel: getSortedRowModel() }),
    enableSorting: props.enableSorting ?? true,
    enableSortingRemoval: true,
    sortDescFirst: false,
    state: {
      sorting: opts.sorting,
      rowSelection: opts.rowSelection,
      columnVisibility: opts.columnVisibility,
      ...(expansionEnabled ? { expanded: opts.expanded } : {}),
    },
    onSortingChange: props.onSortingChange,
    enableRowSelection,
    onRowSelectionChange: props.onRowSelectionChange,
    onColumnVisibilityChange: props.onColumnVisibilityChange,
    getRowId: props.getRowId,
    ...(expansionEnabled && {
      getSubRows: props.getSubRows,
      getExpandedRowModel: getExpandedRowModel(),
      getRowCanExpand: props.getRowCanExpand,
      onExpandedChange: props.onExpandedChange as OnChangeFn<ExpandedState>,
    }),
    // A page counts its top rows, and an open one shows all its children on it.
    ...(clientSidePagination && { getPaginationRowModel: getPaginationRowModel(), paginateExpandedRows: false }),
  }
}

/** Shows the page the address names, or the last one when it names a later one. */
function showAddressPage<TData>(table: Table<TData>, { page, pageSize }: AddressPaging): void {
  const pageCount = Math.max(1, Math.ceil(table.getPrePaginationRowModel().rows.length / pageSize))
  const pagination = { pageIndex: Math.min(page, pageCount) - 1, pageSize }
  table.setOptions((prev) => ({ ...prev, state: { ...prev.state, pagination } }))
}

/** Pagination state - extracted to reduce DataTable cognitive complexity. */
function usePagination(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  table: any,
  pageInfo: DataTableProps<unknown>['pageInfo'],
  onPageChange: ((page: number) => void) | undefined,
  onPageSizeChange: ((size: number) => void) | undefined,
  totalItems: number,
  paging: AddressPaging | undefined,
) {
  const effectivePageInfo = pageInfo ?? (paging ? {
    currentPage: table.getState().pagination.pageIndex + 1,
    pageSize: table.getState().pagination.pageSize,
    totalItems,
    totalPages: table.getPageCount(),
  } : undefined)

  const handlePageChange = pageInfo ? onPageChange : paging?.onPageChange
  const handlePageSizeChange = pageInfo ? onPageSizeChange : paging?.onPageSizeChange

  return { effectivePageInfo, handlePageChange, handlePageSizeChange }
}

export function DataTable<TData>({
  columns,
  data,
  sorting,
  onSortingChange,
  manualSorting = false,
  enableSorting = true,
  pageInfo,
  onPageChange,
  onPageSizeChange,
  entityName,
  paging,
  enableDnD = false,
  onReorder,
  enableSelection = false,
  rowSelection,
  onRowSelectionChange,
  bulkActions,
  canSelectRow,
  getSelectDisabledReason,
  columnVisibility,
  onColumnVisibilityChange,
  loading = false,
  skeletonRowCount = 9,
  emptyIcon,
  emptyMessage,
  emptyAction,
  getRowId,
  getRowLabel,
  getSubRows,
  expanded,
  onExpandedChange,
  getRowCanExpand,
  className,
  'data-testid': dataTestId,
}: Readonly<DataTableProps<TData>>): ReactNode {
  const expansionEnabled = getSubRows !== undefined

  const stableSorting = useMemo(() => sorting ?? [], [sorting])
  const stableRowSelection = useMemo(() => rowSelection ?? {}, [rowSelection])
  const stableColumnVisibility = useMemo(() => columnVisibility ?? {}, [columnVisibility])
  const stableExpanded = useMemo<ExpandedState>(() => expanded ?? {}, [expanded])
  const enableRowSelection = enableSelection && canSelectRow
    ? (row: Row<TData>) => canSelectRow(row.original)
    : enableSelection

  // The sort is not in the address, so a new order goes back to its first page here.
  const handleSortingChange: OnChangeFn<SortingState> = (updater) => {
    onSortingChange?.(updater)
    if (paging && table.getState().pagination.pageIndex > 0) paging.onPageChange(1)
  }

  const table = useReactTable({ ...buildTableOptions({
    props: { data, columns, enableSorting, onSortingChange: handleSortingChange, onRowSelectionChange, onColumnVisibilityChange, getRowId, getSubRows, getRowCanExpand, onExpandedChange },
    manualSorting, enableRowSelection, clientSidePagination: paging !== undefined,
    sorting: stableSorting, rowSelection: stableRowSelection, columnVisibility: stableColumnVisibility,
    expansionEnabled, expanded: stableExpanded,
  }), autoResetPageIndex: paging === undefined })
  if (paging) showAddressPage(table, paging)

  const rows = table.getRowModel().rows
  const headerGroups = table.getHeaderGroups()
  const selectedCount = Object.keys(rowSelection ?? {}).length

  const pagination = usePagination(table, pageInfo, onPageChange, onPageSizeChange, data.length, paging)

  const allSelected = rows.length > 0 && table.getIsAllPageRowsSelected()

  const totalColumnCount = columns.length + (enableSelection ? 1 : 0) + (enableDnD ? 1 : 0)
  const rowTestId = entityName ? `${entityName.replace(/s$/, '')}-row` : 'data-row'
  const ariaLabel = entityName ? entityName.charAt(0).toUpperCase() + entityName.slice(1) : undefined

  const tableBody = (
    <DataTableBody
      rows={rows}
      columns={columns}
      loading={loading}
      skeletonRowCount={skeletonRowCount}
      enableSelection={enableSelection}
      enableDnD={enableDnD}
      totalColumnCount={totalColumnCount}
      rowTestId={rowTestId}
      emptyIcon={emptyIcon}
      emptyMessage={emptyMessage}
      emptyAction={emptyAction}
      getRowLabel={getRowLabel}
      getSelectDisabledReason={getSelectDisabledReason}
    />
  )

  const headProps = {
    headerGroups,
    enableSelection,
    loading,
    allSelected,
    onToggleAllSelected: (checked: boolean) => table.toggleAllPageRowsSelected(!!checked),
  }

  return (
    <div data-testid={dataTestId} className={cn('flex flex-1 min-h-0 flex-col gap-4', className)}>
      {bulkActions && selectedCount > 0 && (
        <DataTableToolbar selectedCount={selectedCount}>
          {bulkActions}
        </DataTableToolbar>
      )}

      <div className="flex-1 min-h-0 overflow-auto">
        {enableDnD ? (
          <DataTableDnDWrapper
            rows={rows}
            onReorder={onReorder}
            ariaLabel={ariaLabel}
            headProps={{ ...headProps, enableDnD: true }}
            tableBody={tableBody}
            getRowLabel={getRowLabel}
          />
        ) : (
          <table role="table" aria-label={ariaLabel} className="w-full border-collapse text-sm">
            <DataTableHead {...headProps} enableDnD={false} />
            {tableBody}
          </table>
        )}
      </div>

      {pagination.effectivePageInfo && pagination.handlePageChange && pagination.handlePageSizeChange && (
        <DataTablePagination
          pageInfo={pagination.effectivePageInfo}
          entityName={entityName}
          loading={loading}
          onPageChange={pagination.handlePageChange}
          onPageSizeChange={pagination.handlePageSizeChange}
        />
      )}
    </div>
  )
}
