/** REQ-3.4.2.7, REQ-3.7.2.6: the Workbench's and the Execution page's console count, copy and download every line the server holds. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

const { getSessionLogs, getExecutionLogs, requestMore } = vi.hoisted(() => ({
  getSessionLogs: vi.fn(),
  getExecutionLogs: vi.fn(),
  requestMore: vi.fn(),
}))
vi.mock('@/features/workbench/api/workbench', () => ({ workbenchApi: { getSessionLogs } }))
vi.mock('@/features/workbench/hooks/use-log-subscription', () => ({
  useLogSubscription: () => ({ requestMore }),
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
async function pickLevel(level: LogLevel) {
  await userEvent.click(showList())
  await userEvent.click(screen.getByRole('option', { name: level }))
}
const note = () => document.querySelector<HTMLElement>('[data-slot="tooltip-content"]')
const saved = async (call = 0) =>
  (await blobText(vi.mocked(downloadBlob).mock.calls[call][0])).trimEnd().split('\n')

describe('Workbench console', () => {
  beforeEach(() => {
    getSessionLogs.mockReset()
    requestMore.mockClear()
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

  it('offers both downloads without a line count when the counts cannot be read', async () => {
    const lines = serve(4207)
    show(lines.slice(-100))
    await pickLevel('WARN')
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    getSessionLogs.mockClear()
    getSessionLogs.mockRejectedValue(new Error('The log cannot be read'))
    await press('Download logs')
    await waitFor(() => expect(getSessionLogs).toHaveBeenCalledWith(expect.objectContaining({ level: 'WARN', limit: 1 })))
    // Node names an unhandled rejection only after the microtasks are done.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    process.off('unhandledRejection', unhandled)
    expect(unhandled).not.toHaveBeenCalled()
    const items = screen.getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['Download All', 'Download Visible'])
    for (const item of items) expect(item).not.toHaveAttribute('aria-disabled')
  })

  it('names a copy that took only what the browser holds', async () => {
    const lines = serve(4207)
    show(lines.slice(-100))
    await press('Copy logs')
    await waitFor(() => expect(note()).toHaveTextContent('Copied the last 100 of 4,207 lines'))
    expect(within(note()!).getAllByText('Download All').length).toBeGreaterThan(0)
  })

  it('names what was copied when the line counts cannot be read', async () => {
    const lines = serve(4207)
    show(lines.slice(-100))
    getSessionLogs.mockRejectedValue(new Error('The log cannot be read'))
    await press('Copy logs')
    await waitFor(() => expect(note()).toHaveTextContent('Copied 100 lines'))
    expect(note()).not.toHaveTextContent('Download All')
    expect(vi.mocked(copyText).mock.calls[0][0].split('\n')).toHaveLength(100)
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

  it('starts the Show list at the lower of the held lines and Log Level', async () => {
    serve(10)
    const levels = async () => {
      await userEvent.click(showList())
      const options = screen.getAllByRole('option').map((option) => option.textContent)
      await userEvent.keyboard('{Escape}')
      return options
    }
    const { unmount } = show([entry(0)])
    expect(await levels()).toEqual(['INFO', 'WARN', 'ERROR', 'FATAL'])
    await act(async () => useCanvasOptionsStore.getState().setRuntimeOptions({ logLevel: 'DEBUG' }))
    expect(await levels()).toEqual(['DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'])

    unmount()
    await act(async () => useCanvasOptionsStore.getState().setRuntimeOptions({ logLevel: 'INFO' }))
    show([entry(1, 'DEBUG')])
    expect(await levels()).toEqual(['DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'])
  })

  it('follows Log Level down again after the lowest level is picked back', async () => {
    serve(10)
    show([entry(0), entry(1, 'WARN')])
    await pickLevel('WARN')
    await pickLevel('INFO')
    expect(showList()).toHaveTextContent('INFO')
    await act(async () => useCanvasOptionsStore.getState().setRuntimeOptions({ logLevel: 'DEBUG' }))
    expect(showList()).toHaveTextContent('DEBUG')
  })

  it('puts Show at DEBUG for a held DEBUG line while Log Level is INFO', () => {
    serve(10)
    show([entry(0, 'DEBUG'), entry(1)])
    expect(showList()).toHaveTextContent('DEBUG')
    expect(screen.getByText('line 0')).toBeInTheDocument()
  })

  it('lets every line through once Show is back at the lowest level', async () => {
    serve(10)
    show([entry(0), entry(1, 'WARN')])
    await pickLevel('WARN')
    expect(screen.queryByText('line 0')).not.toBeInTheDocument()
    await pickLevel('INFO')
    expect(screen.getByText('line 0')).toBeInTheDocument()
    expect(useLogStore.getState().minLevel).toBe('DEBUG')
  })

  const keepLines = () =>
    act(() => useCanvasOptionsStore.getState().setKept({ keepsLines: true, keepsFiles: false }))

  it('counts the errors of the kept lines as the server does when nothing was cleared', async () => {
    serve(3)
    keepLines()
    show([], null)
    expect(await screen.findByText('line 0')).toBeInTheDocument()
    expect(useLogStore.getState().errorCount).toBe(7)
  })

  it('counts the errors of the kept lines from the place of Clear console', async () => {
    serve(30)
    keepLines()
    const cleared = { place: 12, errors: 2, until: Date.parse('2026-12-22T06:00:00.000Z') }
    act(() => useCanvasOptionsStore.getState().setClearedConsole(cleared))
    show([], null)
    expect(await screen.findByRole('button', { name: '7 errors, show errors only' })).toBeInTheDocument()
    expect(getSessionLogs.mock.calls.every(([query]) => query.from === 12)).toBe(true)
  })

  it('keeps the place of Clear console while the console holds no line', async () => {
    serve(10)
    show([entry(0)])
    await press('Clear console')
    await waitFor(() => expect(useCanvasOptionsStore.getState().clearedConsole).toMatchObject({ place: 10 }))
    const cleared = useCanvasOptionsStore.getState().clearedConsole
    expect(screen.getByRole('button', { name: 'Clear console' })).toBeDisabled()
    await press('Clear console')
    expect(useCanvasOptionsStore.getState().clearedConsole).toEqual(cleared)
  })

  async function downloadRow(message: string) {
    fireEvent.contextMenu(screen.getByText(message))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download Row' }))
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1))
    return saved()
  }

  it('Download Row saves the clicked line alone in a file named after the Test', async () => {
    serve(3)
    show([entry(0), entry(1), entry(2)])
    expect(await downloadRow('line 1')).toEqual([expect.stringMatching(/ INFO .* line 1$/)])
    expect(vi.mocked(downloadBlob).mock.calls[0][1]).toMatch(/^B18-Collect-orders-\d{4}-\d{2}-\d{2}-\d{6}\.log$/)
  })

  it('Download Row saves a line without the columns that are off', async () => {
    serve(3)
    show([entry(0), entry(1)])
    await press('Console settings')
    await userEvent.click(screen.getByRole('switch', { name: 'Timestamps' }))
    await userEvent.keyboard('{Escape}')
    expect(await downloadRow('line 0')).toEqual([expect.stringMatching(/^INFO .* line 0$/)])
    expect(vi.mocked(downloadBlob).mock.calls[0][1]).toMatch(/^B18-Collect-orders-.*\.log$/)
  })

  describe('scrolling through a long log', () => {
    const list = () => screen.getByRole('log')
    const scrollTo = (scrollTop: number) => fireEvent.scroll(list(), { target: { scrollTop } })
    const scrollToEnd = () => scrollTo(1_000_000)
    const heldIds = () => useLogStore.getState().entries.map((line) => line.id)
    const shownIds = () => useLogStore.getState().getFilteredEntries().map((line) => line.id)
    const idsOf = (lines: LogEntry[]) => lines.map((line) => line.id)
    const { getState } = useLogStore

    /** The console over held lines, once the reads of its first render are done. */
    async function showHeld(held: LogEntry[], state: Partial<ReturnType<typeof getState>>) {
      show(held)
      await waitFor(() => expect(getSessionLogs).toHaveBeenCalled())
      await act(async () => {})
      await act(async () => useLogStore.setState(state))
      getSessionLogs.mockClear()
    }
    const BY_PLACE = { isLoading: false, hasMore: true, cursor: null }

    it('loads the lines before the first held one by its place, up to the start of the log', async () => {
      const lines = serve(250)
      await showHeld(lines.slice(150), { pagination: BY_PLACE })
      scrollTo(0)
      await waitFor(() => expect(heldIds()).toEqual(idsOf(lines.slice(50))))
      await waitFor(() => expect(getState().pagination).toEqual(BY_PLACE))
      scrollTo(0)
      await waitFor(() => expect(heldIds()).toEqual(idsOf(lines)))
      await waitFor(() => expect(getState().pagination).toMatchObject({ isLoading: false, hasMore: false }))
    })

    it('reads the older lines again on the next scroll after a failed read', async () => {
      const lines = serve(250)
      await showHeld(lines.slice(150), { pagination: BY_PLACE })
      getSessionLogs.mockRejectedValueOnce(new Error('The log cannot be read'))
      scrollTo(0)
      await waitFor(() => expect(getState().pagination).toEqual(BY_PLACE))
      expect(getSessionLogs).toHaveBeenCalledTimes(1)
      expect(heldIds()).toEqual(idsOf(lines.slice(150)))
      scrollTo(0)
      await waitFor(() => expect(heldIds()).toEqual(idsOf(lines.slice(50))))
    })

    it('loads older lines by place when the cursor of the server no longer stands before the first held one', async () => {
      const lines = serve(1000)
      const pagination = { isLoading: false, hasMore: true, cursor: 'c' }
      await showHeld(lines.slice(400, 500), { pagination, pageStartId: 'w-450' })
      scrollTo(0)
      await waitFor(() => expect(heldIds()).toEqual(idsOf(lines.slice(300, 500))))
      await waitFor(() => expect(getState().pagination.isLoading).toBe(false))
      expect(requestMore).not.toHaveBeenCalled()
    })

    it('asks for the page of the cursor while it stands before the first held line', async () => {
      const lines = serve(1000)
      const pagination = { isLoading: false, hasMore: true, cursor: 'c' }
      await showHeld(lines.slice(400, 500), { pagination, pageStartId: 'w-400' })
      scrollTo(0)
      expect(requestMore).toHaveBeenCalledWith('c')
      expect(getSessionLogs).not.toHaveBeenCalled()
    })

    it('stays as it is when the older lines cannot be read', async () => {
      const lines = serve(250)
      await showHeld(lines.slice(150), { pagination: BY_PLACE })
      const unhandled = vi.fn()
      process.on('unhandledRejection', unhandled)
      getSessionLogs.mockRejectedValue(new Error('The log cannot be read'))
      scrollTo(0)
      expect(getState().pagination.isLoading).toBe(true)
      await waitFor(() => expect(getState().pagination.isLoading).toBe(false))
      // Node names an unhandled rejection only after the microtasks are done.
      await new Promise((resolve) => setTimeout(resolve, 0))
      process.off('unhandledRejection', unhandled)
      expect(unhandled).not.toHaveBeenCalled()
      expect(heldIds()).toEqual(idsOf(lines.slice(150)))
    })

    it('fills the part a full tab let go, once and in order', async () => {
      const lines = serve(1000)
      await showHeld([...lines.slice(400, 500), ...lines.slice(900)], { gapAfterId: 'w-499' })
      expect(shownIds()).toEqual(idsOf(lines.slice(400, 500)))
      scrollToEnd()
      await waitFor(() => expect(getState().gapAfterId).toBeNull())
      expect(heldIds()).toEqual(idsOf(lines.slice(400)))
    })

    it('sends one read for the newer lines while it runs', async () => {
      const lines = serve(1000)
      await showHeld([...lines.slice(400, 500), ...lines.slice(900)], { gapAfterId: 'w-499' })
      const answer = getSessionLogs.getMockImplementation()!
      let release = () => {}
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      getSessionLogs.mockImplementation(async (query: Query) => {
        await held
        return answer(query)
      })
      scrollToEnd()
      scrollToEnd()
      expect(getSessionLogs).toHaveBeenCalledTimes(1)
      release()
      await waitFor(() => expect(heldIds()).toEqual(idsOf(lines.slice(400))))
    })

    it('shows the next lines of a long gap after the last shown one', async () => {
      const lines = serve(2000)
      await showHeld([...lines.slice(0, 100), ...lines.slice(1900)], { gapAfterId: 'w-99' })
      scrollToEnd()
      await waitFor(() => expect(shownIds()).toEqual(idsOf(lines.slice(0, 600))))
      expect(getState().gapAfterId).toBe('w-599')
      expect(heldIds().slice(-100)).toEqual(idsOf(lines.slice(1900)))
    })

    it('reads the newer lines again on the next scroll after a failed read', async () => {
      const lines = serve(1000)
      await showHeld([...lines.slice(400, 500), ...lines.slice(900)], { gapAfterId: 'w-499' })
      getSessionLogs.mockRejectedValueOnce(new Error('The log cannot be read'))
      scrollToEnd()
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      expect(getSessionLogs).toHaveBeenCalledTimes(1)
      expect(getState().gapAfterId).toBe('w-499')
      scrollToEnd()
      await waitFor(() => expect(heldIds()).toEqual(idsOf(lines.slice(400))))
    })

    it('goes to the newest lines when Show lets none of the lines before the gap through', async () => {
      serve(0)
      const before = Array.from({ length: 100 }, (_, n) => entry(n, 'DEBUG'))
      const after = Array.from({ length: 100 }, (_, n) => entry(500 + n))
      await showHeld([...before, ...after], { gapAfterId: 'w-99', minLevel: 'INFO' })
      expect(screen.getByText('No logs to display')).toBeInTheDocument()
      fireEvent.scroll(list())
      expect(getState().gapAfterId).toBeNull()
      expect(await screen.findByText('line 500')).toBeInTheDocument()
      expect(heldIds()).toEqual(idsOf(after))
    })

    const jump = () => press('Jump to bottom')

    it('stops following new lines on a scroll up, and the jump to the newest line keeps every held one', async () => {
      const lines = serve(100)
      await showHeld(lines, {})
      expect(getState().autoScrollEnabled).toBe(true)
      scrollTo(0)
      expect(getState().autoScrollEnabled).toBe(false)
      await jump()
      expect(getState().autoScrollEnabled).toBe(true)
      expect(heldIds()).toEqual(idsOf(lines))
    })

    it('jumps over a gap to the newest lines', async () => {
      const lines = serve(1000)
      await showHeld([...lines.slice(400, 500), ...lines.slice(900)], { gapAfterId: 'w-499' })
      scrollTo(0)
      expect(getState().autoScrollEnabled).toBe(false)
      await jump()
      expect(heldIds()).toEqual(idsOf(lines.slice(900)))
      expect(getState().gapAfterId).toBeNull()
      expect(getState().autoScrollEnabled).toBe(true)
      expect(shownIds().at(-1)).toBe('w-999')
    })

    it('follows new lines again after a jump over a gap', async () => {
      const lines = serve(1000)
      await showHeld([...lines.slice(400, 500), ...lines.slice(900)], { gapAfterId: 'w-499' })
      scrollTo(0)
      await jump()
      act(() => getState().addEntries([entry(1000)]))
      expect(getState().autoScrollEnabled).toBe(true)
      expect(shownIds()).toEqual(idsOf([...lines.slice(900), entry(1000)]))
    })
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
