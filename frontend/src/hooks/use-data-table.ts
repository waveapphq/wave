/**
 * useDataTable - Shared hook for DataTable state management.
 *
 * Page and page size in the address, the size also kept for the session, column visibility in localStorage.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import type {
  OnChangeFn,
  RowSelectionState,
  SortingState,
  VisibilityState,
} from '@tanstack/react-table'
import { useSessionLayoutState } from '@/hooks/use-session-layout-state'
import type { PageInfo } from '@/components/shared/tables/table-utils'

export interface UseDataTableOptions {
  /** Default page size when no URL param is present. Defaults to 25. */
  defaultPageSize?: number
  /** Default visible column IDs. Used when no localStorage value exists. */
  defaultVisibleColumns?: string[]
  /** Column IDs hidden by default. Set to false in initial VisibilityState. */
  defaultHiddenColumns?: string[]
  /** localStorage key for persisting column visibility. */
  visibleColumnsStorageKey?: string
  /** Default sorting state. */
  defaultSorting?: SortingState
}

export interface UseDataTableReturn {
  // Pagination
  pageInfo: PageInfo
  setPageInfo: React.Dispatch<React.SetStateAction<PageInfo>>
  onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void

  // Sorting (TanStack native)
  sorting: SortingState
  onSortingChange: OnChangeFn<SortingState>
  /** Derived sort column name, or null when unsorted. */
  sortColumn: string | null
  /** Derived sort direction, or null when unsorted. */
  sortDirection: 'asc' | 'desc' | null

  // Column visibility (TanStack native)
  columnVisibility: VisibilityState
  onColumnVisibilityChange: OnChangeFn<VisibilityState>
  /** List of currently visible column IDs (convenience getter). */
  visibleColumns: string[]
  /** Toggle a single column's visibility. */
  toggleColumn: (columnId: string, visible: boolean) => void

  // Row selection (TanStack native)
  rowSelection: RowSelectionState
  onRowSelectionChange: OnChangeFn<RowSelectionState>
  /** Array of selected row IDs (convenience getter). */
  selectedIds: string[]
  /** Clear all selections. */
  clearSelection: () => void
}

/** Read stored column visibility from localStorage. Returns null on failure. */
function readStoredColumns(storageKey: string): string[] | null {
  try {
    const stored = localStorage.getItem(storageKey)
    if (!stored) return null
    const parsed = JSON.parse(stored)
    if (Array.isArray(parsed) && parsed.length > 0) return parsed
    return null
  } catch {
    return null
  }
}

/** Build VisibilityState from an array of visible column IDs. */
function buildVisibilityFromArray(
  visibleIds: string[],
  allColumnIds: string[],
): VisibilityState {
  const state: VisibilityState = {}
  for (const col of allColumnIds) {
    state[col] = visibleIds.includes(col)
  }
  return state
}

/** Build VisibilityState with only hidden columns marked false. */
function buildHiddenState(hiddenIds: string[]): VisibilityState {
  const state: VisibilityState = {}
  for (const col of hiddenIds) {
    state[col] = false
  }
  return state
}

function initVisibleColumnsState(
  storageKey: string | undefined,
  defaultColumns: string[] | undefined,
  defaultHidden: string[] | undefined,
): VisibilityState {
  if (!defaultColumns && !defaultHidden) return {}

  // Try localStorage first
  if (storageKey && defaultColumns) {
    const stored = readStoredColumns(storageKey)
    if (stored) {
      const allKnown = [...defaultColumns, ...(defaultHidden ?? [])]
      return buildVisibilityFromArray(stored, allKnown)
    }
  }

  // Default: hidden columns set to false
  if (defaultHidden && defaultHidden.length > 0) {
    return buildHiddenState(defaultHidden)
  }

  return {}
}

/** The name of any row shown since the list opened, for a selection that spans pages; its ID when never shown. */
export function useSeenNames(rows: ReadonlyArray<{ id: string; name: string }>): (id: string) => string {
  const seen = useRef(new Map<string, string>())
  useEffect(() => {
    for (const { id, name } of rows) seen.current.set(id, name)
  }, [rows])
  return useCallback((id: string) => seen.current.get(id) ?? id, [])
}

export interface AddressPagingOptions {
  /** Stands before each name, for a page with two tables. */
  prefix?: string
  defaultPageSize: number
  /** Keeps the size for the browser session; null keeps it only while the table is shown. */
  sizeKey: string | null
}

export interface AddressPaging {
  page: number
  pageSize: number
  onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void
}

