/**
 * RegressionExecutionTable - expandable suites-with-tests tree for
 * regression-type executions. Suites render as top-level rows
 * (REG-EX-2); clicking the chevron reveals the suite's tests as child
 * rows. The DuplicateTestBadge appears on per-test rows that belong to
 * 2+ suites of the regression. The status filter matches on individual
 * test status, and a suite is shown whenever at least one of its tests
 * passes the filter.
 */

import { useCallback, useMemo, useState } from 'react'
import { ChevronsDownUp, ChevronsUpDown, Download, type LucideIcon } from 'lucide-react'
import { functionalUpdate, type ColumnDef, type ExpandedState, type Row, type Table, type Updater } from '@tanstack/react-table'
import { Button } from '@/components/ui/button'
import { ConditionalTooltip } from '@/components/ui/tooltip'
import { DataTable } from '@/components/shared/data-table/data-table'
import { StatusBadgeCell } from '@/components/shared/data-table/cell-renderers'
import {
  actionsColumn,
  durationColumn,
  expandableNameColumn,
  tagsColumn,
} from '@/components/shared/data-table/column-factories'
import {
  DuplicateTestBadge,
  type DuplicateTestBadgeSuite,
} from '@/components/shared/duplicate-test-badge'
import { EntityFilterWrapper } from '@/components/shared/filters/entity-filter-wrapper'
import type { FilterField } from '@/components/shared/filters/entity-filters'
import { buildStatusField } from '@/components/shared/filters/filter-field-builders'
import {
  getStatusColor,
  getStatusDotColor,
  getStatusLabel,
} from '@/components/shared/tables/table-utils'
import { useSessionLayoutState } from '@/hooks/use-session-layout-state'
import { useColumnToggle } from '@/hooks/use-column-toggle'
import { formatDuration } from '@/lib/format-duration'
import {
  TEST_STATUS_DEFAULT,
  TEST_STATUS_OPTIONS,
  TestActions,
  matchesStatusFilter,
  useRunTableAddress,
  useExecutionDownload,
  type ExecutionFilters,
  type ExecutionSuiteRow,
} from './_shared'

const TABLE_KEY = 'executions.regression-run'
const DEFAULT_COLUMNS = ['status', 'tests', 'tags', 'duration']

const REGRESSION_EXEC_COLUMNS = [
  { id: 'status', label: 'Status' },
  { id: 'tests', label: 'Tests' },
  { id: 'tags', label: 'Tags' },
  { id: 'duration', label: 'Duration' },
]

const DEFAULT_REGRESSION_FILTERS: ExecutionFilters = {
  search: '',
  status: TEST_STATUS_DEFAULT,
  tags: [],
}

/** The open Suite rows by row ID. */
type OpenSuites = Record<string, boolean>

const NO_OPEN_SUITES: OpenSuites = {}

/** The table drops a row it closes; the result of a search needs it named closed. */
function closedStated(before: OpenSuites, next: OpenSuites): OpenSuites {
  return { ...Object.fromEntries(Object.keys(before).map((id) => [id, false])), ...next }
}

interface RegressionSuiteAggregate {
  id: string
  name: string
  duration: number | null
  totalTests: number
  passedTests: number
  aggregateStatus:
    | 'passed'
    | 'failed'
    | 'running'
    | 'pending'
    | 'skipped'
    | 'stopped'
    | 'excluded'
  tags: string[]
}

interface RegressionTreeSuiteRow extends RegressionSuiteAggregate {
  kind: 'suite'
  testIds: string[]
  children: RegressionTreeTestRow[]
}

interface RegressionTreeTestRow {
  kind: 'test'
  id: string
  name: string
  status: string
  duration: number | null
  tags: string[]
  suiteId: string
  /** Opaque per-run identifier; keys the Historical Test Canvas URL. */
  run_id?: string | null
  duplicateSuites: DuplicateTestBadgeSuite[]
}

