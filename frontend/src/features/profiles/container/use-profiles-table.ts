/**
 * Profile table UI hooks
 *
 * Manages filtering, pagination, sorting, column visibility,
 * and row selection state for the profiles list table.
 *
 * Delegates state management to the shared useDataTable hook;
 * keeps filter logic feature-specific.
 */

import { useCallback, useState } from 'react'
import type { OnChangeFn, RowSelectionState, SortingState, VisibilityState } from '@tanstack/react-table'
import type { Filters } from '@/features/profiles/components/profiles-filters'
import type { PageInfo } from '@/components/shared/tables/table-utils'
import { useDataTable } from '@/hooks/use-data-table'
import { useUrlListFilters, type FilterKinds } from '@/hooks/use-url-list-filters'

export type { PageInfo } from '@/components/shared/tables/table-utils'

const DEFAULT_COLUMNS = ['name', 'type', 'tags', 'environments', 'usage']

const FILTER_KINDS: FilterKinds<Filters> = { search: 'text', type: 'text', tags: 'list' }

export interface UseProfilesTableReturn {
  // Filters
  filters: Filters
  handleFilterChange: (newFilters: Filters) => void
  // Sorting (TanStack native)
  sorting: SortingState
  onSortingChange: OnChangeFn<SortingState>
  sortColumn: string | null
  sortDirection: 'asc' | 'desc' | null
  // Columns (TanStack native)
  columnVisibility: VisibilityState
  onColumnVisibilityChange: OnChangeFn<VisibilityState>
  visibleColumns: string[]
  handleColumnToggle: (columnId: string, visible: boolean) => void
  // Pagination
  pageInfo: PageInfo
  setPageInfo: React.Dispatch<React.SetStateAction<PageInfo>>
  handlePageChange: (page: number) => void
  handlePageSizeChange: (pageSize: number) => void
  // Selection (TanStack native)
  rowSelection: RowSelectionState
  onRowSelectionChange: OnChangeFn<RowSelectionState>
  selectedIds: string[]
  selectionModeActive: boolean
  handleEnterSelectionMode: () => void
  handleExitSelectionMode: () => void
}

export function useProfilesTable(): UseProfilesTableReturn {
  // Shared table state: sort, pagination, columns, selection
  const {
    pageInfo,
    setPageInfo,
    onPageChange,
    onPageSizeChange,
    sorting,
    onSortingChange,
    sortColumn,
    sortDirection,
    columnVisibility,
    onColumnVisibilityChange,
    visibleColumns,
    toggleColumn,
    rowSelection,
    onRowSelectionChange,
    selectedIds,
    clearSelection,
  } = useDataTable({
    defaultVisibleColumns: DEFAULT_COLUMNS,
    visibleColumnsStorageKey: 'wave_profiles_visible_columns',
    defaultSorting: [{ id: 'name', desc: false }],
  })

  const { filters, handleFilterChange } = useUrlListFilters<Filters>({
    kinds: FILTER_KINDS,
    pageSize: pageInfo.pageSize,
    setPageInfo,
  })

  // Selection mode state
  const [selectionModeActive, setSelectionModeActive] = useState(false)

  const handleEnterSelectionMode = useCallback(() => {
    setSelectionModeActive(true)
    clearSelection()
  }, [clearSelection])

  const handleExitSelectionMode = useCallback(() => {
    setSelectionModeActive(false)
    clearSelection()
  }, [clearSelection])

  return {
    filters,
    handleFilterChange,
    sorting,
    onSortingChange,
    sortColumn,
    sortDirection,
    columnVisibility,
    onColumnVisibilityChange,
    visibleColumns,
    handleColumnToggle: toggleColumn,
    pageInfo,
    setPageInfo,
    handlePageChange: onPageChange,
    handlePageSizeChange: onPageSizeChange,
    rowSelection,
    onRowSelectionChange,
    selectedIds,
    selectionModeActive,
    handleEnterSelectionMode,
    handleExitSelectionMode,
  }
}
