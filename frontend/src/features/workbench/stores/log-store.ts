/** The lines, level filter and paging state of one console (REQ-3.4.2.7, REQ-3.7.2.6). */

import { create } from 'zustand'
import { LOG_PAGE_SIZE, type ClearedConsole, type LogEntry } from '@/types/console'
import { isAtLeast, isErrorLevel, type LogLevel } from '@/lib/log-levels'

// ============================================================================
// Types
// ============================================================================

export interface PaginationState {
  isLoading: boolean
  hasMore: boolean
  // Opaque, echoed back as sent: ephemeral pages carry a sequence number, tracked pages a string.
  // Null while more is left: the cursor no longer stands before the first held line.
  cursor: string | number | null
}

export interface LogState {
  entries: LogEntry[]
  /** What Show lets through; at the lowest level it lets every line through. */
  minLevel: LogLevel
  /** The lowest level a line of this console was written at; null before any. */
  lowestLevel: LogLevel | null
  sessionId: string | null
  errorFilterActive: boolean
  pagination: PaginationState
  /** The errors of the whole console, as the server counts them. */
  errorCount: number
  /** The part of them from before WAVE restarted, which the server counts no more. */
  errorsBeforeRestart: number
  autoScrollEnabled: boolean
  /** The last line before a part the tab let go; the lines after it are the newest, unbroken. */
  gapAfterId: string | null
  /** The first line of the last page the server sent: its cursor stands before this line. */
  pageStartId: string | null
  /** How the next page meets the held lines: after a filter was lowered it replaces what is older. */
  nextPage: 'merges' | 'joins' | 'replaces'
  /** The first line in view while the user reads back; null at the newest line. */
  viewedId: string | null
  cleared: ClearedConsole | null
}

export interface LogActions {
  addEntry: (entry: LogEntry) => void
  addEntries: (entries: LogEntry[]) => void
  prependHistoricalEntries: (entries: LogEntry[]) => void
  setMinLevel: (level: LogLevel) => void
  setErrorFilterActive: (active: boolean) => void
  setAutoScrollEnabled: (enabled: boolean) => void
  setPaginationLoading: (loading: boolean) => void
  setPaginationHasMore: (hasMore: boolean) => void
  setPaginationCursor: (cursor: string | number | null) => void
  setSessionId: (sessionId: string | null) => void
  /** Empties the console and forgets what Clear console left. */
  clearLogs: () => void
  /** Clear console: the lines go and stay gone for scrolling back and the counts. */
  clearConsole: (cleared: ClearedConsole) => void
  setCleared: (cleared: ClearedConsole | null) => void
  /** A reset that started a run: the lines up to that time are gone from the server too. */
  startOver: (cleared: ClearedConsole) => void
  /** The error count of the server, which also counts what Clear console took. */
  setErrorCount: (count: number) => void
  /** WAVE restarted: the count goes on from here, with the line this tab wrote about it, if any. */
  noteRestart: (line?: LogEntry) => void
  setLowestLevel: (level: LogLevel) => void
  setViewedId: (id: string | null) => void
  /** Puts the lines after the gap's first side back; the gap closes where they meet the newest ones. */
  fillGap: (entries: LogEntry[]) => void
  /** Lets go of what stands before the gap, so the newest lines are all there is. */
  dropBeforeGap: () => void
  handleLevelSwitch: (newLevel: LogLevel) => void
  /** The lines Show lets through: up to the gap, or the newest unbroken ones. */
  getFilteredEntries: (options?: { showSystemLogs?: boolean; part?: 'shown' | 'newest' }) => LogEntry[]
  getLogTopic: () => string | null
}

export type LogStore = LogState & LogActions

// ============================================================================
// Constants
// ============================================================================

const MAX_DISPLAY_ENTRIES = 10000

/** Of a full tab these many newest lines always stay (REQ-3.4.2.7). */
const NEWEST_KEPT = 5000

const NO_PAGES: PaginationState = {
  isLoading: false,
  // The server says when there is more history.
  hasMore: false,
  cursor: null,
}

/** More is left, but only a read by place finds it. */
const PAGES_BY_PLACE: PaginationState = { isLoading: false, hasMore: true, cursor: null }

// ============================================================================
// Helpers
// ============================================================================

function lowestOf(level: LogLevel | null, entries: readonly LogEntry[]): LogLevel | null {
  let lowest = level
  for (const entry of entries) {
    if (lowest === null || !isAtLeast(entry.level, lowest)) lowest = entry.level
  }
  return lowest
}

