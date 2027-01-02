/**
 * useQuickAddFunctions (REQ-4.2.5, PICKER-1): the published-Function half of
 * Quick Insert, read 25 at a time in name order through the shared Function paging.
 */

import { useMemo } from 'react'

import { usePagedFunctions, type PagedFunctionsStatus } from '@/features/functions/hooks/use-paged-functions'
import {
  buildFunctionRows,
  type QuickAddItem,
} from '@/features/workbench/lib/quick-add-catalog'

const BY_NAME = { by: 'name', order: 'asc' } as const

export type QuickAddFunctionsStatus = PagedFunctionsStatus

export interface QuickAddFunctionsState {
  /** Rows loaded so far for the applied search, in server order. */
  items: ReadonlyArray<QuickAddItem>
  /** Server total for the applied search. */
  total: number
  status: QuickAddFunctionsStatus
  /** Trimmed search the current rows and total describe. */
  appliedQuery: string
  onQueryChange: (query: string) => void
  onLoadMore: () => void
  onRetry: () => void
}

export function useQuickAddFunctions(open: boolean): QuickAddFunctionsState {
  const { functions, total, status, appliedQuery, onQueryChange, onLoadMore, onRetry } =
    usePagedFunctions(open, { sort: BY_NAME })
  // The paged list keeps its identity when a page comes back unchanged, so the rows do too.
  const items = useMemo(() => buildFunctionRows(functions), [functions])
  return { items, total, status, appliedQuery, onQueryChange, onLoadMore, onRetry }
}
