/** Run log readers: the run feed a page's runs send over the WebSocket, and the on-screen console scrolled top to bottom. */

import { expect, type Page } from '@playwright/test'
import type { ApiRun } from './api-run'
import { BACKEND_PORT } from './config'

export interface LogEntry {
  level: string
  source: string
  message: string
}

/** A rendered console row, including the timestamp column the user reads. */
export interface LogRow extends LogEntry {
  /** The timestamp cell as rendered, e.g. "19:05:03.382 UTC". */
  timestamp: string
}

/** Resolve once the browser has painted the next frame, so the virtualizer shows the rows of the new scroll position. */
async function nextPaint(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
}

async function ensureConsoleOpen(page: Page): Promise<void> {
  const panel = page.locator('[data-testid="console-panel"]').first()
  await expect(panel).toBeVisible()
  const state = await panel.getAttribute('data-state')
  if (state === 'collapsed') {
    // Toggle via the console header's aria-label button (no dedicated testid).
    await page
      .locator('[data-testid="console-panel-header"] button[aria-label="Toggle console"]')
      .first()
      .click()
    // Wait for the expanded state to take effect so the scroll container exists.
    await page
      .locator('[data-testid="console-panel"][data-state="expanded"]')
      .first()
      .waitFor({ state: 'attached', timeout: 5000 })
  }
}

export async function getLogEntries(page: Page): Promise<LogEntry[]> {
  const rows = await getLogRows(page)
  return rows.map(({ level, source, message }) => ({ level, source, message }))
}

/**
 * Same traversal as getLogEntries, keeping each row's rendered timestamp.
 * Specs asserting on console ORDER read this: the timestamp is what the user
 * sees, so an ordering regression has to show up here.
 */
export async function getLogRows(page: Page): Promise<LogRow[]> {
  await ensureConsoleOpen(page)
  const container = page.locator('[role="log"]').first()
  await expect(container).toBeAttached()

  await container.evaluate((el) => {
    ;(el as HTMLElement).scrollTop = 0
  })
  await nextPaint(page)

  interface IndexedEntry extends LogRow {
    _id: string
    _order: number
  }
  // The console virtualizes: rows live inside one translated container, so a
  // row's offsetTop restarts per scroll window. `data-index` on the row
  // wrapper is the authoritative position in the full list.
  const collected = new Map<string, IndexedEntry>()

  // Read currently-visible rows. Filtering by the nested message testid
  // excludes the `log-entry-message` / `log-entry-source` spans that share
  // the log-entry- prefix.
  const rows = page.locator('[data-testid^="log-entry-"]').filter({
    has: page.locator('[data-testid="log-entry-message"]'),
  })
  const readVisible = async () => {
    const visible = await rows.evaluateAll((els) =>
      els.map((el) => {
        const indexAttr = el.closest('[data-index]')?.getAttribute('data-index')
        return {
          _id: el.getAttribute('data-testid') ?? '',
          timestamp: (el.querySelector('.log-timestamp')?.textContent ?? '').trim(),
          level: (el.querySelector('.level-badge')?.textContent ?? '').trim(),
          source: (el.querySelector('[data-testid="log-entry-source"]')?.textContent ?? '').trim(),
          message: (el.querySelector('[data-testid="log-entry-message"]')?.textContent ?? '').trim(),
          // Virtualizer index when present, else the DOM offset.
          _top: indexAttr !== null && indexAttr !== undefined
            ? Number(indexAttr)
            : (el as HTMLElement).offsetTop,
        }
      }),
    )
    for (const v of visible) {
      if (!collected.has(v._id)) {
        collected.set(v._id, {
          _id: v._id,
          _order: v._top,
          timestamp: v.timestamp,
          level: v.level,
          source: v.source,
          message: v.message,
        })
      }
    }
  }

  for (let i = 0; i < 400; i++) {
    await readVisible()

    // NOTE: no "stable size" early break - a single tall multiline entry
    // (e.g. a DEBUG trace or a logged error map with a stack trace) can span
    // several scroll steps without surfacing new rows, and breaking there
    // silently drops everything below it. Only terminal: cannot scroll further.

    // Scroll down by ~80% of the viewport for overlap, stop if we cannot.
    const progressed = await container.evaluate((el) => {
      const ht = el as HTMLElement
      const before = ht.scrollTop
      const next = before + Math.max(1, Math.floor(ht.clientHeight * 0.8))
      ht.scrollTop = next
      return ht.scrollTop > before
    })
    if (!progressed) {
      await nextPaint(page)
      await readVisible()
      break
    }

    await nextPaint(page)
  }

  return Array.from(collected.values())
    .sort((a, b) => a._order - b._order)
    .map(({ timestamp, level, source, message }) => ({ timestamp, level, source, message }))
}

