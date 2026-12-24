/** REQ-3.4.2.7: lines read by their place, back to the first line and forward over what the tab let go. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { executionLogPager, sessionLogPager, type LogPager } from '@/features/workbench/lib/log-pagers'
import { useLogStore } from '@/features/workbench/stores/log-store'
import type { LogEntry } from '@/types/console'

const { getSessionLogs, getExecutionLogs } = vi.hoisted(() => ({ getSessionLogs: vi.fn(), getExecutionLogs: vi.fn() }))
vi.mock('@/features/workbench/api/workbench', () => ({ workbenchApi: { getSessionLogs } }))
vi.mock('@/features/executions/api/executions', () => ({ getExecutionLogs }))

const HELD_AT_MOST = 10_000
const FIRST_RUN = 700

/** The log of a canvas that ran twice: the sequence starts again with the second run. */
const line = (n: number): LogEntry => ({
  id: `l-${n}`,
  timestamp: new Date(Date.UTC(2026, 11, 22) + n * 10).toISOString(),
  level: 'INFO',
  source: 'Log',
  message: `line ${n}`,
  sequence: n < FIRST_RUN ? n : n - FIRST_RUN,
})
const linesUpTo = (count: number) => Array.from({ length: count }, (_, n) => line(n))
const ids = (lines: readonly LogEntry[]) => lines.map((entry) => entry.id)

/** Serves the log the way both reads do; a line pushed later stands at its end. */
function serve(log: LogEntry[]) {
  getSessionLogs.mockImplementation(async ({ offset, limit }: { offset: number; limit: number }) => ({
    lines: log.slice(offset, offset + limit),
    lowest_level: 'INFO',
    all: log.length,
    visible: log.length,
    errors: 0,
  }))
  getExecutionLogs.mockImplementation(async (_id: string, { before, limit }: { before?: string; limit: number }) => {
    const end = before === undefined ? log.length : Number(before)
    const start = Math.max(0, end - limit)
    return { entries: log.slice(start, end), prev_cursor: start === 0 ? null : String(start) }
  })
}

/** Reads back from the newest hundred lines until the pager says nothing is left. */
async function readBack(pager: LogPager, log: LogEntry[]): Promise<LogEntry[]> {
  let held = log.slice(-100)
  for (let page = 0, hasMore = true; hasMore && page < 100; page += 1) {
    const older = await pager.older(held[0], held.length)
    held = [...older.lines, ...held]
    hasMore = older.hasMore
  }
  return held
}

/** Reads forward from a line until no later one is left. */
async function readOn(pager: LogPager, from: LogEntry): Promise<LogEntry[]> {
  const read: LogEntry[] = []
  for (let page = 0; page < 100; page += 1) {
    const newer = await pager.newer(read[read.length - 1] ?? from)
    if (newer.length === 0) break
    read.push(...newer)
  }
  return read
}

beforeEach(() => {
  getSessionLogs.mockReset()
  getExecutionLogs.mockReset()
  useLogStore.setState(useLogStore.getInitialState(), true)
})

describe.each([
  ['the open canvas', () => sessionLogPager('DEBUG', 0)],
  ['a run on the Execution page', () => executionLogPager('exec-1', 'DEBUG', 0)],
])('the lines of %s', (_name, open) => {
  it('are read page by page back to the first line of the first run', async () => {
    const log = linesUpTo(2500)
    serve(log)
    expect(ids(await readBack(open(), log))).toEqual(ids(log))
  })

  it('are read on from any line to the newest, those written since included', async () => {
    const log = linesUpTo(2500)
    serve(log)
    const pager = open()
    expect(ids(await readOn(pager, log[40]))).toEqual(ids(log.slice(41)))
    log.push(line(2500), line(2501))
    expect(ids(await pager.newer(log[2499]))).toEqual(['l-2500', 'l-2501'])
  })

  it('end where the log no longer holds the asked line', async () => {
    serve(linesUpTo(300))
    const gone = { ...line(1), id: 'gone' }
    expect(await open().older(gone, 100)).toEqual({ lines: [], hasMore: false })
    expect(await open().newer(gone)).toEqual([])
  })
})

describe('a long run on the Execution page', () => {
  const open = () => executionLogPager('exec-1', 'DEBUG', 0)

  it('is read on from an early line, the pages let go on the way back read again', async () => {
    const log = linesUpTo(4500)
    serve(log)
    expect(ids(await readOn(open(), log[40]))).toEqual(ids(log.slice(41)))
  })

  it('has nothing before its first line', async () => {
    const log = linesUpTo(300)
    serve(log)
    expect(await open().older(log[0], 300)).toEqual({ lines: [], hasMore: false })
  })

  it('is read back through a short oldest page, then has nothing left', async () => {
    const log = linesUpTo(1050)
    serve(log)
    const pager = open()
    expect(ids(await readBack(pager, log))).toEqual(ids(log))
    expect(await pager.older(log[50], 1000)).toEqual({ lines: log.slice(0, 50), hasMore: false })
  })
})

describe('a tab that holds only part of a long log', () => {
  const TOTAL = 12_000
  const log = linesUpTo(TOTAL)
  const store = () => useLogStore.getState()

  /** Scrolls back to the first line, a page at a time. */
  async function scrollBack(pager: LogPager) {
    store().addEntries(log.slice(-100))
    for (let hasMore = true; hasMore; ) {
      const older = await pager.older(store().entries[0], store().getFilteredEntries().length)
      store().prependHistoricalEntries(older.lines)
      hasMore = older.hasMore
    }
  }

  it('fills the gap again when it scrolls down, with no line missing or twice', async () => {
    serve(log)
    const pager = sessionLogPager('DEBUG', 0)
    await scrollBack(pager)
    expect(store().entries).toHaveLength(HELD_AT_MOST)
    expect(store().entries[0].id).toBe('l-0')
    expect(store().gapAfterId).not.toBeNull()

    let seen = store().getFilteredEntries().length
    for (let page = 0; store().gapAfterId !== null && page < 100; page += 1) {
      const above = store().getFilteredEntries()
      expect(above[above.length - 1].id).toBe(`l-${seen - 1}`)
      const newer = await pager.newer(above[above.length - 1])
      store().fillGap(newer)
      seen += newer.length
      expect(store().entries.length).toBeLessThanOrEqual(HELD_AT_MOST)
    }

    const held = store().entries
    expect(store().gapAfterId).toBeNull()
    expect(ids(held)).toEqual(ids(log.slice(-held.length)))
  })

  it('goes back to the newest lines, unbroken, and can read the older ones again', async () => {
    serve(log)
    await scrollBack(sessionLogPager('DEBUG', 0))
    expect(store().gapAfterId).not.toBeNull()

    store().dropBeforeGap()

    const held = store().entries
    expect(held.length).toBeGreaterThanOrEqual(5000)
    expect(ids(held)).toEqual(ids(log.slice(-held.length)))
    expect(store().gapAfterId).toBeNull()
    expect(store().pagination.hasMore).toBe(true)
  })
})
