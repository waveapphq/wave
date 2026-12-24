/** Table state of the Tests list: its columns, sort and filters over useEntityTable. */

import type { TestsFilters } from '@/features/tests/components/tests-filters'
import type { EntityTableResult } from '@/components/shared/tables/table-utils'
import { useEntityTable } from '@/hooks/use-entity-table'
import type { FilterKinds } from '@/hooks/use-url-list-filters'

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
  return useEntityTable<TestsFilters>({
    filterKinds: FILTER_KINDS,
    defaultVisibleColumns: DEFAULT_COLUMNS,
    defaultHiddenColumns: ['tags', 'createdAt', 'updatedAt'],
    visibleColumnsStorageKey: VISIBLE_COLUMNS_KEY,
    defaultSorting: [{ id: 'name', desc: false }],
  })
}
