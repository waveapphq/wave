/**
 * Functions Library modal.
 *
 * Rendered on the shared DraggableSheet primitive: non-blocking (canvas
 * behind stays interactive), draggable by the header, width-resizable.
 *
 * Body: search, a Tags popover (any picked tag matches), a paged card grid and its footer strip (REQ-5.2.1.38).
 */

import { useCallback, useEffect, useRef, useState, type ReactNode, type UIEvent } from 'react'
import { pluralize } from '@/lib/pluralize'
import { ChevronDown, Check, RefreshCw, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ListErrorState } from '@/components/shared/list-page-states'
import { LoadingPill } from '@/components/shared/loading-pill'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { SearchInput } from '@/components/ui/search-input'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { DraggableSheet, SheetTitle, useSheetCutsContent } from '@/components/shared/draggable-sheet'
import { cn } from '@/lib/utils'

import { listFunctionTags } from '@/features/functions/api/functions-api'
import type { FunctionSummary } from '@/features/functions/api/types'
import {
  usePagedFunctions,
  type PagedFunctionsState,
} from '@/features/functions/hooks/use-paged-functions'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

import { LibraryCard } from './library-card'
import {
  LIBRARY_SEARCH_FIELDS,
  useLibraryFilters,
  type UseLibraryFiltersResult,
} from './use-library-filters'

interface FunctionsLibraryModalProps {
  isOpen: boolean
  onClose: () => void
  /** Optional search seed applied on each open. When omitted, the modal
   *  opens with an empty filter so the user sees the full library. The
   *  From-library link on the Function Block window uses this to pre-locate
   *  the source library entry. */
  initialSearch?: string
}

const EMPTY_COPY =
  'No published Functions yet. Build one in the canvas, then Publish it.'

const FILTERED_EMPTY_COPY = 'No Functions match these filters.'

// Cards come in name order, as in Quick Insert, so paging never reshuffles them.
const BY_NAME = { by: 'name', order: 'asc' } as const

// The grid reads the next page once it is scrolled this close to its bottom.
const LOAD_MORE_DISTANCE_PX = 100
const SKELETON_CARD_COUNT = 12
const SKELETON_CARDS = Array.from({ length: SKELETON_CARD_COUNT }, (_, index) => index)
// The Refresh spinner stays on at least this long, so a fast answer still shows it turn.
const MIN_SPIN_MS = 400
const GRID_STYLE = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
  gap: '0.5rem',
  overflowY: 'auto',
} as const
const CUT_GRID_STYLE = { ...GRID_STYLE, overflowY: 'hidden' } as const

function nearBottom(grid: HTMLElement): boolean {
  return grid.scrollHeight - grid.scrollTop - grid.clientHeight <= LOAD_MORE_DISTANCE_PX
}

function sameTags(current: readonly string[], next: readonly string[]): boolean {
  return current.length === next.length && current.every((tag, index) => tag === next[index])
}

/** A laid-out grid whose cards all fit, so no scroll can ever ask for the next page. */
function fitsWithoutScroll(grid: HTMLElement): boolean {
  return grid.clientHeight > 0 && grid.scrollHeight <= grid.clientHeight
}

/** One first-read placeholder: a library card's shell with its icon, name, description and version pill as bars. */
function SkeletonLibraryCard() {
  return (
    <Card className="skeleton p-0" aria-hidden="true">
      <CardHeader className="flex flex-row items-center gap-2 space-y-0 p-3 pb-1">
        {/* Sizes go through width and height: Skeleton's own w-full and h-4 outrank a size class. */}
        <Skeleton width={14} height={14} className="shrink-0" />
        <div className="flex items-center h-5 w-full">
          <Skeleton width="40%" height={16} />
        </div>
      </CardHeader>
      <CardContent className="p-3 pt-1 space-y-2">
        <Skeleton width="80%" height={16} />
        <div className="flex items-center justify-end gap-2 h-[21px]">
          <Skeleton width={48} height={20} className="shrink-0" />
        </div>
      </CardContent>
    </Card>
  )
}

