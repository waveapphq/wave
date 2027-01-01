// The expression field with its real inline editor and full editor.

import '../../../../../utils/tree-sitter-setup'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorView } from '@codemirror/view'
import { ExpressionField } from '@/features/workbench/common/element-config/expressions/expression-field'

async function openFullEditor(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  render(<ExpressionField name="url" value="endpoint" onChange={vi.fn()} availableVariables={[]} />)
  const inline = screen.getByTestId('param-input-url').querySelector<HTMLElement>('.cm-content')!
  act(() => inline.focus())

  await user.keyboard('{Control>}e{/Control}')
  expect(screen.getByTestId('expression-editor-modal')).toBeInTheDocument()
  return inline
}

describe('ExpressionField - focus after the full editor closes', () => {
  it.each(['Cancel', 'Apply'])('gives the focus back to the field after %s', async (button) => {
    const user = userEvent.setup()
    const inline = await openFullEditor(user)

    await user.click(within(screen.getByTestId('expression-editor-modal')).getByRole('button', { name: button }))
    expect(inline).not.toHaveFocus()

    await waitFor(() => expect(inline).toHaveFocus())
  })
})

/** Every way to close the full editor that hands the cursor back. */
const CLOSINGS = ['Apply', 'Cancel', 'Escape', 'Discard'] as const

const inlineEditor = (name: string) =>
  screen.getByTestId(`param-input-${name}`).querySelector<HTMLElement>('.cm-content')!

/** Two rows, the full editor of the first one just closed; the clock stands still from before the closing. */
async function closeEditorOfFirstRow(closing: (typeof CLOSINGS)[number]) {
  const user = userEvent.setup({ delay: null })
  render(
    <>
      <ExpressionField name="first" value="endpoint" onChange={vi.fn()} availableVariables={[]} />
      <ExpressionField name="second" value="endpoint" onChange={vi.fn()} availableVariables={[]} />
    </>,
  )
  act(() => inlineEditor('first').focus())
  await user.keyboard('{Control>}e{/Control}')
  const modal = screen.getByTestId('expression-editor-modal')
  const editor = modal.querySelector<HTMLElement>('.cm-content')!
  await waitFor(() => expect(editor).toHaveFocus())

  vi.useFakeTimers()
  if (closing === 'Escape') {
    await user.keyboard('{Escape}')
  } else if (closing === 'Discard') {
    act(() => EditorView.findFromDOM(editor)!.dispatch({ changes: { from: 0, insert: 'my_' } }))
    await user.click(within(modal).getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: 'Discard' }))
  } else {
    await user.click(within(modal).getByRole('button', { name: closing }))
  }
  act(() => vi.advanceTimersByTime(100))
  expect(screen.queryByTestId('expression-editor-modal')).not.toBeInTheDocument()
  expect(inlineEditor('first')).not.toHaveFocus()
}

describe('ExpressionField - the cursor after the full editor closes (REQ-3.4.1.14, REQ-3.1.1.5)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each(CLOSINGS)('stays in the row the person moved to right after %s', async (closing) => {
    await closeEditorOfFirstRow(closing)
    act(() => inlineEditor('second').focus())
    expect(inlineEditor('second')).toHaveFocus()

    act(() => vi.advanceTimersByTime(400))
    expect(document.activeElement).toBe(inlineEditor('second'))
  })

  it.each(CLOSINGS)('goes back to its row after %s when nobody moved it', async (closing) => {
    await closeEditorOfFirstRow(closing)

    act(() => vi.advanceTimersByTime(400))
    expect(inlineEditor('first')).toHaveFocus()
  })
})