/**
 * Return all visible log messages, in order.
 */
export async function getLogTexts(page: Page): Promise<string[]> {
  const entries = await getLogEntries(page)
  return entries.map((e) => e.message)
}

/**
 * Collect every entry's data-copy-text (the full copyable message, newlines
 * preserved) by scrolling the virtualized console top-to-bottom. Multiline
 * combined entries (e.g. the HTTP DEBUG trace) keep their line breaks here,
 * while textContent flattens them.
 */
export async function getLogCopyTexts(page: Page): Promise<string[]> {
  await ensureConsoleOpen(page)
  const container = page.locator('[role="log"]').first()
  await expect(container).toBeAttached()
  await container.evaluate((el) => {
    ;(el as HTMLElement).scrollTop = 0
  })
  await nextPaint(page)

  const collected = new Map<string, { text: string; top: number }>()
  for (let i = 0; i < 400; i++) {
    const rows = page.locator('[data-testid^="log-entry-"]').filter({
      has: page.locator('[data-testid="log-entry-message"]'),
    })
    const visible = await rows.evaluateAll((els) =>
      els.map((el) => {
        const indexAttr = el.closest('[data-index]')?.getAttribute('data-index')
        return {
          id: el.getAttribute('data-testid') ?? '',
          text: el.getAttribute('data-copy-text') ?? '',
          // Virtualizer index when present: offsetTop restarts per scroll window.
          top: indexAttr !== null && indexAttr !== undefined
            ? Number(indexAttr)
            : (el as HTMLElement).offsetTop,
        }
      }),
    )
    for (const v of visible) {
      if (!collected.has(v.id)) collected.set(v.id, { text: v.text, top: v.top })
    }
    const progressed = await container.evaluate((el) => {
      const ht = el as HTMLElement
      const before = ht.scrollTop
      ht.scrollTop = before + Math.max(1, Math.floor(ht.clientHeight * 0.8))
      return ht.scrollTop > before
    })
    if (!progressed) break
    await nextPaint(page)
  }
  return Array.from(collected.values())
    .sort((a, b) => a.top - b.top)
    .map((e) => e.text)
}

/**
 * Poll until a log message containing `marker` renders, then return the full
 * ordered text list. The workflow status flips terminal a beat before the
 * console finishes rendering the tail of the log stream (WS delivery +
 * virtualizer), so specs asserting on late lines must harvest via their run's
 * bookend marker instead of a bare getLogTexts.
 */
export async function waitForLogText(
  page: Page,
  marker: string,
  timeout = 15_000,
): Promise<string[]> {
  let texts: string[] = []
  await expect
    .poll(
      async () => {
        texts = await getLogTexts(page)
        return texts.some((t) => t.includes(marker))
      },
      { timeout, message: `expected the console to render "${marker}"` },
    )
    .toBeTruthy()
  return texts
}

/**
 * Clear the console log buffer via the header's Clear button. Console entries
 * accumulate across runs in one session; a test comparing a second run's output
 * against a first must reset between them.
 */
export async function clearConsoleLogs(page: Page): Promise<void> {
  await ensureConsoleOpen(page)
  const clearBtn = page
    .locator('[data-testid="console-panel-header"] button[aria-label="Clear console"]')
    .first()
  await clearBtn.click()
}

/** Open the console and set its minimum level, e.g. DEBUG to show the masked `Inputs:` echo. */
export async function setConsoleMinimumLevel(page: Page, level: string): Promise<void> {
  await ensureConsoleOpen(page)
  await page.locator('button[aria-label="Minimum log level"]').click()
  await page.getByRole('option', { name: level, exact: true }).click()
}

/**
 * Return log entries formatted as `[level] source: message`.
 */
export async function getLogLines(page: Page): Promise<string[]> {
  const entries = await getLogEntries(page)
  return entries.map((e) => `[${e.level}] ${e.source}: ${e.message}`)
}

/** Console entries as `[LEVEL] source: message` lines, for an assertion's failure text. */
export function formatEntries(entries: readonly LogEntry[]): string {
  return entries.map((entry) => `[${entry.level}] ${entry.source}: ${entry.message}`).join('\n')
}

/** The console carries a line of this level with exactly this message. */
export function expectConsoleLine(entries: readonly LogEntry[], level: string, message: string): void {
  expect(
    entries.some((entry) => entry.level === level && entry.message === message),
    `the console must carry [${level}] "${message}".\n${formatEntries(entries)}`,
  ).toBe(true)
}

