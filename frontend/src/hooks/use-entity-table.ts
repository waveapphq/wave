/** Table state of an entity list: useDataTable with the filters in the address and the selection mode. */

import type { EntityTableResult } from '@/components/shared/tables/table-utils'
import { useDataTable, type UseDataTableOptions } from '@/hooks/use-data-table'
import { useSelectionMode } from '@/hooks/use-selection-mode'
import { useUrlListFilters, type FilterKinds } from '@/hooks/use-url-list-filters'

export interface UseEntityTableOptions<TFilters> extends UseDataTableOptions {
  /** The filters of the list. Pass a module constant. */
  filterKinds: FilterKinds<TFilters>
}

export function useEntityTable<TFilters extends object>({
  filterKinds,
  ...tableOptions
}: UseEntityTableOptions<TFilters>): EntityTableResult<TFilters> {
  const { onPageChange, onPageSizeChange, toggleColumn, clearSelection, ...table } = useDataTable(tableOptions)
  const { filters, handleFilterChange } = useUrlListFilters<TFilters>({
    kinds: filterKinds,
    pageSize: table.pageInfo.pageSize,
    setPageInfo: table.setPageInfo,
  })
  const selectionMode = useSelectionMode(clearSelection)

  return {
    ...table,
    ...selectionMode,
    filters,
    handleFilterChange,
    handlePageChange: onPageChange,
    handlePageSizeChange: onPageSizeChange,
    handleColumnToggle: toggleColumn,
  }
}