/** The page and page size of a table, kept in the address: every change is one step (REQ-5.2.1.50). */
export function useAddressPaging({ prefix = '', defaultPageSize, sizeKey }: AddressPagingOptions): AddressPaging {
  const [searchParams, setSearchParams] = useSearchParams()
  const { key: entry } = useLocation()
  const [keptPageSize, keepPageSize] = useSessionLayoutState(sizeKey, defaultPageSize)

  // An entry that names no size keeps the one it was first shown with, so Back shows it again.
  const [shownSizes] = useState(() => new Map<string, number>())
  if (!shownSizes.has(entry)) shownSizes.set(entry, keptPageSize)

  const pageName = `${prefix}page`
  const sizeName = `${prefix}pageSize`
  const page = Number.parseInt(searchParams.get(pageName) || '1', 10)
  // The address wins, so a shared link keeps its size; else the size kept for this table.
  const pageSize = Number.parseInt(searchParams.get(sizeName) || String(shownSizes.get(entry)), 10)

  const onPageChange = useCallback(
    (next: number) => {
      const params = new URLSearchParams(searchParams)
      params.set(pageName, next.toString())
      setSearchParams(params)
    },
    [searchParams, setSearchParams, pageName],
  )

  const onPageSizeChange = useCallback(
    (size: number) => {
      keepPageSize(size)
      const params = new URLSearchParams(searchParams)
      if (!params.has(sizeName)) {
        // The entry this step leaves gets its size, so it still shows it after a reload.
        params.set(sizeName, pageSize.toString())
        setSearchParams(new URLSearchParams(params), { replace: true })
      }
      params.set(sizeName, size.toString())
      params.set(pageName, '1')
      setSearchParams(params)
    },
    [searchParams, setSearchParams, keepPageSize, pageName, sizeName, pageSize],
  )

  return { page, pageSize, onPageChange, onPageSizeChange }
}

export function useDataTable(options: UseDataTableOptions = {}): UseDataTableReturn {
  const {
    defaultPageSize = 25,
    defaultVisibleColumns,
    defaultHiddenColumns,
    visibleColumnsStorageKey,
    defaultSorting = [],
  } = options

  // --- Pagination ---
  const { page, pageSize, onPageChange, onPageSizeChange } = useAddressPaging({
    defaultPageSize,
    sizeKey: visibleColumnsStorageKey === undefined ? null : `page-size.${visibleColumnsStorageKey}`,
  })
  const [counts, setCounts] = useState<PageInfo>({
    currentPage: page,
    pageSize,
    totalItems: 0,
    totalPages: 1,
  })
  // Only the counts are state; the address says which page is shown.
  const pageInfo = useMemo<PageInfo>(
    () => ({ ...counts, currentPage: page, pageSize }),
    [counts, page, pageSize],
  )

  // --- Sorting ---
  const [sorting, setSorting] = useState<SortingState>(defaultSorting)

  const onSortingChange: OnChangeFn<SortingState> = useCallback(
    (updaterOrValue) => {
      setSorting((prev) =>
        typeof updaterOrValue === 'function'
          ? updaterOrValue(prev)
          : updaterOrValue,
      )
    },
    [],
  )

  const sortColumn = sorting.length > 0 ? sorting[0].id : null
  let sortDirection: 'asc' | 'desc' | null = null
  if (sorting.length > 0) sortDirection = sorting[0].desc ? 'desc' : 'asc'

  // --- Column visibility ---
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>(
    () => initVisibleColumnsState(visibleColumnsStorageKey, defaultVisibleColumns, defaultHiddenColumns),
  )

  const allToggleableColumns = useMemo(
    () => [...(defaultVisibleColumns ?? []), ...(defaultHiddenColumns ?? [])],
    [defaultVisibleColumns, defaultHiddenColumns],
  )

  const onColumnVisibilityChange: OnChangeFn<VisibilityState> = useCallback(
    (updaterOrValue) => {
      setColumnVisibility((prev) => {
        const next =
          typeof updaterOrValue === 'function'
            ? updaterOrValue(prev)
            : updaterOrValue

        // Persist to localStorage
        if (visibleColumnsStorageKey) {
          const visibleIds = allToggleableColumns.filter(
            (col) => next[col] !== false,
          )
          localStorage.setItem(
            visibleColumnsStorageKey,
            JSON.stringify(visibleIds),
          )
        }

        return next
      })
    },
    [visibleColumnsStorageKey, allToggleableColumns],
  )

  const visibleColumns = useMemo(() => {
    return allToggleableColumns.filter((col) => columnVisibility[col] !== false)
  }, [allToggleableColumns, columnVisibility])

  const toggleColumn = useCallback(
    (columnId: string, visible: boolean) => {
      onColumnVisibilityChange((prev) => ({
        ...prev,
        [columnId]: visible,
      }))
    },
    [onColumnVisibilityChange],
  )

  // --- Row selection ---
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})

  const onRowSelectionChange: OnChangeFn<RowSelectionState> = useCallback(
    (updaterOrValue) => {
      setRowSelection((prev) =>
        typeof updaterOrValue === 'function'
          ? updaterOrValue(prev)
          : updaterOrValue,
      )
    },
    [],
  )

  const selectedIds = useMemo(
    () => Object.keys(rowSelection).filter((key) => rowSelection[key]),
    [rowSelection],
  )

  const clearSelection = useCallback(() => {
    setRowSelection({})
  }, [])

  return {
    pageInfo,
    setPageInfo: setCounts,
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
  }
}