/** Text made safe to embed in a RegExp that matches it literally. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** A Block's run time from its one DEBUG line `Completed '<name>' (<n> ms)` (REQ-3.7.2.5). */
export function blockDurationMs(texts: readonly string[], blockName: string): number {
  const pattern = new RegExp(`^Completed '${escapeRegExp(blockName)}' \\((\\d+) ms\\)$`)
  const durations = texts.flatMap((text) => {
    const match = pattern.exec(text)
    return match ? [Number(match[1])] : []
  })
  expect(durations.length, `one Completed line for '${blockName}'.\n${texts.join('\n')}`).toBe(1)
  return durations[0]
}

const CLOCK = /^(\d{2}):(\d{2}):(\d{2})\.(\d{3})/
const DAY_MS = 24 * 60 * 60 * 1000

/** A row's rendered timestamp cell as milliseconds since midnight. */
export function clockMs(row: LogRow): number {
  const match = CLOCK.exec(row.timestamp)
  expect(match, `a console row must carry a timestamp, got "${row.timestamp}"`).not.toBeNull()
  const [, hours, minutes, seconds, millis] = match as RegExpExecArray
  return (
    ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(millis)
  )
}

/** How long after `first` the row `second` was written; midnight rollover folded back. */
export function elapsedMs(first: LogRow, second: LogRow): number {
  const delta = clockMs(second) - clockMs(first)
  return delta < 0 ? delta + DAY_MS : delta
}

/** A console message matcher: the exact message, or a pattern its message must match. */
export type LineMatcher = string | RegExp

function matchesLine(entry: LogEntry, line: LineMatcher): boolean {
  return typeof line === 'string' ? entry.message === line : line.test(entry.message)
}

/** The console carries `first` before `second`; the first line matching each one counts. */
export function expectLineBefore(entries: readonly LogEntry[], first: LineMatcher, second: LineMatcher): void {
  const firstAt = entries.findIndex((entry) => matchesLine(entry, first))
  const secondAt = entries.findIndex((entry) => matchesLine(entry, second))
  expect(firstAt, `the console must carry "${first}".\n${formatEntries(entries)}`).toBeGreaterThanOrEqual(0)
  expect(secondAt, `the console must carry "${second}".\n${formatEntries(entries)}`).toBeGreaterThanOrEqual(0)
  expect(firstAt, `"${first}" must come before "${second}".\n${formatEntries(entries)}`).toBeLessThan(secondAt)
}

const LEVEL_RANK: Readonly<Record<string, number>> = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3, FATAL: 4 }
const FEED_SUBSCRIBE_TIMEOUT_MS = 8_000
const RUN_START = /\/(workbench|functions\/[^/]+)\/run(\?.*)?$/
const RESET_SESSION = /\/workbench\/session(\?.*)?$/

/** The run feeds of one page: every run it started, the cut a clear left, and the console level it reads at. */
interface PageRuns {
  runs: ApiRun[]
  cut: Map<ApiRun, number>
  level: string
}

const pageRuns = new WeakMap<Page, PageRuns>()

/** Subscribe to a session's workbench and log topics and resolve once both are subscribed. */
async function openRunFeed(sessionId: string): Promise<ApiRun> {
  const socket = new WebSocket(`ws://localhost:${BACKEND_PORT}/ws`)
  const run: ApiRun = { sessionId, socket, workbench: [], logs: [], wake: new Set() }
  const topics = [`workbench:${sessionId}`, `log:${sessionId}`]
  const pending = new Set(topics)
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`run feed subscription timeout: ${[...pending].join(', ')}`)),
      FEED_SUBSCRIBE_TIMEOUT_MS,
    )
    socket.addEventListener('error', () => {
      clearTimeout(timer)
      reject(new Error('run feed websocket error'))
    })
    socket.addEventListener('message', (event: MessageEvent) => {
      let frame: Record<string, unknown>
      try {
        frame = JSON.parse(String(event.data)) as Record<string, unknown>
      } catch {
        return
      }
      // The backend closes a socket that leaves its pings unanswered for a minute, so a long run keeps its feed.
      if (frame.type === 'ping') {
        socket.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }))
        return
      }
      const topic = String(frame.topic ?? '')
      if (frame.type === 'subscribed') {
        pending.delete(topic)
        if (pending.size === 0) {
          clearTimeout(timer)
          resolve()
        }
      } else if (frame.type === 'event' && frame.payload) {
        const target = topic.startsWith('log:') ? run.logs : run.workbench
        target.push(frame.payload as Record<string, unknown>)
        for (const wake of [...run.wake]) wake()
      }
    })
    socket.addEventListener('open', () => {
      for (const topic of topics) {
        socket.send(JSON.stringify({ type: 'subscribe', topic, ...(topic.startsWith('log:') ? { level: 'DEBUG' } : {}) }))
      }
    })
  })
  return run
}

