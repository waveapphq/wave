// Escape in the full expression editor: the suggestion list first, then the window.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { completionStatus } from '@codemirror/autocomplete'
import type { ReactCodeMirrorRef } from '@uiw/react-codemirror'
import { suggestionList } from '@/features/workbench/lib/codemirror/suggestion-list'
import { useModalEscapeHandler } from '@/features/workbench/hooks/use-modal-escape'

// Past the delay after which typing opens the suggestion list.
const PAST_DELAY_MS = 400

function pressEscape(target: HTMLElement): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useModalEscapeHandler', () => {
  it('leaves Escape to the dialog while the editor is not there yet', () => {
    const onEscapeClose = vi.fn()
    renderHook(() => useModalEscapeHandler(true, { current: null }, onEscapeClose))

    expect(pressEscape(document.body).defaultPrevented).toBe(false)
    expect(onEscapeClose).not.toHaveBeenCalled()
  })

  it('closes the suggestion list first, then the window', async () => {
    const view = new EditorView({
      state: EditorState.create({
        extensions: suggestionList({
          override: [() => ({ from: 0, options: [{ label: 'endpoint' }] })],
          activateOnTyping: true,
          defaultKeymap: false,
        }),
      }),
      parent: document.body,
    })
    const onEscapeClose = vi.fn()
    const editorRef = { current: { view } as ReactCodeMirrorRef }
    renderHook(() => useModalEscapeHandler(true, editorRef, onEscapeClose))

    view.dispatch({ changes: { from: 0, insert: 'end' }, selection: { anchor: 3 }, userEvent: 'input.type' })
    await vi.advanceTimersByTimeAsync(PAST_DELAY_MS)
    expect(completionStatus(view.state)).toBe('active')

    expect(pressEscape(view.contentDOM).defaultPrevented).toBe(true)
    expect(completionStatus(view.state)).toBeNull()
    expect(onEscapeClose).not.toHaveBeenCalled()

    pressEscape(view.contentDOM)
    expect(onEscapeClose).toHaveBeenCalledExactlyOnceWith()
    view.destroy()
  })
})
