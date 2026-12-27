/** ARTIF-17: the window before a run deletes the last run's files. */

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ReplaceFilesDialog } from '@/features/workbench/common/canvas/dialogs/replace-files-dialog'

type Props = Parameters<typeof ReplaceFilesDialog>[0]

function show(props: Partial<Props> = {}) {
  const calls = { onCancel: vi.fn(), onConfirm: vi.fn() }
  render(<ReplaceFilesDialog isOpen action="run" entityKind="test" fileCount={3} {...calls} {...props} />)
  return calls
}

describe('ReplaceFilesDialog', () => {
  it('says which files go and which stay', () => {
    show()
    expect(screen.getByRole('alertdialog', { name: "Delete the Last Run's Files?" })).toBeInTheDocument()
    expect(screen.getByText('3 files will be permanently deleted')).toBeInTheDocument()
    expect(screen.getByText('Remains intact')).toBeInTheDocument()
  })

  it.each([
    ['run', 'Run'],
    ['debug', 'Debug'],
  ] as const)('goes on with a %s by %s', async (action, label) => {
    const { onConfirm } = show({ action })
    await userEvent.click(screen.getByRole('button', { name: label }))
    expect(onConfirm).toHaveBeenCalledWith(false)
  })

  it.each([
    ['test', "Don't ask again until this Test is closed"],
    ['function', "Don't ask again until this Function is closed"],
  ] as const)('hands back the box of a %s', async (entityKind, name) => {
    const { onConfirm } = show({ entityKind })
    await userEvent.click(screen.getByRole('checkbox', { name }))
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(onConfirm).toHaveBeenCalledWith(true)
  })

  it('starts nothing on Cancel', async () => {
    const { onCancel, onConfirm } = show()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
