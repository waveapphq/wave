/** Table of a Network settings page, its search and paging kept in the address (NET-3, REQ-5.2.1.50). */

import { useMemo, useState, type ReactNode } from 'react'
import {
  functionalUpdate,
  type ColumnDef,
  type RowSelectionState,
  type SortingState,
} from '@tanstack/react-table'
import { DataTable } from '@/components/shared/data-table/data-table'
import { SearchInput } from '@/components/ui/search-input'
import { useAddressPaging } from '@/hooks/use-data-table'
import { useUrlListFilters, type FilterKinds } from '@/hooks/use-url-list-filters'

const PAGE_SIZE = 10
const SEARCH_WAIT_MS = 300
const NO_SORTING: SortingState = []
const FILTER_KINDS: FilterKinds<{ search: string }> = { search: 'text' }

export interface NetworkTableSelection {
  active: boolean
  selected: RowSelectionState
  onChange: (next: RowSelectionState) => void
}

export interface NetworkTableProps<T> {
  columns: ColumnDef<T, unknown>[]
  data: T[]
  /** Module-level, like `searchText`, so the page index survives a parent render. */
  getRowId: (row: T) => string
  getRowLabel: (row: T) => string
  searchPlaceholder: string
  /** The text a search matches, case-insensitive; it may hold fields no column shows. */
  searchText: (row: T) => string
  /** Plural, lower case: "hosts" reads "Showing 1-10 of 27 hosts". */
  entityName: string
  emptyMessage: string
  emptyAction?: ReactNode
  actions?: ReactNode
  selection?: NetworkTableSelection
  loading?: boolean
  /** The sort the table opens with; headers change it from there. */
  defaultSorting?: SortingState
  /** Stands before each name in the address, for a page with two tables. */
  addressPrefix?: string
  'data-testid': string
}

export function NetworkTable<T>({
  columns,
  data,
  getRowId,
  getRowLabel,
  searchPlaceholder,
  searchText,
  entityName,
  emptyMessage,
  emptyAction,
  actions,
  selection,
  loading = false,
  defaultSorting = NO_SORTING,
  addressPrefix,
  'data-testid': testId,
}: Readonly<NetworkTableProps<T>>) {
  const paging = useAddressPaging({
    prefix: addressPrefix,
    defaultPageSize: PAGE_SIZE,
    sizeKey: `page-size.${testId}`,
  })
  const { filters, handleFilterChange } = useUrlListFilters<{ search: string }>({
    kinds: FILTER_KINDS,
    prefix: addressPrefix,
    pageSize: paging.pageSize,
  })
  const search = (query: string) => handleFilterChange({ search: query })
  const [sorting, setSorting] = useState<SortingState>(defaultSorting)

  const needle = filters.search.trim().toLowerCase()
  const rows = useMemo(
    () => (needle ? data.filter((row) => searchText(row).toLowerCase().includes(needle)) : data),
    [data, needle, searchText],
  )
  const searchMissed = needle !== '' && rows.length === 0 && data.length > 0

  return (
    <div data-testid={testId} className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <SearchInput
          size="sm"
          className="w-64"
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder.replace(/…$/, '')}
          autoComplete="off"
          spellCheck={false}
          defaultValue={filters.search}
          onSearch={search}
          onClear={() => search('')}
          debounceMs={SEARCH_WAIT_MS}
        />
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      <DataTable
        columns={columns}
        data={rows}
        sorting={sorting}
        onSortingChange={setSorting}
        entityName={entityName}
        paging={paging}
        enableSelection={selection?.active ?? false}
        rowSelection={selection?.selected}
        onRowSelectionChange={
          selection && ((updater) => selection.onChange(functionalUpdate(updater, selection.selected)))
        }
        loading={loading}
        emptyMessage={searchMissed ? `No matching ${entityName} found` : emptyMessage}
        emptyAction={searchMissed ? undefined : emptyAction}
        getRowId={getRowId}
        getRowLabel={getRowLabel}
      />
    </div>
  )
}
