/** Reads the lines before or after a held line from the server's log (REQ-3.4.2.7). */

import { getExecutionLogs, type ExecutionLogsPage } from '@/features/executions/api/executions'
import { workbenchApi, type SessionLogsPage } from '@/features/workbench/api/workbench'
import type { LogLevel } from '@/lib/log-levels'
import type { LogEntry } from '@/types/console'

const OLDER_PAGE = 100
const SESSION_READ = 500
const EXECUTION_READ = 1000

export interface OlderLines {
  lines: LogEntry[]
  /** The log holds lines before these. */
  hasMore: boolean
}

export interface LogPager {
  /** The page before a held line; `heldAfter` lines are held from it to the end. */
  older: (anchor: LogEntry, heldAfter: number) => Promise<OlderLines>
  /** The page after a held line; empty when it is the last one. */
  newer: (anchor: LogEntry) => Promise<LogEntry[]>
}

const NOTHING_OLDER: OlderLines = { lines: [], hasMore: false }

/** The open canvas's log, read by the place of a line in it. */
export function sessionLogPager(level: LogLevel, from: number): LogPager {
  const places = new Map<string, number>()

  const read = async (offset: number, limit: number): Promise<SessionLogsPage> => {
    const page = await workbenchApi.getSessionLogs({ level, errorsOnly: false, systemLogs: true, from, offset, limit })
    page.lines.forEach((line, index) => places.set(line.id, offset + index))
    return page
  }

  const placeOf = async (anchor: LogEntry, heldAfter: number): Promise<number | undefined> => {
    if (places.has(anchor.id)) return places.get(anchor.id)
    const { visible } = await read(0, 1)
    // The held lines tell where it should stand; the reads after that find it wherever it is.
    await read(Math.max(0, visible - heldAfter - SESSION_READ / 2), SESSION_READ)
    for (let end = visible; end > 0 && !places.has(anchor.id); end -= SESSION_READ) {
      await read(Math.max(0, end - SESSION_READ), SESSION_READ)
    }
    return places.get(anchor.id)
  }

  return {
    older: async (anchor, heldAfter) => {
      const place = await placeOf(anchor, heldAfter)
      if (!place) return NOTHING_OLDER
      const offset = Math.max(0, place - OLDER_PAGE)
      const { lines } = await read(offset, place - offset)
      return { lines, hasMore: offset > 0 }
    },
    newer: async (anchor) => {
      const place = await placeOf(anchor, 0)
      return place === undefined ? [] : (await read(place + 1, SESSION_READ)).lines
    },
  }
}

interface WalkedPage {
  /** What the page is asked for with; undefined for the newest. */
  before: string | undefined
  /** What the page before it is asked for with; null at the start of the log. */
  previous: string | null
}

/** A run's log, which answers only pages before a cursor: walked back from its end, and read again by those cursors. */
export function executionLogPager(executionId: string, level: LogLevel, from: number): LogPager {
  let walked: WalkedPage[] = []
  let pageOf = new Map<string, number>()
  // The pages around the view, so a step through one page reads it once.
  let cached = new Map<number, LogEntry[]>()

  const request = (before: string | undefined): Promise<ExecutionLogsPage> =>
    getExecutionLogs(executionId, {
      level,
      errorsOnly: false,
      systemLogs: true,
      from,
      limit: EXECUTION_READ,
      ...(before === undefined ? undefined : { before }),
    })

  const keep = (index: number, entries: LogEntry[]): LogEntry[] => {
    // The newest page grows, so its first answer is the one its place was taken from.
    for (const other of cached.keys()) if (other !== 0 && Math.abs(other - index) > 1) cached.delete(other)
    cached.set(index, entries)
    return entries
  }

  /** Walks one page further back; false at the start of the log. */
  const walk = async (): Promise<boolean> => {
    const last = walked[walked.length - 1]
    if (last?.previous === null) return false
    const before = last?.previous ?? undefined
    const page = await request(before)
    const index = walked.push({ before, previous: page.prev_cursor }) - 1
    for (const entry of page.entries) pageOf.set(entry.id, index)
    keep(index, page.entries)
    return true
  }

  const find = async (id: string): Promise<number | undefined> => {
    while (!pageOf.has(id) && (await walk())) {
      // Each step walks one page back.
    }
    return pageOf.get(id)
  }

  const linesOf = async (index: number): Promise<LogEntry[]> => {
    const held = cached.get(index)
    return held ?? keep(index, (await request(walked[index].before)).entries)
  }

  const restart = (): void => {
    walked = []
    pageOf = new Map()
    cached = new Map()
  }

  return {
    older: async (anchor) => {
      const index = await find(anchor.id)
      if (index === undefined) return NOTHING_OLDER
      const lines = await linesOf(index)
      const at = lines.findIndex((line) => line.id === anchor.id)
      if (at > 0) {
        return {
          lines: lines.slice(Math.max(0, at - OLDER_PAGE), at),
          hasMore: at > OLDER_PAGE || walked[index].previous !== null,
        }
      }
      if (index + 1 === walked.length && !(await walk())) return NOTHING_OLDER
      const previous = await linesOf(index + 1)
      return {
        lines: previous.slice(-OLDER_PAGE),
        hasMore: previous.length > OLDER_PAGE || walked[index + 1].previous !== null,
      }
    },
    newer: async (anchor) => {
      const linesAfter = async (): Promise<LogEntry[]> => {
        const index = await find(anchor.id)
        if (index === undefined) return []
        const lines = await linesOf(index)
        const after = lines.slice(lines.findIndex((line) => line.id === anchor.id) + 1)
        return after.length > 0 || index === 0 ? after : linesOf(index - 1)
      }
      const known = await linesAfter()
      if (known.length > 0) return known
      // The anchor ended the newest page walked so far; what came later is in a new one.
      restart()
      return linesAfter()
    },
  }
}
