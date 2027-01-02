/** usePagedFunctions: published Functions read page by page (REQ-4.2.5, REQ-5.2.1.38). */

import { useCallback, useEffect, useRef, useState } from 'react'

import { listFunctions } from '@/features/functions/api/functions-api'
import type {
  FunctionSearchField,
  FunctionSummary,
  ListFunctionsParams,
} from '@/features/functions/api/types'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

const FUNCTIONS_PER_PAGE = 25
const SEARCH_DEBOUNCE_MS = 300
const NO_FUNCTIONS: ReadonlyArray<FunctionSummary> = []
const NO_TAGS: ReadonlyArray<string> = []

export type PagedFunctionsStatus = 'loading' | 'loading-more' | 'ready' | 'error'

export interface PagedFunctionsOptions {
  /** The order the server sorts by; its own order when absent. */
  sort?: { by: string; order: 'asc' | 'desc' }
  /** The fields a search reads; the server's default when absent. */
  searchIn?: FunctionSearchField[]
  /** The search applied at once on open, and again whenever it changes. */
  seedQuery?: string
  /** A Function carrying any of these tags matches; a change restarts at page 1. */
  tags?: ReadonlyArray<string>
}

export interface PagedFunctionsState {
  /** Functions loaded so far for the applied search and tags, in server order. */
  functions: ReadonlyArray<FunctionSummary>
  /** Server total for the applied search and tags. */
  total: number
  status: PagedFunctionsStatus
  /** Trimmed search the current rows and total describe. */
  appliedQuery: string
  /** Whether a read has settled since the list opened. */
  settled: boolean
  onQueryChange: (query: string) => void
  onLoadMore: () => void
  onRetry: () => void
}

function sameFunctions(
  a: ReadonlyArray<FunctionSummary>,
  b: ReadonlyArray<FunctionSummary>,
): boolean {
  return (
    a.length === b.length &&
    a.every((fn, index) => fn.id === b[index].id && fn.latest_version === b[index].latest_version)
  )
}

