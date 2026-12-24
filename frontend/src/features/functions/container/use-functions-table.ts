/**
 * Functions Table Hook.
 *
 * Table presentation state: filters (search + tags), pagination, sorting,
 * column visibility, and selection. Delegates the shared concerns to
 * useDataTable; keeps the Function-specific filter shape local.
 */

import { useCallback, useState } from 'react'
import type { FunctionsFiltersState } from '@/features/functions/components/functions-filters'
import type { EntityTableResult } from '@/components/shared/tables/table-utils'
import { useDataTable } from '@/hooks/use-data-table'
import { useUrlListFilters, type FilterKinds } from '@/hooks/use-url-list-filters'

const VISIBLE_COLUMNS_KEY = 'wave_functions_visible_columns'
const DEFAULT_COLUMNS = ['name', 'version', 'updated']

const FILTER_KINDS: FilterKinds<FunctionsFiltersState> = { search: 'text', tags: 'list' }

export type FunctionsTableResult = EntityTableResult<FunctionsFiltersState>

export function useFunctionsTable(): FunctionsTableResult {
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
    defaultHiddenColumns: ['tags'],
    visibleColumnsStorageKey: VISIBLE_COLUMNS_KEY,
    defaultSorting: [{ id: 'name', desc: false }],
  })

  const { filters, handleFilterChange } = useUrlListFilters<FunctionsFiltersState>({
    kinds: FILTER_KINDS,
    pageSize: pageInfo.pageSize,
    setPageInfo,
  })

  const [selectionModeActive, setSelectionModeActive] = useState(false)

  const handleEnterSelectionMode = useCallback(() => {
    setSelectionModeActive(true)
  }, [])

  const handleExitSelectionMode = useCallback(() => {
    setSelectionModeActive(false)
    clearSelection()
  }, [clearSelection])

  return {
    filters,
    handleFilterChange,
    pageInfo,
    setPageInfo,
    handlePageChange: onPageChange,
    handlePageSizeChange: onPageSizeChange,
    sorting,
    onSortingChange,
    sortColumn,
    sortDirection,
    columnVisibility,
    onColumnVisibilityChange,
    visibleColumns,
    handleColumnToggle: toggleColumn,
    rowSelection,
    onRowSelectionChange,
    selectedIds,
    selectionModeActive,
    setSelectionModeActive,
    handleEnterSelectionMode,
    handleExitSelectionMode,
  }
}
