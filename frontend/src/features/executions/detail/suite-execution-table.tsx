/**
 * SuiteExecutionTable - flat list of a suite execution's tests with
 * Search + Status filter and pagination. Test names are plain text;
 * the View button in Actions is the only way to navigate to a test.
 * A Test execution shows its one row, with no pages.
 */

import { useMemo } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { DataTable } from '@/components/shared/data-table/data-table'
import {
  actionsColumn,
  durationColumn,
  nameColumn,
  statusColumn,
  tagsColumn,
} from '@/components/shared/data-table/column-factories'
import { EntityFilterWrapper } from '@/components/shared/filters/entity-filter-wrapper'
import type { FilterField } from '@/components/shared/filters/entity-filters'
import { useColumnToggle } from '@/hooks/use-column-toggle'
import { buildStatusField } from '@/components/shared/filters/filter-field-builders'
import { formatDuration } from '@/lib/format-duration'
import {
  DEFAULT_TEST_FILTERS,
  TEST_STATUS_OPTIONS,
  TestActions,
  matchesStatusFilter,
  useRunTableAddress,
  type ExecutionTestRow,
} from './_shared'

const TABLE_KEY = 'executions.suite-run'
const DEFAULT_COLUMNS = ['status', 'tags', 'duration']

const SUITE_EXEC_COLUMNS = [
  { id: 'status', label: 'Status' },
  { id: 'tags', label: 'Tags' },
  { id: 'duration', label: 'Duration' },
]

function buildSuiteExecColumns(executionId: string): ColumnDef<ExecutionTestRow, unknown>[] {
  return [
    nameColumn<ExecutionTestRow>({
      accessor: (row) => row.name,
      testId: 'execution-test-name',
    }),
    statusColumn<ExecutionTestRow>({
      accessor: (row) => row.status,
      testIdPrefix: 'test',
    }),
    tagsColumn<ExecutionTestRow>({
      accessor: (row) => row.tags ?? [],
      testId: 'execution-test-tags',
    }),
    durationColumn<ExecutionTestRow>({
      accessor: (row) => formatDuration(row.duration),
    }),
    actionsColumn<ExecutionTestRow>({
      render: (row) => (
        <TestActions executionId={executionId} testId={row.id} runId={row.run_id} status={row.status} />
      ),
    }),
  ]
}

export function SuiteExecutionTable({
  executionId,
  tests,
  paged = true,
}: Readonly<{ executionId: string; tests: ExecutionTestRow[]; paged?: boolean }>) {
  const { filters, handleFilterChange, paging } = useRunTableAddress(TABLE_KEY)
  const { columnDefs, handleColumnToggle, columnVisibility } = useColumnToggle(
    TABLE_KEY,
    SUITE_EXEC_COLUMNS,
    DEFAULT_COLUMNS,
  )

  const tagPool = useMemo<string[]>(() => [], [])

  const filterFields = useMemo<FilterField[]>(
    () => [buildStatusField(TEST_STATUS_OPTIONS, filters.status)],
    [filters.status],
  )

  const filtered = useMemo(() => {
    let result = tests
    if (filters.search) {
      const q = filters.search.toLowerCase()
      result = result.filter((t) => t.name.toLowerCase().includes(q))
    }
    const picked = new Set(filters.status)
    return result.filter((t) => matchesStatusFilter(t.status, picked))
  }, [tests, filters])

  const columns = useMemo<ColumnDef<ExecutionTestRow, unknown>[]>(
    () => buildSuiteExecColumns(executionId),
    [executionId],
  )

  return (
    <div className="flex h-full flex-col gap-3">
      <EntityFilterWrapper
        entityName="tests"
        filters={filters}
        defaultFilters={DEFAULT_TEST_FILTERS}
        allTags={tagPool}
        columns={columnDefs}
        fields={filterFields}
        onFilterChange={handleFilterChange}
        onColumnToggle={handleColumnToggle}
      />
      <DataTable
        columns={columns}
        data={filtered}
        getRowId={(row) => row.id}
        entityName="tests"
        paging={paged ? paging : undefined}
        columnVisibility={columnVisibility}
      />
    </div>
  )
}