type RegressionTreeRow = RegressionTreeSuiteRow | RegressionTreeTestRow

function isSuiteRow(row: RegressionTreeRow): row is RegressionTreeSuiteRow {
  return row.kind === 'suite'
}

function classifySuite(suite: ExecutionSuiteRow): RegressionSuiteAggregate {
  const total = suite.tests.length
  const passed = suite.tests.filter((t) => t.status === 'passed').length
  const failed = suite.tests.filter((t) => t.status === 'failed').length
  const pending = suite.tests.filter((t) => t.status === 'pending').length
  const running = suite.tests.filter((t) => t.status === 'running').length
  const skipped = suite.tests.filter((t) => t.status === 'skipped').length
  const stopped = suite.tests.filter((t) => t.status === 'stopped').length
  const excluded = suite.tests.filter((t) => t.status === 'excluded').length

  let aggregateStatus: RegressionSuiteAggregate['aggregateStatus']
  if (total > 0 && excluded === total) aggregateStatus = 'excluded'
  else if (total > 0 && skipped === total) aggregateStatus = 'skipped'
  else if (failed > 0) aggregateStatus = 'failed'
  else if (stopped > 0) aggregateStatus = 'stopped'
  else if (running > 0) aggregateStatus = 'running'
  else if (pending > 0) aggregateStatus = 'pending'
  else aggregateStatus = 'passed'

  return {
    id: suite.id,
    name: suite.name,
    duration: suite.duration,
    totalTests: total,
    passedTests: passed,
    aggregateStatus,
    tags: suite.tags ?? [],
  }
}

/** Suite status cell: colored dot + ratio text (or "Skipped"). */
function SuiteStatusRatio({ suite }: Readonly<{ suite: RegressionSuiteAggregate }>) {
  const pulse = suite.aggregateStatus === 'running' ? ' animate-pulse' : ''
  const showLabel =
    suite.aggregateStatus === 'skipped' || suite.aggregateStatus === 'excluded'
  const label = showLabel
    ? getStatusLabel(suite.aggregateStatus)
    : `${suite.passedTests}/${suite.totalTests}`
  return (
    <span
      data-testid={`status-badge-${suite.aggregateStatus}`}
      className={`inline-flex items-center gap-1.5 ${getStatusColor(suite.aggregateStatus)}`}
    >
      <span
        data-testid="status-dot"
        className={`h-2 w-2 rounded-full ${getStatusDotColor(suite.aggregateStatus)}${pulse}`}
        aria-hidden="true"
      />
      {label}
    </span>
  )
}

function renderRegressionStatus({ row }: { row: Row<RegressionTreeRow> }) {
  if (isSuiteRow(row.original)) return <SuiteStatusRatio suite={row.original} />
  return <StatusBadgeCell status={row.original.status} testIdPrefix="test" />
}

function renderRegressionTests({ row }: { row: Row<RegressionTreeRow> }) {
  if (!isSuiteRow(row.original)) return null
  const s = row.original
  return (
    <span className="tabular-nums">
      {s.totalTests} {s.totalTests === 1 ? 'test' : 'tests'}
    </span>
  )
}

function SuiteActions({
  executionId,
  testIds,
}: Readonly<{ executionId: string; testIds: string[] }>) {
  const download = useExecutionDownload(executionId)
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        aria-label="Download suite"
        onClick={() => { download(testIds) }}
      >
        <Download className="h-4 w-4" />
      </Button>
    </div>
  )
}

function makeRegressionActionsCell(executionId: string) {
  return (row: RegressionTreeRow) => {
    if (isSuiteRow(row)) {
      return <SuiteActions executionId={executionId} testIds={row.testIds} />
    }
    return (
      <TestActions
        executionId={executionId}
        testId={row.id}
        runId={row.run_id}
        status={row.status}
      />
    )
  }
}

