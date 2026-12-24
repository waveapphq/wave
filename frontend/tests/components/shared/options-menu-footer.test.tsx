/** REQ-5.2.1.42: Manage Defaults with its Restore Defaults arrow. */

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { OptionsMenuFooter } from '@/components/shared/options-menu-footer'

function Path() {
  return <output data-testid="path">{useLocation().pathname}</output>
}

function show(changed: boolean) {
  const props = { onClose: vi.fn(), onRestore: vi.fn() }
  render(
    <MemoryRouter initialEntries={['/workbench']}>
      <OptionsMenuFooter changed={changed} {...props} />
      <Path />
    </MemoryRouter>,
  )
  return props
}

describe('OptionsMenuFooter', () => {
  it('closes the menu and opens the Workbench settings page', async () => {
    const { onClose } = show(false)
    await userEvent.click(screen.getByRole('button', { name: 'Manage Defaults' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('path')).toHaveTextContent('/settings/general/workbench')
  })

  it('has no arrow while every option is on its default', () => {
    show(false)
    expect(screen.getByRole('button', { name: 'Manage Defaults' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Restore Defaults' })).not.toBeInTheDocument()
  })

  it('restores the defaults with the arrow and keeps the menu open', async () => {
    const { onClose, onRestore } = show(true)
    await userEvent.click(screen.getByRole('button', { name: 'Restore Defaults' }))
    expect(onRestore).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })
})
