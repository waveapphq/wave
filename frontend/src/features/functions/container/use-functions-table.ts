/** Table state of the Functions list: its columns, sort and filters over useEntityTable. */

import type { FunctionsFiltersState } from '@/features/functions/components/functions-filters'
import type { EntityTableResult } from '@/components/shared/tables/table-utils'
import { useEntityTable } from '@/hooks/use-entity-table'
import type { FilterKinds } from '@/hooks/use-url-list-filters'

const VISIBLE_COLUMNS_KEY = 'wave_functions_visible_columns'
const DEFAULT_COLUMNS = ['name', 'version', 'updated']

const FILTER_KINDS: FilterKinds<FunctionsFiltersState> = { search: 'text', tags: 'list' }

export type FunctionsTableResult = EntityTableResult<FunctionsFiltersState>

export function useFunctionsTable(): FunctionsTableResult {
  return useEntityTable<FunctionsFiltersState>({
    filterKinds: FILTER_KINDS,
    defaultVisibleColumns: DEFAULT_COLUMNS,
    defaultHiddenColumns: ['tags'],
    visibleColumnsStorageKey: VISIBLE_COLUMNS_KEY,
    defaultSorting: [{ id: 'name', desc: false }],
  })
}
