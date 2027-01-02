// The keys of the full expression editor.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { completionStatus } from '@codemirror/autocomplete'
import { suggestionList } from '@/features/workbench/lib/codemirror/suggestion-list'
import { buildModalExpressionKeymap } from '@/features/workbench/lib/codemirror/expression-keymaps'

const source = () => ({ from: 0, options: [{ label: 'endpoint' }] })

// Past the delay after which typing opens the suggestion list.
const PAST_DELAY_MS = 400

let view: EditorView

function mount(singleLine: boolean): void {
  view = new EditorView({
    state: EditorState.create({
      doc: '',
      extensions: [
        suggestionList({ override: [source], activateOnTyping: true, defaultKeymap: false }),
        buildModalExpressionKeymap(singleLine),
      ],
    }),
    parent: document.body,
  })
}

async function openList(): Promise<void> {
  view.dispatch({ changes: { from: 0, insert: 'end' }, selection: { anchor: 3 }, userEvent: 'input.type' })
  await vi.advanceTimersByTimeAsync(PAST_DELAY_MS)
  expect(completionStatus(view.state)).toBe('active')
}

function press(key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  view.contentDOM.dispatchEvent(event)
  return event
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  view.destroy()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('buildModalExpressionKeymap', () => {
  it.each([
    ['single-line', true],
    ['multi-line', false],
  ])('Enter takes the open suggestion (%s)', async (_mode, singleLine) => {
    mount(singleLine)
    await openList()
    const event = press('Enter')
    expect(view.state.doc.toString()).toBe('endpoint')
    expect(completionStatus(view.state)).toBeNull()
    expect(event.defaultPrevented).toBe(true)
  })

  it.each([
    ['single-line', true],
    ['multi-line', false],
  ])('Tab takes the open suggestion (%s)', async (_mode, singleLine) => {
    mount(singleLine)
    await openList()
    const event = press('Tab')
    expect(view.state.doc.toString()).toBe('endpoint')
    expect(completionStatus(view.state)).toBeNull()
    expect(event.defaultPrevented).toBe(true)
  })
})