// Tracked entries carry a per-run seq; ephemeral entries carry a per-session
// sequence. Both counters restart, so neither can order the console on its own -
// a second workbench run would interleave its lines with the first run's.
const orderingValue = (entry: LogEntry): number | undefined =>
  entry.run_id === undefined ? entry.sequence : entry.seq

const sameOrderingDomain = (a: LogEntry, b: LogEntry): boolean => a.run_id === b.run_id

// Parsed once per entry: insertion scans the list and would otherwise re-parse
// the same timestamps on every arriving line.
const entryTimeCache = new WeakMap<LogEntry, number>()

const entryTime = (entry: LogEntry): number => {
  const cached = entryTimeCache.get(entry)
  if (cached !== undefined) {
    return cached
  }
  const parsed = Date.parse(entry.timestamp)
  entryTimeCache.set(entry, parsed)
  return parsed
}

/** Taken by Clear console; an entry with an unreadable time never is. */
const isTaken = (entry: LogEntry, until: number): boolean => entryTime(entry) <= until

const hasReadableTime = (entry: LogEntry): boolean => !Number.isNaN(entryTime(entry))

/** Negative when `a` belongs before `b`, positive when after, zero when neither can be placed first. */
const compareEntries = (a: LogEntry, b: LogEntry): number => {
  const aTime = entryTime(a)
  const bTime = entryTime(b)
  if (!Number.isNaN(aTime) && !Number.isNaN(bTime) && aTime !== bTime) {
    return Math.sign(aTime - bTime)
  }
  // Same instant (or an unparsable timestamp): the counter breaks the tie,
  // but only between entries that share one.
  if (!sameOrderingDomain(a, b)) {
    return 0
  }
  const aValue = orderingValue(a)
  const bValue = orderingValue(b)
  if (aValue === undefined || bValue === undefined) {
    return 0
  }
  return Math.sign(aValue - bValue)
}

/** The premise the backward scan needs: every timestamp parses and none goes backwards. */
const isTimeOrdered = (entries: LogEntry[]): boolean => {
  let previous = Number.NEGATIVE_INFINITY
  for (const entry of entries) {
    const time = entryTime(entry)
    if (Number.isNaN(time) || time < previous) {
      return false
    }
    previous = time
  }
  return true
}

// Scanning back from the tail only finds the same slot as a scan from index 0
// when the buffer is time-ordered; a strictly earlier entry then proves nothing
// to its left belongs after the arrival.
const insertionIndex = (entries: LogEntry[], entry: LogEntry, timeOrdered: boolean): number => {
  const arrivalTime = entryTime(entry)
  if (!timeOrdered || Number.isNaN(arrivalTime)) {
    const forward = entries.findIndex((existing) => compareEntries(existing, entry) > 0)
    return forward === -1 ? entries.length : forward
  }
  let index = entries.length
  for (let position = entries.length - 1; position >= 0; position -= 1) {
    const existing = entries[position]
    if (compareEntries(existing, entry) > 0) {
      index = position
    } else if (entryTime(existing) < arrivalTime) {
      break
    }
  }
  return index
}

// ============================================================================
// Held-entry index
// ============================================================================

interface EntryIndex {
  // Identity is the whole check, so a published entries array is never mutated in place.
  entries: LogEntry[]
  // Counted rather than a set: one batch can legitimately repeat an id.
  idCounts: Map<string, number>
  timeOrdered: boolean
}

const heldCount = (idCounts: Map<string, number>, id: string): number => idCounts.get(id) ?? 0

// An entry with no id takes no slot: its key would read as held and mask every later one.
const retainId = (idCounts: Map<string, number>, id: string): void => {
  if (!id) {
    return
  }
  idCounts.set(id, heldCount(idCounts, id) + 1)
}

const releaseId = (idCounts: Map<string, number>, id: string): void => {
  const remaining = heldCount(idCounts, id) - 1
  if (remaining > 0) {
    idCounts.set(id, remaining)
    return
  }
  idCounts.delete(id)
}

const buildIndex = (entries: LogEntry[]): EntryIndex => {
  const idCounts = new Map<string, number>()
  for (const entry of entries) {
    retainId(idCounts, entry.id)
  }
  return { entries, idCounts, timeOrdered: isTimeOrdered(entries) }
}

