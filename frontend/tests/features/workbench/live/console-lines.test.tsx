/** REQ-3.4.2.7, REQ-3.7.2.6: the Workbench's and the Execution page's console count, copy and download every line the server holds. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { ToastContainer, ToastProvider } from '@/components/ui/toast'
import { ExecutionConsole } from '@/features/executions/detail/execution-console'
import { LiveConsole } from '@/features/workbench/live/console'
import { useCanvasOptionsStore } from '@/features/workbench/stores/canvas-options-store'
import { useExecutionLogStore, useLogStore } from '@/features/workbench/stores/log-store'
import { copyText } from '@/lib/clipboard'
import { downloadBlob } from '@/lib/download-blob'
import type { LogLevel } from '@/lib/log-levels'
import type { LogEntry } from '@/types/console'
import { blobText } from '../../../utils/blob-text'

const { getSessionLogs, getExecutionLogs } = vi.hoisted(() => ({ getSessionLogs: vi.fn(), getExecutionLogs: vi.fn() }))
vi.mock('@/features/workbench/api/workbench', () => ({ workbenchApi: { getSessionLogs } }))
vi.mock('@/features/workbench/hooks/use-log-subscription', () => ({
  useLogSubscription: () => ({ requestMore: vi.fn() }),
}))
vi.mock('@/features/executions/api/executions', () => ({ getExecutionLogs }))
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn(async () => true) }))
vi.mock('@/lib/download-blob', () => ({ downloadBlob: vi.fn() }))

const entry = (n: number, level: LogLevel = 'INFO'): LogEntry => ({
  id: `w-${n}`,
  timestamp: '2026-12-22T06:38:50.324Z',
  level,
  message: `line ${n}`,
  source: 'Log',
  sequence: n,
})

interface Query {
  level?: LogLevel
  offset?: number
  limit?: number
}

/** The server's log of the open canvas: `total` lines, every hundredth a WARN. */
function serve(total: number, lowest: LogLevel = 'INFO') {
  const lines = Array.from({ length: total }, (_, n) => entry(n, n % 100 === 0 ? 'WARN' : 'INFO'))
  getSessionLogs.mockImplementation(async ({ level = 'DEBUG', offset = 0, limit = 500 }: Query) => {
    const visible = level === 'WARN' ? lines.filter((line) => line.level === 'WARN') : lines
    const page = visible.slice(offset, offset + limit)
    return { lines: page, lowest_level: lowest, all: total, visible: visible.length, errors: 7 }
  })
  return lines
}

/** The log of a run, which answers only the lines before a cursor. */
function serveRun(total: number) {
  const lines = Array.from({ length: total }, (_, n) => entry(n))
  getExecutionLogs.mockImplementation(async (_id: string, { before, limit }: { before?: string; limit: number }) => {
    const end = before === undefined ? total : Number(before)
    const start = Math.max(0, end - limit)
    const prev_cursor = start === 0 ? null : String(start)
    return { entries: lines.slice(start, end), prev_cursor, all: total, visible: total, errors: 0, lowest_level: total ? 'INFO' : null }
  })
  return lines
}

function show(held: LogEntry[], sessionId: string | null = 's-1') {
  act(() => useLogStore.getState().addEntries(held))
  return render(
    <MemoryRouter>
      <LiveConsole sessionId={sessionId} name="B18 Collect orders" collapsed={false} onCollapsedChange={vi.fn()} />
    </MemoryRouter>,
  )
}
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))
const showList = () => screen.getByRole('combobox', { name: 'Show' })
const note = () => document.querySelector<HTMLElement>('[data-slot="tooltip-content"]')
const saved = async (call = 0) =>
  (await blobText(vi.mocked(downloadBlob).mock.calls[call][0])).trimEnd().split('\n')

