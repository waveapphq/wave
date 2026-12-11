// Environment selection dialog: the Manage Environments row (REQ-5.2.1.42).

import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { EnvironmentSelectionDialog } from '@/features/workbench/common/canvas/canvas-action-bar/environment-selection-dialog'

const ENVS = [
  { id: 'env-1', name: 'Local' },
  { id: 'env-2', name: 'Staging' },
]

type DialogProps = Parameters<typeof EnvironmentSelectionDialog>[0]

function renderDialog(props: Partial<DialogProps> = {}) {
  const all: DialogProps = {
    open: true,
    onOpenChange: vi.fn(),
    action: 'run',
    environments: ENVS,
    searchValue: '',
    onSearchChange: vi.fn(),
    selectedEnv: null,
    onSelectEnv: vi.fn(),
    onConfirm: vi.fn(),
    ...props,
  }
  render(
    <MemoryRouter initialEntries={['/workbench']}>
      <Routes>
        <Route path="/workbench" element={<EnvironmentSelectionDialog {...all} />} />
        <Route path="/settings/environments" element={<div data-testid="environments-page" />} />
      </Routes>
    </MemoryRouter>,
  )
  return all
}

describe('EnvironmentSelectionDialog - Manage Environments row', () => {
  it('sits under the last environment, before Cancel', () => {
    renderDialog()
    const lastEnv = screen.getByTestId('env-dialog-env-2')
    expect(lastEnv).toHaveTextContent('Staging')

    const manage = screen.getByRole('button', { name: 'Manage Environments' })
    expect(lastEnv.compareDocumentPosition(manage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(manage.compareDocumentPosition(screen.getByTestId('env-dialog-cancel')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows with an empty environment list', () => {
    renderDialog({ environments: [] })
    expect(screen.getByText('No environments found')).toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Manage Environments' })).toBeInTheDocument()
  })

  it('shows when the search matches no environment', () => {
    renderDialog({ searchValue: 'zzz-no-match' })
    expect(screen.getByText('No environments found')).toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Manage Environments' })).toBeInTheDocument()
  })

  it.each(['run', 'debug'] as const)('shows in the %s dialog', (action) => {
    renderDialog({ action })
    expect(screen.getByTestId('env-selection-dialog')).toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Manage Environments' })).toBeInTheDocument()
  })

  it('opens Settings, Environments in the same tab and closes the dialog', async () => {
    const user = userEvent.setup()
    const props = renderDialog()
    expect(screen.queryByTestId('environments-page')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Manage Environments' }))

    expect(screen.getByTestId('environments-page')).toBeInTheDocument()
    expect(props.onOpenChange).toHaveBeenCalledWith(false)
    expect(props.onConfirm).not.toHaveBeenCalled()
    expect(props.onSelectEnv).not.toHaveBeenCalled()
  })
})

describe('EnvironmentSelectionDialog - rows', () => {
  it('marks only the selected row aria-current, and every row is a plain button', () => {
    renderDialog({ selectedEnv: 'env-2' })
    expect(screen.getByTestId('env-dialog-env-2')).toHaveTextContent('Staging')

    expect(screen.getByTestId('env-dialog-env-2')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByTestId('env-dialog-env-1')).not.toHaveAttribute('aria-current')
    for (const row of [
      screen.getByTestId('env-dialog-env-1'),
      screen.getByTestId('env-dialog-env-2'),
      screen.getByRole('button', { name: 'Manage Environments' }),
    ]) {
      expect(row).toHaveAttribute('type', 'button')
    }
  })

  it('arrow keys move from the search field over the rows to Manage Environments, the last stop (REQ-5.2.1.42)', async () => {
    const user = userEvent.setup()
    renderDialog()
    const search = screen.getByTestId('env-dialog-search')
    search.focus()
    expect(search).toHaveFocus()

    await user.keyboard('{ArrowUp}')
    expect(search).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByTestId('env-dialog-env-1')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByTestId('env-dialog-env-2')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('button', { name: 'Manage Environments' })).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('button', { name: 'Manage Environments' })).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(screen.getByTestId('env-dialog-env-2')).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(screen.getByTestId('env-dialog-env-1')).toHaveFocus()
  })
})
