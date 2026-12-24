/** REQ-3.4.2.7: Ctrl+C takes exactly the selected text, and the row menu follows the selection. */

import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConsoleContent } from '@/components/shared/console/content'
import { DEFAULT_DISPLAY_SETTINGS } from '@/components/shared/console/display-settings-store'
import { copyText } from '@/lib/clipboard'
import { useTimezoneStore } from '@/stores/timezone-store'
import type { DisplaySettings, LogEntry } from '@/types/console'

vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn(async () => true) }))

const LINES: LogEntry[] = Array.from({ length: 60 }, (_, n) => ({
  id: `r-${n}`,
  timestamp: '2026-12-22T06:38:50.324Z',
  level: 'INFO',
  source: 'Log',
  message: `message ${n}`,
}))
const whole = (n: number) => `06:38:50.324 UTC INFO  [Log] message ${n}`
const wholeRows = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => whole(from + k))

const onDownloadRows = vi.fn()
const list = () => screen.getByRole('log')
const area = () => screen.getByRole('application', { name: 'Log output' })
const row = (n: number) => screen.getByTestId(`log-entry-r-${n}`)

/** The text node of one drawn column. */
function textOf(n: number, column = 'message'): Node {
  const cell = row(n).querySelector(`[data-column="${column}"]`)!
  return document.createTreeWalker(cell, NodeFilter.SHOW_TEXT).nextNode()!
}
function select(from: [Node, number], to: [Node, number]) {
  getSelection()!.setBaseAndExtent(from[0], from[1], to[0], to[1])
  fireEvent(document, new Event('selectionchange'))
}
function scrollTo(top: number) {
  list().scrollTop = top
  fireEvent.scroll(list())
}
/** The numbers of the rows that are drawn, top to bottom. */
const drawnRows = () =>
  Array.from(list().querySelectorAll('[data-entry-id]'), (drawn) => Number(drawn.getAttribute('data-entry-id')!.slice(2)))
/** What Ctrl+C puts on the clipboard; undefined when the browser's own copy goes on. */
function ctrlC(): string | undefined {
  const setData = vi.fn()
  fireEvent.copy(area(), { clipboardData: { setData } })
  return setData.mock.calls[0]?.[1]
}
const menuItems = () => screen.queryAllByRole('menuitem').map((item) => item.textContent)
const choose = (name: string) => userEvent.click(screen.getByRole('menuitem', { name }))

const consoleOf = (entries: LogEntry[], settings: Partial<DisplaySettings> = {}) =>
  createElement(ConsoleContent, {
    entries,
    displaySettings: { ...DEFAULT_DISPLAY_SETTINGS, ...settings },
    containerHeight: 200,
    autoScrollEnabled: false,
    onDownloadRows,
  })

beforeEach(() => {
  getSelection()!.removeAllRanges()
  onDownloadRows.mockReset()
  vi.mocked(copyText).mockClear()
  useTimezoneStore.setState({ mode: 'utc' })
})