/** Read every run this page starts from here on, a Test's or a library Function's, through the WebSocket; call it before the first Run. */
export async function recordRuns(page: Page): Promise<void> {
  if (pageRuns.has(page)) return
  const state: PageRuns = { runs: [], cut: new Map(), level: 'INFO' }
  pageRuns.set(page, state)
  await page.route(RUN_START, async (route) => {
    const body = route.request().postDataJSON() as { session_id?: string } | null
    if (body?.session_id) state.runs.push(await openRunFeed(body.session_id))
    await route.fallback()
  })
  // Reset clears the console and drops its runs, so the feed forgets them too.
  page.on('request', (request) => {
    if (request.method() !== 'DELETE' || !RESET_SESSION.test(request.url())) return
    for (const run of state.runs) state.cut.set(run, Number.POSITIVE_INFINITY)
  })
  page.once('close', () => {
    for (const run of state.runs) run.socket.close()
  })
}

/** The minimum level the run feed reads at, as the console's Minimum log level sets it. */
export async function setRunLogLevel(page: Page, level: string): Promise<void> {
  const state = pageRuns.get(page)
  if (!state) throw new Error('recordRuns(page) must run before setRunLogLevel')
  state.level = level
}

/** Forget what the page's runs logged so far, as the console's Clear does. */
export async function clearRunLog(page: Page): Promise<void> {
  const state = pageRuns.get(page)
  if (!state) throw new Error('recordRuns(page) must run before clearRunLog')
  for (const run of state.runs) state.cut.set(run, run.logs.length)
}

/** An ISO timestamp as the console's time column shows it. */
function clockOf(timestamp: unknown): string {
  const date = new Date(String(timestamp ?? ''))
  if (Number.isNaN(date.getTime())) return String(timestamp ?? '')
  const pad = (value: number, width = 2) => String(value).padStart(width, '0')
  return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}.${pad(date.getUTCMilliseconds(), 3)} UTC`
}

function feedRows(state: PageRuns): LogRow[] {
  const floor = LEVEL_RANK[state.level] ?? 1
  return state.runs.flatMap((run) =>
    run.logs
      .slice(state.cut.get(run) ?? 0)
      .filter((entry) => (LEVEL_RANK[String(entry.level ?? '')] ?? 1) >= floor)
      .map((entry) => ({
        timestamp: clockOf(entry.timestamp),
        level: String(entry.level ?? ''),
        source: String(entry.source ?? ''),
        message: String(entry.message ?? '').trim(),
      })),
  )
}

/** The log rows of the page's runs in the order they arrived; the console's rows on a page that records none. */
export async function runRows(page: Page): Promise<LogRow[]> {
  const state = pageRuns.get(page)
  return state ? feedRows(state) : getLogRows(page)
}

/** The log entries of the page's runs; the console's on a page that records none. */
export async function runEntries(page: Page): Promise<LogEntry[]> {
  return (await runRows(page)).map(({ level, source, message }) => ({ level, source, message }))
}

/** The log messages of the page's runs; the console's on a page that records none. */
export async function runTexts(page: Page): Promise<string[]> {
  return (await runEntries(page)).map((entry) => entry.message)
}

/** The log entries as `[level] source: message`. */
export async function runLines(page: Page): Promise<string[]> {
  return (await runEntries(page)).map((entry) => `[${entry.level}] ${entry.source}: ${entry.message}`)
}

/** The log entries as the console's copy text gives them, newlines kept. */
export async function runCopyTexts(page: Page): Promise<string[]> {
  const state = pageRuns.get(page)
  if (!state) return getLogCopyTexts(page)
  return feedRows(state).map((row) => `${row.timestamp} ${row.level.padEnd(5)} [${row.source}] ${row.message}`)
}

/** Poll until a log message containing `marker` arrives, then return every message. */
export async function waitForRunText(page: Page, marker: string, timeout = 15_000): Promise<string[]> {
  if (!pageRuns.has(page)) return waitForLogText(page, marker, timeout)
  let texts: string[] = []
  await expect
    .poll(
      async () => {
        texts = await runTexts(page)
        return texts.some((text) => text.includes(marker))
      },
      { timeout, message: `expected the run log to carry "${marker}"` },
    )
    .toBeTruthy()
  return texts
}

/** The session id of the page's latest run. */
export function runSessionId(page: Page): string {
  const runs = pageRuns.get(page)?.runs ?? []
  expect(runs.length, 'the page started a run while recordRuns watched it').toBeGreaterThan(0)
  return runs[runs.length - 1].sessionId
}
