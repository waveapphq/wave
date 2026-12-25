/** The filters of a table, kept in the address (REQ-5.2.1.50). */

import { useCallback, useContext, useMemo, type Dispatch, type SetStateAction } from 'react'
import { UNSAFE_DataRouterContext as DataRouterContext, useLocation, useSearchParams } from 'react-router-dom'
import type { PageInfo } from '@/components/shared/tables/table-utils'
import {
  parseDateRangeParam,
  serializeDateRange,
  type DateRangeValue,
} from '@/lib/date-range'

/** How a filter stands in the address: one text, a list of values, or a date range. */
export type FilterKind = 'text' | 'list' | 'date'

export type FilterKinds<F> = { readonly [K in keyof F]-?: FilterKind }

export interface UrlListFilters {
  search: string
  status: string[]
  type: string[]
  user: string[]
  dateRange: DateRangeValue
}

const RUN_FILTER_KINDS: FilterKinds<UrlListFilters> = {
  search: 'text',
  status: 'list',
  type: 'list',
  user: 'list',
  dateRange: 'date',
}

const ALL_TIME: DateRangeValue = { kind: 'all-time' }

/** The status in the address of a table whose own default status filter was cleared. */
const EVERY_STATUS = 'all'

/** The filters a page sends; a missing date range means all time. */
type FiltersChange<F> = Omit<F, 'dateRange'> & { dateRange?: DateRangeValue }

export interface UseUrlListFiltersOptions<F> {
  pageSize: number
  setPageInfo?: Dispatch<SetStateAction<PageInfo>>
  /** The filters of this table; those of the run lists when absent. Pass a module constant. */
  kinds?: FilterKinds<F>
  /** Stands before each name, for a page with two tables. */
  prefix?: string
  /** The statuses shown while the address names none. Pass a module constant. */
  defaultStatus?: readonly string[]
}

export interface UseUrlListFiltersResult<F> {
  filters: F
  handleFilterChange: (next: FiltersChange<F>) => void
}

const paramName = (prefix: string, key: string): string => `${prefix}${key === 'dateRange' ? 'date' : key}`

function isDefaultStatus(values: string[], defaultStatus: readonly string[]): boolean {
  return values.length === defaultStatus.length && values.every((value) => defaultStatus.includes(value))
}

function readFilter(
  key: string,
  kind: FilterKind,
  value: string | null,
  defaultStatus: readonly string[] | undefined,
): string | string[] | DateRangeValue {
  if (kind === 'text') return value ?? ''
  if (kind === 'date') return parseDateRangeParam(value)
  if (key === 'status' && defaultStatus) {
    if (value === null) return [...defaultStatus]
    if (value === EVERY_STATUS) return []
  }
  return value?.split(',').filter(Boolean) ?? []
}

/** The text of a filter in the address; null when the address says nothing of it. */
function writeFilter(
  key: string,
  kind: FilterKind,
  value: unknown,
  defaultStatus: readonly string[] | undefined,
): string | null {
  if (kind === 'text') return (value as string) || null
  if (kind === 'date') return serializeDateRange((value as DateRangeValue | undefined) ?? ALL_TIME) || null
  const values = value as string[]
  if (key === 'status' && defaultStatus) {
    if (isDefaultStatus(values, defaultStatus)) return null
    if (values.length === 0) return EVERY_STATUS
  }
  return values.join(',') || null
}

export function useUrlListFilters<F extends object = UrlListFilters>({
  pageSize,
  setPageInfo,
  kinds = RUN_FILTER_KINDS as unknown as FilterKinds<F>,
  prefix = '',
  defaultStatus,
}: UseUrlListFiltersOptions<F>): UseUrlListFiltersResult<F> {
  const [searchParams, setSearchParams] = useSearchParams()
  const { pathname } = useLocation()
  const router = useContext(DataRouterContext)?.router
  const entries = useMemo(() => Object.entries(kinds) as Array<[string, FilterKind]>, [kinds])

  // Only this table's own part of the address makes new filters, so a page change does not.
  const own = JSON.stringify(entries.map(([key]) => searchParams.get(paramName(prefix, key))))
  const filters = useMemo(() => {
    const values = JSON.parse(own) as Array<string | null>
    return Object.fromEntries(
      entries.map(([key, kind], index) => [key, readFilter(key, kind, values[index], defaultStatus)]),
    ) as F
  }, [own, entries, defaultStatus])

  const handleFilterChange = useCallback(
    (next: FiltersChange<F>) => {
      // The list stays drawn while the next page loads, so a late search must not write to that page's address.
      if (router && router.state.location.pathname !== pathname) return
      const params = new URLSearchParams(searchParams)
      for (const [key, kind] of entries) {
        const name = paramName(prefix, key)
        const text = writeFilter(key, kind, (next as Record<string, unknown>)[key], defaultStatus)
        if (text === null) params.delete(name)
        else params.set(name, text)
      }
      // The same filters again are no change, so they add no step.
      const changed = entries.some(([key]) => {
        const name = paramName(prefix, key)
        return params.get(name) !== searchParams.get(name)
      })
      if (!changed) return
      params.set(`${prefix}page`, '1')
      params.set(`${prefix}pageSize`, pageSize.toString())
      setSearchParams(params)
      setPageInfo?.((prev) => ({ ...prev, currentPage: 1 }))
    },
    [router, pathname, searchParams, setSearchParams, entries, prefix, defaultStatus, pageSize, setPageInfo],
  )

  return { filters, handleFilterChange }
}