describe('Ctrl+C in the console', () => {
  beforeEach(() => {
    render(consoleOf(LINES))
  })

  it('copies the selected text over rows that are no longer drawn', () => {
    select([textOf(3), 2], [textOf(4), 1])
    scrollTo(20_000)
    expect(screen.queryByTestId('log-entry-r-3')).not.toBeInTheDocument()
    getSelection()!.extend(textOf(59), 4)
    fireEvent(document, new Event('selectionchange'))

    expect(ctrlC()).toBe(['ssage 3', ...wholeRows(4, 58), '06:38:50.324 UTC INFO  [Log] mess'].join('\n'))
  })

  it.each([
    ['timestamp', 3, '38:50.324 UTC INFO  [Log] message 2'],
    ['level', 0, 'INFO  [Log] message 2'],
    // The drawn source is padded to 20 characters, 17 of them before Log.
    ['source', 18, 'og] message 2'],
    ['message', 4, 'age 2'],
  ])('starts at the selected place of the column %s', (column, offset, text) => {
    select([textOf(2, column), offset], [textOf(2), 'message 2'.length])
    expect(ctrlC()).toBe(text)
  })

  it('copies the same text for a selection made upward', () => {
    select([textOf(5), 3], [textOf(4), 5])
    expect(ctrlC()).toBe('ge 4\n06:38:50.324 UTC INFO  [Log] mes')
  })

  it('copies only the row of a triple click, which ends at the start of the next row', () => {
    select([row(2), 0], [row(3), 0])
    expect(ctrlC()).toBe(whole(2))
  })

  it('takes a row to its end for a selection that ends past its last column', () => {
    select([textOf(2), 4], [row(2), row(2).childNodes.length])
    expect(ctrlC()).toBe('age 2')
  })

  it('leaves the copy to the browser after a click with no drag', () => {
    select([textOf(2), 3], [textOf(2), 3])
    expect(ctrlC()).toBeUndefined()
  })

  it('keeps the moving end of an upward selection once its row is no longer drawn', () => {
    select([textOf(12), 7], [textOf(2), 3])
    scrollTo(300)
    expect(screen.queryByTestId('log-entry-r-2')).not.toBeInTheDocument()
    expect(row(12)).toBeInTheDocument()
    fireEvent(document, new Event('selectionchange'))
    expect(ctrlC()).toBe(['sage 2', ...wholeRows(3, 11), '06:38:50.324 UTC INFO  [Log] message'].join('\n'))
  })

  // The browser moves a start whose row left the page into the first or the last row it still has.
  it('keeps the true start of a long selection that is extended twice from the first drawn row', () => {
    select([textOf(3), 2], [textOf(4), 1])
    scrollTo(20_000)
    const first = drawnRows()[0]
    expect(first).toBeGreaterThan(4)

    select([textOf(first, 'timestamp'), 0], [textOf(58), 4])
    expect(ctrlC()).toBe(['ssage 3', ...wholeRows(4, 57), '06:38:50.324 UTC INFO  [Log] mess'].join('\n'))
    select([textOf(first, 'timestamp'), 0], [textOf(59), 4])
    expect(ctrlC()).toBe(['ssage 3', ...wholeRows(4, 58), '06:38:50.324 UTC INFO  [Log] mess'].join('\n'))
  })

  it('keeps the true start once the row the browser moved it to is no longer the first drawn', () => {
    select([textOf(3), 2], [textOf(4), 1])
    scrollTo(1400)
    const first = drawnRows()[0]
    select([textOf(first, 'timestamp'), 0], [textOf(first + 1), 4])
    scrollTo(1350)
    expect(drawnRows()[0]).toBeGreaterThan(4)
    expect(drawnRows()[0]).toBeLessThan(first)
    expect(row(first)).toBeInTheDocument()

    fireEvent(document, new Event('selectionchange'))
    expect(ctrlC()).toBe(['ssage 3', ...wholeRows(4, first), '06:38:50.324 UTC INFO  [Log] mess'].join('\n'))
  })

  it('keeps the true start of an upward selection that the browser moved to the last drawn row', () => {
    scrollTo(20_000)
    select([textOf(58), 4], [textOf(57), 2])
    scrollTo(0)
    const last = drawnRows().at(-1)!
    expect(last).toBeLessThan(57)

    select([textOf(last), `message ${last}`.length], [textOf(2), 2])
    expect(ctrlC()).toBe(['ssage 2', ...wholeRows(3, 57), '06:38:50.324 UTC INFO  [Log] mess'].join('\n'))
  })

  it('takes a new selection in the middle of the drawn rows once the start of the earlier one left the screen', () => {
    select([textOf(3), 2], [textOf(4), 1])
    scrollTo(20_000)
    expect(drawnRows()[0]).toBeLessThan(57)
    expect(drawnRows().at(-1)).toBeGreaterThan(57)

    select([textOf(57), 2], [textOf(58), 4])
    expect(ctrlC()).toBe('ssage 57\n06:38:50.324 UTC INFO  [Log] mess')
  })

  it('takes nothing from the end of one message to the start of the next row', () => {
    select([textOf(2), 'message 2'.length], [row(3), 0])
    expect(ctrlC()).toBeUndefined()
  })

  it('leaves the copy to the browser with nothing selected', () => {
    expect(ctrlC()).toBeUndefined()
  })
})

