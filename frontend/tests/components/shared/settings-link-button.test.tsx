/** REQ-5.2.1.42: a menu row that opens a Settings page. */

import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { SettingsLinkButton } from '@/components/shared/settings-link-button'

function Path() {
  return <output data-testid="path">{useLocation().pathname}</output>
}

it('closes its menu and opens its page', async () => {
  const onClose = vi.fn()
  render(
    <MemoryRouter initialEntries={['/workbench']}>
      <SettingsLinkButton label="Manage Defaults" path="/settings/general/workbench" onClose={onClose} />
      <Path />
    </MemoryRouter>,
  )
  await userEvent.click(screen.getByRole('button', { name: 'Manage Defaults' }))
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(screen.getByTestId('path')).toHaveTextContent('/settings/general/workbench')
})
