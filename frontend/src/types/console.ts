/**
 * Shared Console types.
 *
 * Canonical definitions for log entries and display settings used by both the
 * Workbench console (log-store-backed) and the Execution Detail console
 * (SSE-backed).
 */

import type { LogLevel } from '@/lib/log-levels'

export interface LogEntry {
  id: string
  timestamp: string
  level: LogLevel
  message: string
  source: string
  blockId?: string
  // Ephemeral workbench sessions assign a per-session ``sequence``; tracked
  // executions assign a per-test ``seq`` with the owning ``run_id``. Dedup
  // keys off ``id`` (UUID, always present) so both shapes round-trip
  // through the same store without collisions.
  sequence?: number
  seq?: number
  run_id?: string
  /** Written by this tab, so no filter hides it. */
  fromTab?: boolean
  variant?: 'success' | 'error' | 'warning' | 'paused' | 'suite-banner' | 'regression-banner'
}

export interface DisplaySettings {
  showTimestamps: boolean
  showLevel: boolean
  showSource: boolean
  sourceWidth: number
  showSystemLogs: boolean
  fontSize: number
}

/** Which lines of a log a read or a download takes. */
export interface LogFilter {
  level: LogLevel
  /** Every ERROR and FATAL line, whatever the level and the system logs say. */
  errorsOnly: boolean
  systemLogs: boolean
}

/** What the server counts over every line of a console, loaded or not. */
export interface LogCounts {
  all: number
  /** The lines the filter lets through. */
  visible: number
  errors: number
  /** The lowest level any line was written at; null while there is none. */
  lowest_level: LogLevel | null
}

/** What Clear console took out of a console's reach. */
export interface ClearedConsole {
  /** The place in the log after the last cleared line. */
  place: number
  /** How many errors stood before it. */
  errors: number
  /** The time of the last cleared line, in milliseconds. */
  until: number
}

/** How many lines one page of older lines holds. */
export const LOG_PAGE_SIZE = 100