/** The index of the entries a store holds now. */
class HeldEntries {
  private current: EntryIndex | null = null

  /** Keyed on array identity, so entries replaced outside an action rebuild it. */
  of(entries: LogEntry[]): EntryIndex {
    if (this.current?.entries !== entries) this.current = buildIndex(entries)
    return this.current as EntryIndex
  }

  /** Called before the first tally change, republished after the last: a throw between them rebuilds. */
  detach(): void {
    this.current = null
  }

  publish(index: EntryIndex): void {
    this.current = index
  }
}

// ============================================================================
// Full tab
// ============================================================================

interface Trimmed {
  entries: LogEntry[]
  removed: LogEntry[]
  gapAfterId: string | null
  /** The oldest held lines went. */
  frontCut: boolean
}

function indexAfter(entries: readonly LogEntry[], id: string | null): number {
  return id === null ? 0 : entries.findIndex((entry) => entry.id === id) + 1
}

/** Lets go of what a full tab cannot hold: the oldest lines, or, while the view stands there, the ones between it and the newest. */
function trimToCap(entries: LogEntry[], gapAfterId: string | null, keepsFront: boolean): Trimmed {
  const overflow = entries.length - MAX_DISPLAY_ENTRIES
  if (overflow <= 0) return { entries, removed: [], gapAfterId, frontCut: false }
  const gapAt = indexAfter(entries, gapAfterId)
  const newestAt = entries.length - NEWEST_KEPT
  let start = 0
  if (keepsFront) start = gapAt > 0 && gapAt + overflow <= newestAt ? gapAt : Math.max(0, newestAt - overflow)
  return {
    entries: [...entries.slice(0, start), ...entries.slice(start + overflow)],
    removed: entries.slice(start, start + overflow),
    gapAfterId: start > 0 ? entries[start - 1].id : null,
    frontCut: start === 0,
  }
}

// ============================================================================
// Store
// ============================================================================

const EMPTY: Omit<LogState, 'minLevel' | 'sessionId'> = {
  entries: [],
  lowestLevel: null,
  errorFilterActive: false,
  pagination: NO_PAGES,
  errorCount: 0,
  errorsBeforeRestart: 0,
  autoScrollEnabled: true,
  gapAfterId: null,
  pageStartId: null,
  nextPage: 'merges',
  viewedId: null,
  cleared: null,
}

