/** REQ-3.4.2.7, REQ-3.7.2.6: Show, Copy logs and Download logs of a finished run's console. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { HistoryConsole, type HistoryConsoleProps } from '@/features/workbench/history/console'
import { copyText } from '@/lib/clipboard'
import { downloadBlob } from '@/lib/download-blob'
import type { LogLevel } from '@/lib/log-levels'
import type { LogEntry } from '@/types/console'
import { blobText } from '../../../utils/blob-text'

vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn(async () => true) }))
vi.mock('@/lib/download-blob', () => ({ downloadBlob: vi.fn() }))

const entry = (n: number, level: LogLevel, source = 'Log'): LogEntry => ({
  id: `h-${n}`,
  timestamp: '2026-12-22T06:38:50.324Z',
  level,
  message: `line ${n}`,
  source,
  sequence: n,
})
const LINES = [entry(0, 'INFO', 'SYSTEM'), entry(1, 'INFO'), entry(2, 'WARN'), entry(3, 'ERROR'), entry(4, 'INFO')]

function show(entries: LogEntry[] = LINES, name: HistoryConsoleProps['name'] = 'B18 Collect orders') {
  const props = { entries, name, collapsed: false, onCollapsedChange: vi.fn() }
  render(
    <MemoryRouter>
      <HistoryConsole {...props} />
    </MemoryRouter>,
  )
}
const showList = () => screen.getByRole('combobox', { name: 'Show' })
async function showLevel(level: LogLevel) {
  await userEvent.click(showList())
  await userEvent.click(screen.getByRole('option', { name: level }))
}
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))
async function hideSystemLogs() {
  await press('Console settings')
  await userEvent.click(screen.getByRole('switch', { name: 'System Logs' }))
  await userEvent.keyboard('{Escape}')
}
const note = () => document.querySelector<HTMLElement>('[data-slot="tooltip-content"]')
const saved = async (call = 0) => (await blobText(vi.mocked(downloadBlob).mock.calls[call][0])).trimEnd().split('\n')

describe('history console', () => {
  beforeEach(() => {
    vi.mocked(copyText).mockClear()
    vi.mocked(downloadBlob).mockClear()
  })

  it('lists the levels from the lowest its lines hold and starts there', async () => {
    show()
    expect(screen.getByText('Show:')).toBeInTheDocument()
    expect(showList()).toHaveTextContent('INFO')
    await userEvent.click(showList())
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'INFO',
      'WARN',
      'ERROR',
      'FATAL',
    ])
  })

  it('starts at DEBUG for a run that wrote DEBUG lines', () => {
    show([entry(0, 'DEBUG'), entry(1, 'FATAL')])
    expect(showList()).toHaveTextContent('DEBUG')
    expect(screen.getByText('line 0')).toBeInTheDocument()
  })

  it('filters what is shown at once', async () => {
    show()
    await showLevel('WARN')
    expect(screen.queryByText('line 1')).not.toBeInTheDocument()
    expect(screen.getByText('line 2')).toBeInTheDocument()
  })

  it('says how many lines Copy logs took, for two seconds', async () => {
    show()
    await press('Copy logs')
    await waitFor(() => expect(note()).toHaveTextContent('Copied 5 lines'))
    expect(vi.mocked(copyText).mock.calls[0][0].split('\n')).toHaveLength(5)
    await waitFor(() => expect(note()).toBeNull(), { timeout: 4000 })
  })

  it('counts one copied line as one line', async () => {
    show()
    await showLevel('ERROR')
    await press('Copy logs')
    await waitFor(() => expect(note()).toHaveTextContent('Copied 1 line'))
    expect(note()).not.toHaveTextContent('1 lines')
  })

  it('leaves the clipboard as it is when Show stands above every line', async () => {
    show()
    await showLevel('FATAL')
    expect(screen.queryByText('line 3')).not.toBeInTheDocument()
    await press('Copy logs')
    expect(copyText).not.toHaveBeenCalled()
  })

  it('keeps Copy logs enabled, with no check and no note, when Show stands above every line', async () => {
    show()
    await showLevel('FATAL')
    const button = screen.getByRole('button', { name: 'Copy logs' })
    expect(button).toBeEnabled()
    await userEvent.click(button)
    expect(button).not.toHaveAttribute('data-copied')
    expect(note()).toBeNull()
  })

  it('copies nothing when System Logs off hides every line', async () => {
    show([entry(0, 'INFO', 'SYSTEM'), entry(1, 'ERROR', 'SYSTEM')])
    await hideSystemLogs()
    expect(screen.queryByText('line 1')).not.toBeInTheDocument()
    await press('Copy logs')
    expect(copyText).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Copy logs' })).not.toHaveAttribute('data-copied')
    expect(note()).toBeNull()
  })

  it('names a partial copy and offers the whole log', async () => {
    show(Array.from({ length: 12_007 }, (_, n) => entry(n, 'INFO')))
    await press('Copy logs')
    await waitFor(() => expect(note()).toHaveTextContent('Copied the last 10,000 of 12,007 lines'))
    const lines = vi.mocked(copyText).mock.calls[0][0].split('\n')
    expect(lines).toHaveLength(10_000)
    expect(lines.at(-1)).toContain('line 12006')
    await userEvent.click(within(note()!).getAllByText('Download All')[0])
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1))
    expect(await saved()).toHaveLength(12_007)
  })

  it('downloads the whole log at once when nothing is filtered', async () => {
    show()
    await press('Download logs')
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1))
    expect(vi.mocked(downloadBlob).mock.calls[0][1]).toMatch(/^B18-Collect-orders-\d{4}-\d{2}-\d{2}-\d{6}\.log$/)
    expect(await saved()).toHaveLength(5)
  })

  it.each<[string, () => Promise<void>, string, number]>([
    ['a higher level', () => showLevel('WARN'), '2 lines', 2],
    ['errors only', () => userEvent.click(screen.getByTestId('error-badge')), '1 line', 1],
    ['hidden system logs', hideSystemLogs, '4 lines', 4],
  ])('asks which lines to download with %s', async (_filter, apply, count, visible) => {
    show()
    await apply()
    await press('Download logs')
    expect(screen.getByRole('menuitem', { name: /Download All/ })).toHaveTextContent('5 lines')
    const item = screen.getByRole('menuitem', { name: /Download Visible/ })
    expect(item).toHaveTextContent(count)
    await userEvent.click(item)
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1))
    expect(await saved()).toHaveLength(visible)
  })

  async function downloadRow(message: string) {
    fireEvent.contextMenu(screen.getByText(message))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download Row' }))
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1))
    return saved()
  }

  it('Download Row saves the clicked line alone', async () => {
    show()
    expect(await downloadRow('line 2')).toEqual([expect.stringMatching(/ WARN .* line 2$/)])
    expect(vi.mocked(downloadBlob).mock.calls[0][1]).toMatch(/\.log$/)
  })

  it("Download Row names its file after the run's Test once that name is read", async () => {
    show(LINES, async () => 'Nightly orders')
    expect(await downloadRow('line 3')).toEqual([expect.stringMatching(/ ERROR .* line 3$/)])
    expect(vi.mocked(downloadBlob).mock.calls[0][1]).toMatch(/^Nightly-orders-\d{4}-\d{2}-\d{2}-\d{6}\.log$/)
  })

  it('keeps a changed display option until the page is left', async () => {
    show()
    await press('Console settings')
    await userEvent.click(screen.getByRole('switch', { name: 'Timestamps' }))
    expect(document.querySelector('.log-timestamp')).toBeNull()
    cleanup()
    show()
    expect(document.querySelector('.log-timestamp')).not.toBeNull()
  })
})