export function usePagedFunctions(
  open: boolean,
  { sort, searchIn, seedQuery = '', tags = NO_TAGS }: PagedFunctionsOptions = {},
): PagedFunctionsState {
  const libraryRevision = useWorkflowStore((s) => s.functionLibraryRevision)

  const [functions, setFunctions] = useState<ReadonlyArray<FunctionSummary>>(NO_FUNCTIONS)
  const [total, setTotal] = useState(0)
  const [status, setStatus] = useState<PagedFunctionsStatus>('loading')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [settled, setSettled] = useState(false)

  // Issue-time sequence: only the newest request may write.
  const seqRef = useRef(0)
  const inFlightRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const statusRef = useRef<PagedFunctionsStatus>('loading')
  const functionsRef = useRef<ReadonlyArray<FunctionSummary>>(NO_FUNCTIONS)
  const totalRef = useRef(0)
  const queryRef = useRef('')
  const pageRef = useRef(1)
  const lastRequestRef = useRef({ page: 1, append: false, search: '' })
  const openRef = useRef(false)
  const revisionRef = useRef(libraryRevision)
  const seedRef = useRef(seedQuery.trim())
  const tagsKey = tags.join(',')
  const tagsRef = useRef(tags)
  const tagsKeyRef = useRef(tagsKey)
  tagsRef.current = tags
  const readRef = useRef({ sort, searchIn })
  readRef.current = { sort, searchIn }

  const clearPending = useCallback(() => {
    if (timerRef.current === null) return
    clearTimeout(timerRef.current)
    timerRef.current = null
  }, [])

  const setPhase = useCallback((next: PagedFunctionsStatus) => {
    statusRef.current = next
    setStatus(next)
  }, [])

  const loadPage = useCallback(
    (page: number, append: boolean, search: string) => {
      const seq = ++seqRef.current
      inFlightRef.current = true
      lastRequestRef.current = { page, append, search }
      setPhase(append ? 'loading-more' : 'loading')
      const params: ListFunctionsParams = { page, per_page: FUNCTIONS_PER_PAGE }
      const read = readRef.current
      if (read.sort) {
        params.sort_by = read.sort.by
        params.sort_order = read.sort.order
      }
      if (search !== '') {
        params.search = search
        if (read.searchIn) params.search_in = read.searchIn
      }
      if (tagsRef.current.length > 0) params.tags = [...tagsRef.current]
      listFunctions(params)
        .then((result) => {
          if (seq !== seqRef.current) return
          const merged = append ? [...functionsRef.current, ...result.functions] : result.functions
          // Same rows back: keep the array identity so no row re-renders.
          const next = sameFunctions(functionsRef.current, merged) ? functionsRef.current : merged
          functionsRef.current = next
          totalRef.current = result.pagination.total
          pageRef.current = page
          setFunctions(next)
          setTotal(result.pagination.total)
          setAppliedQuery(search)
          setSettled(true)
          setPhase('ready')
        })
        .catch(() => {
          if (seq !== seqRef.current) return
          // A failed replace has no valid rows left; a failed append keeps its.
          if (!append) {
            functionsRef.current = NO_FUNCTIONS
            totalRef.current = 0
            setFunctions(NO_FUNCTIONS)
            setTotal(0)
            setAppliedQuery(search)
          }
          setSettled(true)
          setPhase('error')
        })
        .finally(() => {
          if (seq === seqRef.current) inFlightRef.current = false
        })
    },
    [setPhase],
  )

  // Fresh page 1 on every open; gated on the transition (StrictMode-safe).
  useEffect(() => {
    if (open === openRef.current) return
    openRef.current = open
    clearPending()
    if (!open) {
      seqRef.current += 1
      inFlightRef.current = false
      setSettled(false)
      return
    }
    seedRef.current = seedQuery.trim()
    tagsKeyRef.current = tagsKey
    queryRef.current = seedRef.current
    pageRef.current = 1
    loadPage(1, false, queryRef.current)
  }, [open, seedQuery, tagsKey, clearPending, loadPage])

  // A new seed while open applies at once.
  useEffect(() => {
    const seed = seedQuery.trim()
    if (seed === seedRef.current) return
    seedRef.current = seed
    if (!openRef.current) return
    clearPending()
    queryRef.current = seed
    pageRef.current = 1
    loadPage(1, false, seed)
  }, [seedQuery, clearPending, loadPage])

  // Picked tags apply at once, from page 1, with the search typed so far.
  useEffect(() => {
    if (tagsKey === tagsKeyRef.current) return
    tagsKeyRef.current = tagsKey
    clearPending()
    pageRef.current = 1
    loadPage(1, false, queryRef.current)
  }, [tagsKey, clearPending, loadPage])

  // A library change (publish, delete, ...) restarts at page 1, same search and tags.
  useEffect(() => {
    if (libraryRevision === revisionRef.current) return
    revisionRef.current = libraryRevision
    if (!openRef.current) return
    clearPending()
    pageRef.current = 1
    loadPage(1, false, queryRef.current)
  }, [libraryRevision, clearPending, loadPage])

  useEffect(() => clearPending, [clearPending])

  const onQueryChange = useCallback(
    (raw: string) => {
      const trimmed = raw.trim()
      if (trimmed === queryRef.current) return
      queryRef.current = trimmed
      clearPending()
      pageRef.current = 1
      if (trimmed === '') {
        loadPage(1, false, '')
        return
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        loadPage(1, false, trimmed)
      }, SEARCH_DEBOUNCE_MS)
    },
    [clearPending, loadPage],
  )

  const onLoadMore = useCallback(() => {
    if (inFlightRef.current || timerRef.current !== null) return
    if (statusRef.current !== 'ready') return
    if (functionsRef.current.length >= totalRef.current) return
    loadPage(pageRef.current + 1, true, queryRef.current)
  }, [loadPage])

  const onRetry = useCallback(() => {
    const { page, append, search } = lastRequestRef.current
    loadPage(page, append, search)
  }, [loadPage])

  return { functions, total, status, appliedQuery, settled, onQueryChange, onLoadMore, onRetry }
}