/** Every tag of the library, so a tag finds Functions not loaded yet (LIB-PAGE-3). */
function useLibraryTags(isOpen: boolean, libraryRevision: number, retryCount: number): string[] {
  const [allTags, setAllTags] = useState<string[]>([])
  useEffect(() => {
    if (!isOpen) return
    let canceled = false
    listFunctionTags()
      .then((tags) => {
        // An unchanged list keeps its state, so a refresh with the same tags renders nothing.
        if (!canceled) setAllTags((current) => (sameTags(current, tags) ? current : tags))
      })
      .catch(() => {
        // The tag list keeps what it had; the list read reports a failure itself.
      })
    return () => {
      canceled = true
    }
  }, [isOpen, libraryRevision, retryCount])
  return allTags
}

/** The Refresh spinner stops once the read settles, never before MIN_SPIN_MS. */
function useRefreshSpinner(reading: boolean) {
  const [isRefreshing, setIsRefreshing] = useState(false)
  const refreshStartRef = useRef(Date.now())
  useEffect(() => {
    if (reading) return
    const remaining = Math.max(0, MIN_SPIN_MS - (Date.now() - refreshStartRef.current))
    const timer = setTimeout(() => setIsRefreshing(false), remaining)
    return () => clearTimeout(timer)
  }, [reading])
  const startRefresh = () => {
    refreshStartRef.current = Date.now()
    setIsRefreshing(true)
  }
  return { isRefreshing, startRefresh }
}

/** Reads the next page when the grid is scrolled near its bottom, or when its cards fit with no scrollbar. */
function usePagingGrid(paged: PagedFunctionsState) {
  const { onLoadMore } = paged
  const handleGridScroll = (event: UIEvent<HTMLDivElement>) => {
    if (nearBottom(event.currentTarget)) onLoadMore()
  }

  // A page with no scrollbar fires no scroll, so a resize loads the next page.
  const gridRef = useRef<HTMLDivElement | null>(null)
  const observeGrid = useCallback(
    // React 19 runs the returned cleanup on detach and never passes null to this ref.
    (grid: HTMLDivElement) => {
      gridRef.current = grid
      const observer = new ResizeObserver(() => {
        if (fitsWithoutScroll(grid)) onLoadMore()
      })
      observer.observe(grid)
      return () => {
        observer.disconnect()
        gridRef.current = null
      }
    },
    [onLoadMore],
  )
  const loadedCount = paged.functions.length
  useEffect(() => {
    if (paged.status !== 'ready') return
    const grid = gridRef.current
    if (grid && fitsWithoutScroll(grid)) onLoadMore()
  }, [loadedCount, paged.status, onLoadMore])

  return { observeGrid, handleGridScroll }
}

interface TagsFilterProps {
  allTags: readonly string[]
  filters: UseLibraryFiltersResult
  open: boolean
  onOpenChange: (open: boolean) => void
}