function HeaderIconButton({
  label,
  Icon,
  disabled,
  onClick,
}: Readonly<{ label: string; Icon: LucideIcon; disabled: boolean; onClick: () => void }>) {
  return (
    <ConditionalTooltip content={label} disabled={disabled}>
      {/* A disabled button gets no hover; the wrapper carries its tooltip. */}
      <span className="inline-flex">
        <Button
          variant="ghost"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          size="icon-2xs"
          className="-my-0.5 w-3.5!"
        >
          <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </Button>
      </span>
    </ConditionalTooltip>
  )
}

/** Expand All and Collapse All for the Suites of the page that shows (REQ-5.2.1.40). */
function SuiteToggles({ table }: Readonly<{ table: Table<RegressionTreeRow> }>) {
  const shown = table.getRowModel().rows.filter((row) => isSuiteRow(row.original))
  const setAll = (open: boolean) => {
    const ids = new Set(shown.map((row) => row.id))
    table.setExpanded((before) => {
      const others = Object.entries(before).filter(([id]) => !ids.has(id))
      const own = open ? [...ids].map((id) => [id, true] as const) : []
      return Object.fromEntries([...others, ...own])
    })
  }
  return (
    <span className="-ml-1.5 mr-3.5 inline-flex items-center">
      <HeaderIconButton
        label="Expand All"
        Icon={ChevronsUpDown}
        disabled={shown.every((row) => row.getIsExpanded())}
        onClick={() => setAll(true)}
      />
      <HeaderIconButton
        label="Collapse All"
        Icon={ChevronsDownUp}
        disabled={!shown.some((row) => row.getIsExpanded())}
        onClick={() => setAll(false)}
      />
    </span>
  )
}

function buildRegressionExecColumns(
  executionId: string,
): ColumnDef<RegressionTreeRow, unknown>[] {
  return [
    expandableNameColumn<RegressionTreeRow>({
      accessor: (row) => row.name,
      testId: 'regression-suite-toggle',
      isExpandable: isSuiteRow,
      childIndent: true,
      headerLeading: (table) => <SuiteToggles table={table} />,
      childDecoration: (row) =>
        !isSuiteRow(row) && row.duplicateSuites.length > 0 ? (
          <DuplicateTestBadge suites={row.duplicateSuites} />
        ) : null,
    }),
    {
      id: 'status',
      header: 'Status',
      enableSorting: false,
      cell: renderRegressionStatus,
    },
    {
      id: 'tests',
      header: 'Tests',
      cell: renderRegressionTests,
    },
    tagsColumn<RegressionTreeRow>({
      accessor: (row) => row.tags,
      testId: 'execution-tags',
    }),
    durationColumn<RegressionTreeRow>({
      accessor: (row) => formatDuration(row.duration),
    }),
    actionsColumn<RegressionTreeRow>({
      render: makeRegressionActionsCell(executionId),
    }),
  ]
}

function buildDuplicateSuitesFor(
  testId: string,
  suiteNames: Map<string, string>,
  duplicateTests: Record<string, string[]> | undefined,
): DuplicateTestBadgeSuite[] {
  const ids = duplicateTests?.[testId]
  if (!ids || ids.length < 2) return []
  const result: DuplicateTestBadgeSuite[] = []
  for (const id of ids) {
    const name = suiteNames.get(id)
    if (name !== undefined) result.push({ id, name })
  }
  return result
}

