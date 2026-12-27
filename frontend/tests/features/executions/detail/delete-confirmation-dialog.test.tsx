/** DeleteConfirmationDialog tests: leaving the question by the keyboard (REQ-5.2.1.23). */

import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DeleteConfirmationDialog } from '@/features/executions/detail/delete-confirmation-dialog'

describe('DeleteConfirmationDialog', () => {
  it('calls onCancel on Escape and confirms nothing', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    const onConfirm = vi.fn()
    render(<DeleteConfirmationDialog open executionName="Nightly run" onCancel={onCancel} onConfirm={onConfirm} />)
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()

    await user.keyboard('{Escape}')

    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