function TagsFilter({ allTags, filters, open, onOpenChange }: Readonly<TagsFilterProps>) {
  const picked = filters.selectedTags.length
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex h-9 w-[120px] items-center justify-between whitespace-nowrap',
            'rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm',
            'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            picked > 0 && 'border-primary text-primary',
          )}
        >
          <span>{picked > 0 ? pluralize(picked, 'tag') : 'Tags'}</span>
          <ChevronDown className="ml-2 h-4 w-4 opacity-50" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[220px] p-0" role="dialog">
        <Command>
          <CommandInput placeholder="Search tags…" />
          <CommandList>
            <CommandEmpty>No tags found.</CommandEmpty>
            {allTags.map((tag) => (
              <TagOption
                key={tag}
                tag={tag}
                chosen={filters.selectedTags.includes(tag)}
                onToggle={filters.toggleTag}
              />
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

function TagOption({
  tag,
  chosen,
  onToggle,
}: Readonly<{ tag: string; chosen: boolean; onToggle: (tag: string) => void }>) {
  return (
    <CommandItem value={tag} chosen={chosen} onSelect={() => onToggle(tag)}>
      <div className="flex items-center gap-2">
        {chosen ? (
          <Check className="h-3.5 w-3.5" aria-hidden="true" data-testid="check-icon" />
        ) : (
          <span className="inline-block w-3.5" />
        )}
        <span>{tag}</span>
      </div>
    </CommandItem>
  )
}

interface LibraryGridProps {
  firstRead: boolean
  functions: ReadonlyArray<FunctionSummary>
  gridRef: (grid: HTMLDivElement) => () => void
  onScroll: (event: UIEvent<HTMLDivElement>) => void
}

function LibraryGrid({ firstRead, functions, gridRef, onScroll }: Readonly<LibraryGridProps>) {
  const cutsContent = useSheetCutsContent()
  return (
    <div
      ref={gridRef}
      data-testid="functions-library-grid"
      style={cutsContent ? CUT_GRID_STYLE : GRID_STYLE}
      className="flex-1 min-h-0 overscroll-contain"
      onScroll={onScroll}
    >
      {firstRead
        ? SKELETON_CARDS.map((index) => <SkeletonLibraryCard key={index} />)
        : functions.map((fn) => <LibraryCard key={fn.id} function={fn} />)}
    </div>
  )
}

interface LibraryFilterBarProps {
  filters: UseLibraryFiltersResult
  allTags: readonly string[]
  tagsOpen: boolean
  onTagsOpenChange: (open: boolean) => void
  onSearch: (value: string) => void
  onClear: () => void
}

function LibraryFilterBar({
  filters,
  allTags,
  tagsOpen,
  onTagsOpenChange,
  onSearch,
  onClear,
}: Readonly<LibraryFilterBarProps>) {
  return (
    <div className="flex items-center gap-2">
      <SearchInput
        size="sm"
        className="flex-1 min-w-0"
        value={filters.search}
        onChange={(event) => onSearch(event.target.value)}
        placeholder="Search Functions…"
        aria-label="Search Functions"
      />
      <TagsFilter allTags={allTags} filters={filters} open={tagsOpen} onOpenChange={onTagsOpenChange} />
      {filters.hasActiveFilters && (
        <Button
          variant="outline"
          size="sm"
          onClick={onClear}
          className="text-warning border-warning hover:bg-warning/10"
        >
          Clear Filters
        </Button>
      )}
    </div>
  )
}

function LibraryResults({
  filteredEmpty,
  ...grid
}: Readonly<LibraryGridProps & { filteredEmpty: boolean }>) {
  return (
    <>
      {/* Present before a search or a tag empties the list, so a screen reader reads the empty line. */}
      <div
        aria-live="polite"
        className={filteredEmpty ? 'flex-1 px-4 py-10 text-center text-sm text-muted-foreground' : 'sr-only'}
      >
        {filteredEmpty ? FILTERED_EMPTY_COPY : null}
      </div>
      {filteredEmpty ? null : <LibraryGrid {...grid} />}
    </>
  )
}

/** The paging footer strip: the Loading pill while a page loads, the refine line while more remain. */
function LibraryFooter({
  showPill,
  showRefine,
  total,
}: Readonly<{ showPill: boolean; showRefine: boolean; total: number }>) {
  return (
    // Always mounted, so a screen reader announces the pill when a page starts loading.
    <div
      className={cn(
        'flex items-center justify-center shrink-0',
        (showPill || showRefine) && 'border-t px-4 py-2',
      )}
    >
      <div role="status" aria-live="polite" className="flex">
        {showPill ? <LoadingPill /> : null}
      </div>
      {showRefine ? (
        <p className={cn('text-sm text-muted-foreground', showPill && 'ml-3')}>
          {total} Functions - refine your search to narrow down
        </p>
      ) : null}
    </div>
  )
}

function LibraryHeader({
  isRefreshing,
  onRefresh,
  onClose,
}: Readonly<{ isRefreshing: boolean; onRefresh: () => void; onClose: () => void }>) {
  return (
    <>
      <SheetTitle className="text-base font-semibold">Functions Library</SheetTitle>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Refresh"
          aria-busy={isRefreshing || undefined}
          data-testid="functions-library-refresh-button"
          onClick={(event) => {
            // Keep Refresh clicks from starting a header drag.
            event.stopPropagation()
            onRefresh()
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <RefreshCw
            className={cn('h-4 w-4', isRefreshing && 'animate-spin')}
            aria-hidden="true"
            data-testid="functions-library-refresh-icon"
            data-spinning={isRefreshing || undefined}
          />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Close"
          onClick={onClose}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </>
  )
}

export function FunctionsLibraryModal({
  isOpen,
  onClose,
  initialSearch = '',
}: Readonly<FunctionsLibraryModalProps>) {
  const [tagsOpen, setTagsOpen] = useState(false)
  // Bumped by Try Again, so a failed open reads the tag list again with the cards.
  const [tagReadRetry, setTagReadRetry] = useState(0)
  const filters = useLibraryFilters(initialSearch)
  const paged = usePagedFunctions(isOpen, {
    sort: BY_NAME,
    searchIn: LIBRARY_SEARCH_FIELDS,
    seedQuery: initialSearch,
    tags: filters.selectedTags,
  })
  const typeSearch = (value: string) => {
    filters.setSearch(value)
    paged.onQueryChange(value)
  }
  const clearFilters = () => {
    filters.clearFilters()
    paged.onQueryChange('')
  }

  // Revision counter bumped externally on publish (and by the in-modal
  // Refresh button) so the list reads page 1 again without a reopen.
  const libraryRevision = useWorkflowStore((s) => s.functionLibraryRevision)
  const bumpLibraryRevision = useWorkflowStore(
    (s) => s.bumpFunctionLibraryRevision,
  )
  const allTags = useLibraryTags(isOpen, libraryRevision, tagReadRetry)
  const { isRefreshing, startRefresh } = useRefreshSpinner(paged.status === 'loading')
  const refresh = () => {
    startRefresh()
    bumpLibraryRevision()
  }
  const { observeGrid, handleGridScroll } = usePagingGrid(paged)

  // Apply the parent-provided seed whenever it (or the open flag) changes.
  // This covers: (a) opening the modal via the palette button (seed=''),
  // (b) the From-library link on the Function Block window (seed = library name),
  // and (c) clicking a DIFFERENT From-library link while the modal is
  // already open (seed swaps mid-session). The list itself reads the seed at once.
  useEffect(() => {
    if (!isOpen) return
    filters.setSearch(initialSearch)
    // filters.setSearch is stable across renders (from useState); listing
    // the whole `filters` object would re-fire the effect on every keystroke.
  }, [isOpen, initialSearch])

  const loadFailed = paged.status === 'error'
  const retryLibrary = () => {
    setTagReadRetry((count) => count + 1)
    paged.onRetry()
  }
  const firstRead = !paged.settled
  const filtersApplied = paged.appliedQuery !== '' || filters.selectedTags.length > 0
  const libraryEmpty = !firstRead && paged.status === 'ready' && paged.total === 0 && !filtersApplied
  const filteredEmpty = !firstRead && paged.functions.length === 0
  const showPill = !loadFailed && paged.status === 'loading-more'
  const showRefine = !loadFailed && !firstRead && paged.functions.length < paged.total
  let body: ReactNode
  if (loadFailed) {
    body = (
      <div data-testid="functions-library-error" className="flex flex-1 items-center justify-center">
        <ListErrorState entityName="Functions" onRetry={retryLibrary} />
      </div>
    )
  } else if (libraryEmpty) {
    body = (
      <div className="flex-1 px-4 py-10 text-center text-sm text-muted-foreground">
        {EMPTY_COPY}
      </div>
    )
  } else {
    body = (
      <>
        <LibraryFilterBar
          filters={filters}
          allTags={allTags}
          tagsOpen={tagsOpen}
          onTagsOpenChange={setTagsOpen}
          onSearch={typeSearch}
          onClear={clearFilters}
        />
        <LibraryResults
          filteredEmpty={filteredEmpty}
          firstRead={firstRead}
          functions={paged.functions}
          gridRef={observeGrid}
          onScroll={handleGridScroll}
        />
      </>
    )
  }

  return (
    <DraggableSheet
      open={isOpen}
      onClose={onClose}
      sheetId="functions-library"
      data-testid="functions-library"
      initialWidth={640}
      minWidth={520}
      minHeight={360}
      contentLoading={firstRead}
      className="max-w-[90vw] max-h-[80vh]"
      header={<LibraryHeader isRefreshing={isRefreshing} onRefresh={refresh} onClose={onClose} />}
    >
      <div
        className="flex-1 min-h-0 flex flex-col gap-3 p-3"
        aria-busy={firstRead && !loadFailed ? 'true' : undefined}
      >
        {body}
      </div>
      <LibraryFooter showPill={showPill} showRefine={showRefine} total={paged.total} />
    </DraggableSheet>
  )
}
