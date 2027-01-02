/** REQ-5.2.1.23: the Reset window and its choices. */

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ResetSessionDialog } from '@/features/workbench/common/canvas/dialogs/reset-session-dialog'

type Props = Parameters<typeof ResetSessionDialog>[0]

function show(props: Partial<Props> = {}) {
  const calls = { onCancel: vi.fn(), onConfirm: vi.fn() }
  render(<ResetSessionDialog isOpen trigger="reset" entityKind="test" fileCount={0} {...calls} {...props} />)
  return calls
}
const box = (name: string | RegExp) => screen.getByRole('checkbox', { name })
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))
const NO_REPEAT = "Don't ask again until this Test is closed"

describe('ResetSessionDialog', () => {
  it('names each part and what goes, Run State locked on', () => {
    show({ fileCount: 3 })
    expect(screen.getByRole('alertdialog', { name: 'Reset Session?' })).toBeInTheDocument()
    for (const text of [
      'Block results, statuses and runtime values.',
      'All lines in the console.',
      'Values set in the Variable Manager go back to Initial.',
    ]) {
      expect(screen.getByText(text)).toBeInTheDocument()
    }
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
      '3 files in artifact:// will be permanently deleted. testdata:// remains intact.',
    )
    expect(box(/^Run State/)).toBeChecked()
    expect(box(/^Run State/)).toBeDisabled()
    expect(box(/^Console Logs/)).toBeChecked()
    expect(box(/^Variable Values/)).toBeChecked()
    expect(box(/^Files/)).toBeChecked()
    expect(screen.queryByRole('checkbox', { name: /^Input Values/ })).not.toBeInTheDocument()
  })

  it('has no Files row without files, and counts one file as one', () => {
    show()
    expect(screen.queryByRole('checkbox', { name: /^Files/ })).not.toBeInTheDocument()
    show({ fileCount: 1 })
    expect(screen.getAllByRole('alertdialog').at(-1)).toHaveTextContent('1 file in artifact://')
  })

  it('offers Input Values, off, for a Function opened on its own', () => {
    show({ entityKind: 'function', trigger: 'run' })
    expect(screen.getByText("Values typed for this Function's inputs.")).toBeInTheDocument()
    expect(box(/^Input Values/)).not.toBeChecked()
    expect(box("Don't ask again until this Function is closed")).not.toBeChecked()
  })

  it('always asks for the Reset button', () => {
    show()
    expect(screen.queryByRole('checkbox', { name: /Don't ask again/ })).not.toBeInTheDocument()
  })

  it('hands back the choices', async () => {
    const { onConfirm } = show({ fileCount: 2 })
    await userEvent.click(box(/^Console Logs/))
    await userEvent.click(box(/^Files/))
    await press('Reset')
    expect(onConfirm).toHaveBeenCalledWith(
      { consoleLogs: false, variableValues: true, inputValues: false, files: false },
      false,
    )
  })

  it.each([
    ['run', 'Reset and Run'],
    ['debug', 'Reset and Debug'],
  ] as const)('starts a %s with %s', async (trigger, label) => {
    const { onConfirm } = show({ trigger })
    await userEvent.click(box(NO_REPEAT))
    await press(label)
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ consoleLogs: true, variableValues: true }), true)
  })

  it('changes nothing on Cancel, and Escape does not close it', async () => {
    const { onCancel, onConfirm } = show({ trigger: 'run' })
    await userEvent.keyboard('{Escape}')
    expect(onCancel).not.toHaveBeenCalled()
    await press('Cancel')
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
