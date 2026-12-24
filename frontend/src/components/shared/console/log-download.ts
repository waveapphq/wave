/** The .log file a console downloads: its name and its lines, as Copy Rows gives them (REQ-3.4.2.7). */

import { formatEntryForCopy } from '@/components/shared/console/log-entry'
import { downloadBlob } from '@/lib/download-blob'
import { useTimezoneStore, type TimezoneMode } from '@/stores/timezone-store'
import type { DisplaySettings, LogEntry } from '@/types/console'

const FALLBACK_STEM = 'console'

/** A name as part of a file name: letters of any language kept, spaces as dashes. */
function fileStem(name: string | null): string {
  const kept = (name ?? '').replaceAll(/[^\p{L}\p{M}\p{N}_\-\s]/gu, '')
  return kept.split(/\s+/).filter(Boolean).join('-') || FALLBACK_STEM
}

const twoDigits = (value: number): string => String(value).padStart(2, '0')

/** `<name>-<YYYY-MM-DD>-<HHMMSS>.log`, the time in the console's time zone. */
export function logFileName(name: string | null, at: Date, mode: TimezoneMode): string {
  // Shifted by the zone's offset, the UTC fields read as the local clock.
  const clock = mode === 'utc' ? at : new Date(at.getTime() - at.getTimezoneOffset() * 60_000)
  const day = clock.toISOString().slice(0, 10)
  const time = [clock.getUTCHours(), clock.getUTCMinutes(), clock.getUTCSeconds()].map(twoDigits).join('')
  return `${fileStem(name)}-${day}-${time}.log`
}

export interface LogDownload {
  /** The Test, Function or execution the lines are from. */
  name: string | null
  pages: AsyncIterable<LogEntry[]> | Iterable<LogEntry[]>
  displaySettings: DisplaySettings
  /** The time of the click. */
  at?: Date
}

/** Saves the lines of every page; a page that cannot be read rejects and saves nothing. */
export async function downloadLog({ name, pages, displaySettings, at = new Date() }: LogDownload): Promise<void> {
  const parts: string[] = []
  for await (const page of pages) {
    for (const entry of page) parts.push(`${formatEntryForCopy(entry, displaySettings)}\n`)
  }
  const mode = useTimezoneStore.getState().mode
  downloadBlob(new Blob(parts, { type: 'text/plain;charset=utf-8' }), logFileName(name, at, mode))
}
