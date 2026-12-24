/**
 * Tests Table Hook
 *
 * Manages table presentation concerns: filters, pagination, sorting,
 * visible columns, and selection state with URL synchronization.
 *
 * Delegates sort, pagination, column visibility, and selection to the
 * shared useDataTable hook; keeps filter logic feature-specific.
 */

import { useCallback, useState } from 'react'
import type { TestsFilters } from '@/features/tests/components/tests-filters'
import type { EntityTableResult } from '@/components/shared/tables/table-utils'
import { useDataTable } from '@/hooks/use-data-table'
import { useUrlListFilters, type FilterKinds } from '@/hooks/use-url-list-filters'

// Storage key for visible columns preference
const VISIBLE_COLUMNS_KEY = 'wave_tests_visible_columns'
const DEFAULT_COLUMNS = ['name', 'suite', 'status', 'lastRun']

const FILTER_KINDS: FilterKinds<TestsFilters> = {
  search: 'text',
  status: 'list',
  suiteIds: 'list',
  tags: 'list',
}

export type TestsTableResult = EntityTableResult<TestsFilters>

export function useTestsTable(): TestsTableResult {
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
    defaultHiddenColumns: ['tags', 'createdAt', 'updatedAt'],
    visibleColumnsStorageKey: VISIBLE_COLUMNS_KEY,
    defaultSorting: [{ id: 'name', desc: false }],
  })

  const { filters, handleFilterChange } = useUrlListFilters<TestsFilters>({
    kinds: FILTER_KINDS,
    pageSize: pageInfo.pageSize,
    setPageInfo,
  })

  // Selection mode state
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