const createLogStore = () => create<LogStore>((set, get) => {
  const held = new HeldEntries()

  /** The entries not held yet and not taken by Clear console. */
  const fresh = (state: LogState, idCounts: Map<string, number>, entries: readonly LogEntry[]): LogEntry[] => {
    const until = state.cleared?.until ?? Number.NEGATIVE_INFINITY
    return entries.filter((entry) => heldCount(idCounts, entry.id) === 0 && !isTaken(entry, until))
  }

  /** Publishes new entries: the tally follows what a full tab lets go. */
  const settle = (
    state: LogState,
    entries: LogEntry[],
    idCounts: Map<string, number>,
    { timeOrdered, keepsFront }: { timeOrdered: boolean; keepsFront: boolean },
  ): Partial<LogState> => {
    const trimmed = trimToCap(entries, state.gapAfterId, keepsFront)
    for (const entry of trimmed.removed) releaseId(idCounts, entry.id)
    held.publish({ entries: trimmed.entries, idCounts, timeOrdered })
    return {
      entries: trimmed.entries,
      gapAfterId: trimmed.gapAfterId,
      ...(trimmed.frontCut ? { pagination: { ...PAGES_BY_PLACE, isLoading: state.pagination.isLoading } } : undefined),
    }
  }

  /** The view stands before the newest lines, so a full tab keeps the lines around it. */
  const readsBack = (state: LogState): boolean => {
    if (state.gapAfterId !== null) return true
    if (state.entries.length < MAX_DISPLAY_ENTRIES || state.viewedId === null) return false
    const at = indexAfter(state.entries, state.viewedId)
    return at > 0 && at <= state.entries.length - NEWEST_KEPT
  }

  /** The held lines a page after a filter change or a new run leaves: none with an unknown part before it. */
  const meetPage = (state: LogState, page: readonly LogEntry[], idCounts: Map<string, number>): LogEntry[] => {
    const { entries, nextPage } = state
    if (nextPage === 'merges' || page.length === 0 || entries.length === 0) return entries
    const first = page[0]
    if (nextPage === 'joins') {
      const overlaps = page.some((entry) => heldCount(idCounts, entry.id) > 0)
      if (overlaps || page.length < LOG_PAGE_SIZE || compareEntries(entries.at(-1)!, first) >= 0) return entries
    }
    const from = entries.findIndex((entry) => entry.id === first.id || compareEntries(entry, first) > 0)
    return from === -1 ? [] : entries.slice(from)
  }

  return {
    ...EMPTY,
    minLevel: 'DEBUG',
    sessionId: null,

    // Actions
    addEntry: (entry) => {
      set((state) => {
        // Sequence schemas differ between tracked and ephemeral entries, so entries match by id.
        const index = held.of(state.entries)
        if (fresh(state, index.idCounts, [entry]).length === 0) {
          return state
        }

        const at = insertionIndex(state.entries, entry, index.timeOrdered)
        const newEntries =
          at === state.entries.length
            ? [...state.entries, entry]
            : [...state.entries.slice(0, at), entry, ...state.entries.slice(at)]

        const { idCounts } = index
        held.detach()
        retainId(idCounts, entry.id)
        return {
          ...settle(state, newEntries, idCounts, {
            timeOrdered: index.timeOrdered && hasReadableTime(entry),
            keepsFront: readsBack(state),
          }),
          lowestLevel: lowestOf(state.lowestLevel, [entry]),
        }
      })
    },

    addEntries: (entries) => {
      set((state) => {
        const before = held.of(state.entries)
        const kept = meetPage(state, entries, before.idCounts)
        const index = held.of(kept)
        const uniqueEntries = fresh(state, index.idCounts, entries)
        const page = { nextPage: 'merges' as const, pageStartId: entries[0]?.id ?? null }

        if (uniqueEntries.length === 0) {
          return kept === state.entries ? { ...state, ...page } : { entries: kept, gapAfterId: null, ...page }
        }

        const { idCounts } = index
        const working = [...kept]
        let timeOrdered = index.timeOrdered
        held.detach()
        for (const entry of uniqueEntries) {
          working.splice(insertionIndex(working, entry, timeOrdered), 0, entry)
          retainId(idCounts, entry.id)
          timeOrdered = timeOrdered && hasReadableTime(entry)
        }
        const base = kept === state.entries ? state : { ...state, gapAfterId: null }
        return {
          ...settle(base, working, idCounts, { timeOrdered, keepsFront: readsBack(base) }),
          ...page,
          lowestLevel: lowestOf(state.lowestLevel, uniqueEntries),
        }
      })
    },

    prependHistoricalEntries: (entries) => {
      set((state) => {
        const index = held.of(state.entries)
        const uniqueEntries = fresh(state, index.idCounts, entries)

        if (uniqueEntries.length === 0) {
          return state
        }

        const { idCounts } = index
        const newEntries = [...uniqueEntries, ...state.entries]
        held.detach()
        for (const entry of uniqueEntries) {
          retainId(idCounts, entry.id)
        }
        return {
          // A history page is not ordered against the held lines, so the time order is checked again.
          ...settle(state, newEntries, idCounts, { timeOrdered: isTimeOrdered(newEntries), keepsFront: true }),
          pageStartId: entries[0].id,
          lowestLevel: lowestOf(state.lowestLevel, uniqueEntries),
        }
      })
    },

    fillGap: (entries) => {
      set((state) => {
        const at = indexAfter(state.entries, state.gapAfterId)
        if (at === 0) return state
        const index = held.of(state.entries)
        const uniqueEntries = fresh(state, index.idCounts, entries)
        const { idCounts } = index
        const newEntries = [...state.entries.slice(0, at), ...uniqueEntries, ...state.entries.slice(at)]
        held.detach()
        for (const entry of uniqueEntries) {
          retainId(idCounts, entry.id)
        }
        const closed = uniqueEntries.length < entries.length || uniqueEntries.length === 0
        const gapAfterId = closed ? null : uniqueEntries.at(-1)!.id
        const settled = settle({ ...state, gapAfterId }, newEntries, idCounts, {
          timeOrdered: isTimeOrdered(newEntries),
          keepsFront: false,
        })
        // The view stands at the gap, so a full tab lets go of the oldest lines.
        return { ...settled, gapAfterId }
      })
    },

    dropBeforeGap: () => {
      set((state) => {
        const at = indexAfter(state.entries, state.gapAfterId)
        if (at === 0) return state
        return { entries: state.entries.slice(at), gapAfterId: null, pagination: PAGES_BY_PLACE }
      })
    },

    setMinLevel: (level) => {
      set({ minLevel: level })
    },

    setErrorFilterActive: (active) => {
      if (active === get().errorFilterActive) return
      get().dropBeforeGap()
      // The page of the wider filter takes the place of the lines the narrow one left apart.
      set({ errorFilterActive: active, pagination: NO_PAGES, nextPage: active ? 'merges' : 'replaces' })
    },

    setAutoScrollEnabled: (enabled) => {
      set({ autoScrollEnabled: enabled })
    },

    setPaginationLoading: (loading) => {
      set((state) => ({
        pagination: { ...state.pagination, isLoading: loading },
      }))
    },

    setPaginationHasMore: (hasMore) => {
      set((state) => ({
        pagination: { ...state.pagination, hasMore },
      }))
    },

    setPaginationCursor: (cursor) => {
      set((state) => ({
        pagination: { ...state.pagination, cursor },
      }))
    },

    setSessionId: (sessionId) => {
      // The lines stay: every run of the open canvas shares one console.
      if (sessionId === get().sessionId) return
      set({ sessionId, pagination: NO_PAGES, nextPage: 'joins' })
    },

    clearLogs: () => {
      set({ ...EMPTY, entries: [] })
    },

    clearConsole: (cleared) => {
      set({ ...EMPTY, entries: [], cleared })
    },

    startOver: (cleared) => {
      set((state) => {
        const entries = state.entries.filter((entry) => !isTaken(entry, cleared.until))
        return { ...EMPTY, entries, cleared, lowestLevel: lowestOf(null, entries) }
      })
    },

    setCleared: (cleared) => {
      set({ cleared })
    },

    setErrorCount: (count) => {
      set((state) => ({ errorCount: Math.max(0, count - (state.cleared?.errors ?? 0)) + state.errorsBeforeRestart }))
    },

    noteRestart: (line) => {
      if (line) get().addEntry({ ...line, fromTab: true })
      set((state) => {
        const heldErrors = state.entries.filter((entry) => isErrorLevel(entry.level)).length
        const errorCount = Math.max(heldErrors, state.errorCount + (line ? 1 : 0))
        // The server's log starts over, so nothing of it was cleared yet.
        const cleared = state.cleared && { ...state.cleared, place: 0, errors: 0 }
        return { errorCount, errorsBeforeRestart: errorCount, cleared }
      })
    },

    setLowestLevel: (level) => {
      set((state) => ({
        lowestLevel: state.lowestLevel === null || !isAtLeast(level, state.lowestLevel) ? level : state.lowestLevel,
      }))
    },

    setViewedId: (id) => {
      if (id !== get().viewedId) set({ viewedId: id })
    },

    handleLevelSwitch: (newLevel) => {
      const currentLevel = get().minLevel
      if (newLevel === currentLevel) {
        return
      }

      // Held lines stay and are filtered at once; the subscription at the new level sends its own newest page.
      get().dropBeforeGap()
      set({
        minLevel: newLevel,
        pagination: NO_PAGES,
        nextPage: isAtLeast(newLevel, currentLevel) ? 'merges' : 'replaces',
      })
    },

    getFilteredEntries: ({ showSystemLogs = true, part = 'shown' } = {}) => {
      const { entries, minLevel, errorFilterActive, gapAfterId } = get()
      const gapAt = indexAfter(entries, gapAfterId)
      const shown = gapAt === 0 ? entries : entries.slice(0, gapAt)
      const reachable = part === 'shown' ? shown : entries.slice(gapAt)

      // Error filter overrides the level and the system logs switch
      if (errorFilterActive) {
        return reachable.filter((e) => isErrorLevel(e.level))
      }
      return reachable.filter(
        (e) => e.fromTab || (isAtLeast(e.level, minLevel) && (showSystemLogs || e.source !== 'SYSTEM')),
      )
    },

    getLogTopic: () => {
      const sessionId = get().sessionId
      if (!sessionId) {
        return null
      }
      return `log:${sessionId}`
    },
  }
})

/** The console of the open canvas. */
export const useLogStore = createLogStore()

/** The console of the Execution page. */
export const useExecutionLogStore = createLogStore()

export type LogStoreHook = typeof useLogStore
