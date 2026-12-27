/** REQ-3.4.2.7: the .log file a console downloads. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadLog, logFileName } from '@/components/shared/console/log-download'
import { DEFAULT_DISPLAY_SETTINGS } from '@/components/shared/console/display-settings-store'
import { useTimezoneStore } from '@/stores/timezone-store'
import type { LogEntry } from '@/types/console'
import { blobText } from '../../../utils/blob-text'

const downloadBlob = vi.hoisted(() => vi.fn())
vi.mock('@/lib/download-blob', () => ({ downloadBlob }))

const AT = new Date('2026-12-22T06:38:50.324Z')
const line = (n: number): LogEntry => ({
  id: `l-${n}`,
  timestamp: '2026-12-22T06:38:50.324Z',
  level: 'INFO',
  source: 'Log',
  message: `line ${n}`,
})

async function* pagesOf(...pages: LogEntry[][]) {
  for (const page of pages) yield page
}

describe('logFileName', () => {
  it('joins the name and the time of the click', () => {
    expect(logFileName('B18 Collect orders', AT, 'utc')).toBe('B18-Collect-orders-2026-12-22-063850.log')
  })

  it("uses the console's time zone", () => {
    expect(logFileName('Orders', AT, 'local')).toBe('Orders-2026-12-21-223850.log')
  })

  it.each([null, '', '///'])('is named console when nothing is left of %j', (name) => {
    expect(logFileName(name, AT, 'utc')).toBe('console-2026-12-22-063850.log')
  })
})

describe('downloadLog', () => {
  beforeEach(() => {
    downloadBlob.mockReset()
    useTimezoneStore.setState({ mode: 'utc' })
  })

  it('saves the lines of every page in order, as Copy Rows gives them', async () => {
    const all = Array.from({ length: 1203 }, (_, n) => line(n))
    await downloadLog({
      name: 'Orders',
      pages: pagesOf(all.slice(0, 500), all.slice(500, 1000), all.slice(1000)),
      displaySettings: { ...DEFAULT_DISPLAY_SETTINGS, showLevel: false },
      at: AT,
    })
    expect(downloadBlob).toHaveBeenCalledTimes(1)
    const [blob, name] = downloadBlob.mock.calls[0] as [Blob, string]
    expect(name).toBe('Orders-2026-12-22-063850.log')
    const lines = (await blobText(blob)).trimEnd().split('\n')
    expect(lines).toHaveLength(1203)
    expect(lines[0]).toBe('06:38:50.324 UTC [Log] line 0')
    expect(lines[1202]).toBe('06:38:50.324 UTC [Log] line 1202')
  })

  it('saves no file when a page cannot be read', async () => {
    async function* pages() {
      yield [line(0)]
      throw new Error('No connection')
    }
    await expect(
      downloadLog({ name: 'Orders', pages: pages(), displaySettings: DEFAULT_DISPLAY_SETTINGS, at: AT }),
    ).rejects.toThrow('No connection')
    expect(downloadBlob).not.toHaveBeenCalled()
  })
})