describe('Ctrl+C with other lines or columns', () => {
  it('takes nothing once a selected line has left the list', () => {
    const { rerender } = render(consoleOf(LINES))
    select([textOf(2), 3], [textOf(4), 4])
    expect(ctrlC()).toBe(['sage 2', whole(3), '06:38:50.324 UTC INFO  [Log] mess'].join('\n'))
    rerender(consoleOf(LINES.filter((line) => line.id !== 'r-2')))
    fireEvent(document, new Event('selectionchange'))
    expect(ctrlC()).toBeUndefined()
  })

  const NO_TIME = { showTimestamps: false }
  it.each([
    ['Level with Timestamps off', NO_TIME, 'level', 3, 'O  [Log] message 2'],
    ['Source with Timestamps off', NO_TIME, 'source', 18, 'og] message 2'],
    ['Source with Timestamps and Level off', { ...NO_TIME, showLevel: false }, 'source', 18, 'og] message 2'],
  ])('starts at the selected place of %s', (_name, settings, column, offset, text) => {
    render(consoleOf(LINES, settings))
    select([textOf(2, column), offset], [textOf(2), 'message 2'.length])
    expect(ctrlC()).toBe(text)
  })
})

describe('the menu of the rows', () => {
  beforeEach(() => {
    render(consoleOf(LINES))
  })

  const selectThree = () => select([textOf(1), 3], [textOf(3), 4])
  const SELECTED = ['sage 1', whole(2), '06:38:50.324 UTC INFO  [Log] mess'].join('\n')

  it('opens on the selection by right-click and copies exactly it', async () => {
    selectThree()
    fireEvent.contextMenu(row(2))
    expect(menuItems()).toEqual(['Copy Selection', 'Copy Rows', 'Download Rows'])
    await choose('Copy Selection')
    expect(copyText).toHaveBeenCalledExactlyOnceWith(SELECTED)
  })

  it('opens on the selection by Shift+F10 and copies or downloads its whole rows', async () => {
    selectThree()
    fireEvent.keyDown(area(), { key: 'F10', shiftKey: true })
    expect(menuItems()).toEqual(['Copy Selection', 'Copy Rows', 'Download Rows'])
    await choose('Copy Rows')
    expect(copyText).toHaveBeenCalledExactlyOnceWith(wholeRows(1, 3).join('\n'))

    selectThree()
    fireEvent.keyDown(area(), { key: 'F10', shiftKey: true })
    await choose('Download Rows')
    expect(onDownloadRows).toHaveBeenCalledExactlyOnceWith(LINES.slice(1, 4))
  })

  it('stays closed by Shift+F10 with nothing selected', () => {
    fireEvent.keyDown(area(), { key: 'F10', shiftKey: true })
    expect(menuItems()).toEqual([])
  })

  it('opens neither menu for a right-click on no row', () => {
    const browserMenuOpens = fireEvent.contextMenu(list())
    expect(menuItems()).toEqual([])
    expect(browserMenuOpens).toBe(false)
  })

  it('drops the selection for a right-click outside it and acts on the clicked row', async () => {
    selectThree()
    fireEvent.contextMenu(row(5))
    expect(menuItems()).toEqual(['Copy Selection', 'Copy Row', 'Download Row'])
    expect(screen.getByRole('menuitem', { name: 'Copy Selection' })).toHaveAttribute('aria-disabled', 'true')
    expect(getSelection()!.toString()).toBe('')
    await choose('Copy Row')
    expect(copyText).toHaveBeenCalledExactlyOnceWith(whole(5))
  })
})
