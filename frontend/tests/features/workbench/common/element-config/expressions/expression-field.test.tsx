// The expression field with its real inline editor and full editor.

import '../../../../../utils/tree-sitter-setup'
import { describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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
