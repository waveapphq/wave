/**
 * Tests for the host-composed template extension builder. The isTemplateMode
 * branch of the Text Editor Modal's buildEditorExtensions is extracted here so
 * the inspect-modal host can inject the same {{expr}} autocomplete + highlight +
 * tooltip stack into the shared string editor.
 *
 * Contract under test:
 *   - returns a valid CodeMirror Extension[] (autocomplete + keymaps base)
 *   - includes the caller-supplied highlighter + tooltip when provided
 *   - omits them when null (both ternary branches)
 *
 * REQ-3.1.3.11: Variable watching UI panel
 * REQ-3.1.3.13: Computed variables with expressions and runtime evaluation
 */

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { completionStatus, type CompletionContext } from '@codemirror/autocomplete'

import { buildTemplateExtensions } from '@/features/workbench/lib/codemirror/template-editor'

const completionSource = (_context: CompletionContext) => null

describe('buildTemplateExtensions', () => {
  it('builds the autocomplete + keymap base usable in an EditorState', () => {
    const extensions = buildTemplateExtensions({
      completionSource,
      templateHighlighter: null,
      templateTooltip: null,
    })
    expect(Array.isArray(extensions)).toBe(true)
    expect(extensions.length).toBeGreaterThan(0)
    expect(() =>
      EditorState.create({ doc: '{{x}}', extensions }),
    ).not.toThrow()
  })

  it('includes the highlighter and tooltip when both are provided', () => {
    const templateHighlighter = EditorView.theme({ '.template-hl': {} })
    const templateTooltip = EditorView.theme({ '.template-tt': {} })
    const extensions = buildTemplateExtensions({
      completionSource,
      templateHighlighter,
      templateTooltip,
    })
    expect(extensions).toContain(templateHighlighter)
    expect(extensions).toContain(templateTooltip)
    expect(() =>
      EditorState.create({ doc: '{{x}}', extensions }),
    ).not.toThrow()
  })

  it('omits the highlighter and tooltip when both are null', () => {
    const templateHighlighter = EditorView.theme({ '.template-hl': {} })
    const templateTooltip = EditorView.theme({ '.template-tt': {} })
    const withBoth = buildTemplateExtensions({
      completionSource,
      templateHighlighter,
      templateTooltip,
    })
    const withNeither = buildTemplateExtensions({
      completionSource,
      templateHighlighter: null,
      templateTooltip: null,
    })
    expect(withNeither).not.toContain(templateHighlighter)
    expect(withNeither).not.toContain(templateTooltip)
    expect(withBoth).toHaveLength(withNeither.length + 2)
  })
})

// Past the delay after which typing opens the suggestion list.
const PAST_DELAY_MS = 400

describe('buildTemplateExtensions keys', () => {
  const source = () => ({ from: 0, options: [{ label: 'endpoint' }] })
  let view: EditorView

  function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    view.contentDOM.dispatchEvent(event)
    return event
  }

  beforeEach(() => {
    vi.useFakeTimers()
    view = new EditorView({
      state: EditorState.create({
        doc: '',
        extensions: buildTemplateExtensions({
          completionSource: source,
          templateHighlighter: null,
          templateTooltip: null,
        }),
      }),
      parent: document.body,
    })
  })

  afterEach(() => {
    view.destroy()
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('Tab takes the open suggestion', async () => {
    view.dispatch({ changes: { from: 0, insert: 'end' }, selection: { anchor: 3 }, userEvent: 'input.type' })
    await vi.advanceTimersByTimeAsync(PAST_DELAY_MS)
    expect(completionStatus(view.state)).toBe('active')
    const event = press('Tab')
    expect(view.state.doc.toString()).toBe('endpoint')
    expect(completionStatus(view.state)).toBeNull()
    expect(event.defaultPrevented).toBe(true)
  })

  it('Cmd+Space opens the suggestions', async () => {
    const event = press(' ', { code: 'Space', keyCode: 32, metaKey: true })
    await vi.advanceTimersByTimeAsync(PAST_DELAY_MS)

    expect(event.defaultPrevented).toBe(true)
    expect(completionStatus(view.state)).toBe('active')
  })

  it('Tab with no list is left to the editor', () => {
    const event = press('Tab')
    expect(event.defaultPrevented).toBe(false)
    expect(view.state.doc.toString()).toBe('')
  })
})