describe('Workbench console', () => {
  beforeEach(() => {
    getSessionLogs.mockReset()
    vi.mocked(copyText).mockClear()
    vi.mocked(downloadBlob).mockClear()
    act(() => {
      useLogStore.setState(useLogStore.getInitialState(), true)
      useCanvasOptionsStore.getState().clear()
    })
  })

  it('downloads the lines the browser does not hold too', async () => {
    const lines = serve(1203)
    show(lines.slice(-100))
    await press('Download logs')
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1))
    const file = await saved()
    expect(file).toHaveLength(1203)
    expect(file[0]).toContain('line 0')
    expect(vi.mocked(downloadBlob).mock.calls[0][1]).toMatch(/^B18-Collect-orders-.*\.log$/)
  })

  it('shows the counts of the server in the menu', async () => {
    const lines = serve(4207)
    show(lines.slice(-100))
    await userEvent.click(showList())
    await userEvent.click(screen.getByRole('option', { name: 'WARN' }))
    await press('Download logs')
    expect(await screen.findByText('4,207 lines')).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /Download Visible/ })).toHaveTextContent('43 lines')
  })

  it('names a copy that took only what the browser holds', async () => {
    const lines = serve(4207)
    show(lines.slice(-100))
    await press('Copy logs')
    await waitFor(() => expect(note()).toHaveTextContent('Copied the last 100 of 4,207 lines'))
    expect(within(note()!).getAllByText('Download All').length).toBeGreaterThan(0)
  })

  it('takes nothing with Copy logs when Show stands above every line', async () => {
    serve(10)
    show([entry(0), entry(1)])
    await userEvent.click(showList())
    await userEvent.click(screen.getByRole('option', { name: 'FATAL' }))
    expect(screen.queryByText('line 1')).not.toBeInTheDocument()
    await press('Copy logs')
    expect(copyText).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Copy logs' })).not.toHaveAttribute('data-copied')
    expect(note()).toBeNull()
  })

  it('asks the server for no count when System Logs off hides every line Copy logs could take', async () => {
    serve(10)
    show([{ ...entry(0), source: 'SYSTEM' }])
    await press('Console settings')
    await userEvent.click(screen.getByRole('switch', { name: 'System Logs' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByText('line 0')).not.toBeInTheDocument()
    getSessionLogs.mockClear()
    await press('Copy logs')
    expect(getSessionLogs).not.toHaveBeenCalled()
    expect(copyText).not.toHaveBeenCalled()
    expect(note()).toBeNull()
  })

  it('follows Log Level down while Show stands at the lowest level', async () => {
    serve(10)
    show([entry(0)])
    await waitFor(() => expect(showList()).toHaveTextContent('INFO'))
    act(() => useCanvasOptionsStore.getState().setRuntimeOptions({ logLevel: 'DEBUG' }))
    await waitFor(() => expect(showList()).toHaveTextContent('DEBUG'))
  })

  it('leaves a level the user picked when Log Level goes down', async () => {
    serve(10)
    show([entry(0), entry(1, 'WARN')])
    await userEvent.click(showList())
    await userEvent.click(screen.getByRole('option', { name: 'WARN' }))
    act(() => useCanvasOptionsStore.getState().setRuntimeOptions({ logLevel: 'DEBUG' }))
    expect(showList()).toHaveTextContent('WARN')
    await userEvent.click(showList())
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('DEBUG')
  })

  it('hides the lines WAVE writes itself with System Logs off', async () => {
    serve(10)
    show([{ ...entry(0), source: 'SYSTEM' }, entry(1)])
    expect(screen.getByText('line 0')).toBeInTheDocument()
    await press('Console settings')
    await userEvent.click(screen.getByRole('switch', { name: 'System Logs' }))
    expect(screen.queryByText('line 0')).not.toBeInTheDocument()
    expect(screen.getByText('line 1')).toBeInTheDocument()
  })

  it("hides the Workbench's lines from the Execution page", () => {
    serve(10)
    serveRun(0)
    act(() => useLogStore.getState().addEntries([entry(0)]))
    render(
      <MemoryRouter>
        <ExecutionConsole executionId="exec-1" collapsed={false} onCollapsedChange={vi.fn()} />
      </MemoryRouter>,
    )
    expect(screen.queryByText('line 0')).not.toBeInTheDocument()
  })

  it('shows the lines a reset kept again after a page load', async () => {
    serve(1203)
    act(() => useCanvasOptionsStore.getState().setKept({ keepsLines: true, keepsFiles: false }))
    show([], null)
    expect(await screen.findByRole('button', { name: '7 errors, show errors only' })).toBeInTheDocument()
    await press('Copy logs')
    await waitFor(() => expect(note()).toHaveTextContent('Copied the last 500 of 1,203 lines'))
    const copied = vi.mocked(copyText).mock.calls[0][0].split('\n')
    expect([copied[0], copied[499]]).toEqual([
      expect.stringMatching(/ line 703$/),
      expect.stringMatching(/ line 1202$/),
    ])
    expect(useLogStore.getState().pagination.hasMore).toBe(true)
  })

  it('asks for no line after a page load when no reset kept one', () => {
    serve(1203)
    show([], null)
    expect(getSessionLogs).not.toHaveBeenCalled()
  })

  it('keeps the place of Clear console for the count, Copy logs and Download logs, over a page load too', async () => {
    const log = Array.from({ length: 10 }, (_, n) => entry(n))
    getSessionLogs.mockImplementation(async ({ from, offset, limit }: Record<string, number>) => {
      const left = log.slice(from)
      const errors = left.filter((line) => line.level === 'ERROR').length
      return { lines: left.slice(offset, offset + limit), lowest_level: 'INFO', all: left.length, visible: left.length, errors }
    })
    log[4] = entry(4, 'ERROR')
    const { unmount } = show(log)
    act(() => useLogStore.getState().setErrorCount(1))
    await press('Clear console')
    expect(screen.queryByText('line 9')).not.toBeInTheDocument()
    await waitFor(() => expect(useCanvasOptionsStore.getState().clearedConsole).toMatchObject({ place: 10, errors: 1 }))

    const later = [10, 11].map((n) => ({ ...entry(n, n === 11 ? 'ERROR' : 'INFO'), timestamp: '2026-12-22T06:39:00.000Z' }))
    log.push(...later)
    act(() => {
      useLogStore.getState().addEntries(later)
      useLogStore.getState().setErrorCount(2)
    })
    expect(screen.getByRole('button', { name: '1 errors, show errors only' })).toBeInTheDocument()
    await press('Copy logs')
    await waitFor(() => expect(note()).toHaveTextContent('Copied 2 lines'))
    await press('Download logs')
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1))
    expect(await saved()).toEqual([expect.stringMatching(/ line 10$/), expect.stringMatching(/ line 11$/)])

    unmount()
    act(() => useLogStore.setState(useLogStore.getInitialState(), true))
    show(later)
    await press('Download logs')
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(2))
    expect(await saved(1)).toHaveLength(2)
  })

  it('names the reason of a failed download in a toast', async () => {
    serve(10)
    act(() => useLogStore.getState().addEntries([entry(0)]))
    render(
      <ToastProvider>
        <MemoryRouter>
          <LiveConsole sessionId="s-1" collapsed={false} onCollapsedChange={vi.fn()} />
        </MemoryRouter>
        <ToastContainer />
      </ToastProvider>,
    )
    getSessionLogs.mockRejectedValue(new Error('The log cannot be read'))
    await press('Download logs')
    await waitFor(() => expect(screen.queryByRole('alert')?.textContent).toBe('Download FailedThe log cannot be read'))
    expect(downloadBlob).not.toHaveBeenCalled()
  })

  it('Download All saves every line and Download Visible the ones Show lets through', async () => {
    const lines = serve(1203)
    show(lines.slice(-100))
    await userEvent.click(showList())
    await userEvent.click(screen.getByRole('option', { name: 'WARN' }))
    await press('Download logs')
    await userEvent.click(await screen.findByRole('menuitem', { name: /Download All/ }))
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1))
    expect(await saved()).toHaveLength(1203)

    await press('Download logs')
    await userEvent.click(await screen.findByRole('menuitem', { name: /Download Visible/ }))
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(2))
    const visible = await saved(1)
    expect(visible).toHaveLength(13)
    expect(visible.every((text) => text.includes(' WARN '))).toBe(true)
  })
})

