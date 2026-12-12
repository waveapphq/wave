// Workbench Environment picker: the Manage Environments row (REQ-5.2.1.42).

import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { EnvironmentSelector } from '@/features/workbench/common/canvas/canvas-action-bar/environment-selector'

const ENVS = [
  { id: 'env-1', name: 'Local' },
  { id: 'env-2', name: 'Staging' },
]

type SelectorProps = Parameters<typeof EnvironmentSelector>[0]

function renderSelector(props: Partial<SelectorProps> = {}) {
  const all: SelectorProps = {
    selectedEnvironment: null,
    selectedEnvName: null,
    recentEnvironments: [],
    filteredEnvironments: ENVS,
    rememberSelection: false,
    envSearch: '',
    popoverOpen: true,
    onPopoverOpenChange: vi.fn(),
    onSearchChange: vi.fn(),
    onEnvironmentChange: vi.fn(),
    onRememberSelectionChange: vi.fn(),
    ...props,
  }
  render(
    <MemoryRouter initialEntries={['/workbench']}>
      <Routes>
        <Route path="/workbench" element={<EnvironmentSelector {...all} />} />
        <Route path="/settings/environments" element={<div data-testid="environments-page" />} />
      </Routes>
    </MemoryRouter>,
  )
  return all
}

describe('EnvironmentSelector - Manage Environments row', () => {
  it('sits under the last environment, above Remember selection', () => {
    renderSelector()
    const popover = screen.getByTestId('environment-popover')
    const lastEnv = within(popover).getByTestId('env-env-2')
    expect(lastEnv).toHaveTextContent('Staging')

    const manage = within(popover).getByRole('button', { name: 'Manage Environments' })
    expect(lastEnv.compareDocumentPosition(manage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const remember = within(popover).getByTestId('remember-selection-checkbox')
    expect(manage.compareDocumentPosition(remember) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows with an empty environment list', () => {
    renderSelector({ filteredEnvironments: [] })
    expect(screen.getByText('No environments found')).toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Manage Environments' })).toBeInTheDocument()
  })

  it('shows when the search matches no environment', () => {
    renderSelector({ envSearch: 'zzz-no-match', filteredEnvironments: [] })
    expect(screen.queryByTestId('env-env-1')).not.toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Manage Environments' })).toBeInTheDocument()
  })

  it('shows up to 5 Recent environments it is given', () => {
    const recent = [1, 2, 3, 4, 5].map((n) => ({ id: `r-${n}`, name: `Recent ${n}` }))
    renderSelector({ recentEnvironments: recent })

    for (const env of recent) {
      expect(screen.getByTestId(`env-recent-${env.id}`)).toHaveTextContent(env.name)
    }
    expect(screen.getByRole('button', { name: 'Manage Environments' })).toBeInTheDocument()
  })

  it('opens Settings, Environments in the same tab and closes the picker', async () => {
    const user = userEvent.setup()
    const props = renderSelector()
    expect(screen.queryByTestId('environments-page')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Manage Environments' }))

    expect(screen.getByTestId('environments-page')).toBeInTheDocument()
    expect(props.onPopoverOpenChange).toHaveBeenCalledWith(false)
    expect(props.onEnvironmentChange).not.toHaveBeenCalled()
  })

  it('Enter on the focused row opens Settings, Environments', async () => {
    const user = userEvent.setup()
    renderSelector()
    screen.getByRole('button', { name: 'Manage Environments' }).focus()

    await user.keyboard('{Enter}')

    expect(screen.getByTestId('environments-page')).toBeInTheDocument()
  })
})

describe('EnvironmentSelector - arrow keys (REQ-5.2.1.42)', () => {
  it('arrow keys move from the search field over Recent and All rows to Manage Environments, the last stop', async () => {
    const user = userEvent.setup()
    renderSelector({ recentEnvironments: [{ id: 'env-2', name: 'Staging' }] })
    const search = screen.getByTestId('environment-search')
    search.focus()
    expect(search).toHaveFocus()

    await user.keyboard('{ArrowUp}')
    expect(search).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByTestId('env-recent-env-2')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByTestId('env-env-1')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByTestId('env-env-2')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('button', { name: 'Manage Environments' })).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('button', { name: 'Manage Environments' })).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(screen.getByTestId('env-env-2')).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(screen.getByTestId('env-env-1')).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(screen.getByTestId('env-recent-env-2')).toHaveFocus()
  })
})