export function RegressionExecutionTable({
  executionId,
  suites,
  duplicateTests,
}: Readonly<{
  executionId: string
  suites: ExecutionSuiteRow[]
  duplicateTests?: Record<string, string[]>
}>) {
  const { filters, handleFilterChange, paging } = useRunTableAddress(TABLE_KEY)
  const [keptOpen, setKeptOpen] = useSessionLayoutState<ExpandedState>(
    `${TABLE_KEY}.${executionId}.open-suites`,
    NO_OPEN_SUITES,
  )
  const query = filters.search.trim().toLowerCase()
  // What was opened or closed in a search result lasts as long as that search.
  const [searchToggles, setSearchToggles] = useState({ query: '', open: NO_OPEN_SUITES })
  const { columnDefs, handleColumnToggle, columnVisibility } = useColumnToggle(
    TABLE_KEY,
    REGRESSION_EXEC_COLUMNS,
    DEFAULT_COLUMNS,
  )

  const treeRows = useMemo<RegressionTreeRow[]>(() => {
    const statusSet = new Set(filters.status)
    const suiteNames = new Map(suites.map((s) => [s.id, s.name]))

    const result: RegressionTreeRow[] = []
    for (const suite of suites) {
      const suiteNameMatches = query === '' || suite.name.toLowerCase().includes(query)
      const visibleTests = suite.tests.filter((t) => {
        const searchOk = suiteNameMatches || t.name.toLowerCase().includes(query)
        return searchOk && matchesStatusFilter(t.status, statusSet)
      })
      if (visibleTests.length === 0) continue

      const aggregate = classifySuite(suite)
      const children: RegressionTreeTestRow[] = visibleTests.map((t) => ({
        kind: 'test',
        id: t.id,
        name: t.name,
        status: t.status,
        duration: t.duration,
        tags: t.tags ?? [],
        suiteId: suite.id,
        run_id: t.run_id,
        duplicateSuites: buildDuplicateSuitesFor(t.id, suiteNames, duplicateTests),
      }))
      result.push({
        kind: 'suite',
        ...aggregate,
        testIds: suite.tests.map((t) => t.id),
        children,
      })
    }
    return result
  }, [suites, filters.status, query, duplicateTests])

  // A search opens the Suite of each matching Test in its result (REQ-5.2.1.40).
  const expanded = useMemo<ExpandedState>(() => {
    if (query === '') return keptOpen
    const matching = suites.filter((suite) => suite.tests.some((t) => t.name.toLowerCase().includes(query)))
    return {
      ...(keptOpen as OpenSuites),
      ...Object.fromEntries(matching.map((suite) => [`suite-${suite.id}`, true])),
      ...(searchToggles.query === query ? (searchToggles.open as OpenSuites) : NO_OPEN_SUITES),
    }
  }, [suites, query, keptOpen, searchToggles])

  const handleExpandedChange = useCallback(
    (updater: Updater<ExpandedState>) => {
      const next = functionalUpdate(updater, expanded)
      if (query === '') setKeptOpen(next)
      else setSearchToggles({ query, open: closedStated(expanded as OpenSuites, next as OpenSuites) })
    },
    [expanded, query, setKeptOpen],
  )

  const tagPool = useMemo<string[]>(() => [], [])

  const filterFields = useMemo<FilterField[]>(
    () => [buildStatusField(TEST_STATUS_OPTIONS, filters.status)],
    [filters.status],
  )

  const columns = useMemo<ColumnDef<RegressionTreeRow, unknown>[]>(
    () => buildRegressionExecColumns(executionId),
    [executionId],
  )

  const getSubRows = useCallback(
    (row: RegressionTreeRow) => (isSuiteRow(row) ? row.children : undefined),
    [],
  )

  const getRowId = useCallback(
    (row: RegressionTreeRow) =>
      isSuiteRow(row) ? `suite-${row.id}` : `test-${row.suiteId}-${row.id}`,
    [],
  )

  return (
    <div className="flex h-full flex-col gap-3">
      <EntityFilterWrapper
        entityName="suites"
        filters={filters}
        defaultFilters={DEFAULT_REGRESSION_FILTERS}
        allTags={tagPool}
        columns={columnDefs}
        fields={filterFields}
        onFilterChange={handleFilterChange}
        onColumnToggle={handleColumnToggle}
      />
      <DataTable
        columns={columns}
        data={treeRows}
        getRowId={getRowId}
        getSubRows={getSubRows}
        expanded={expanded}
        onExpandedChange={handleExpandedChange}
        entityName="suites"
        paging={paging}
        columnVisibility={columnVisibility}
      />
    </div>
  )
}