describe('Execution page console', () => {
  beforeEach(() => {
    getExecutionLogs.mockReset()
    vi.mocked(downloadBlob).mockClear()
    act(() => {
      useExecutionLogStore.setState(useExecutionLogStore.getInitialState(), true)
      useCanvasOptionsStore.getState().clear()
    })
  })

  /** The console of a run of `total` lines that holds the newest hundred. */
  function showRun(total: number) {
    const lines = serveRun(total)
    render(
      <MemoryRouter>
        <ExecutionConsole executionId="exec-1" name="Nightly" collapsed={false} onCollapsedChange={vi.fn()} />
      </MemoryRouter>,
    )
    act(() => useExecutionLogStore.getState().addEntries(lines.slice(-100)))
  }

  it('downloads a log of more than one page, first line to last', async () => {
    showRun(1203)
    await press('Download logs')
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1))
    const file = await saved()
    expect(file.map((text) => Number(text.split(' line ')[1]))).toEqual(Array.from({ length: 1203 }, (_, n) => n))
    const pages = getExecutionLogs.mock.calls.filter(([, query]) => query.limit > 1)
    expect(pages.map(([id, query]) => [id, query.before])).toEqual([
      ['exec-1', undefined],
      ['exec-1', '203'],
    ])
  })

  it('Clear console empties it and leaves the open canvas alone', async () => {
    showRun(3)
    expect(screen.getByText('line 2')).toBeInTheDocument()
    await press('Clear console')
    expect(screen.queryByText('line 2')).not.toBeInTheDocument()
    expect(screen.getByText('No logs to display')).toBeInTheDocument()
    expect(useCanvasOptionsStore.getState().clearedConsole).toBeNull()
  })

  it('Restore Defaults puts a changed display option back', async () => {
    showRun(3)
    await press('Console settings')
    const timestamps = () => screen.getByRole('switch', { name: 'Timestamps' })
    expect(timestamps()).toBeChecked()
    await userEvent.click(timestamps())
    expect(timestamps()).not.toBeChecked()
    await press('Restore Defaults')
    expect(timestamps()).toBeChecked()
  })
})
